import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useNavigationType, useParams } from 'react-router-dom';
import type HlsPlayer from 'hls.js';
import axios from 'axios';
import { api } from '../context/AuthContext';
import { requestError } from '../request-error';
import type { MediaFormat, RoomState, RoomMediaState } from '@repo/shared';
import { Clapperboard, Copy, ExternalLink, Link2, Settings2, Users } from 'lucide-react';
import { Workspace } from '../components/Workspace';
import { ContentPicker } from '../components/ContentPicker';
import { YouTubeMedia } from '../components/YouTubeMedia';
import { ChatPanel } from '../components/ChatPanel';

function targetPosition(video: HTMLVideoElement, room: RoomState) {
  if (!video.readyState) return;
  const ranges = video.seekable;
  if (room.live && !ranges.length) return;
  const last = ranges.length - 1;
  return room.live
    ? Math.max(ranges.start(last), Math.min(ranges.end(last), ranges.end(last) - room.position))
    : Math.min(Number.isFinite(video.duration) ? video.duration : room.position, room.position);
}

function RoomPlayer({ id, invite, created }: { id: string; invite: string; created?: RoomState }) {
  const path = `/api/streams/${encodeURIComponent(id)}`;
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const latest = useRef<RoomState | undefined>(created);
  const ready = useRef(false);
  const [room, setRoom] = useState<RoomState | undefined>(created);
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(!created?.host);
  const [mediaReady, setMediaReady] = useState(false);
  const [error, setError] = useState('');
  const [syncError, setSyncError] = useState('');
  const [connectionError, setConnectionError] = useState('');
  const [roomSocketLive, setRoomSocketLive] = useState(false);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [inviteOverride, setInviteOverride] = useState<string>();
  const [choosing, setChoosing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selectionError, setSelectionError] = useState('');
  const [copied, setCopied] = useState(false);
  const saveQueue = useRef(Promise.resolve());
  const pending = useRef(0);
  const deferredPlayback = useRef<RoomMediaState>();
  const applied = useRef<{ paused?: boolean; position?: number }>({});
  const host = room?.host;
  const roomLive = room?.live;
  const sourceUrl = room?.sourceUrl;
  const format = room?.format;
  const relayEnabled = room?.relay;

  const acceptPlayback = useCallback((state: RoomMediaState) => {
    const current = latest.current;
    if (!current || (state.revision ?? 0) < (current.revision ?? 0)) return;
    if (pending.current && current.sourceUrl === state.sourceUrl) {
      if ((state.revision ?? 0) >= (deferredPlayback.current?.revision ?? 0)) deferredPlayback.current = state;
      return;
    }
    latest.current = { ...current, ...state };
    setRoom(latest.current);
  }, []);

  useEffect(() => {
    if (roomSocketLive) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let failures = 0;
    async function poll() {
      try {
        const { data } = await api.get<RoomState>(path, {
          headers: { 'X-Room-Invite': invite },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (latest.current) acceptPlayback(data);
        else {
          latest.current = data;
          setRoom(data);
        }
        setError('');
        setConnectionError('');
        failures = 0;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (axios.isAxiosError(error) && [401, 404, 409].includes(error.response?.status ?? 0)) {
          latest.current = undefined;
          setRoom(undefined);
          setConnectionError('');
          setError(requestError(error, 'Could not open the room.'));
          return;
        }
        setConnectionError(requestError(error, 'Room connection interrupted. Reconnecting…'));
        failures++;
      }
      if (!controller.signal.aborted) {
        const delay = Math.min(25_000, 3500 * 2 ** failures);
        timer = setTimeout(poll, delay * (0.8 + Math.random() * 0.4));
      }
    }
    if (latest.current) timer = setTimeout(poll, 2500 + Math.random() * 1500);
    else void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [path, invite, acceptPlayback, roomSocketLive]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !sourceUrl) return;
    ready.current = false;
    applied.current = {};
    setBlocked(false);
    video.muted = !latest.current?.host;
    setMuted(video.muted);
    setMediaReady(false);
    setMediaError('');
    let hls: HlsPlayer | undefined;
    const controller = new AbortController();
    const fail = () => setMediaError('This video could not be loaded. Ask the host to try another source.');
    video.addEventListener('error', fail);

    async function load() {
      const url = relayEnabled ? (await api.post<{ url: string }>(`${path}/relay`, {}, {
        headers: { 'X-Room-Invite': invite }, signal: controller.signal,
      })).data.url : sourceUrl!;
      if (controller.signal.aborted || !video) return;
      if (format === 'mp4' || video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = url;
        return;
      }
      const { default: Hls } = await import('hls.js');
      if (controller.signal.aborted) return;
      if (!Hls.isSupported()) {
        setMediaError('This browser does not support HLS playback.');
        return;
      }
      hls = new Hls({ autoStartLoad: true });
      hls.on(Hls.Events.ERROR, (_event, data) => { if (data.fatal) fail(); });
      hls.loadSource(url);
      hls.attachMedia(video);
    }
    void load().catch(error => {
      if (!controller.signal.aborted) setMediaError(requestError(error, 'Could not start playback.'));
    });

    return () => {
      controller.abort();
      video.removeEventListener('error', fail);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
    };
  }, [sourceUrl, format, relayEnabled, path, invite]);

  const pushPlayback = useCallback((paused: boolean, position: number) => {
    if (!sourceUrl) return;
    pending.current++;
    saveQueue.current = saveQueue.current.then(async () => {
      let state: RoomMediaState | undefined;
      try {
        if (latest.current?.sourceUrl !== sourceUrl) return;
        state = (await api.put<RoomMediaState>(`${path}/playback?state=1`, { paused, position, sourceUrl }, {
          headers: { 'X-Room-Invite': invite },
        })).data;
        setSyncError('');
      } catch (error) {
        if (latest.current?.sourceUrl === sourceUrl) {
          setSyncError(requestError(error, 'Playback update failed.'));
        }
      } finally {
        pending.current--;
        if (state) acceptPlayback(state);
        if (!pending.current && deferredPlayback.current) {
          const deferred = deferredPlayback.current;
          deferredPlayback.current = undefined;
          if (!state || (deferred.revision ?? 0) > (state.revision ?? 0)) acceptPlayback(deferred);
        }
      }
    });
  }, [path, sourceUrl, invite, acceptPlayback]);

  async function selectContent(url: string, format: MediaFormat, live = false, manual = false) {
    setSelecting(true);
    setSelectionError('');
    try {
      if (latest.current?.sourceUrl === url && latest.current.format === format && latest.current.live === live) {
        setChoosing(false);
        return;
      }
      const { data } = await api.put<RoomMediaState>(
        `${path}/media?state=1`, { sourceUrl: url, format, live, manual },
      );
      acceptPlayback(data);
      setChoosing(false);
    } catch (error) {
      setSelectionError(requestError(error, 'Could not add the source to this room.'));
    } finally {
      setSelecting(false);
    }
  }

  const syncNative = useCallback(() => {
    const video = videoRef.current;
    const state = latest.current;
    if (!video || !state || pending.current) return;
    const target = targetPosition(video, state);
    if (target === undefined) return;
    if (!ready.current) {
      ready.current = true;
      setMediaReady(true);
    }
    const tolerance = state.live && !state.paused ? 3 : state.paused ? 0.2 : 0.7;
    if (Math.abs(video.currentTime - target) > tolerance) {
      applied.current.position = target;
      video.currentTime = target;
    }
    if (state.paused) setBlocked(false);
    if (state.paused === video.paused) return;
    applied.current.paused = state.paused;
    if (state.paused) video.pause();
    else void video.play().then(() => setBlocked(false)).catch(() => {
      if (applied.current.paused === false) applied.current.paused = undefined;
      if (!latest.current?.paused && video.paused) setBlocked(true);
    });
  }, []);

  useEffect(syncNative, [room, syncNative]);

  function initialize() {
    if (!ready.current) syncNative();
  }

  function publish(event: 'state' | 'seek') {
    const video = videoRef.current;
    if (!ready.current || !video?.readyState) return;
    if (event === 'state' && !video.paused) setBlocked(false);
    if (event === 'state' && applied.current.paused !== undefined) {
      const expected = applied.current.paused;
      applied.current.paused = undefined;
      if (expected === video.paused) return;
    }
    if (event === 'seek' && applied.current.position !== undefined) {
      const expected = applied.current.position;
      applied.current.position = undefined;
      if (Math.abs(expected - video.currentTime) < 0.4) return;
    }
    const ranges = video.seekable;
    if (roomLive && !ranges.length) return;
    const position = roomLive ? Math.max(0.1, ranges.end(ranges.length - 1) - video.currentTime) : video.currentTime;
    const paused = video.paused;
    pushPlayback(paused, position);
  }

  async function updateRoom(action: 'invite' | 'delete') {
    if (action === 'delete' && !window.confirm('Delete this room for everyone?')) return;
    setBusy(true);
    setActionError('');
    try {
      if (action === 'delete') {
        await api.delete(path);
        navigate('/');
        return;
      }
      const { data } = await api.post(`${path}/invite`);
      setInviteOverride(data.invite);
      setCopied(false);
    } catch (error) {
      setActionError(requestError(error, 'Could not update the room. Try again.'));
    } finally {
      setBusy(false);
    }
  }

  const share = inviteOverride || room?.invite;
  const link = share ? `${location.origin}${location.pathname}#${share}` : '';
  const native = format === 'hls' || format === 'mp4';
  const picking = !!host && (!sourceUrl || choosing);

  return (
    <Workspace section="Room">
      <Link className="subtle-button room-back" to="/">All rooms</Link>
      {error && <p role="alert" className="workspace-error">{error}</p>}
      {syncError && <p role="status" className="workspace-error">{syncError}</p>}
      {connectionError && <p role="status" className="workspace-error">{connectionError}</p>}
      {!room && !error && !connectionError && <p role="status">Opening room…</p>}
      {room && <>
        <div className="room-heading">
          <div><h1>{room.name}</h1><p>{host ? 'You’re hosting this private room.' : 'You’ve joined a private watch room.'}</p></div>
          {host && sourceUrl && <button className="subtle-button" onClick={() => { setChoosing(!choosing); setSelectionError(''); }}>
            <Settings2 size={17} /> {choosing ? 'Back to playback' : 'Change content'}</button>}
        </div>
        <div className="room-columns"><div className="room-primary">
        {picking && <>
          <ContentPicker select={selectContent} selecting={selecting} />
          {selectionError && <p role="alert" className="workspace-error">{selectionError}</p>}
        </>}
        {!host && !sourceUrl && <div className="room-empty"><Clapperboard size={25} /><h2>Waiting for the host</h2><p>Content will appear here once the host adds it.</p></div>}
        {format === 'youtube' && sourceUrl && <div className="room-screen" hidden={picking}><YouTubeMedia key={sourceUrl} url={sourceUrl} host={room.host}
          paused={room.paused} position={room.position} publish={pushPlayback} /></div>}
        {!picking && format === 'external' && sourceUrl && <div className="external-media">
          <div className="category-icon"><ExternalLink size={24} /></div>
          <h2>Watch on the provider’s site</h2>
          <p>Everyone in this room can open the same link. Playback and access are managed by the provider.</p>
          <a className="watch-button" href={sourceUrl} target="_blank" rel="noreferrer">
            <ExternalLink size={17} /> Open {new URL(sourceUrl).hostname.replace(/^www\./, '')}
          </a>
        </div>}
        {native && <div hidden={picking} className="room-media room-screen">
          <video ref={videoRef} className="video-frame" playsInline preload="auto"
            aria-label={room.name} controls={mediaReady}
            onLoadedMetadata={initialize} onCanPlay={initialize} onProgress={initialize}
            onPlay={() => publish('state')} onPause={() => publish('state')} onSeeked={() => publish('seek')} />
          {mediaError && <p role="alert" className="workspace-error">{mediaError}</p>}
          <div className="room-media-actions">
            {blocked && <button className="watch-button" onClick={syncNative}>Enable playback</button>}
            {!host && <button className="subtle-button" onClick={() => {
              const video = videoRef.current;
              if (video) { video.muted = !video.muted; setMuted(video.muted); }
            }}>{muted ? 'Unmute' : 'Mute'}</button>}
          </div>
        </div>}
        {host && <section className="invite-panel">
          <div className="invite-heading"><div className="category-icon"><Users size={19} /></div><div>
            <h2>Invite friends</h2><p>Only signed-in guests with this link can join.</p></div>
          </div>
          {link && <label className="sr-only" htmlFor="room-invite">Private invite link</label>}
          {link && <div className="invite-input">
            <input id="room-invite" className="workspace-input" readOnly value={link} onFocus={event => event.target.select()} />
            <button className="subtle-button" onClick={() => {
              if (!navigator.clipboard) { setActionError('Select and copy the link manually.'); return; }
              navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setActionError('Select and copy the link manually.'));
            }}><Copy size={16} /> {copied ? 'Copied' : 'Copy'}</button>
          </div>}
          {actionError && <p role="alert" className="workspace-error">{actionError}</p>}
          <div className="room-media-actions">
            <button className="subtle-button" disabled={busy} onClick={() => updateRoom('invite')}><Link2 size={16} /> {link ? 'Replace invite link' : 'Create invite link'}</button>
            <button className="subtle-button destructive" disabled={busy} onClick={() => updateRoom('delete')}>Delete room</button>
          </div>
        </section>}
        </div><ChatPanel roomId={id} invite={invite} onPlayback={acceptPlayback} onLive={setRoomSocketLive} /></div>
      </>}
    </Workspace>
  );
}

export function Player() {
  const { id } = useParams();
  const { hash, state } = useLocation();
  const invite = hash.slice(1);
  const created = useNavigationType() === 'PUSH' && !invite ? state?.createdRoom as RoomState | undefined : undefined;
  return <RoomPlayer key={`${id}:${invite}`} id={id!} invite={invite} created={created} />;
}
