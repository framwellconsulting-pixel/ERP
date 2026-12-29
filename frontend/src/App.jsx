import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router';
import { ROLE_NAMES } from '../../shared/plant.js';
import { get, post, whenSignedOut } from './api.js';
import { SessionContext, canOpen, homePage, isManager, seesPurchasePrices } from './session.js';
import { PageFault, Toasts, toast } from './ui.jsx';
import Login from './pages/Login.jsx';
import { PAGES } from './pages/index.js';

const MENU = [
  ['overview', '◫', 'Overview Dashboard'],
  ['production', '⚙', 'New Production Batch'],
  ['purchases', '⬇', 'Purchases'],
  ['qc', '✓', 'QC Dashboard'],
  ['sales', '₹', 'Sales'],
  ['report', '▤', 'Daily Report']
];

export default function App() {
  const [me, setMe] = useState(null); // { user, demo }
  const [fault, setFault] = useState(null);
  const signOut = useCallback(() => setMe((m) => m && { ...m, user: null }), []);

  useEffect(() => {
    whenSignedOut(signOut);
    get('/me').then(setMe, setFault);
  }, [signOut]);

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
      {me.user ? <Shell key={me.user.email} user={me.user} demo={me.demo} onSignOut={signOut} /> : <Login demo={me.demo} onSignIn={(user) => setMe((m) => ({ ...m, user }))} />}
      <Toasts />
    </>
  );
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
  const session = useMemo(() => ({ user, memory: {}, refreshCounts, resets }), [user, refreshCounts, resets]);

  const leave = async () => {
    await post('/logout').catch(() => {});
    navigate('/');
    onSignOut();
  };
  const resetDemo = async () => {
    if (!window.confirm('Reset the demo? This discards the changes everyone has made and rebuilds the sample plant history up to today.')) return;
    try {
      await post('/demo/reset');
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
                  <span>{id === 'purchases' && !seesPurchasePrices(user) ? 'Goods Receipts' : label}</span>
                  {id === 'qc' && waiting > 0 && <span className="nav-count" title="Waiting for QC">{waiting}</span>}
                </button>
              ))}
            </nav>
            <div className="sidebar-footer"><div className="db-badge"><span className="dot-online" /> Plant database{demo ? ' (demo data)' : ''}</div></div>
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
