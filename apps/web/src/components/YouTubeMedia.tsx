import { useEffect, useRef, useState } from 'react';
import { ExternalLink, Play, Volume2, VolumeX } from 'lucide-react';

interface EmbeddedPlayer {
  getCurrentTime(): number;
  getPlayerState(): number;
  seekTo(position: number, allowSeekAhead: boolean): void;
  playVideo(): void;
  pauseVideo(): void;
  mute(): void;
  unMute(): void;
  destroy(): void;
}
interface YouTubeApi {
  Player: new (element: HTMLIFrameElement, options: { events: {
    onReady: (event: { target: EmbeddedPlayer }) => void;
    onStateChange: (event: { data: number }) => void;
    onAutoplayBlocked: () => void;
    onError: () => void;
  } }) => EmbeddedPlayer;
}
const browser = window as Window & { YT?: YouTubeApi; onYouTubeIframeAPIReady?: () => void };
let sdk: Promise<YouTubeApi> | undefined;

function loadYouTube() {
  if (browser.YT?.Player) return Promise.resolve(browser.YT);
  if (!sdk) {
    sdk = new Promise<YouTubeApi>((resolve, reject) => {
      const script = document.createElement('script');
      const previous = browser.onYouTubeIframeAPIReady;
      const timeout = window.setTimeout(fail, 12_000);
      function fail() {
        window.clearTimeout(timeout);
        browser.onYouTubeIframeAPIReady = previous;
        script.remove();
        reject(new Error('YouTube player API unavailable'));
      }
      browser.onYouTubeIframeAPIReady = () => {
        window.clearTimeout(timeout);
        browser.onYouTubeIframeAPIReady = previous;
        if (browser.YT?.Player) resolve(browser.YT);
        else fail();
        previous?.();
      };
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = fail;
      document.head.appendChild(script);
    }).catch(error => {
      sdk = undefined;
      throw error;
    });
  }
  return sdk;
}

interface Props {
  url: string;
  host: boolean;
  position: number;
  paused: boolean;
  publish: (paused: boolean, position: number) => void;
}

export function YouTubeMedia({ url, host, position, paused, publish }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const player = useRef<EmbeddedPlayer>();
  const lastSent = useRef<{ paused: boolean; position: number; time: number }>();
  const applyingUntil = useRef(0);
  const autoplayBlocked = useRef(false);
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [muted, setMuted] = useState(!host);
  const [error, setError] = useState('');
  const current = useRef({ position, paused, publish });
  useEffect(() => { current.current = { position, paused, publish }; }, [position, paused, publish]);

  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    const frame = document.createElement('iframe');
    const id = new URL(url).searchParams.get('v');
    const parameters = new URLSearchParams({ enablejsapi: '1', origin: location.origin, playsinline: '1', controls: '1' });
    frame.src = 'https://www.youtube.com/embed/' + encodeURIComponent(id ?? '') + '?' + parameters.toString();
    frame.title = 'YouTube video';
    frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.allowFullscreen = true;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    root.appendChild(frame);

    function sample(force = false) {
      const instance = player.current;
      if (!active || !instance || Date.now() < applyingUntil.current) return;
      const status = instance.getPlayerState();
      if (![0, 1, 2].includes(status)) return;
      if (autoplayBlocked.current && status !== 1) return;
      if (status === 1 && autoplayBlocked.current) {
        autoplayBlocked.current = false;
        setBlocked(false);
      }
      const position = instance.getCurrentTime();
      if (!Number.isFinite(position) || position < 0) return;
      const paused = status !== 1;
      const now = Date.now();
      const last = lastSent.current;
      const expected = last ? last.position + (last.paused ? 0 : (now - last.time) / 1000) : current.current.position;
      const lastPaused = last?.paused ?? current.current.paused;
      if (lastPaused !== paused || Math.abs(expected - position) > (paused ? 0.3 : force ? 0.75 : 1.6)) {
        lastSent.current = { paused, position, time: now };
        current.current.publish(paused, position);
      }
    }

    void loadYouTube().then(api => {
      if (!active) return;
      player.current = new api.Player(frame, { events: {
        onReady: ({ target }) => {
          if (!active) return;
          if (!host) target.mute();
          setReady(true);
          timer = setInterval(() => sample(), 450);
        },
        onStateChange: () => sample(true),
        onAutoplayBlocked: () => {
          if (!active) return;
          autoplayBlocked.current = true;
          setBlocked(true);
        },
        onError: () => { if (active) setError('YouTube could not play this video in the room. Open it on YouTube to check availability.'); },
      } });
    }).catch(() => { if (active) setError('Could not load the YouTube player.'); });
    return () => {
      active = false;
      if (timer) clearInterval(timer);
      player.current?.destroy();
      player.current = undefined;
      lastSent.current = undefined;
      frame.remove();
    };
  }, [url, host]);

  useEffect(() => {
    const instance = player.current;
    if (!instance || !ready) return;
    const status = instance.getPlayerState();
    const seek = Math.abs(instance.getCurrentTime() - position) > (paused ? 0.25 : 1);
    const change = paused ? status === 1 || status === 3 : status !== 1 && status !== 3;
    if (seek || change) {
      applyingUntil.current = Date.now() + 1000;
      lastSent.current = { paused, position, time: Date.now() };
      if (seek) instance.seekTo(position, true);
      if (paused && (seek || change)) instance.pauseVideo();
      if (change && !paused) instance.playVideo();
    }
    if (paused || status === 1) {
      autoplayBlocked.current = false;
      setBlocked(false);
    }
  }, [ready, paused, position]);

  return <div className="room-media">
    <div ref={container} className="video-frame" />
    {error && <p role="alert" className="workspace-error">{error}</p>}
    <div className="room-media-actions">
      {blocked && !paused && <button className="watch-button" onClick={() => player.current?.playVideo()}><Play size={17} /> Enable playback</button>}
      {!host && <button className="subtle-button" onClick={() => {
        if (muted) player.current?.unMute();
        else player.current?.mute();
        setMuted(!muted);
      }}>{muted ? <VolumeX size={17} /> : <Volume2 size={17} />} {muted ? 'Unmute' : 'Mute'}</button>}
      <a className="subtle-button" href={url} target="_blank" rel="noreferrer"><ExternalLink size={16} /> Open on YouTube</a>
    </div>
  </div>;
}
