import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { ROLE_NAMES, setMaterials } from '../../shared/plant.js';
import { get, post, whenSignedOut } from './api.js';
import { setSender, tellBack, useConnection, whenBack } from './connection.js';
import { clockTime } from './format.js';
import { forgetKept } from './kept.jsx';
import { SessionContext, canOpen, homePage, isManager, hasAllPurchases } from './session.js';
import { PageFault, Toasts, toast } from './ui.jsx';
import Login from './pages/Login.jsx';
import { PAGES } from './pages/index.js';

const MENU = [
  ['overview', '◫', 'Overview Dashboard'],
  ['production', '⚙', 'New Production Batch'],
  ['purchases', '⬇', 'Purchases'],
  ['qc', '✓', 'QC Dashboard'],
  ['sales', '₹', 'Sales'],
  ['report', '▤', 'Daily Report'],
  ['setup', '⛭', 'Plant Setup']
];

export default function App() {
  const [me, setMe] = useState(null); // { user, demo }
  const [fault, setFault] = useState(null);
  const [ended, setEnded] = useState(false); // the sign-in ran out: the page stays, with the sign-in over it
  const signOut = useCallback(() => setMe((m) => m && { ...m, user: null }), []);
  const signIn = async (user) => {
    setMaterials((await get('/me')).materials);
    setSender(user.email);
    setMe((m) => ({ ...m, user })); // someone else gets a fresh page: Shell has their email as its key
    setEnded(false);
    tellBack();
  };

  useEffect(() => {
    whenSignedOut(() => setEnded(true));
    const load = () => get('/me').then((answer) => { setSender(answer.user?.email); if (answer.materials) setMaterials(answer.materials); setMe(answer); }, setFault);
    load();
    return whenBack(() => { if (!loaded.current) load(); });
  }, []);
  const loaded = useRef(false);
  useEffect(() => { loaded.current = Boolean(me); }, [me]);

  if (!me) {
    return (
      <div className="loading-overlay">
        <div className="loading-card">
          {fault ? <><h3>The ERP cannot be opened</h3><p>{fault.message}</p><button type="button" className="btn btn-outline" onClick={() => window.location.reload()}>Try again</button></>
            : <><div className="spinner" /><p>Opening the plant ERP…</p></>}
        </div>
      </div>
    );
  }
  return (
    <>
      {me.user ? <div className="behind-login" inert={ended}><Shell key={me.user.email} user={me.user} demo={me.demo} onSignOut={signOut} /></div> : <Login demo={me.demo} onSignIn={signIn} />}
      {me.user && ended && <div className="login-over"><Login demo={me.demo} onSignIn={signIn} ended={me.user} /></div>}
      <Toasts />
      <ConnectionBar />
    </>
  );
}

function ConnectionBar() {
  const state = useConnection();
  if (state === 'ok') return null;
  return (
    <div className={`connection-bar ${state}`} role="alert">
      {state === 'down' ? 'No connection to the server. Keep this page open: what you typed is still here. Trying again…' : 'Still saving. The connection is slow, please wait.'}
    </div>
  );
}

/** For the Manager and the Owner, on a server with real data. */
function BackupNote() {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    const load = () => get('/backups').then(setStatus, () => {});
    load();
    const timer = setInterval(load, 3600000);
    return () => clearInterval(timer);
  }, []);
  if (!status?.on) return null;
  const when = status.at ? `${new Date(status.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' })}, ${clockTime(new Date(status.at)).slice(0, 5)}` : 'none yet';
  return <div className={status.late ? 'form-error' : 'page-subtitle'} id="backup-note" role={status.late ? 'alert' : undefined}>Last backup: {when}{status.late && '. Backups are not working: tell the person who looks after this ERP.'}</div>;
}

