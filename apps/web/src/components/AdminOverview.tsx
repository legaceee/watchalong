import { useEffect, useState } from 'react';
import { Activity, Globe, Radio, ShieldAlert, Users } from 'lucide-react';
import { api } from '../context/AuthContext';
import { requestError } from '../request-error';

interface Overview {
  metrics: {
    live: { socketConnections: number; roomCount: number; pendingJoins: number; rejectedUpgrades: number;
      rejectedRoomJoins: number; chatWrites: number; chatWriteRejected: number; chatWriteErrors: number;
      relayActive: number; relayLimit: number; droppedLogs: number };
    limits: { sockets: number; room: number; pendingJoins: number; chatWrites: number; httpInFlight: number };
    process: { rssMiB: number; eventLoopP95Ms: number };
    lastMinute: { requests: number; serverErrors: number; rateLimited: number; unavailable: number;
      p95BucketMs: number | null; errorCodes: [string, number][] };
  };
  security: {
    production: boolean; httpsOrigin: boolean; trustedLoopbackProxy: boolean; relayConfigured: boolean;
    audit: null | { date: string; counts: Record<string, number>; packages: { name: string; severity: string; url?: string }[] };
  };
}

export function AdminOverview({ reload }: { reload: number }) {
  const [data, setData] = useState<Overview>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const { data } = await api.get<Overview>('/api/admin/overview', { signal: controller.signal });
        if (!controller.signal.aborted) { setData(data); setError(''); }
      } catch (error) {
        if (!controller.signal.aborted) { setData(undefined); setError(requestError(error, 'Could not load server metrics.')); }
      }
      if (!controller.signal.aborted) timer = setTimeout(load, 10_000);
    }
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [reload]);

  if (!data) return <p role={error ? 'alert' : 'status'} className={error ? 'workspace-error' : 'workspace-muted'}>{error || 'Loading server metrics…'}</p>;
  const { live, limits, process, lastMinute } = data.metrics;
  const { audit, production, httpsOrigin, relayConfigured } = data.security;
  const tiles = [
    { icon: Users, label: 'Connected viewers', value: live.socketConnections + ' / ' + limits.sockets, detail: live.roomCount + ' live rooms · ' + limits.room + ' seats per room' },
    { icon: Activity, label: 'API requests over the last minute', value: lastMinute.requests, detail: lastMinute.p95BucketMs ? 'p95 ≤ ' + lastMinute.p95BucketMs + ' ms' : 'No latency bucket to display' },
    { icon: Radio, label: 'Live relay requests', value: live.relayActive + ' / ' + live.relayLimit, detail: live.pendingJoins + ' pending joins · ' + live.chatWrites + ' chat writes' },
    { icon: Globe, label: 'API process memory', value: process.rssMiB + ' MiB', detail: 'Event-loop p95 ' + process.eventLoopP95Ms + ' ms' },
  ];
  const counters = [
    ['API 5xx', lastMinute.serverErrors], ['HTTP 429', lastMinute.rateLimited], ['HTTP 503', lastMinute.unavailable],
    ['Socket admission rejections', live.rejectedUpgrades], ['Room admission rejections', live.rejectedRoomJoins],
    ['Chat writes rejected', live.chatWriteRejected], ['Chat write failures', live.chatWriteErrors], ['Log records dropped', live.droppedLogs],
  ] as const;

  return <section className="space-y-4" aria-label="Server overview">
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {tiles.map(tile => <article className="card p-4" key={tile.label}>
        <p className="flex items-center gap-2 workspace-muted"><tile.icon size={17} />{tile.label}</p>
        <p className="mt-1 text-2xl font-semibold">{tile.value}</p>
        <p className="mt-1 workspace-muted">{tile.detail}</p>
      </article>)}
    </div>
    <div className="grid gap-3 lg:grid-cols-2">
      <section className="card p-4">
        <h2 className="text-lg font-semibold">Errors and overload</h2>
        <p className="workspace-muted mt-1">HTTP counts cover the last minute. Socket and chat counts cover this process’s uptime.</p>
        <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
          {counters.map(([label, value]) => <div key={label}><dt className="workspace-muted">{label}</dt><dd className="font-semibold">{value}</dd></div>)}
        </dl>
        {lastMinute.errorCodes.length > 0 && <ul className="mt-3 space-y-1 font-mono text-sm">
          {lastMinute.errorCodes.map(([code, count]) => <li key={code}>{code} · {count}</li>)}
        </ul>}
      </section>
      <section className="card p-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold"><ShieldAlert size={19} /> Dependency advisories</h2>
        <p className="workspace-muted mt-1">{httpsOrigin ? 'HTTPS origin' : 'HTTP development origin'} · {production ? 'Production mode' : 'Development mode'} · {relayConfigured ? 'Relay configured' : 'Relay disabled'}</p>
        {audit ? <>
          <p className="mt-3 workspace-muted">Snapshot from {new Date(audit.date).toLocaleString()}. Counts reflect the lockfile audit.</p>
          <p className="mt-2 font-semibold">{['critical', 'high', 'moderate', 'low'].map(severity => (audit.counts[severity] ?? 0) + ' ' + severity).join(' · ')}</p>
          <ul className="mt-2 flex flex-wrap gap-3 text-sm">
            {audit.packages.map(item => <li key={item.name}>{item.url
              ? <a className="underline" rel="noreferrer" target="_blank" href={item.url}>{item.name} ({item.severity})</a>
              : <span>{item.name} ({item.severity})</span>}</li>)}
          </ul>
        </> : <p className="mt-3 workspace-muted">Run <code>pnpm audit:snapshot</code> to load package findings.</p>}
      </section>
    </div>
  </section>;
}
