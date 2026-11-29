import React, { useEffect, useMemo, useState } from 'react'
import { supabase, configured } from './supabase'
import {
  ShieldCheck, Users, KeyRound, Trash2, History, LogOut, LayoutDashboard,
  RefreshCw, CheckCircle2, XCircle, Clock3, LockKeyhole, AlertTriangle
} from 'lucide-react'

const MODULES = ['alumni', 'events', 'registrations', 'finance', 'accommodation', 'announcements']
const ACTIONS = ['view', 'create', 'edit']

function App() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [tab, setTab] = useState('overview')
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [users, setUsers] = useState([])
  const [permissions, setPermissions] = useState([])
  const [requests, setRequests] = useState([])
  const [logs, setLogs] = useState([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!configured) { setLoading(false); return }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      if (data.session) loadProfile(data.session.user.id)
      else setLoading(false)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
      if (next) { setLoading(true); setTimeout(() => loadProfile(next.user.id), 0) }
      else { setProfile(null); setLoading(false) }
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  async function loadProfile(userId) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', userId).single()
    if (error) setNotice(error.message)
    setProfile(data)
    setLoading(false)
    if (data?.role === 'super_admin') refreshAdminData()
  }

  async function refreshAdminData() {
    if (!supabase) return
    const [u, p, d, a] = await Promise.all([
      supabase.from('profiles').select('id, full_name, email, role, created_at').order('created_at', { ascending: false }),
      supabase.from('user_permissions').select('*').order('module'),
      supabase.from('deletion_requests').select('*').order('created_at', { ascending: false }),
      supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(100)
    ])
    if (u.error) setNotice(u.error.message)
    setUsers(u.data || []); setPermissions(p.data || []); setRequests(d.data || []); setLogs(a.data || [])
  }

  async function signIn(e) {
    e.preventDefault(); setBusy(true); setNotice('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false); if (error) setNotice(error.message)
  }
  async function signOut() { await supabase.auth.signOut(); setSession(null); setProfile(null) }

  async function permissionAction(userId, module, action, grant) {
    setBusy(true); setNotice('')
    const { error } = await supabase.rpc(grant ? 'grant_permission' : 'revoke_permission', {
      p_user_id: userId, p_module: module, p_action: action
    })
    setBusy(false)
    setNotice(error ? error.message : `Permission ${grant ? 'granted' : 'revoked'} successfully.`)
    refreshAdminData()
  }

  async function reviewRequest(id, approve) {
    const reason = approve ? 'Approved by Super Admin' : 'Rejected by Super Admin'
    setBusy(true); setNotice('')
    const { error } = await supabase.rpc('review_deletion_request', {
      p_request_id: id, p_approve: approve, p_review_note: reason
    })
    setBusy(false)
    setNotice(error ? error.message : `Deletion request ${approve ? 'approved' : 'rejected'}.`)
    refreshAdminData()
  }

  const pending = requests.filter(r => r.status === 'pending').length
  const myPermissions = useMemo(() => permissions, [permissions])

  if (!configured) return <SetupScreen />
  if (loading) return <div className="center-screen"><div className="spinner"/><p>Loading DUAGAA Alumni Connect…</p></div>
  if (!session) return <Login email={email} setEmail={setEmail} password={password} setPassword={setPassword} signIn={signIn} notice={notice} busy={busy}/>
  if (!profile) return <div className="center-screen"><ShieldCheck size={36}/><h2>Account profile unavailable</h2><p>Ask the system administrator to check your account provisioning.</p><button onClick={signOut}>Sign out</button></div>
  if (profile.role !== 'super_admin') return <div className="center-screen"><LockKeyhole size={42}/><h2>Administrative access not enabled</h2><p>Your account is authenticated, but it has not been assigned the Super Admin role.</p><p className="muted">Contact the DUAGAA system administrator.</p><button className="secondary" onClick={signOut}>Sign out</button></div>

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">D</div><div><b>DUAGAA</b><span>Alumni Connect</span></div></div>
      <div className="side-label">ADMINISTRATION</div>
      <nav>
        <NavItem icon={<LayoutDashboard/>} label="Overview" active={tab==='overview'} onClick={()=>setTab('overview')}/>
        <NavItem icon={<Users/>} label="User management" active={tab==='users'} onClick={()=>setTab('users')}/>
        <NavItem icon={<KeyRound/>} label="Permissions" active={tab==='permissions'} onClick={()=>setTab('permissions')}/>
        <NavItem icon={<Trash2/>} label="Deletion approvals" active={tab==='deletions'} onClick={()=>setTab('deletions')} count={pending}/>
        <NavItem icon={<History/>} label="Audit history" active={tab==='audit'} onClick={()=>setTab('audit')}/>
      </nav>
      <div className="sidebar-bottom"><div className="admin-chip"><div className="avatar">SA</div><div><b>Super Admin</b><span>{profile.email || session.user.email}</span></div></div><button className="logout" onClick={signOut}><LogOut size={16}/> Sign out</button></div>
    </aside>
    <main className="main">
      <header className="topbar"><div><span className="eyebrow">DIBRUGARH UNIVERSITY APPLIED GEOLOGY ALUMNI ASSOCIATION</span><h1>{({overview:'Administration overview',users:'User management',permissions:'Permission management',deletions:'Deletion approvals',audit:'Audit history'})[tab]}</h1></div><button className="icon-button" onClick={refreshAdminData} title="Refresh"><RefreshCw size={17}/></button></header>
      {notice && <div className="notice" role="status">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
      {tab==='overview' && <Overview users={users} permissions={permissions} pending={pending} logs={logs} setTab={setTab}/>}
      {tab==='users' && <UsersPanel users={users}/>}
      {tab==='permissions' && <PermissionsPanel users={users} permissions={myPermissions} onChange={permissionAction} busy={busy}/>}
      {tab==='deletions' && <DeletionsPanel requests={requests} onReview={reviewRequest} busy={busy}/>}
      {tab==='audit' && <AuditPanel logs={logs}/>}
      <footer>DUAGAA Alumni Connect <span>•</span> Administration module <span>•</span> Release 0.1</footer>
    </main>
  </div>
}

function NavItem({icon,label,active,onClick,count}) { return <button className={`nav-item ${active?'active':''}`} onClick={onClick}>{icon}<span>{label}</span>{count>0&&<em>{count}</em>}</button> }
function Login({email,setEmail,password,setPassword,signIn,notice,busy}) {
  return <div className="login-page"><div className="login-card"><div className="login-logo">D</div><div className="eyebrow">DIBRUGARH UNIVERSITY APPLIED GEOLOGY ALUMNI ASSOCIATION</div><h1>DUAGAA Alumni Connect</h1><p className="muted">Secure administrative access</p><form onSubmit={signIn}><label>Email address</label><input type="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="admin@example.com"/><label>Password</label><input type="password" value={password} onChange={e=>setPassword(e.target.value)} required placeholder="Enter your password"/>{notice&&<div className="error">{notice}</div>}<button className="primary full" disabled={busy}>{busy?'Signing in…':'Sign in securely'}</button></form><div className="secure-note"><LockKeyhole size={14}/> Protected by Supabase authentication</div></div></div>
}
function SetupScreen(){return <div className="center-screen setup"><ShieldCheck size={44}/><h1>DUAGAA Alumni Connect</h1><h2>Connect the Supabase project to continue</h2><p>Add your Supabase project URL and anon/publishable key to the GitHub repository's environment configuration. See <b>README.md</b> for setup instructions.</p><div className="setup-code">VITE_SUPABASE_URL<br/>VITE_SUPABASE_ANON_KEY</div></div>}
function Overview({users,permissions,pending,logs,setTab}) {
  const cards=[['Registered accounts',users.length,Users],['Active permissions',permissions.length,KeyRound],['Pending deletion requests',pending,Trash2],['Recent logged actions',logs.length,History]]
  return <><div className="welcome"><div><span className="eyebrow light">CONTROL CENTRE</span><h2>Welcome to the DUAGAA administration panel</h2><p>Manage access, review sensitive actions and maintain the integrity of association records.</p></div><ShieldCheck size={48}/></div><div className="stats-grid">{cards.map(([label,value,Icon])=><div className="stat-card" key={label}><div className="stat-icon"><Icon size={19}/></div><div className="stat-value">{value}</div><div className="stat-label">{label}</div></div>)}</div><div className="section-heading"><div><h2>Administrative controls</h2><p>Shortcuts to key security workflows</p></div></div><div className="shortcut-grid"><Shortcut icon={<Users/>} title="Manage users" desc="Review registered accounts" onClick={()=>setTab('users')}/><Shortcut icon={<KeyRound/>} title="Manage permissions" desc="Grant or revoke module access" onClick={()=>setTab('permissions')}/><Shortcut icon={<Trash2/>} title="Review deletion requests" desc="Approve or reject record deletions" onClick={()=>setTab('deletions')}/><Shortcut icon={<History/>} title="Audit history" desc="Inspect administrative activity" onClick={()=>setTab('audit')}/></div><div className="policy-banner"><ShieldCheck/><div><b>Security policy active</b><p>Only the Super Admin can grant or revoke permissions. Record deletion requires Super Admin approval.</p></div></div></>
}
function Shortcut({icon,title,desc,onClick}){return <button className="shortcut" onClick={onClick}>{icon}<div><b>{title}</b><span>{desc}</span></div><span className="chevron">›</span></button>}
function UsersPanel({users}){return <Panel title="Registered users" subtitle="Accounts provisioned in the DUAGAA system"><div className="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>System role</th><th>Joined</th></tr></thead><tbody>{users.map(u=><tr key={u.id}><td><b>{u.full_name||'Name not provided'}</b></td><td>{u.email||'—'}</td><td><span className={`role ${u.role==='super_admin'?'admin':''}`}>{(u.role||'alumni').replace('_',' ')}</span></td><td>{u.created_at?new Date(u.created_at).toLocaleDateString():'—'}</td></tr>)}</tbody></table>{users.length===0&&<Empty text="No user accounts found."/ >}</div></Panel>}
function PermissionsPanel({users,permissions,onChange,busy}){
  return <Panel title="Module permissions" subtitle="Only the Super Admin can grant or revoke editing permissions."><div className="callout"><AlertTriangle size={18}/><span>Grant only the minimum access required for each person's responsibilities. The Super Admin role cannot be assigned from this screen.</span></div><div className="permission-list">{users.filter(u=>u.role!=='super_admin').map(user=><div className="permission-user" key={user.id}><div className="permission-user-head"><div className="avatar">{(user.full_name||user.email||'U').slice(0,1).toUpperCase()}</div><div><b>{user.full_name||'Unnamed user'}</b><span>{user.email||user.id}</span></div></div><div className="permission-table"><div className="permission-row header"><span>Module</span>{ACTIONS.map(a=><span key={a}>{a}</span>)}</div>{MODULES.map(m=><div className="permission-row" key={m}><b>{m[0].toUpperCase()+m.slice(1)}</b>{ACTIONS.map(a=>{const active=permissions.some(p=>p.user_id===user.id&&p.module===m&&p.action===a);return <label className="toggle-cell" key={a}><input type="checkbox" checked={active} disabled={busy} onChange={e=>onChange(user.id,m,a,e.target.checked)}/></label>})}</div>)}</div></div>)}{users.filter(u=>u.role!=='super_admin').length===0&&<Empty text="No non-admin accounts are available yet."/>}</div></Panel>
}
function DeletionsPanel({requests,onReview,busy}){return <Panel title="Deletion approval queue" subtitle="No record is deleted until the Super Admin approves the request."><div className="table-wrap"><table><thead><tr><th>Record</th><th>Requested by</th><th>Reason</th><th>Date</th><th>Status</th><th>Decision</th></tr></thead><tbody>{requests.map(r=><tr key={r.id}><td><b>{r.target_table}</b><small>{r.target_record_id}</small></td><td>{r.requested_by}</td><td>{r.reason||'—'}</td><td>{new Date(r.created_at).toLocaleString()}</td><td><span className={`status ${r.status}`}>{r.status}</span></td><td>{r.status==='pending'?<div className="actions"><button className="approve" disabled={busy} onClick={()=>onReview(r.id,true)}><CheckCircle2 size={15}/> Approve</button><button className="reject" disabled={busy} onClick={()=>onReview(r.id,false)}><XCircle size={15}/> Reject</button></div>:'—'}</td></tr>)}</tbody></table>{requests.length===0&&<Empty text="There are no deletion requests."/>}</div></Panel>}
function AuditPanel({logs}){return <Panel title="Audit history" subtitle="Recent system and administrative actions. This log is read-only."><div className="table-wrap"><table><thead><tr><th>Action</th><th>Actor</th><th>Details</th><th>Timestamp</th></tr></thead><tbody>{logs.map(l=><tr key={l.id}><td><b>{l.action}</b></td><td>{l.actor_id||'System'}</td><td>{JSON.stringify(l.details||{})}</td><td>{new Date(l.created_at).toLocaleString()}</td></tr>)}</tbody></table>{logs.length===0&&<Empty text="No audit entries yet."/>}</div></Panel>}
function Panel({title,subtitle,children}){return <section className="panel"><div className="panel-head"><div><h2>{title}</h2><p>{subtitle}</p></div></div>{children}</section>}
function Empty({text}){return <div className="empty"><Clock3 size={22}/>{text}</div>}

export default App
