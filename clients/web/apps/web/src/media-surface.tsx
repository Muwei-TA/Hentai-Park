import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t } from './i18n.js';
import { useVideoGestures } from './media-gestures.js';
import { MediaTimeline, seekTo } from './media-timeline.js';
import './media-surface.css';

type MediaSurfaceProps = {
  children: ReactNode;
  settings?: ReactNode;
  audio?: boolean;
  live?: boolean;
  onCaptionChange?: (index: number) => void;
  showRecovery?: boolean;
  title?: string;
  artwork?: ReactNode;
  subtitle?: string;
};

const icons = {
  play: <path d="M6 4.5a1 1 0 0 1 1.5-.9l13 7.5a1 1 0 0 1 0 1.8l-13 7.5a1 1 0 0 1-1.5-.9Z" fill="currentColor" stroke="none" />,
  pause: <path d="M5 4h5v16H5zm9 0h5v16h-5z" fill="currentColor" stroke="none" />,
  rewind: <path d="M5 7a9 9 0 1 1-1.7 7M5 2v5h5" />,
  forward: <path d="M19 7a9 9 0 1 0 1.7 7M19 2v5h-5" />,
  sound: <path d="M3 9h4l5-4v14l-5-4H3ZM16 8a6 6 0 0 1 0 8M19 5a10 10 0 0 1 0 14" />,
  mute: <path d="M3 9h4l5-4v14l-5-4H3ZM16 10l5 5m0-5-5 5" />,
  settings: <path d="M3 7h2m6 0h10M3 17h10m6 0h2M11 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0Zm8 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z" />,
  expand: <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />,
  shrink: <path d="M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4" />,
  close: <path d="m6 6 12 12M18 6 6 18" />,
};

function Icon({ name }: { name: keyof typeof icons }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icons[name]}
    </svg>
  );
}

function Captions({ media, onCaptionChange }: {
  media: HTMLMediaElement;
  onCaptionChange?: (index: number) => void;
}) {
  const tracks = media.textTracks;
  const [options, setOptions] = useState(() => Array.from(tracks));
  useEffect(() => {
    const update = () => setOptions(Array.from(tracks));
    const events = ['addtrack', 'removetrack', 'change'];
    events.forEach((event) => tracks.addEventListener(event, update));
    update();
    return () => events.forEach((event) => tracks.removeEventListener(event, update));
  }, [tracks]);
  if (!options.length) return null;
  const mode = media instanceof HTMLAudioElement ? 'hidden' : 'showing';
  return (
    <label>
      {t('字幕')}
      <select
        value={options.findIndex((track) => track.mode === mode)}
        onChange={(event) => {
          const selected = Number(event.target.value);
          onCaptionChange?.(selected);
          options.forEach((track, index) => { track.mode = index === selected ? mode : 'disabled'; });
        }}
      >
        <option value="-1">{t('关闭')}</option>
        {options.map((track, index) => (
          <option key={index} value={index}>{track.label || track.language || String(index + 1)}</option>
        ))}
      </select>
    </label>
  );
}

function setVolume(media: HTMLMediaElement, value: number) {
  media.volume = Math.max(0, Math.min(1, value));
  media.muted = false;
}

function toggleMute(media: HTMLMediaElement) {
  if (media.volume === 0) setVolume(media, 1);
  else media.muted = !media.muted;
}

type SafariVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void };

