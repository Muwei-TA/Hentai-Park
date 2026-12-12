import { memo, useEffect, useRef, useState, type RefObject } from 'react';
import { t } from './i18n.js';
import { TranslateText } from './language-tools.js';
import { seekTo } from './media-timeline.js';

function cueText(cue: TextTrackCue) {
  return 'text' in cue ? String(cue.text) : '';
}

/** The browser owns the cue list. Only build row elements while the transcript is expanded. */
const CueRows = memo(function CueRows({ media, track, count }: {
  media: HTMLMediaElement;
  track: TextTrack;
  count: number;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const rows = list.current!;
    let previous: Element | undefined;
    const highlight = () => {
      const active = track.activeCues?.[0];
      const index = active && track.cues ? Array.prototype.indexOf.call(track.cues, active) : -1;
      previous?.classList.remove('active');
      previous?.removeAttribute('aria-current');
      previous = rows.children[index];
      previous?.classList.add('active');
      previous?.setAttribute('aria-current', 'true');
    };
    track.addEventListener('cuechange', highlight);
    highlight();
    return () => {
      track.removeEventListener('cuechange', highlight);
      previous?.classList.remove('active');
      previous?.removeAttribute('aria-current');
    };
  }, [track, count]);

  return (
    <div className="voice-cue-list" ref={list}>
      {Array.from(track.cues ?? [], (cue, index) => (
        <button key={index} type="button" className="voice-cue-row" onClick={() => {
          seekTo(media, cue.startTime);
          void media.play().catch(() => {});
        }}>
          <small dir="ltr">{Math.floor(cue.startTime / 60)}:{String(Math.floor(cue.startTime % 60)).padStart(2, '0')}</small>
          <span>{cueText(cue)}</span>
        </button>
      ))}
    </div>
  );
});

export function AudioTranscript({ mediaRef, selected, translate }: {
  mediaRef: RefObject<HTMLMediaElement | null>;
  selected: number;
  translate: boolean;
}) {
  const [text, setText] = useState('');
  const [count, setCount] = useState(0);
  const [track, setTrack] = useState<TextTrack>();
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;
    let current: TextTrack | undefined;
    const sync = () => {
      setCount(current?.cues?.length ?? 0);
      setText(Array.from(current?.activeCues ?? [], cueText).join('\n'));
    };
    const configure = () => {
      current?.removeEventListener('cuechange', sync);
      current = media.textTracks[selected];
      for (const entry of media.textTracks) entry.mode = entry === current ? 'hidden' : 'disabled';
      current?.addEventListener('cuechange', sync);
      setTrack(current);
      sync();
    };
    media.textTracks.addEventListener('addtrack', configure);
    media.addEventListener('loadedmetadata', configure);
    // An external WebVTT file may arrive after the audio is already paused and ready.
    media.addEventListener('load', sync, true);
    media.addEventListener('seeked', sync);
    configure();
    return () => {
      media.textTracks.removeEventListener('addtrack', configure);
      media.removeEventListener('loadedmetadata', configure);
      media.removeEventListener('load', sync, true);
      media.removeEventListener('seeked', sync);
      current?.removeEventListener('cuechange', sync);
    };
  }, [mediaRef, selected]);

  if (selected < 0) return null;
  return (
    <>
      <p>{text || t('当前时间没有字幕')}</p>
      {text && translate && <TranslateText text={text} />}
      {track && count > 0 && (
        <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
          <summary>{t('字幕时间轴')} ({count})</summary>
          {expanded && mediaRef.current && <CueRows track={track} count={count} media={mediaRef.current} />}
        </details>
      )}
    </>
  );
}
