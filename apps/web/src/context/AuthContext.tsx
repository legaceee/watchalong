import React, { createContext, useContext, useState, useEffect } from 'react';
import axios from 'axios';

interface User { id: string; email: string; isAdmin: boolean }
interface Session { user: User; accessToken: string }

export const api = axios.create({ timeout: 15_000 });
const sessionApi = axios.create({ timeout: 20_000 });
let session: Session | null = null;
let pending: Promise<Session> | null = null;
let queue: Promise<unknown> = Promise.resolve();
const listeners = new Set<(value: Session | null) => void>();

function setSession(value: Session | null) {
  session = value;
  listeners.forEach(listener => listener(value));
}

function acceptSession(data: Session) {
  if (typeof data?.user?.id !== 'string' || typeof data.accessToken !== 'string') {
    throw new Error('Invalid session response');
  }
  setSession(data);
  return data;
}

function serialize<T>(action: () => Promise<T>) {
  const next = queue.then(async () => {
    if (navigator.locks) return await navigator.locks.request('watchalong-session', action);
    return await action();
  });
  queue = next.catch(() => {});
  return next;
}

function refresh() {
  if (!pending) {
    pending = serialize(async () => {
      try {
        const { data } = await sessionApi.post<Session>('/api/auth/refresh');
        return acceptSession(data);
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 401) setSession(null);
        throw error;
      }
    }).finally(() => { pending = null; });
  }
  return pending;
}

export async function refreshAccess() {
  await refresh();
}

api.interceptors.request.use(config => {
  if (session) config.headers.set('Authorization', `Bearer ${session.accessToken}`);
  return config;
});
api.interceptors.response.use(response => response, async error => {
  const request = error.config;
  if (error.response?.status !== 401 || !session || !request || request.didRefresh) throw error;
  const userId = session.user.id;
  request.didRefresh = true;
  if (request.headers.get('Authorization') === `Bearer ${session.accessToken}`) await refresh();
  if (session?.user.id !== userId) throw error;
  return api(request);
});

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

function authenticate(action: 'login' | 'register', email: string, password: string) {
  return serialize(async () => {
    const { data } = await sessionApi.post<Session>(`/api/auth/${action}`, { email, password });
    acceptSession(data);
  });
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [value, setValue] = useState(session);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    listeners.add(setValue);
    localStorage.removeItem('token');
    localStorage.removeItem('refreshToken');
    localStorage.removeItem('user');
    refresh().catch(() => {}).finally(() => { if (active) setLoading(false); });
    return () => { active = false; listeners.delete(setValue); };
  }, []);

  return (
    <AuthContext.Provider value={{
      user: value?.user ?? null,
      token: value?.accessToken ?? null,
      loading,
      login: (email, password) => authenticate('login', email, password),
      register: (email, password) => authenticate('register', email, password),
      logout: () => serialize(async () => {
        await sessionApi.post('/api/auth/logout');
        setSession(null);
      }),
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
