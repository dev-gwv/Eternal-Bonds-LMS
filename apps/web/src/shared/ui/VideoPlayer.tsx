import { useCallback, useEffect, useRef, useState } from 'react';
import type HlsType from 'hls.js';
import { clock } from '../api.ts';

/**
 * The player for HLS streams and plain MP4 files.
 *
 * Safari and iOS play HLS natively; everywhere else hls.js attaches to the
 * same <video>. Either way this component owns playback only — it reports
 * position upward and never decides what the member is allowed to watch.
 *
 * **Qualities.** The transcoder makes up to three renditions of every upload
 * (360p, 720p, 1080p, never above the source). hls.js picks between them by
 * bandwidth on its own ("Auto"); the settings menu shows which one is playing
 * and lets a member pin one — 360p on a metered connection, 1080p for a screen
 * share with small text. The choice, the speed and the volume are remembered
 * on this device. Safari's native HLS has no API for choosing a rendition, so
 * there the menu offers speed only and the browser chooses the quality.
 *
 * **hls.js is imported dynamically.** Statically imported it was 450KB of the
 * Lesson route's 615KB chunk — the largest thing in the application, loaded
 * before the page could render, on every lesson. Safari and iOS never need it,
 * and everybody else needs it a fraction of a second after the page paints.
 *
 * Keyboard (when the player has focus): Space/K play-pause, ←/J back 10s,
 * →/L forward 10s, ↑/↓ volume, M mute, F full screen.
 */
export type PlayerHandle = {
  /** Called at most every `reportEverySeconds`, and on pause/seek/unmount. */
  onProgress: (positionSeconds: number, watchedSeconds: number) => void;
  onEnded: () => void;
};

export const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2] as const;
const SKIP = 10;
const HIDE_AFTER_MS = 2500;

/** A rendition hls.js can switch to. `label` is the short side: a portrait 720×1280 is still "720p". */
type Quality = { index: number; label: string; short: number; kbps: number };

const PREFS_KEY = 'eb.player';
type Prefs = { quality?: number | 'auto'; speed?: number; volume?: number; muted?: boolean };
export function readPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Prefs;
  } catch {
    return {};
  }
}
export function writePrefs(patch: Prefs) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readPrefs(), ...patch }));
  } catch {
    /* private mode or storage blocked: preferences just are not remembered */
  }
}

type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
type FsVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };
type FsDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> };

