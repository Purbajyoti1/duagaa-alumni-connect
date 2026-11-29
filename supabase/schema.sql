-- DUAGAA Alumni Connect: initial secure database schema
-- Run in Supabase SQL Editor as the project owner.
-- IMPORTANT: Create the first admin account in Supabase Auth first, then run
-- the one-time bootstrap UPDATE near the bottom with that user's Auth UUID.

create extension if not exists pgcrypto;

do $$ begin
  create type public.app_role as enum ('super_admin', 'member');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.deletion_status as enum ('pending', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  role public.app_role not null default 'member',
  created_at timestamptz not null default now()
);

create table if not exists public.user_permissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  module text not null check (module in ('alumni','events','registrations','finance','accommodation','announcements')),
  action text not null check (action in ('view','create','edit')),
  granted_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique(user_id, module, action)
);

create table if not exists public.alumni_records (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email text,
  phone text,
  programme text,
  passing_year integer,
  zone text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by uuid references public.profiles(id)
);

create table if not exists public.deletion_requests (
  id uuid primary key default gen_random_uuid(),
  target_table text not null check (target_table in ('alumni_records')),
  target_record_id uuid not null,
  requested_by uuid not null references public.profiles(id),
  reason text not null,
  status public.deletion_status not null default 'pending',
  reviewed_by uuid references public.profiles(id),
  review_note text,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_permissions_user on public.user_permissions(user_id);
create index if not exists idx_deletion_status on public.deletion_requests(status, created_at desc);
create index if not exists idx_audit_created on public.audit_logs(created_at desc);

-- New signups are ordinary members; they never become administrators automatically.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, email, role)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', ''),
    new.email,
    'member'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'super_admin'
  );
$$;

