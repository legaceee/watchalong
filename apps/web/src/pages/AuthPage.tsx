import { FormEvent, useState } from 'react';
import { Eye, EyeOff, Play } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { requestError } from '../request-error';

function Brand() {
  return <Link to="/" className="wordmark"><span><Play size={17} fill="currentColor" /></span>Watchalong</Link>;
}

export function AuthPage({ signup = false }: { signup?: boolean }) {
  const { login, register } = useAuth();
  const { state } = useLocation();
  const navigate = useNavigate();
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get('email')).trim();
    const password = String(form.get('password'));
    setBusy(true);
    setError('');
    try {
      await (signup ? register : login)(email, password);
      const from = state?.from;
      navigate(typeof from === 'string' && (from.startsWith('/player/') || from === '/admin/logs') ? from : '/', { replace: true });
    } catch (error) {
      setError(requestError(error, signup ? 'Could not create your account.' : 'Could not sign in.'));
    } finally {
      setBusy(false);
    }
  }

  return <div className="auth-shell">
    <aside className="auth-photo">
      <Brand />
      <div><h1>Watch together.</h1><p>Private rooms for the things you want to watch with friends.</p></div>
    </aside>
    <main className="auth-side">
      <div className="auth-card">
        <Brand />
        <h1>{signup ? 'Create an account' : 'Welcome back'}</h1>
        <p className="workspace-muted">{signup ? 'Already have an account? ' : 'New to Watchalong? '}
          <Link to={signup ? '/login' : '/register'} state={state}>{signup ? 'Sign in' : 'Create an account'}</Link>
        </p>
        <form onSubmit={submit}>
          <label>Email address<input name="email" autoComplete="email" type="email" className="workspace-input" required maxLength={254} /></label>
          <div className="discovery-form">
            <label htmlFor="auth-password">Password</label>
            <div className="auth-password">
              <input id="auth-password" name="password" type={visible ? 'text' : 'password'} className="workspace-input"
                autoComplete={signup ? 'new-password' : 'current-password'} minLength={signup ? 12 : undefined}
                aria-describedby={signup ? 'password-length' : undefined} required />
              <button type="button" className="icon-action" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={19} /> : <Eye size={19} />}
              </button>
            </div>
            {signup && <p id="password-length" className="workspace-muted">Use at least 12 characters.</p>}
          </div>
          {error && <p role="alert" className="workspace-error">{error}</p>}
          <button className="watch-button" disabled={busy}>
            {signup ? busy ? 'Creating account…' : 'Create account' : busy ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </main>
  </div>;
}
