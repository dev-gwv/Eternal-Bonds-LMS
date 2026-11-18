import { useEvent, useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { T } from '@/components/ui';
import { env } from '@/lib/env';
import { colors, radius } from '@/lib/theme';

/**
 * Both players report the same three things the web player does
 * (apps/web/src/shared/ui/VideoPlayer.tsx):
 *  - onProgress(position, watchedSinceLastReport) every ~15 s and on unmount
 *  - onDuration(seconds) once the length is known
 *  - onEnded()
 */
export type PlayerCallbacks = {
  startAt: number;
  onProgress: (positionSeconds: number, watchedSeconds: number) => void;
  onDuration: (seconds: number) => void;
  onEnded: () => void;
};

const REPORT_EVERY = 15;

const frame = {
  width: '100%',
  aspectRatio: 16 / 9,
  backgroundColor: '#000',
  borderRadius: radius.card,
  overflow: 'hidden',
} as const;

/** Tracks watched time and decides when to report. Shared by both players. */
function useProgressReporter({ onProgress }: Pick<PlayerCallbacks, 'onProgress'>) {
  const watched = useRef(0);
  const lastTick = useRef<number | null>(null);
  const lastReport = useRef(0);
  const position = useRef(0);
  const cb = useRef(onProgress);
  cb.current = onProgress;

  const tick = (now: number, playing: boolean) => {
    // Count only forward progress at roughly real speed — a seek is not watching.
    if (playing && lastTick.current !== null) {
      const delta = now - lastTick.current;
      if (delta > 0 && delta < 3) watched.current += delta;
    }
    lastTick.current = now;
    position.current = now;
    if (Math.abs(now - lastReport.current) >= REPORT_EVERY) flush();
  };

  const flush = () => {
    if (position.current <= 0) return;
    lastReport.current = position.current;
    cb.current(Math.floor(position.current), Math.floor(watched.current));
    watched.current = 0;
  };

  // Save the position when the member leaves the lesson.
  useEffect(() => () => flush(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return { tick, flush };
}

/** HLS and MP4, through expo-video (ExoPlayer / AVPlayer). */
export function NativeVideoPlayer({
  url,
  kind,
  startAt,
  onProgress,
  onDuration,
  onEnded,
}: PlayerCallbacks & { url: string; kind: 'hls' | 'mp4' }) {
  const resumed = useRef(false);
  const durationSent = useRef(false);
  const { tick, flush } = useProgressReporter({ onProgress });

  const player = useVideoPlayer(
    // Signed URLs may lack a .m3u8 extension, so say what it is.
    { uri: url, contentType: kind === 'hls' ? 'hls' : 'progressive' },
    (p) => {
      p.timeUpdateEventInterval = 1;
      p.staysActiveInBackground = false;
    },
  );

  const { status, error } = useEvent(player, 'statusChange', { status: player.status });

  useEventListener(player, 'statusChange', ({ status: s }) => {
    if (s !== 'readyToPlay') return;
    if (!durationSent.current && player.duration > 0) {
      durationSent.current = true;
      onDuration(Math.round(player.duration));
    }
    // Resume once, and not into the last few seconds.
    if (!resumed.current) {
      resumed.current = true;
      if (startAt > 2 && (!player.duration || startAt < player.duration - 5)) player.currentTime = startAt;
    }
  });
  useEventListener(player, 'timeUpdate', ({ currentTime }) => tick(currentTime, player.playing));
  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (!isPlaying) flush();
  });
  useEventListener(player, 'playToEnd', () => {
    flush();
    onEnded();
  });

  if (status === 'error') {
    return (
      <View style={[frame, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <T v="label" style={{ color: '#fff', textAlign: 'center' }}>
          This video could not be loaded.
        </T>
        {error?.message ? (
          <T v="small" style={{ color: colors.ink4, textAlign: 'center' }}>
            {error.message}
          </T>
        ) : null}
      </View>
    );
  }

  return (
    <View style={frame}>
      <VideoView
        player={player}
        style={{ width: '100%', height: '100%' }}
        nativeControls
        contentFit="contain"
        fullscreenOptions={{ enable: true }}
        allowsPictureInPicture={false}
      />
    </View>
  );
}

/**
 * YouTube, through the official IFrame API inside a WebView. `ticket.url` is
 * the bare video id. The page is given the website as its origin because
 * YouTube refuses embeds with no referrer (error 153).
 */
export function YouTubePlayer({ videoId, startAt, onProgress, onDuration, onEnded }: PlayerCallbacks & { videoId: string }) {
  const { tick, flush } = useProgressReporter({ onProgress });
  const [failed, setFailed] = useState<string | null>(null);
  const durationSent = useRef(false);
  const id = videoId.replace(/[^A-Za-z0-9_-]/g, '');

  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;height:100%;background:#000}#p{position:absolute;inset:0}</style></head>
<body><div id="p"></div><script src="https://www.youtube.com/iframe_api"></script><script>
var player, post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
function onYouTubeIframeAPIReady() {
  player = new YT.Player('p', { width: '100%', height: '100%', videoId: '${id}',
    playerVars: { playsinline: 1, rel: 0, modestbranding: 1, start: ${Math.max(0, Math.floor(startAt))}, origin: '${env.webUrl}' },
    events: {
      onReady: function () { post({ t: 'duration', v: player.getDuration() }); },
      onStateChange: function (e) {
        if (e.data === 0) post({ t: 'ended' });
        if (e.data === 2) post({ t: 'paused', v: player.getCurrentTime() });
      },
      onError: function (e) { post({ t: 'error', v: e.data }); }
    } });
  setInterval(function () {
    if (player && player.getPlayerState) post({ t: 'time', v: player.getCurrentTime(), playing: player.getPlayerState() === 1 });
  }, 1000);
}
</script></body></html>`;

  const onMessage = (e: WebViewMessageEvent) => {
    let m: { t: string; v?: number; playing?: boolean };
    try {
      m = JSON.parse(e.nativeEvent.data) as typeof m;
    } catch {
      return;
    }
    if (m.t === 'time' && typeof m.v === 'number') tick(m.v, !!m.playing);
    else if (m.t === 'paused') flush();
    else if (m.t === 'ended') {
      flush();
      onEnded();
    } else if (m.t === 'duration' && typeof m.v === 'number' && m.v > 0 && !durationSent.current) {
      durationSent.current = true;
      onDuration(Math.round(m.v));
    } else if (m.t === 'error') {
      setFailed('This video is unavailable. It may be private, deleted, or have embedding turned off.');
    }
  };

  if (failed) {
    return (
      <View style={[frame, { alignItems: 'center', justifyContent: 'center', padding: 24 }]}>
        <T v="label" style={{ color: '#fff', textAlign: 'center' }}>
          {failed}
        </T>
      </View>
    );
  }

  return (
    <View style={frame}>
      <WebView
        source={{ html, baseUrl: env.webUrl }}
        onMessage={onMessage}
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        allowsFullscreenVideo
        javaScriptEnabled
        originWhitelist={['*']}
        style={{ backgroundColor: '#000' }}
        // Keep taps on links inside the player from navigating the WebView away.
        onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || r.url.startsWith(env.webUrl) || r.url.includes('youtube.com')}
      />
    </View>
  );
}
