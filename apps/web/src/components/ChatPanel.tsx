import { ClipboardEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { ImagePlus, MessageCircle, Music2, Send, SmilePlus, X } from 'lucide-react';
import { CHAT_FILE_BYTES, CHAT_FILE_TYPES, CHAT_RETENTION_MS, CHAT_STICKERS, type ChatContent, type ChatMessage, type RoomMediaState } from '@repo/shared';
import { api, refreshAccess, useAuth } from '../context/AuthContext';

type Status = 'connecting' | 'live' | 'offline' | 'closed';
type Action = 'emoji' | 'sticker';
const emoji = ['😀', '😂', '🙌', '🔥', '👏', '😮', '🏆', '💚', '🍿', '🎬', '👀', '🎉'];
const extensionTypes: Record<string, string> = {
  gif: 'image/gif', png: 'image/png', webp: 'image/webp', mp3: 'audio/mpeg',
  m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg',
};

function attachmentType(file: File) {
  return CHAT_FILE_TYPES.some(type => type === file.type) ? file.type : extensionTypes[file.name.split('.').pop()?.toLowerCase() ?? ''];
}

function addMessage(entries: ChatMessage[], incoming: ChatMessage) {
  if (incoming.at <= Date.now() - CHAT_RETENTION_MS || entries.some(entry => entry.id === incoming.id)) return entries;
  const next = [...entries, incoming].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id)).slice(-50);
  let bytes = next.reduce((sum, entry) => sum + ('data' in entry ? entry.data.length : 1024), 0);
  while (bytes > 5 * 1024 * 1024 && next.length > 1) {
    const oldest = next.shift()!;
    bytes -= 'data' in oldest ? oldest.data.length : 1024;
  }
  return next;
}

