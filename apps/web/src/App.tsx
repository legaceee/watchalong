import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AuthPage } from './pages/AuthPage';
import { Dashboard } from './pages/Dashboard';
import { AdminLogs } from './pages/AdminLogs';

const Player = lazy(() => import('./pages/Player').then(module => ({ default: module.Player })));

function Protected({ children, admin = false }: { children: React.ReactNode; admin?: boolean }) {
  const { user, loading } = useAuth();
  const { pathname, hash } = useLocation();
  if (loading) return <p className="p-8" role="status">Restoring your session…</p>;
  if (!user) return <Navigate to="/login" state={{ from: pathname + hash }} replace />;
  return admin && !user.isAdmin ? <Navigate to="/" replace /> : <>{children}</>;
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<AuthPage key="login" />} />
          <Route path="/register" element={<AuthPage key="register" signup />} />
          <Route path="/" element={<Protected><Dashboard /></Protected>} />
          <Route path="/player/:id" element={<Protected><Suspense fallback={<p className="p-8" role="status">Opening room…</p>}><Player /></Suspense></Protected>} />
          <Route path="/admin/logs" element={<Protected admin><AdminLogs /></Protected>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
