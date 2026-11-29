# DUAGAA Alumni Connect — Release 0.1

Initial implementation of the Super Admin dashboard and access-control foundation.

## Technology

- React + Vite frontend
- GitHub Pages hosting
- Supabase Auth for login
- Supabase Postgres with Row Level Security (RLS)
- Database RPC functions for permission changes and deletion approvals

## Included in this release

- Super Admin login screen
- Administration overview
- Registered user list
- Module-level permission grant/revoke controls
- Deletion approval queue
- Read-only audit history
- Database policies that prevent users from self-assigning Super Admin
- Deletion request workflow with recoverable soft deletion

## 1. Create the Supabase project

1. Create a project at https://supabase.com.
2. Open **SQL Editor**.
3. Run the complete contents of `supabase/schema.sql`.
4. In **Authentication > Providers**, enable Email/password.
5. In **Authentication > URL Configuration**, add the deployed GitHub Pages URL to Site URL and Redirect URLs.

## 2. Create the first Super Admin

1. In Supabase **Authentication > Users**, create the intended administrator account.
2. Confirm the account and copy its UUID.
3. In SQL Editor, run the one-time bootstrap statement at the bottom of `supabase/schema.sql`, replacing the placeholder UUID.
4. Do not create public sign-up for administrators. New auth users are assigned the ordinary `member` role by the database trigger.

The bootstrap update is intentionally manual and must be performed by the Supabase project owner. Never put a service-role key in frontend code.

## 3. Configure the frontend

```bash
cp .env.example .env
```

Set:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY` (or Supabase publishable key)

The anon/publishable key is designed for browser use. Database security must come from RLS and the checked RPC functions, not from hiding the key.

## 4. Run locally

```bash
npm install
npm run dev
```

## 5. Deploy to GitHub Pages

1. Push this project to a GitHub repository.
2. In repository **Settings > Secrets and variables > Actions**, add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
3. Add a GitHub Actions workflow that builds with those variables and publishes `dist/` to GitHub Pages, or use the repository's Pages deployment action.
4. In Vite config, set `base` to `/<repository-name>/` if deploying to a project Pages URL (`username.github.io/repository-name/`). For a custom domain or user site, use `/`.
5. Add the final deployed URL to Supabase Auth redirect settings.

## Important security notes

- GitHub Pages is static hosting. It cannot safely store private server credentials.
- Never commit Supabase `service_role` / secret keys.
- RLS is enabled on all core tables.
- Direct deletes are not granted on alumni records. Deletion requests go through `request_record_deletion`; only the Super Admin can approve via `review_deletion_request`.
- Permissions can only be granted/revoked through Super Admin-checked RPC functions.
- Approved deletion is a soft-delete (`deleted_at`, `deleted_by`) and is recoverable by a future admin restore workflow.
- Audit records are read-only to browser clients. All included sensitive operations write audit entries through database functions.
- This is an initial foundation, not yet a complete production ERP. Before launch, add MFA enforcement, password reset flow, invitation-only account provisioning, email delivery, backup/restore testing, rate limiting, monitoring, and a formal privacy/retention policy.

## Current scope limitations

- The UI currently lists users and provides module permission toggles.
- The database includes the first alumni-record table as a model for future modules.
- Additional event, registration, finance, accommodation, and announcement tables are not included yet.
- The audit view currently shows the most recent 100 entries.
- A user must be provisioned in Supabase Auth before they appear in the profile list.