function encode(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result.split(',')[1]);
      else reject(new Error('Could not read the attachment'));
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function ChatAttachment({ roomId, invite, entry }: { roomId: string; invite: string; entry: ChatMessage }) {
  const [url, setUrl] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const active = useRef<AbortController>();
  useEffect(() => {
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [url]);
  useEffect(() => () => active.current?.abort(), []);
  async function load() {
    const controller = new AbortController();
    active.current = controller;
    setStatus('loading');
    try {
      const { data } = await api.get<Blob>(`/api/streams/${encodeURIComponent(roomId)}/chat/${encodeURIComponent(entry.id)}`, {
        headers: { 'X-Room-Invite': invite }, responseType: 'blob', signal: controller.signal,
      });
      if (!controller.signal.aborted) setUrl(URL.createObjectURL(data));
    } catch {
      if (!controller.signal.aborted) setStatus('error');
    }
  }
  if (url) return entry.kind === 'audio'
    ? <audio aria-label="Shared audio" controls preload="none" src={url} />
    : <img src={url} alt="Chat attachment" loading="lazy" />;
  return <button type="button" className="subtle-button" onClick={() => void load()} disabled={status === 'loading'}>
    {status === 'loading' ? 'Loading…' : status === 'error' ? 'Retry attachment' : entry.kind === 'audio' ? 'Load audio' : 'Show image'}
  </button>;
}

export function ChatPanel({ roomId, invite, onPlayback, onLive }: {
  roomId: string; invite: string; onPlayback: (state: RoomMediaState) => void; onLive: (live: boolean) => void;
}) {
  const { token, user } = useAuth();
  const socket = useRef<WebSocket>();
  const list = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const nearBottom = useRef(true);
  const [status, setStatus] = useState<Status>('connecting');
  const [entries, setEntries] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<File>();
  const [sending, setSending] = useState(false);
  const [picker, setPicker] = useState<Action>();
  const [error, setError] = useState('');
  const [unread, setUnread] = useState(false);

  useEffect(() => {
    if (!token) return;
    const accessToken = token;
    let stopped = false;
    let retries = 0;
    let timeout: ReturnType<typeof setTimeout>;
    let renewal: ReturnType<typeof setTimeout> | undefined;
    function connect() {
      if (stopped) return;
      setStatus('connecting');
      onLive(false);
      const client = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/chat');
      socket.current = client;
      client.onopen = () => {
        if (!stopped) client.send(JSON.stringify({ type: 'join', token: accessToken, roomId, invite }));
      };
      client.onmessage = event => {
        if (stopped || typeof event.data !== 'string') return;
        try {
          const packet = JSON.parse(event.data);
          if (packet.type === 'ready') {
            retries = 0;
            setStatus('live');
            onLive(true);
            setError('');
          } else if (packet.type === 'playback') {
            onPlayback(packet.state);
          } else if (packet.type === 'message') {
            const message = packet.message as ChatMessage;
            setEntries(entries => addMessage(entries, message));
            if (!nearBottom.current && message.userId !== user?.id) setUnread(true);
          } else if (packet.type === 'error') setError(packet.message);
        } catch {
          setError('Could not display a chat update.');
        }
      };
      client.onclose = event => {
        if (stopped) return;
        onLive(false);
        if (event.code === 4403) {
          setEntries([]);
          setStatus('closed');
          return;
        }
        setStatus('offline');
        if (event.code === 4401) {
          void refreshAccess().catch(() => { if (!stopped) setStatus('closed'); });
          return;
        }
        if (event.code === 1013) {
          setError('Chat is busy or already open in several tabs.');
        }
        const delay = Math.min(20_000, 900 * 2 ** retries++);
        timeout = setTimeout(connect, delay * (0.75 + Math.random() * 0.5));
      };
    }
    connect();
    try {
      const payload = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const expiresAt = Number(JSON.parse(atob(payload)).exp) * 1000;
      const delay = expiresAt - Date.now() - (30_000 + Math.random() * 90_000);
      if (delay > 0) renewal = setTimeout(() => { void refreshAccess().catch(() => {}); }, delay);
    } catch { /* Closing at token expiry still triggers the normal refresh path. */ }
    return () => { stopped = true; clearTimeout(timeout); clearTimeout(renewal); socket.current?.close(); socket.current = undefined; };
  }, [roomId, invite, token, user?.id, onPlayback, onLive]);

  useEffect(() => {
    const node = list.current;
    if (node && nearBottom.current) node.scrollTop = node.scrollHeight;
  }, [entries]);

  useEffect(() => {
    if (!entries.length) return;
    const timer = setTimeout(() => {
      const cutoff = Date.now() - CHAT_RETENTION_MS;
      setEntries(entries => entries.filter(entry => entry.at > cutoff));
    }, Math.max(0, entries[0].at + CHAT_RETENTION_MS - Date.now()) + 1);
    return () => clearTimeout(timer);
  }, [entries]);

  function addFile(file: File | undefined) {
    if (!file) return;
    if (file.size > CHAT_FILE_BYTES || !attachmentType(file)) {
      setError('Use a GIF, PNG, WebP, MP3, M4A, WAV, or Ogg file up to 2 MB.');
      return;
    }
    setAttachment(file);
    setError('');
  }

  function paste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const file = event.clipboardData.files[0];
    if (file) {
      event.preventDefault();
      addFile(file);
    }
  }

  function deliver(content: ChatContent) {
    const client = socket.current;
    if (status !== 'live' || client?.readyState !== WebSocket.OPEN) return false;
    if (client.bufferedAmount > CHAT_FILE_BYTES * 2) {
      setError('Your last attachment is still sending.');
      return false;
    }
    client.send(JSON.stringify(content));
    nearBottom.current = true;
    setUnread(false);
    return true;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (status !== 'live' || sending) return;
    setError('');
    setSending(true);
    try {
      if (attachment) {
        const data = await encode(attachment);
        const mime = attachmentType(attachment);
        await api.post(`/api/streams/${encodeURIComponent(roomId)}/chat-attachment`, {
          kind: mime.startsWith('image/') ? 'image' : 'audio', mime, data,
        }, { headers: { 'X-Room-Invite': invite } });
        setAttachment(undefined);
      }
      if (draft.trim() && deliver({ kind: 'text', text: draft.trim() })) setDraft('');
    } catch {
      setError('Could not send the attachment.');
    } finally {
      setSending(false);
    }
  }

  function insertEmoji(value: string) {
    const input = composer.current;
    const start = input?.selectionStart ?? draft.length;
    const end = input?.selectionEnd ?? draft.length;
    const next = draft.slice(0, start) + value + draft.slice(end);
    if (next.length <= 800) setDraft(next);
    setPicker(undefined);
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(start + value.length, start + value.length); });
  }

  const connectionLabel = { live: 'Live', connecting: 'Connecting…', offline: 'Reconnecting…', closed: 'Access ended' };
  return <section className="room-chat" aria-label="Room chat">
    <header className="chat-heading"><h2><MessageCircle size={19} /> Room chat</h2>
      <span role="status" className={status === 'live' ? 'chat-online' : ''}>{connectionLabel[status]}</span>
    </header>
    <div ref={list} className="chat-feed" role="log" aria-label="Chat messages" onScroll={event => {
      const node = event.currentTarget;
      nearBottom.current = node.scrollHeight - node.scrollTop - node.clientHeight < 44;
      if (nearBottom.current) setUnread(false);
    }}>
      {entries.length === 0 && <p className="chat-empty">{status === 'closed' ? 'This chat is unavailable.' : 'Be the first to say hello.'}</p>}
      {entries.map(entry => <div className={entry.userId === user?.id ? 'chat-message chat-mine' : 'chat-message'} key={entry.id}>
        <div className="chat-author"><strong>{entry.userId === user?.id ? 'You' : entry.author}</strong>
          <time dateTime={new Date(entry.at).toISOString()}>{new Date(entry.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        </div>
        {entry.kind === 'text' && <p>{entry.text}</p>}
        {entry.kind === 'sticker' && <div className="chat-sticker" aria-label="Sticker">{entry.sticker}</div>}
        {(entry.kind === 'image' || entry.kind === 'audio') && <ChatAttachment roomId={roomId} invite={invite} entry={entry} />}
      </div>)}
    </div>
    {unread && <button type="button" className="chat-new" onClick={() => {
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
      nearBottom.current = true;
      setUnread(false);
    }}>New messages</button>}
    <form className="chat-compose" onSubmit={submit}>
      {picker && <div className="chat-picker" aria-label={picker === 'sticker' ? 'Stickers' : 'Emoji'}>
        {(picker === 'sticker' ? CHAT_STICKERS : emoji).map(value => <button type="button" key={value} onClick={() => {
          if (picker === 'emoji') insertEmoji(value);
          else if (deliver({ kind: 'sticker', sticker: value })) setPicker(undefined);
        }}>{value}</button>)}
      </div>}
      {attachment && <div className="chat-attachment"><span>{attachment.name}</span><button type="button" aria-label="Remove attachment" onClick={() => setAttachment(undefined)}><X size={16} /></button></div>}
      {error && <p className="workspace-error" role="alert">{error}</p>}
      <div className="chat-compose-row">
        <textarea aria-label="Message" ref={composer} rows={1} value={draft} maxLength={800} placeholder="Write a message" onPaste={paste}
          onChange={event => setDraft(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button className="watch-button" aria-label="Send message" disabled={status !== 'live' || sending || (!draft.trim() && !attachment)}><Send size={17} /></button>
      </div>
      <div className="chat-tools">
        <button type="button" onClick={() => setPicker(picker === 'emoji' ? undefined : 'emoji')} aria-expanded={picker === 'emoji'}><SmilePlus size={17} /> Emoji</button>
        <button type="button" onClick={() => setPicker(picker === 'sticker' ? undefined : 'sticker')} aria-expanded={picker === 'sticker'}>Stickers</button>
        <button type="button" onClick={() => imageInput.current?.click()}><ImagePlus size={17} /> GIF / image</button>
        <button type="button" onClick={() => audioInput.current?.click()}><Music2 size={17} /> Audio</button>
        <input hidden ref={imageInput} type="file" accept="image/gif,image/png,image/webp" onChange={event => { addFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
        <input hidden ref={audioInput} type="file" accept="audio/mpeg,audio/mp4,audio/wav,audio/ogg,.m4a" onChange={event => { addFile(event.currentTarget.files?.[0]); event.currentTarget.value = ''; }} />
      </div>
    </form>
  </section>;
}
