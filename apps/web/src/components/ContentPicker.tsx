import { FormEvent, useEffect, useRef, useState } from 'react';
import { Clapperboard, ExternalLink, Link2, Play, Search, Trophy, Youtube } from 'lucide-react';
import type { ContentCategory, DiscoveryResponse, DiscoveryResult, MediaFormat } from '@repo/shared';
import { api } from '../context/AuthContext';
import { requestError } from '../request-error';

const categories = {
  youtube: { title: 'YouTube', description: 'Videos, channels and live shows', prompt: 'Search videos or creators', example: 'e.g. NASA live', icon: Youtube },
  sports: { title: 'Sports', description: 'Matches, fight cards and replays', prompt: 'Search teams, leagues or events', example: 'e.g. UFC Fight Night', icon: Trophy },
  movies: { title: 'Movies', description: 'Find a film and where to watch it', prompt: 'Search for a movie', example: 'e.g. Interstellar', icon: Clapperboard },
};

export function ContentPicker({ select, selecting }: { select: (url: string, format: MediaFormat, live?: boolean, manual?: boolean) => void; selecting: boolean }) {
  const [category, setCategory] = useState<ContentCategory>();
  const [manual, setManual] = useState(false);
  const [manualFormat, setManualFormat] = useState<MediaFormat>('hls');
  const [data, setData] = useState<DiscoveryResponse>();
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const activeSearch = useRef<AbortController>();
  useEffect(() => () => activeSearch.current?.abort(), []);

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!category) return;
    const q = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (q.length < 2) {
      setError('Enter at least two characters.');
      return;
    }
    activeSearch.current?.abort();
    const controller = new AbortController();
    activeSearch.current = controller;
    setSearching(true);
    setError('');
    setData(undefined);
    try {
      const { data } = await api.get<DiscoveryResponse>('/api/discovery', { params: { category, q }, signal: controller.signal });
      if (!controller.signal.aborted) setData(data);
    } catch (error) {
      if (!controller.signal.aborted) setError(requestError(error, 'Could not search for content.'));
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  function show(category: ContentCategory) {
    activeSearch.current?.abort();
    setCategory(category);
    setManual(false);
    setData(undefined);
    setError('');
    setSearching(false);
  }

  const config = category ? categories[category] : undefined;
  return (
    <section className="content-picker" aria-labelledby="picker-title">
      <div className="workspace-section-heading"><h2 id="picker-title">Choose what to watch</h2></div>
      <div className="category-grid" aria-label="Content sources">
        {(Object.keys(categories) as ContentCategory[]).map(key => {
          const item = categories[key];
          const Icon = item.icon;
          const selected = !manual && category === key;
          return <button key={key} type="button" className={`category-card category-${key}`} aria-pressed={selected}
            onClick={() => { if (!selected) show(key); }}>
            <div className="category-icon"><Icon size={23} /></div><div><strong>{item.title}</strong><span>{item.description}</span></div>
          </button>;
        })}
      </div>
      {config && !manual && <div className="content-panel" key={category}>
        <form className="discovery-form" onSubmit={search}>
          <label htmlFor="discover-query">{config.prompt}</label>
          <div className="discovery-input"><Search size={20} aria-hidden="true" />
            <input id="discover-query" name="q" placeholder={config.example} minLength={2} maxLength={120} required />
            <button className="watch-button" disabled={searching || selecting}>{searching ? 'Searching…' : 'Search'}</button>
          </div>
        </form>
        {searching && <p role="status" className="workspace-muted">Checking {config.title === 'Sports' ? 'sports providers' : config.title}…</p>}
        {error && <p role="alert" className="workspace-error">{error}</p>}
        {data && <>
          {category === 'youtube' && data.limited && <p className="workspace-muted">YouTube search needs a server API key. You can still add a YouTube link below.</p>}
          {category === 'sports' && data.limited && <p className="workspace-muted">Showing matches from supported sports providers.</p>}
          {data.unavailable && <p role="status" className="workspace-muted">Search is temporarily unavailable. Check the provider pages below.</p>}
          {!data.unavailable && !data.results.length && !(category === 'youtube' && data.limited) && <p role="status" className="workspace-muted">No matching results. Try a team, league, event, or exact title.</p>}
          <ResultList entries={data.results} select={select} selecting={selecting} />
          {!!data.providers.length && <>
            <h3 className="provider-heading">Official provider pages</h3>
            <ResultList entries={data.providers} select={select} selecting={selecting} />
          </>}
        </>}
      </div>}
      <button type="button" className="subtle-button manual-toggle" aria-expanded={manual} onClick={() => {
        activeSearch.current?.abort();
        setManual(!manual);
        setCategory(undefined);
        setSearching(false);
      }}><Link2 size={17} /> {manual ? 'Hide link input' : 'Add a link manually'}</button>
      {manual && <form className="content-panel manual-form" onSubmit={event => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        select(String(fields.get('url')), manualFormat, fields.has('live'), true);
      }}>
        <label>Link type<select className="workspace-input" value={manualFormat} onChange={event => setManualFormat(event.target.value as MediaFormat)}>
          <option value="hls">Approved HLS</option><option value="mp4">Approved MP4</option><option value="youtube">YouTube</option>
        </select></label>
        <label>Media URL<input className="workspace-input" name="url" type="url" placeholder="https://…" required maxLength={2048} /></label>
        {manualFormat === 'hls' && <label className="manual-check"><input type="checkbox" name="live" /> Live broadcast</label>}
        <button className="watch-button" disabled={selecting}>{selecting ? 'Adding…' : 'Add to room'}</button>
      </form>}
    </section>
  );
}

function ResultList({ entries, select, selecting }: {
  entries: DiscoveryResult[]; select: (url: string, format: MediaFormat, live?: boolean) => void; selecting: boolean;
}) {
  return <div className="result-list">{entries.map(item => <article className="discovery-result" key={item.url}>
    {item.image ? <img src={item.image} alt="" loading="lazy" /> :
      <div className="result-icon"><Play size={19} /></div>}
    <div className="result-copy">
      <span>{item.provider} · {item.format === 'external' ? 'Provider page' : 'In-room playback'}</span>
      <h3>{item.title}</h3>
      {item.description && <p>{item.description}</p>}
    </div>
    <div className="result-actions">
      <a className="subtle-button" href={item.url} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open</a>
      <button type="button" disabled={selecting} className="watch-button compact" onClick={() => select(item.url, item.format)}>
        {item.format === 'external' ? 'Share in room' : 'Play in room'}
      </button>
    </div>
  </article>)}</div>;
}