export function VideoPlayer({
  src,
  kind = 'hls',
  startAt,
  title,
  onProgress,
  onEnded,
  onDurationKnown,
  reportEverySeconds = 15,
}: {
  src: string | null;
  /**
   * `mp4` is a plain file — a video kept in the club Drive, or in storage —
   * and goes straight into the <video> element. Handing one to hls.js fails:
   * it expects a playlist and reports a fatal error on the first byte.
   */
  kind?: 'hls' | 'mp4';
  startAt: number;
  title: string;
  reportEverySeconds?: number;
  /** The real length, once the file says — so a lesson listed as 0 min corrects itself. */
  onDurationKnown?: (seconds: number) => void;
} & PlayerHandle) {
  const boxRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const prefs = useRef(readPrefs());

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [position, setPosition] = useState(startAt);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [speed, setSpeed] = useState<number>(prefs.current.speed ?? 1);
  const [volume, setVolume] = useState<number>(prefs.current.volume ?? 1);
  const [muted, setMuted] = useState<boolean>(prefs.current.muted ?? false);
  const [qualities, setQualities] = useState<Quality[]>([]);
  /** -1 is Auto. */
  const [chosen, setChosen] = useState<number>(-1);
  const [playingLevel, setPlayingLevel] = useState<number>(-1);
  const [menu, setMenu] = useState<null | 'main' | 'quality' | 'speed'>(null);
  const [active, setActive] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [flash, setFlash] = useState<string | null>(null);

  // Accumulated since the last report, so a scrub does not inflate watch time.
  const watched = useRef(0);
  const lastReport = useRef(0);
  const lastTick = useRef(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return;

    setError(null);
    setQualities([]);
    setPlayingLevel(-1);

    if (kind === 'mp4') {
      video.src = src;
      const onError = () => setError('This video could not be loaded.');
      video.addEventListener('error', onError);
      return () => {
        video.removeEventListener('error', onError);
        video.removeAttribute('src');
        video.load();
      };
    }

    let disposed = false;
    // Held outside the async body so the cleanup can reach it even if the
    // effect is torn down while the import is still in flight.
    let hls: HlsType | null = null;

    void (async () => {
      const { default: Hls } = await import('hls.js');
      if (disposed) return;

      // hls.js first, native second — and not the other way round. Chrome
      // answers "maybe" to canPlayType('application/vnd.apple.mpegurl')
      // despite having no native HLS, so checking native first silently
      // leaves the video at readyState 0 forever. Safari and iOS fall through
      // to the native path.
      if (!Hls.isSupported()) {
        if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = src;
        else setError('Your browser cannot play this video.');
        return;
      }

      hls = new Hls({
        enableWorker: true,
        lowLatencyMode: false,
        // No 1080p into a 400px-wide player: Auto never fetches more pixels
        // than the player can show. Full screen lifts the cap by itself.
        capLevelToPlayerSize: true,
      });
      hlsRef.current = hls;

      // Listeners before attach, and the source loaded only once the media is
      // attached: in React StrictMode the effect runs twice, and loading
      // before attachment leaves the surviving instance parsed but never
      // fetching.
      hls.on(Hls.Events.MEDIA_ATTACHED, () => {
        if (!disposed) hls?.loadSource(src);
      });
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, data) => {
        const list = data.levels
          .map((l, index) => {
            const short = Math.min(l.width || l.height, l.height || l.width);
            return { index, short, kbps: Math.round(l.bitrate / 1000), label: short ? `${short}p` : `${Math.round(l.bitrate / 1000)} kbps` };
          })
          .sort((a, b) => b.short - a.short || b.kbps - a.kbps);
        setQualities(list);
        // Re-apply this device's pinned quality, if this video has it.
        const want = prefs.current.quality;
        const match = typeof want === 'number' ? list.find((q) => q.short === want) : undefined;
        if (match && hls) {
          hls.currentLevel = match.index;
          setChosen(match.index);
        } else {
          setChosen(-1);
        }
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_e, data) => setPlayingLevel(data.level));

      // Recover what can be recovered before telling the member anything: a
      // dropped connection or a decode hiccup is routine on mobile data.
      let networkRetries = 0;
      let mediaRetries = 0;
      hls.on(Hls.Events.ERROR, (_e, data) => {
        if (!data.fatal || !hls) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && networkRetries < 3) {
          networkRetries += 1;
          hls.startLoad();
        } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR && mediaRetries < 2) {
          mediaRetries += 1;
          hls.recoverMediaError();
        } else {
          setError('This video could not be loaded.');
        }
      });
      hls.attachMedia(video);
    })().catch(() => setError('The player could not be loaded.'));

    return () => {
      disposed = true;
      hls?.destroy();
      hlsRef.current = null;
    };
  }, [src, kind, attempt]);

  // Speed and volume, applied to the element whenever they change (and after a
  // new source, which resets the element's playbackRate).
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = speed;
    video.volume = volume;
    video.muted = muted;
  }, [speed, volume, muted, ready]);

  /**
   * Resume where the member left off, once — and only once per source.
   *
   * `startAt` is `lastPositionSeconds` and changes every time progress saves,
   * so with it in the dependency array this effect re-ran throughout playback.
   * A save that lands late carries an older position, and then this yanks the
   * playhead backwards mid-sentence. A resume position is an opening
   * instruction, not a subscription.
   */
  const resumeAt = useRef(startAt);
  const resumed = useRef(false);
  useEffect(() => {
    resumed.current = false;
  }, [src]);

  useEffect(() => {
    const video = videoRef.current;
    const at = resumeAt.current;
    if (!video || !ready || resumed.current || at <= 0) return;
    resumed.current = true;
    if (Math.abs(video.currentTime - at) > 2 && at < video.duration - 5) {
      video.currentTime = at;
    }
  }, [ready, src]);

  // Flush progress on unmount — otherwise navigating away loses the position.
  useEffect(() => {
    return () => {
      const video = videoRef.current;
      if (video && video.currentTime > 0) onProgress(Math.floor(video.currentTime), Math.floor(watched.current));
    };
  }, [onProgress]);

  // Full screen is the whole player, not the bare <video>, so these controls
  // and the quality menu come along.
  useEffect(() => {
    const onChange = () => {
      const doc = document as FsDocument;
      setFullscreen((doc.fullscreenElement ?? doc.webkitFullscreenElement) === boxRef.current);
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
    };
  }, []);

  // Controls fade out while playing and nobody is moving the pointer.
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wake = useCallback(() => {
    setActive(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setActive(false), HIDE_AFTER_MS);
  }, []);
  useEffect(() => () => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
  }, []);

  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showFlash = (text: string) => {
    setFlash(text);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 700);
  };

  const report = (force = false) => {
    const video = videoRef.current;
    if (!video) return;
    const now = video.currentTime;
    if (!force && now - lastReport.current < reportEverySeconds) return;
    lastReport.current = now;
    onProgress(Math.floor(now), Math.floor(watched.current));
    watched.current = 0;
  };

  const toggle = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play();
    else video.pause();
  };

  const seekTo = (seconds: number) => {
    const video = videoRef.current;
    if (!video || !duration) return;
    video.currentTime = Math.max(0, Math.min(duration - 0.1, seconds));
    setPosition(video.currentTime);
    report(true);
  };

  const skip = (by: number) => {
    seekTo((videoRef.current?.currentTime ?? 0) + by);
    showFlash(by > 0 ? `+${by}s` : `−${-by}s`);
  };

  const changeVolume = (next: number) => {
    const v = Math.max(0, Math.min(1, next));
    setVolume(v);
    setMuted(v === 0);
    writePrefs({ volume: v, muted: v === 0 });
  };

  const toggleMute = () => {
    const next = !muted;
    // Unmuting at zero volume would be silent; bring it back to something audible.
    if (!next && volume === 0) setVolume(0.6);
    setMuted(next);
    writePrefs({ muted: next });
  };

  const chooseSpeed = (s: number) => {
    setSpeed(s);
    writePrefs({ speed: s });
    setMenu(null);
  };

  const chooseQuality = (index: number) => {
    const hls = hlsRef.current;
    if (hls) hls.currentLevel = index; // -1 hands the choice back to Auto
    setChosen(index);
    writePrefs({ quality: index === -1 ? 'auto' : qualities.find((q) => q.index === index)?.short });
    setMenu(null);
  };

  const toggleFullscreen = () => {
    const doc = document as FsDocument;
    if (doc.fullscreenElement ?? doc.webkitFullscreenElement) {
      void (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
      return;
    }
    const box = boxRef.current as FsElement | null;
    if (box?.requestFullscreen) void box.requestFullscreen();
    else if (box?.webkitRequestFullscreen) void box.webkitRequestFullscreen();
    // iPhone Safari only lets the <video> itself go full screen.
    else (videoRef.current as FsVideo | null)?.webkitEnterFullscreen?.();
  };

  const canPip = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled;
  const togglePip = () => {
    const video = videoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) void document.exitPictureInPicture();
    else void video.requestPictureInPicture().catch(() => {});
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    // A focused slider keeps its own arrow keys.
    const onSlider = (e.target as HTMLElement).tagName === 'INPUT';
    const key = e.key.toLowerCase();
    let handled = true;
    if (key === ' ' || key === 'k') {
      if ((e.target as HTMLElement).tagName === 'BUTTON' && key === ' ') return;
      toggle();
    } else if (key === 'j' || (key === 'arrowleft' && !onSlider)) skip(-SKIP);
    else if (key === 'l' || (key === 'arrowright' && !onSlider)) skip(SKIP);
    else if (key === 'arrowup' && !onSlider) changeVolume((muted ? 0 : volume) + 0.1);
    else if (key === 'arrowdown' && !onSlider) changeVolume((muted ? 0 : volume) - 0.1);
    else if (key === 'm') toggleMute();
    else if (key === 'f') toggleFullscreen();
    else if (key === 'escape' && menu) setMenu(null);
    else handled = false;
    if (handled) {
      e.preventDefault();
      wake();
    }
  };

  const pct = duration ? (position / duration) * 100 : 0;
  const bufferedPct = duration ? (buffered / duration) * 100 : 0;
  const showControls = !playing || active || menu !== null || !!error;
  const current = qualities.find((q) => q.index === playingLevel);
  const qualityLabel = chosen === -1 ? `Auto${current ? ` (${current.label})` : ''}` : (qualities.find((q) => q.index === chosen)?.label ?? 'Auto');
  const isHd = (current?.short ?? 0) >= 720;
  const effectiveVolume = muted ? 0 : volume;

  return (
    <div
      ref={boxRef}
      className={`vp${showControls ? '' : ' vp-idle'}${fullscreen ? ' vp-fs' : ''}`}
      tabIndex={0}
      role="region"
      aria-label={`Video player: ${title}`}
      onKeyDown={onKeyDown}
      onPointerMove={wake}
      onPointerLeave={() => playing && !menu && setActive(false)}
    >
      <video
        ref={videoRef}
        playsInline
        className="vp-video"
        onPointerUp={(e) => {
          if (e.button !== 0) return;
          if (menu) {
            setMenu(null);
            return;
          }
          // On a touchscreen the first tap shows the controls; only a tap on
          // visible controls' backdrop plays or pauses.
          if (e.pointerType === 'touch' && !showControls) {
            wake();
            return;
          }
          toggle();
          wake();
        }}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={(e) => {
          setDuration(e.currentTarget.duration || 0);
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            onDurationKnown?.(Math.round(e.currentTarget.duration));
          }
          setReady(true);
        }}
        onPlay={() => {
          setPlaying(true);
          wake();
        }}
        onPause={() => {
          setPlaying(false);
          setActive(true);
          report(true);
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onCanPlay={() => setBuffering(false)}
        onProgress={(e) => {
          const b = e.currentTarget.buffered;
          const t = e.currentTarget.currentTime;
          for (let i = 0; i < b.length; i++) {
            if (b.start(i) <= t + 0.5 && b.end(i) >= t) {
              setBuffered(b.end(i));
              return;
            }
          }
        }}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime;
          // Only count forward, real-time movement as "watched".
          const delta = t - lastTick.current;
          if (delta > 0 && delta < 2) watched.current += delta;
          lastTick.current = t;
          setPosition(t);
          report();
        }}
        onEnded={() => {
          report(true);
          onEnded();
        }}
        aria-label={title}
      />

      {!playing && !error && (
        <button type="button" className="vp-bigplay" onClick={toggle} aria-label="Play">
          <span>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </button>
      )}

      {playing && buffering && !error && <div className="vp-spinner" aria-label="Loading" />}

      {flash && <div className="vp-flash">{flash}</div>}

      {error && (
        <div className="vp-error">
          <span>{error}</span>
          <button
            type="button"
            className="vp-pill"
            onClick={() => {
              setError(null);
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        </div>
      )}

      {menu && (
        <div className="vp-menu" role="menu" onPointerUp={(e) => e.stopPropagation()}>
          {menu === 'main' && (
            <>
              {qualities.length > 1 && (
                <button type="button" role="menuitem" className="vp-menu-row" onClick={() => setMenu('quality')}>
                  <span>Quality</span>
                  <span className="vp-menu-value">{qualityLabel} ›</span>
                </button>
              )}
              <button type="button" role="menuitem" className="vp-menu-row" onClick={() => setMenu('speed')}>
                <span>Speed</span>
                <span className="vp-menu-value">{speed === 1 ? 'Normal' : `${speed}×`} ›</span>
              </button>
            </>
          )}
          {menu === 'quality' && (
            <>
              <button type="button" className="vp-menu-head" onClick={() => setMenu('main')}>
                ‹ Quality
              </button>
              {qualities.map((q) => (
                <button
                  key={q.index}
                  type="button"
                  role="menuitemradio"
                  aria-checked={chosen === q.index}
                  className="vp-menu-row"
                  onClick={() => chooseQuality(q.index)}
                >
                  <span>
                    {q.label}
                    {q.short >= 720 && <sup className="vp-hd">HD</sup>}
                  </span>
                  {chosen === q.index && <Check />}
                </button>
              ))}
              <button
                type="button"
                role="menuitemradio"
                aria-checked={chosen === -1}
                className="vp-menu-row"
                onClick={() => chooseQuality(-1)}
              >
                <span>
                  Auto
                  <span className="vp-menu-hint">{current ? ` · now ${current.label}` : ' · best for your connection'}</span>
                </span>
                {chosen === -1 && <Check />}
              </button>
            </>
          )}
          {menu === 'speed' && (
            <>
              <button type="button" className="vp-menu-head" onClick={() => setMenu('main')}>
                ‹ Speed
              </button>
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  role="menuitemradio"
                  aria-checked={speed === s}
                  className="vp-menu-row"
                  onClick={() => chooseSpeed(s)}
                >
                  <span>{s === 1 ? 'Normal' : `${s}×`}</span>
                  {speed === s && <Check />}
                </button>
              ))}
            </>
          )}
        </div>
      )}

      <div className="vp-controls">
        <div
          className="vp-track"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
            setHover({ x: f * 100, t: f * duration });
          }}
          onPointerLeave={() => setHover(null)}
        >
          <div className="vp-rail">
            <div className="vp-buffered" style={{ width: `${bufferedPct}%` }} />
            {/* The stretch the cursor is pointing at: a soft highlight up to it,
                so the member sees where a click would land before clicking. */}
            {hover && <div className="vp-hoverfill" style={{ width: `${hover.x}%` }} />}
            <div className="vp-played" style={{ width: `${pct}%` }} />
            {hover && <div className="vp-hoverline" style={{ left: `${hover.x}%` }} />}
            <div className="vp-thumb" style={{ left: `${pct}%` }} />
          </div>
          {hover && duration > 0 && (
            <div className="vp-tip" style={{ left: `clamp(24px, ${hover.x}%, calc(100% - 24px))` }}>
              {clock(hover.t)}
            </div>
          )}
          <input
            type="range"
            className="vp-seek"
            min={0}
            max={Math.max(1, Math.floor(duration))}
            step="any"
            value={position}
            onChange={(e) => seekTo(Number(e.target.value))}
            aria-label="Seek"
            aria-valuetext={`${clock(position)} of ${clock(duration)}`}
          />
        </div>

        <div className="vp-bar">
          <button type="button" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'} className="vp-btn">
            {playing ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M7 5h3v14H7zM14 5h3v14h-3z" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            )}
          </button>
          <button type="button" onClick={() => skip(-SKIP)} aria-label={`Back ${SKIP} seconds`} className="vp-btn">
            <SkipIcon back />
          </button>
          <button type="button" onClick={() => skip(SKIP)} aria-label={`Forward ${SKIP} seconds`} className="vp-btn">
            <SkipIcon />
          </button>
          <div className="vp-volume">
            <button type="button" onClick={toggleMute} aria-label={muted || volume === 0 ? 'Unmute' : 'Mute'} className="vp-btn">
              <VolumeIcon level={effectiveVolume} />
            </button>
            <input
              type="range"
              className="vp-volume-slider"
              min={0}
              max={1}
              step={0.05}
              value={effectiveVolume}
              onChange={(e) => changeVolume(Number(e.target.value))}
              aria-label="Volume"
              style={{ ['--vol' as string]: `${effectiveVolume * 100}%` }}
            />
          </div>
          <span className="vp-time">
            {clock(position)} <span className="vp-time-total">/ {clock(duration)}</span>
          </span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="vp-btn vp-settings"
            aria-label={`Settings: quality ${qualityLabel}, speed ${speed}×`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={() => setMenu(menu ? null : 'main')}
          >
            <GearIcon />
            {isHd && <span className="vp-hd-badge">HD</span>}
            {speed !== 1 && <span className="vp-speed-badge">{speed}×</span>}
          </button>
          {canPip && (
            <button type="button" onClick={togglePip} aria-label="Picture in picture" className="vp-btn vp-pip">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="3" y="5" width="18" height="14" rx="2" />
                <rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor" stroke="none" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? 'Exit full screen' : 'Full screen'}
            className="vp-btn"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {fullscreen ? (
                <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
              ) : (
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
              )}
            </svg>
          </button>
        </div>
      </div>
    </div>
  );
}

export function Check() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m5 12 5 5 9-10" />
    </svg>
  );
}

export function SkipIcon({ back = false }: { back?: boolean }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={back ? undefined : { transform: 'scaleX(-1)' }}>
      <path d="M4 12a8 8 0 1 0 2.4-5.7" />
      <path d="M4 4v4h4" />
      <text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="currentColor" stroke="none" style={back ? undefined : { transform: 'scaleX(-1)', transformOrigin: '12px 12px' }}>
        10
      </text>
    </svg>
  );
}

export function VolumeIcon({ level }: { level: number }) {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor" />
      {level === 0 ? (
        <path d="m17 9 5 6M22 9l-5 6" />
      ) : (
        <>
          <path d="M16.5 9.5a3.5 3.5 0 0 1 0 5" />
          {level > 0.5 && <path d="M19 7a7 7 0 0 1 0 10" />}
        </>
      )}
    </svg>
  );
}

export function GearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}
