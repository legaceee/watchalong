import { ReactNode, useState } from 'react';
import { Activity, LayoutGrid, LogOut, Play, Radio } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function Workspace({ section = 'Watch rooms', children }: { section?: string; children: ReactNode }) {
  const { user, logout } = useAuth();
  const [error, setError] = useState('');
  return (
    <div className="workspace">
      <aside className="workspace-sidebar">
        <NavLink to="/" className="wordmark"><span><Play size={17} fill="currentColor" /></span>Watchalong</NavLink>
        <nav className="workspace-nav" aria-label="Workspace">
          <NavLink to="/" className={({ isActive }) => isActive || section === 'Room' ? 'selected' : ''}>
            <LayoutGrid size={18} /><span>Watch rooms</span>
          </NavLink>
          {user?.isAdmin && <NavLink to="/admin/logs"><Activity size={18} /><span>API logs</span></NavLink>}
        </nav>
        <div className="workspace-account">
          <div className="account-avatar" aria-hidden="true">{user?.email.charAt(0).toUpperCase()}</div>
          <div className="account-identity"><strong>My account</strong><span title={user?.email}>{user?.email}</span></div>
          <button type="button" className="icon-action" aria-label="Sign out" title="Sign out"
            onClick={() => logout().catch(() => setError('Could not sign out. Try again.'))}><LogOut size={18} /></button>
          {error && <p className="workspace-error" role="alert">{error}</p>}
        </div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-top">
          <div className="workspace-top-label"><Radio size={17} /> <span>{section}</span></div>
        </header>
        <main className="workspace-content">{children}</main>
      </div>
    </div>
  );
}
