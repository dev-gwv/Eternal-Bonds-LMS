import { useCallback, useEffect, useRef, useState } from 'react';
import { clock } from '../format.ts';
import { Check, GearIcon, SkipIcon, SPEEDS, VolumeIcon, readPrefs, writePrefs, type PlayerHandle } from './VideoPlayer.tsx';

/**
 * A YouTube lesson, wearing this application's controls instead of YouTube's.
 *
 * The point of this file is that **a lesson hosted on YouTube still behaves
 * like a lesson**. It resumes where the member stopped, it reports watch time,
 * it marks itself complete at the end, and it feeds the same `lesson_progress`
 * rows the streak and the cohort roster read. Embedding a plain iframe would
 * have been four lines and would have quietly cost all of that — the member
 * would watch a course and the app would believe they had done nothing.
 *
 * `controls: 0` hides YouTube's bar and this file supplies the replacement, so
 * a YouTube lesson and a self-hosted one look the same: the same timeline with
 * its hover highlight, skip buttons, volume, speed menu and full screen (the
 * `.vp-*` styles are shared with VideoPlayer). That parameter is part of the
 * IFrame API and using it is expressly supported.
 *
 * Two differences from VideoPlayer, both YouTube's: there is **no quality
 * menu** (YouTube removed the API for choosing one; it picks by connection),
 * and the controls **do not fade out while the pointer is over the picture**,
 * because the iframe swallows those pointer movements and a bar that vanished
 * would have no way to come back. They fade when the pointer leaves the player.
 *
 * Three things deliberately not attempted, all for the same reason — they
 * would breach the YouTube terms, and the risk would land on the club's
 * channel rather than on this codebase:
 *
 * **The logo is not hidden.** `modestbranding` was retired and no longer does
 * anything. The logo stays.
 *
 * **The title and "Watch on YouTube" overlay is not covered.** It appears on
 * hover and on pause and cannot be turned off. A transparent layer over the
 * player would hide it and would also be exactly the kind of obscuring the
 * terms prohibit.
 *
 * **Nothing pretends the video is private.** An unlisted video is reachable by
 * anyone holding the id, and implying otherwise would suggest an access
 * control that does not exist.
 */

type YTPlayer = {
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getVideoLoadedFraction: () => number;
  destroy: () => void;
};

