import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../context/AuthContext';
import { requestError } from '../request-error';
import { Workspace } from '../components/Workspace';
import { AdminOverview } from '../components/AdminOverview';

interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  code: string;
  message: string;
  method?: string;
  endpoint?: string;
  status?: number;
  durationMs?: number;
  requestId?: string;
}

export function AdminLogs() {
  const [level, setLevel] = useState('failures');
  const [reload, setReload] = useState(0);
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const { data } = await api.get<{ entries: LogEntry[] }>('/api/admin/logs', {
          params: { level }, signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setEntries(data.entries);
        setError('');
      } catch (error) {
        if (controller.signal.aborted) return;
        setEntries(null);
        setError(requestError(error, 'Could not load API logs.'));
      }
      if (!controller.signal.aborted) timer = setTimeout(load, 10_000);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [level, reload]);

  const filter = query.trim().toLowerCase();
  const visible = entries?.filter(entry =>
    [entry.requestId, entry.code, entry.method, entry.endpoint, entry.status, entry.message]
      .some(value => String(value ?? '').toLowerCase().includes(filter)),
  );

  return (
    <Workspace section="API logs"><div className="space-y-5">
      <Link className="btn-ghost" to="/">Watch rooms</Link>
      <div>
        <h1 className="text-3xl font-semibold">Server monitor</h1>
        <p className="text-ink-secondary mt-2">Up to 200 recent entries. Updates every 10 seconds.</p>
      </div>
      <AdminOverview reload={reload} />
      <h2 className="text-xl font-semibold">API logs</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="block text-sm">Show</span>
          <select className="input" value={level} onChange={event => {
            setEntries(null);
            setLevel(event.target.value);
          }}>
            <option value="failures">Failures</option>
            <option value="all">All entries</option>
          </select>
        </label>
        <label className="flex-1 min-w-[220px] space-y-1">
          <span className="block text-sm">Search logs</span>
          <input className="input w-full" type="search" value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Request ID, endpoint, or status" />
        </label>
        <button className="btn-ghost" onClick={() => setReload(value => value + 1)}>Refresh</button>
      </div>
      {error && <p role="alert" className="text-red-400">{error}</p>}
      {!entries && !error && <p role="status">Loading logs…</p>}
      {visible?.length === 0 && <p role="status" className="text-ink-secondary">No matching log entries.</p>}
      {visible && visible.length > 0 && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-surface-raised text-ink-secondary">
              <tr>
                <th scope="col" className="p-3">Time</th>
                <th scope="col" className="p-3">API</th>
                <th scope="col" className="p-3">Status</th>
                <th scope="col" className="p-3">Issue</th>
                <th scope="col" className="p-3">Request ID</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((entry, index) => (
                <tr key={entry.requestId ?? `${entry.timestamp}-${index}`} className="border-t border-surface-border align-top">
                  <td className="p-3 whitespace-nowrap"><time dateTime={entry.timestamp}>{new Date(entry.timestamp).toLocaleString()}</time></td>
                  <td className="p-3 font-mono">{entry.endpoint ? `${entry.method} ${entry.endpoint}` : 'API startup'}</td>
                  <td className={`p-3 whitespace-nowrap ${entry.level === 'error' ? 'text-red-400' : entry.level === 'warn' ? 'text-amber-300' : 'text-ink-secondary'}`}>
                    {entry.status ?? entry.level}
                    {entry.durationMs !== undefined && <span className="block text-ink-secondary">{entry.durationMs} ms</span>}
                  </td>
                  <td className="p-3"><span className="font-mono">{entry.code}</span><p className="mt-1 text-ink-secondary">{entry.message}</p></td>
                  <td className="p-3 font-mono break-all">{entry.requestId ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div></Workspace>
  );
}