/** The caller retains source attachment, authorization, retries and progress. */
export function MediaSurface({
  children, settings, audio = false, live = false, title, artwork, subtitle, onCaptionChange, showRecovery,
}: MediaSurfaceProps) {
  const root = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDialogElement>(null);
  const [media, setMedia] = useState<HTMLMediaElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [rate, setRate] = useState(1);
  const [volume, setSound] = useState(1);
  const previousSound = useRef<{ muted: boolean; volume: number } | undefined>(undefined);
  const [ratio, setRatio] = useState<number>();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [native, setNative] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [awake, setAwake] = useState(true);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reveal = useCallback(() => {
    setAwake(true);
    clearTimeout(idle.current);
    idle.current = setTimeout(() => setAwake(false), 2800);
  }, []);
  useEffect(() => {
    reveal();
    return () => clearTimeout(idle.current);
  }, [playing, open, reveal]);

  useLayoutEffect(() => {
    setMedia(picture.current?.querySelector<HTMLMediaElement>('video,audio') ?? null);
  }, [children]);

  useLayoutEffect(() => {
    if (!media) return;
    media.controls = native;
    return () => { media.controls = true; };
  }, [media, native]);

  useLayoutEffect(() => {
    setError('');
    setWaiting(false);
    if (!media) return;
    if (previousSound.current) Object.assign(media, previousSound.current);
    const update = () => {
      setPlaying(!media.paused && !media.ended);
      setRate(media.playbackRate);
      setSound(media.muted ? 0 : media.volume);
      previousSound.current = { muted: media.muted, volume: media.volume };
      if (media instanceof HTMLVideoElement) {
        setRatio(media.videoHeight && media.videoWidth ? media.videoWidth / media.videoHeight : undefined);
      }
    };
    const status = (event: Event) => {
      setWaiting(event.type === 'waiting' && !media.paused);
      update();
    };
    const events = ['volumechange', 'loadedmetadata', 'ratechange', 'play', 'resize'];
    const states = ['playing', 'waiting', 'pause', 'ended', 'canplay', 'error', 'emptied'];
    events.forEach((event) => media.addEventListener(event, update));
    states.forEach((event) => media.addEventListener(event, status));
    update();
    return () => {
      events.forEach((event) => media.removeEventListener(event, update));
      states.forEach((event) => media.removeEventListener(event, status));
    };
  }, [media]);

  useEffect(() => {
    if (audio) return;
    const changed = () => setFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, [audio]);

  const toggle = useCallback(() => {
    if (!media) return;
    setError('');
    if (!media.paused) return media.pause();
    void media.play().catch((reason) => {
      if (reason?.name !== 'AbortError' && media.isConnected) setError(t('播放未能开始，请重试。'));
    });
  }, [media]);

  const boost = useVideoGestures(native || open ? null : media, live, toggle, reveal);
  const video = media instanceof HTMLVideoElement ? media as SafariVideo : null;
  const canExpand = video && (document.fullscreenEnabled || video.webkitEnterFullscreen);
  const expand = async () => {
    setError('');
    try {
      if (document.fullscreenElement === root.current) await document.exitFullscreen();
      else if (document.fullscreenEnabled) await root.current?.requestFullscreen();
      else video?.webkitEnterFullscreen?.();
    } catch {
      setError(t('全屏不可用'));
    }
  };

  const playLabel = t(playing ? '暂停' : '播放');
  const muteLabel = t(volume ? '静音' : '取消静音');
  const expandLabel = t(fullscreen ? '退出全屏' : '全屏');
  const showMenu = () => {
    menu.current?.showModal();
    setOpen(true);
  };

  return (
    <div
      ref={root}
      className={'media-surface' + (audio ? ' media-surface-audio' : '')}
      data-native={native && !!media}
      data-ready={!!media}
      data-controls-visible={audio || awake || !playing || open}
      data-portrait={ratio !== undefined && ratio < 1}
      style={ratio ? { '--media-ratio': ratio } as CSSProperties : undefined}
      role="group"
      tabIndex={media && !native ? 0 : undefined}
      aria-label={t(audio ? '音声播放器' : '视频播放器')}
      onPointerMove={reveal}
      onFocusCapture={reveal}
      onKeyDown={(event) => {
        if (!media || native || open || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const target = event.target as HTMLElement;
        const action = target.closest('.media-actions button');
        if (target !== root.current && target !== media && !action) return;
        if (action && event.key === ' ') return;
        const key = event.key.toLowerCase();
        if (key === ' ' || key === 'k') {
          if (!event.repeat) toggle();
        } else if (key === 'm') {
          if (!event.repeat) toggleMute(media);
        } else if (key === 'f' && canExpand) {
          if (!event.repeat) void expand();
        } else if (key === 'arrowup' || key === 'arrowdown') {
          setVolume(media, media.volume + (key === 'arrowup' ? .05 : -.05));
        } else if (!live && ['arrowleft', 'arrowright', 'j', 'l'].includes(key)) {
          const delta = key === 'j' ? -10 : key === 'l' ? 10 : key === 'arrowleft' ? -5 : 5;
          seekTo(media, media.currentTime + delta);
        } else return;
        event.preventDefault();
        reveal();
      }}
    >
      <div ref={picture} className="media-picture">{children}</div>
      {audio && (
        <div className="audio-now-playing">
          <div className="audio-artwork">
            {artwork || (
              <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <circle cx="50" cy="50" r="32" /><circle cx="50" cy="50" r="9" />
                <path d="M50 29a21 21 0 0 1 21 21M50 71a21 21 0 0 1-21-21" />
              </svg>
            )}
          </div>
          <div><strong>{title || t('音声')}</strong>{subtitle && <span>{subtitle}</span>}</div>
        </div>
      )}
      {boost && <span className="media-boost" role="status">2×</span>}
      {waiting && !native && <span className="media-waiting" role="status">{t('正在加载')}</span>}
      {media && !native && (
        <div className="media-control-layer">
          {!live && <MediaTimeline media={media} />}
          <div className="media-actions">
            {audio && !live && (
              <button className="media-rewind" type="button" aria-label={t('后退15秒')} onClick={() => seekTo(media, media.currentTime - 15)}>
                <Icon name="rewind" /><span>15</span>
              </button>
            )}
            <button className="media-play" type="button" onClick={toggle} title={playLabel} aria-label={playLabel} aria-keyshortcuts="Space K">
              <Icon name={playing ? 'pause' : 'play'} />
            </button>
            {audio && !live && (
              <button className="media-forward" type="button" aria-label={t('前进15秒')} onClick={() => seekTo(media, media.currentTime + 15)}>
                <Icon name="forward" /><span>15</span>
              </button>
            )}
            <div className="media-volume">
              <button type="button" title={muteLabel} aria-label={muteLabel} aria-keyshortcuts="M" onClick={() => toggleMute(media)}>
                <Icon name={volume ? 'sound' : 'mute'} />
              </button>
              <input type="range" aria-label={t('音量')} aria-valuetext={Math.round(volume * 100) + '%'} dir="ltr"
                min={0} max={1} step={.05} value={volume} onChange={(event) => setVolume(media, event.target.valueAsNumber)} />
            </div>
            {live && <span className="media-live">{t('直播')}</span>}
            <button type="button" className="media-options" title={t('播放设置')} aria-label={t('播放设置')} aria-haspopup="dialog"
              aria-expanded={open} onClick={showMenu}>
              {!live && <span dir="ltr">{rate}×</span>}
              <Icon name="settings" />
            </button>
            {canExpand && (
              <button type="button" title={expandLabel} aria-label={expandLabel} aria-keyshortcuts="F" onClick={() => void expand()}>
                <Icon name={fullscreen ? 'shrink' : 'expand'} />
              </button>
            )}
          </div>
        </div>
      )}
      {!media && showRecovery && <button type="button" className="media-recovery" onClick={showMenu}>{t('播放设置')}</button>}
      {/* Keep the caller's source selector mounted so automatic failover runs even while the dialog is closed. */}
      <dialog ref={menu} className="media-settings" aria-label={t('播放设置')} onClose={() => setOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) menu.current?.close(); }}>
        <div>
          <header>
            <div><strong>{t('播放设置')}</strong>{title && <p>{title}</p>}</div>
            <button type="button" aria-label={t('关闭')} onClick={() => menu.current?.close()}><Icon name="close" /></button>
          </header>
          {settings || (!live && media && (
            <label>
              {t('播放速度')}
              <select value={rate} onChange={(event) => {
                media.defaultPlaybackRate = media.playbackRate = Number(event.target.value);
              }}>
                {[.5, 1, 1.25, 1.5, 2].map((value) => <option key={value} value={value}>{value}×</option>)}
              </select>
            </label>
          ))}
          {media && <Captions media={media} onCaptionChange={onCaptionChange} />}
          {media && (
            <button type="button" onClick={() => { setNative(true); menu.current?.close(); }}>{t('使用浏览器播放控件')}</button>
          )}
        </div>
      </dialog>
      {native && media && (
        <button type="button" className="media-native-return" onClick={() => setNative(false)}>{t('恢复播放器控件')}</button>
      )}
      {error && <p className="media-control-error" role="alert">{error}</p>}
    </div>
  );
}