declare global {
  interface Window {
    YT?: {
      Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer;
      PlayerState: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

/**
 * Loads the IFrame API once per page, and lets every player await the same
 * load. Two lessons opened in one session must not inject the script twice.
 */
let apiPromise: Promise<void> | null = null;
function loadApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;

  apiPromise = new Promise<void>((resolve) => {
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      resolve();
    };
    const script = document.createElement('script');
    script.src = 'https://www.youtube.com/iframe_api';
    script.async = true;
    document.head.appendChild(script);
  });
  return apiPromise;
}


export function YouTubePlayer({
  videoId,
  startAt,
  title,
  onProgress,
  onEnded,
  onDurationKnown,
  reportEverySeconds = 15,
}: {
  videoId: string;
  startAt: number;
  title: string;
  /* Called once, when YouTube first reports a length. Nothing else knows it:
     there is no upload and no webhook for a YouTube lesson, so without this
     the catalogue says 0:00 forever. */
  onDurationKnown?: (seconds: number) => void;
  reportEverySeconds?: number;
} & PlayerHandle) {
  const frame = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [duration, setDuration] = useState(0);
  // Speed and volume are this device's, shared with the self-hosted player.
  const prefs = useRef(readPrefs());
  const [speed, setSpeed] = useState<number>(prefs.current.speed ?? 1);
  const [volume, setVolumeState] = useState<number>(prefs.current.volume ?? 1);
  const [muted, setMuted] = useState<boolean>(prefs.current.muted ?? false);
  const [loaded, setLoaded] = useState(0);
  const [menu, setMenu] = useState<null | 'speed'>(null);
  const [inside, setInside] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [hover, setHover] = useState<{ x: number; t: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  // While the member is dragging, the scrubber shows where their thumb is
  // rather than where the video is — otherwise the poll fights the drag.
  const [scrubbing, setScrubbing] = useState<number | null>(null);

  // Accumulated watch time since the last report, so scrubbing through a
  // lesson does not count as having watched it.
  const watched = useRef(0);
  const lastTick = useRef(0);

  // Held in refs so the polling loop never closes over a stale callback and
  // the effect does not need to tear the player down when a parent re-renders.
  const progressRef = useRef(onProgress);
  const endedRef = useRef(onEnded);
  const durationRef = useRef(onDurationKnown);
  useEffect(() => {
    progressRef.current = onProgress;
    endedRef.current = onEnded;
    durationRef.current = onDurationKnown;
  }, [onProgress, onEnded, onDurationKnown]);

  // Reported once per mount. The duration does not change mid-video, and the
  // endpoint ignores a second report anyway — this just avoids the request.
  const durationReported = useRef(false);

  /**
   * Where to resume, read once.
   *
   * `startAt` is `lastPositionSeconds`, and it changes every time progress is
   * saved. It used to be in the effect's dependency array, which meant that
   * every fifteen seconds of watching destroyed the player and built a new
   * one: the video stopped and the iframe reloaded. On a two-hour lesson that
   * is about eight rebuilds a minute.
   *
   * It is an *initial* position, not a live one. Held in a ref so a later save
   * cannot reach back and restart the thing that produced it.
   */
  const resumeAt = useRef(startAt);

  useEffect(() => {
    let disposed = false;
    let ticker: ReturnType<typeof setInterval> | null = null;
    /* The instance, whether or not it is ready. `player.current` is only set
       in onReady: before that the object YouTube hands back has none of its
       methods yet (they are attached when the iframe reports in), so the
       ticker and the controls calling `getCurrentTime()` on it threw
       "getCurrentTime is not a function" on every lesson load. */
    let instance: YTPlayer | null = null;

    void loadApi().then(() => {
      if (disposed || !host.current || !window.YT) return;

      instance = new window.YT.Player(host.current, {
        videoId,
        playerVars: {
          // The bar below is ours. See the file comment for what this can and
          // cannot remove.
          controls: 0,
          // Ours too — with YouTube's handler off, this file owns the keys.
          disablekb: 1,
          // No annotation overlays on top of a lesson.
          iv_load_policy: 3,
          // Fullscreen is a button on our bar, on the frame rather than the
          // iframe, so the controls come with it.
          fs: 0,
          // `rel: 0` keeps the end screen to this channel rather than the
          // whole of YouTube, which is as far as it can be limited.
          rel: 0,
          playsinline: 1,
          // Resume is handled on ready rather than by `start`, because `start`
          // is ignored when the value exceeds the video length — which is
          // exactly what a stale progress row contains.
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (disposed || !instance) return;
            player.current = instance;
            const total = player.current.getDuration();
            setDuration(total);
            if (total > 0 && !durationReported.current) {
              durationReported.current = true;
              durationRef.current?.(Math.round(total));
            }
            const saved = prefs.current;
            if (saved.speed && saved.speed !== 1) player.current.setPlaybackRate(saved.speed);
            if (saved.volume !== undefined) player.current.setVolume(Math.round(saved.volume * 100));
            if (saved.muted) player.current.mute();
            const at = resumeAt.current;
            if (at > 2 && total > 0 && at < total - 5) {
              player.current.seekTo(at, true);
              setPosition(at);
            }
            setReady(true);
          },
          onStateChange: (event: { data: number }) => {
            if (!window.YT || !player.current) return;
            const state = event.data;
            setPlaying(state === window.YT.PlayerState.PLAYING);

            // The duration is often still 0 at onReady and only real once
            // playback starts, which would leave the scrubber unusable.
            if (state === window.YT.PlayerState.PLAYING) {
              const total = player.current.getDuration();
              if (total > 0) setDuration(total);
              // `getDuration()` is commonly 0 at onReady and only real once
              // playback starts, so this is usually the report that lands.
              if (total > 0 && !durationReported.current) {
                durationReported.current = true;
                durationRef.current?.(Math.round(total));
              }
            }

            if (state === window.YT.PlayerState.ENDED) {
              progressRef.current(Math.floor(player.current.getCurrentTime()), Math.floor(watched.current));
              endedRef.current();
            }
            // Pausing flushes immediately: somebody who pauses and navigates
            // away should not lose the last fifteen seconds of position.
            if (state === window.YT.PlayerState.PAUSED) {
              progressRef.current(Math.floor(player.current.getCurrentTime()), Math.floor(watched.current));
              watched.current = 0;
            }
          },
          onError: () => {
            // Deleted, private, or embedding disabled by the uploader. The
            // last one is the common mistake and worth naming.
            setFailed('This video is unavailable. It may be private, deleted, or have embedding turned off.');
          },
        },
      });

      /* Four times a second, because the scrubber has to look continuous.
         Watch time is still only credited while the position is genuinely
         advancing — that is what separates watching from scrubbing, and from
         leaving a paused tab open. At 2× a quarter-second tick advances the
         video half a second, so the ceiling is 1, well under any seek. */
      lastTick.current = 0;
      ticker = setInterval(() => {
        const p = player.current;
        if (disposed || !p || typeof p.getCurrentTime !== 'function') return;
        const now = p.getCurrentTime();
        const delta = now - lastTick.current;
        if (delta > 0 && delta < 1) watched.current += delta;
        lastTick.current = now;
        setPosition(now);
        setLoaded(p.getVideoLoadedFraction?.() ?? 0);

        if (watched.current >= reportEverySeconds) {
          progressRef.current(Math.floor(now), Math.floor(watched.current));
          watched.current = 0;
        }
      }, 250);
    });

    return () => {
      disposed = true;
      if (ticker) clearInterval(ticker);
      // Flush on the way out, or navigating away loses the position entirely.
      const p = player.current;
      player.current = null;
      if (p) {
        try {
          const at = p.getCurrentTime();
          if (at > 0) progressRef.current(Math.floor(at), Math.floor(watched.current));
        } catch {
          // The iframe may already be gone; losing one report is not worth an
          // error in the console on every navigation.
        }
      }
      // Destroy the instance even if it never became ready.
      try {
        instance?.destroy();
      } catch {
        // Not ready yet: there is nothing in the iframe to tear down.
      }
      instance = null;
    };
    // Only the video. Rebuilding on anything else — a new resume position, a
    // parent re-render — interrupts playback, which is the one thing a player
    // must never do to itself.
  }, [videoId]);

  /* ── The controls ────────────────────────────────────────────────────── */

  // Full screen is the frame, not the iframe: taking the iframe full screen
  // would leave our controls behind and hand the member back to YouTube's.
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement === frame.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showFlash = (text: string) => {
    setFlash(text);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(null), 700);
  };

  const toggle = useCallback(() => {
    const p = player.current;
    if (!p || !window.YT) return;
    if (p.getPlayerState() === window.YT.PlayerState.PLAYING) p.pauseVideo();
    else p.playVideo();
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const p = player.current;
    if (!p) return;
    const next = Math.max(0, Math.min(p.getDuration() || 0, seconds));
    p.seekTo(next, true);
    setPosition(next);
    // A jump is not watching, and the tick would otherwise credit the gap.
    lastTick.current = next;
  }, []);

  const skip = (by: number) => {
    const p = player.current;
    if (!p) return;
    seekTo(p.getCurrentTime() + by);
    showFlash(by > 0 ? `+${by}s` : `−${-by}s`);
  };

  const chooseSpeed = (s: number) => {
    setSpeed(s);
    player.current?.setPlaybackRate(s);
    writePrefs({ speed: s });
    setMenu(null);
  };

  const changeVolume = (next: number) => {
    const v = Math.max(0, Math.min(1, next));
    const p = player.current;
    setVolumeState(v);
    p?.setVolume(Math.round(v * 100));
    /* Decide, act, record. Reading `isMuted()` back straight after `mute()`
       returns the old value — the call crosses into the iframe and has not
       landed yet — so the intent is the truth and the player catches up. */
    if (v === 0) p?.mute();
    else p?.unMute();
    setMuted(v === 0);
    writePrefs({ volume: v, muted: v === 0 });
  };

  const toggleMute = () => {
    const p = player.current;
    if (!p) return;
    const next = !muted;
    if (next) p.mute();
    else {
      // Unmuting at zero volume would be silent; bring it back to something audible.
      if (volume === 0) {
        setVolumeState(0.6);
        p.setVolume(60);
      }
      p.unMute();
    }
    setMuted(next);
    writePrefs({ muted: next });
  };

  const toggleFullscreen = useCallback(() => {
    const el = frame.current;
    if (!el) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void el.requestFullscreen?.();
  }, []);

  const commitScrub = () => {
    if (scrubbing === null) return;
    seekTo(scrubbing);
    setScrubbing(null);
  };

  /* With `disablekb: 1` YouTube handles no keys, so these are ours. Bound to
     the frame rather than the document, so typing a question in the Q&A box
     below does not pause the video. */
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    const onSlider = target.tagName === 'INPUT';
    const key = e.key.toLowerCase();
    let handled = true;
    if (key === ' ' || key === 'k') {
      if (target.tagName === 'BUTTON' && key === ' ') return;
      toggle();
    } else if (key === 'j' || (key === 'arrowleft' && !onSlider)) skip(-10);
    else if (key === 'l' || (key === 'arrowright' && !onSlider)) skip(10);
    else if (key === 'arrowup' && !onSlider) changeVolume((muted ? 0 : volume) + 0.1);
    else if (key === 'arrowdown' && !onSlider) changeVolume((muted ? 0 : volume) - 0.1);
    else if (key === 'm') toggleMute();
    else if (key === 'f') toggleFullscreen();
    else if (key === 'escape' && menu) setMenu(null);
    else handled = false;
    if (handled) e.preventDefault();
  };

  if (failed) {
    return (
      <div
        style={{
          aspectRatio: '16 / 9',
          borderRadius: 'var(--r-card)',
          background: 'var(--soft)',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          textAlign: 'center',
        }}
      >
        <span style={{ fontSize: 12.5, lineHeight: 1.6, maxWidth: 380 }} className="muted">
          {failed}
        </span>
      </div>
    );
  }

  const shown = scrubbing ?? position;
  const pct = duration ? (shown / duration) * 100 : 0;
  const effectiveVolume = muted ? 0 : volume;
  const showControls = !playing || inside || menu !== null;

  return (
    <div
      ref={frame}
      className={`vp${showControls ? '' : ' vp-idle'}${isFullscreen ? ' vp-fs' : ''}`}
      tabIndex={0}
      role="region"
      aria-label={`Video player: ${title}`}
      onKeyDown={onKeyDown}
      onPointerEnter={() => setInside(true)}
      onPointerLeave={() => setInside(false)}
    >
      <div className="vp-yt">
        {/* The API replaces this node with the iframe, so it carries no
            styling of its own beyond filling the frame. */}
        <div ref={host} style={{ width: '100%', height: '100%' }} />
      </div>

      {/* The big one, for a lesson nobody has started. Placed above the iframe
          but only while paused, so it never sits over the YouTube overlay
          during playback. */}
      {ready && !playing && (
        <button type="button" className="vp-bigplay" style={{ bottom: 64 }} onClick={toggle} aria-label="Play">
          <span>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M8 5v14l11-7z" />
            </svg>
          </span>
        </button>
      )}

      {flash && <div className="vp-flash">{flash}</div>}

      {menu === 'speed' && (
        <div className="vp-menu" role="menu">
          <div className="vp-menu-head" style={{ cursor: 'default' }}>
            Speed
          </div>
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
            <div className="vp-buffered" style={{ width: `${loaded * 100}%` }} />
            {/* A soft highlight up to the cursor: where a click would land. */}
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
          {/* Committed on release, not on every pixel of the drag: seeking on
              each frame of a two-hour video makes YouTube re-buffer constantly. */}
          <input
            type="range"
            className="vp-seek"
            min={0}
            max={Math.max(1, Math.floor(duration))}
            step="any"
            value={shown}
            disabled={!duration}
            onChange={(e) => setScrubbing(Number(e.target.value))}
            onPointerUp={commitScrub}
            onKeyUp={commitScrub}
            aria-label="Seek"
            aria-valuetext={`${clock(shown)} of ${clock(duration)}`}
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
          <button type="button" onClick={() => skip(-10)} aria-label="Back 10 seconds" className="vp-btn">
            <SkipIcon back />
          </button>
          <button type="button" onClick={() => skip(10)} aria-label="Forward 10 seconds" className="vp-btn">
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
            {clock(shown)} <span className="vp-time-total">/ {clock(duration)}</span>
          </span>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="vp-btn vp-settings"
            aria-label={`Settings: speed ${speed}×`}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={() => setMenu(menu ? null : 'speed')}
          >
            <GearIcon />
            {speed !== 1 && <span className="vp-speed-badge">{speed}×</span>}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
            className="vp-btn"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              {isFullscreen ? (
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