function Shell({ user, demo, onSignOut }) {
  const navigate = useNavigate();
  const { pathname, key } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [waiting, setWaiting] = useState(0); // receipts and batches waiting for QC
  const [resets, setResets] = useState(0);
  const page = pathname.split('/')[1];

  const refreshCounts = useCallback(() => { get('/qc/counts').then((c) => setWaiting(c.total), () => {}); }, []);
  useEffect(() => { setMenuOpen(false); refreshCounts(); }, [key, refreshCounts]);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) refreshCounts(); }, 60000);
    return () => clearInterval(timer);
  }, [refreshCounts]);

  // What the screens remember starts empty for every login and after a reset, so nothing leaks to the next user.
  // The same person signing in again keeps it.
  const memory = useMemo(() => ({}), [user.email, resets]);
  const session = useMemo(() => ({ user, memory, refreshCounts, resets }), [user, memory, refreshCounts, resets]);

  const leave = async () => {
    try { await post('/logout'); } catch (err) { toast(`You are still signed in. ${err.message}`, 'error'); return; }
    forgetKept();
    navigate('/');
    onSignOut();
  };
  const resetDemo = async () => {
    if (!window.confirm('Reset the demo? This discards the changes everyone has made and rebuilds the sample plant history up to today.')) return;
    try {
      await post('/demo/reset');
      forgetKept();
      setResets((n) => n + 1);
      navigate(homePage(user));
      toast('Demo data rebuilt: plant history now runs up to today', 'success');
    } catch (err) {
      toast(`Database reset failed: ${err.message}`, 'error');
    }
  };

  return (
    <SessionContext value={session}>
      <div className="erp-shell">
        <header className="topbar">
          <div className="topbar-left">
            <button type="button" className="icon-btn mobile-only" aria-label="Toggle Menu" onClick={() => setMenuOpen((open) => !open)}>☰</button>
            <div className="topbar-brand">
              <span className="brand-mark sm">PC</span>
              <div>
                <span className="brand-name">PetroChem Plant ERP</span>
                <span className="brand-sub">Plant 1 · Shift A (6am–2pm)</span>
              </div>
            </div>
          </div>
          <div className="topbar-right">
            <div className="user-pill">
              <span className="dot-online" />
              <span>{user.name}</span>
              <span className="role-tag">{ROLE_NAMES[user.role]}</span>
            </div>
            {demo && isManager(user) && <button type="button" className="btn btn-outline btn-sm" id="reset-db-btn" title="Restore the sample data" onClick={resetDemo}>Reset Demo DB</button>}
            <button type="button" className="btn btn-outline btn-sm" id="logout-btn" onClick={leave}>Log out</button>
          </div>
        </header>

        <div className="erp-body">
          <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
            <div className="sidebar-company">PetroChem Specialities<br />&amp; Bitumens Pvt. Ltd.</div>
            <nav className="sidebar-nav">
              {MENU.filter(([id]) => canOpen(user, id)).map(([id, icon, label]) => (
                <button key={id} type="button" data-page={id} className={`nav-item ${id === page ? 'active' : ''}`} aria-current={id === page ? 'page' : undefined} onClick={() => navigate(`/${id}`)}>
                  <span className="nav-icon">{icon}</span>
                  <span>{id === 'purchases' && !hasAllPurchases(user) ? 'Goods Receipts' : label}</span>
                  {id === 'qc' && waiting > 0 && <span className="nav-count" title="Waiting for QC">{waiting}</span>}
                </button>
              ))}
            </nav>
            <div className="sidebar-footer"><div className="db-badge"><span className="dot-online" /> Plant database{demo ? ' (demo data)' : ''}</div>{!demo && isManager(user) && <BackupNote />}</div>
          </aside>

          <main id="main-content" className="main-content" data-path={pathname} key={resets}>
            <PageFault path={pathname}>
              <Suspense fallback={<p className="page-subtitle" role="status">Loading…</p>}>
                <Routes>
                  {Object.entries(PAGES).filter(([id]) => canOpen(user, id)).map(([id, Page]) => <Route key={id} path={`/${id}/*`} element={<Page />} />)}
                  {/* Any other address, or a page this role may not open */}
                  <Route path="*" element={<Navigate to={homePage(user)} replace />} />
                </Routes>
              </Suspense>
            </PageFault>
          </main>
        </div>
      </div>
    </SessionContext>
  );
}