create or replace function public.has_permission(p_module text, p_action text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select public.is_super_admin() or exists (
    select 1 from public.user_permissions
    where user_id = auth.uid() and module = p_module and action = p_action
  );
$$;

-- Permission changes are possible only through these Super Admin-checked RPCs.
create or replace function public.grant_permission(p_user_id uuid, p_module text, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then raise exception 'Only the Super Admin can grant permissions'; end if;
  if p_module not in ('alumni','events','registrations','finance','accommodation','announcements')
     or p_action not in ('view','create','edit') then raise exception 'Invalid permission'; end if;
  insert into public.user_permissions(user_id,module,action,granted_by)
  values(p_user_id,p_module,p_action,auth.uid())
  on conflict(user_id,module,action) do nothing;
  insert into public.audit_logs(actor_id,action,details)
  values(auth.uid(),'permission_granted',jsonb_build_object('user_id',p_user_id,'module',p_module,'action',p_action));
end;
$$;

create or replace function public.revoke_permission(p_user_id uuid, p_module text, p_action text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_super_admin() then raise exception 'Only the Super Admin can revoke permissions'; end if;
  delete from public.user_permissions where user_id=p_user_id and module=p_module and action=p_action;
  insert into public.audit_logs(actor_id,action,details)
  values(auth.uid(),'permission_revoked',jsonb_build_object('user_id',p_user_id,'module',p_module,'action',p_action));
end;
$$;

-- Users can request deletion only for records they are authorised to edit.
-- The record is not deleted or hidden while approval is pending.
create or replace function public.request_record_deletion(p_table text, p_record_id uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_request_id uuid;
begin
  if p_table <> 'alumni_records' then raise exception 'Unsupported record type'; end if;
  if not public.has_permission('alumni','edit') then raise exception 'You do not have permission to request this deletion'; end if;
  if p_reason is null or length(trim(p_reason)) < 5 then raise exception 'Please provide a meaningful deletion reason'; end if;
  if not exists(select 1 from public.alumni_records where id=p_record_id and deleted_at is null) then
    raise exception 'Record not found or already archived';
  end if;
  insert into public.deletion_requests(target_table,target_record_id,requested_by,reason)
  values(p_table,p_record_id,auth.uid(),trim(p_reason)) returning id into v_request_id;
  insert into public.audit_logs(actor_id,action,details)
  values(auth.uid(),'deletion_requested',jsonb_build_object('request_id',v_request_id,'table',p_table,'record_id',p_record_id));
  return v_request_id;
end;
$$;

create or replace function public.review_deletion_request(p_request_id uuid, p_approve boolean, p_review_note text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare r public.deletion_requests%rowtype;
begin
  if not public.is_super_admin() then raise exception 'Only the Super Admin can review deletion requests'; end if;
  select * into r from public.deletion_requests where id=p_request_id for update;
  if not found then raise exception 'Deletion request not found'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been reviewed'; end if;

  if p_approve then
    if r.target_table='alumni_records' then
      update public.alumni_records set deleted_at=now(), deleted_by=auth.uid()
      where id=r.target_record_id and deleted_at is null;
      if not found then raise exception 'Target record no longer exists'; end if;
    end if;
  end if;

  update public.deletion_requests
  set status=case when p_approve then 'approved'::public.deletion_status else 'rejected'::public.deletion_status end,
      reviewed_by=auth.uid(), reviewed_at=now(), review_note=p_review_note
  where id=p_request_id;

  insert into public.audit_logs(actor_id,action,details)
  values(auth.uid(),case when p_approve then 'deletion_approved' else 'deletion_rejected' end,
    jsonb_build_object('request_id',p_request_id,'target_table',r.target_table,'target_record_id',r.target_record_id,'note',p_review_note));
end;
$$;

-- RLS: deny by default, then grant the minimum required.
alter table public.profiles enable row level security;
alter table public.user_permissions enable row level security;
alter table public.alumni_records enable row level security;
alter table public.deletion_requests enable row level security;
alter table public.audit_logs enable row level security;

drop policy if exists "profile self or super admin read" on public.profiles;
create policy "profile self or super admin read" on public.profiles
for select to authenticated using (id=auth.uid() or public.is_super_admin());

-- No client-side insert/update/delete policies for profiles: role cannot be self-assigned.
drop policy if exists "permissions super admin read" on public.user_permissions;
create policy "permissions super admin read" on public.user_permissions
for select to authenticated using (public.is_super_admin());

drop policy if exists "alumni view permission" on public.alumni_records;
create policy "alumni view permission" on public.alumni_records
for select to authenticated using (public.has_permission('alumni','view') and deleted_at is null);

drop policy if exists "alumni create permission" on public.alumni_records;
create policy "alumni create permission" on public.alumni_records
for insert to authenticated with check (public.has_permission('alumni','create'));

drop policy if exists "alumni edit permission" on public.alumni_records;
create policy "alumni edit permission" on public.alumni_records
for update to authenticated using (public.has_permission('alumni','edit') and deleted_at is null)
with check (public.has_permission('alumni','edit'));

-- There is deliberately no DELETE policy on alumni_records.
drop policy if exists "deletion requests read" on public.deletion_requests;
create policy "deletion requests read" on public.deletion_requests
for select to authenticated using (public.is_super_admin() or requested_by=auth.uid());

drop policy if exists "audit super admin read" on public.audit_logs;
create policy "audit super admin read" on public.audit_logs
for select to authenticated using (public.is_super_admin());

-- No direct client insert/update/delete policies for permissions, approvals or audit logs.
-- RPC functions above are the only supported write paths.

grant usage on schema public to authenticated;
grant select on public.profiles, public.user_permissions, public.deletion_requests, public.audit_logs to authenticated;
grant select, insert, update on public.alumni_records to authenticated;
grant execute on function public.is_super_admin() to authenticated;
grant execute on function public.has_permission(text,text) to authenticated;
grant execute on function public.grant_permission(uuid,text,text) to authenticated;
grant execute on function public.revoke_permission(uuid,text,text) to authenticated;
grant execute on function public.request_record_deletion(text,uuid,text) to authenticated;
grant execute on function public.review_deletion_request(uuid,boolean,text) to authenticated;

-- ONE-TIME SUPER ADMIN BOOTSTRAP:
-- 1. Create the intended admin user in Supabase Authentication.
-- 2. Copy that user's UUID from Authentication > Users.
-- 3. Replace the UUID below and run this statement once as the project owner.
-- 4. Never expose the Supabase service_role key in the frontend or GitHub.
-- update public.profiles set role='super_admin' where id='REPLACE-WITH-AUTH-USER-UUID';
