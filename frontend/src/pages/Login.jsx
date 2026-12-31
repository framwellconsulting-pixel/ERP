import { useState } from 'react';
import { ROLE_NAMES } from '../../../shared/plant.js';
import { post, useAction } from '../api.js';

const DEMO = Object.entries(ROLE_NAMES).map(([role, name]) => [role, name, `${role.toLowerCase()}@petrochem.in`]);

/** ended: the user whose sign-in ran out. */
export default function Login({ demo, onSignIn, ended }) {
  const [email, setEmail] = useState(ended?.email || '');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useAction({ onError: (err) => setError(err.message) });

  const submit = (e) => {
    e.preventDefault();
    setError('');
    run(async () => { await onSignIn((await post('/login', { email, password })).user); });
  };

  return (
    <section className="login-screen">
      <div className="login-card">
        <div className="login-brand">
          <div className="brand-mark">PC</div>
          <div>
            <h1>PetroChem Specialities &amp; Bitumens Pvt. Ltd.</h1>
            <p className="subtitle">Bitumen &amp; Emulsion Plant ERP{demo ? ' · Demo' : ''}</p>
          </div>
        </div>

        {ended && <p className="kept-entry" role="status">Your sign-in has ended. Sign in again as {ended.name}: what you typed is still there.</p>}
        <form className="login-form" id="login-form" onSubmit={submit}>
          <div className="form-group">
            <label htmlFor="login-email">Email Address</label>
            <input type="email" id="login-email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@petrochem.in" required />
          </div>
          <div className="form-group">
            <label htmlFor="login-password">Password</label>
            <div className="password-field">
              <input type={visible ? 'text' : 'password'} id="login-password" autoComplete="current-password" autoCapitalize="none" spellCheck={false} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter password" required />
              <button type="button" id="show-password" aria-label={visible ? 'Hide password' : 'Show password'} title={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" />
                  {visible && <path d="M4 4l16 16" />}
                </svg>
              </button>
            </div>
          </div>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>Sign In to Plant ERP</button>
        </form>

        {demo && (
          <div className="demo-accounts">
            <p className="demo-title">Quick-fill Sample Accounts (each role sees its own pages)</p>
            <div className="demo-pills">
              {DEMO.map(([role, name, address]) => (
                <button key={role} type="button" className="btn-chip" data-demo-role={role} onClick={() => { setEmail(address); setPassword('petro123'); }}>
                  {name} <span>({address})</span>
                </button>
              ))}
            </div>
            <p className="demo-note">Sample password for all accounts: <code>petro123</code> · Everyone signed in here shares the same sample data.</p>
          </div>
        )}
      </div>
    </section>
  );
}
