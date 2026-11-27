import { FormEvent, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Film, Link2, Lock, Play, Plus, Radio, Trophy, Youtube } from 'lucide-react';
import axios from 'axios';
import type { MediaFormat, RoomState } from '@repo/shared';
import { api } from '../context/AuthContext';
import { requestError } from '../request-error';
import { Workspace } from '../components/Workspace';

interface RoomSummary { id: string; name: string; format: MediaFormat | null; createdAt: string }

const labels: Record<MediaFormat, string> = { youtube: 'YouTube', hls: 'HLS stream', mp4: 'Video', external: 'Provider link' };
const mediaIcons = { youtube: Youtube, hls: Radio, mp4: Film, external: Link2 };

export function Dashboard() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState<RoomSummary[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');

  useEffect(() => {
    // Start loading the room UI while the host is still naming the room.
    void import('./Player').catch(() => {});
    const controller = new AbortController();
    api.get<RoomSummary[]>('/api/streams', { signal: controller.signal })
      .then(({ data }) => setRooms(data))
      .catch(error => { if (!axios.isCancel(error)) setListError(requestError(error, 'Could not load your rooms.')); });
    return () => controller.abort();
  }, []);

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!String(form.get('name') ?? '').trim()) {
      setError('Enter a name for your room.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { data } = await api.post<{ id: string; room: RoomState }>('/api/streams', { name: form.get('name') });
      navigate(`/player/${data.id}`, { state: { createdRoom: data.room } });
    } catch (error) {
      setError(requestError(error, 'Could not create the room.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Workspace>
      <section className="dashboard-hero" aria-labelledby="rooms-title">
        <div className="dashboard-hero-body">
          <div className="hero-topics" aria-label="Supported content">
            <span><Trophy size={14} /> Sports</span><span><Youtube size={15} /> YouTube</span><span><Film size={14} /> Movies</span>
          </div>
          <h1 id="rooms-title">Watch together.</h1>
          <p>Search for something to watch, then bring your friends into a private room.</p>
          <form className="hero-form" onSubmit={createRoom}>
            <label className="sr-only" htmlFor="new-room-name">Room name</label>
            <input id="new-room-name" name="name" placeholder="Name your room" required maxLength={100} />
            <button className="watch-button" disabled={busy}><Plus size={19} /> {busy ? 'Creating…' : 'Create room'}</button>
          </form>
          {error && <p className="workspace-error" role="alert">{error}</p>}
        </div>
      </section>
      <section className="rooms-section" aria-labelledby="my-rooms-title">
        <div className="workspace-section-heading">
          <h2 id="my-rooms-title">Your rooms</h2>
          {rooms && <span>{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span>}
        </div>
        {listError && <p className="workspace-error" role="alert">{listError}</p>}
        {!rooms && !listError && <p role="status" className="workspace-muted">Loading rooms…</p>}
        {rooms?.length === 0 && <div className="room-empty"><Lock size={23} /><h3>No rooms yet</h3><p>Create a room to start a watch-along.</p></div>}
        <div className="room-grid">
          {rooms?.map(room => {
            const Icon = room.format ? mediaIcons[room.format] ?? Play : Lock;
            return <Link className="room-tile" key={room.id} to={`/player/${room.id}`}>
              <div className="room-tile-icon"><Icon size={20} /></div>
              <div className="room-tile-body"><h3>{room.name}</h3><span>{room.format ? labels[room.format] ?? 'Media' : 'Awaiting content'}</span></div>
              <Play size={16} className="room-tile-play" />
            </Link>;
          })}
        </div>
      </section>
    </Workspace>
  );
}
