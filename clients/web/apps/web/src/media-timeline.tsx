import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from './i18n.js';
import { clock } from './media-time.js';

export function seekTo(media: HTMLMediaElement, position: number) {
  if (!Number.isFinite(position) || !Number.isFinite(media.duration) || !media.duration) return;
  const next = Math.min(media.duration, Math.max(0, position));
  // Browsers round media clocks and range values differently, especially on touch release.
  if (Math.abs(media.currentTime - next) >= 0.001) media.currentTime = next;
}

function readTimeline(media: HTMLMediaElement) {
  const position = media.currentTime || 0;
  const duration = Number.isFinite(media.duration) ? media.duration : 0;
  const buffered = media.buffered;
  let through = position;
  // A later range may be separated by a gap. Only show the contiguous buffer.
  for (let i = 0; i < buffered.length; ++i) {
    if (buffered.start(i) <= position && position <= buffered.end(i)) {
      through = buffered.end(i);
      break;
    }
  }
  return { position, duration, through };
}

/** Keep time updates local. Dragging only previews a timestamp and never fetches preview frames. */
export function MediaTimeline({ media }: { media: HTMLMediaElement }) {
  const [timeline, setTimeline] = useState(() => readTimeline(media));
  const [preview, setPreview] = useState<number>();
  const drag = useRef<{ id: number; left: number; width: number; controller: AbortController } | null>(null);
  const { position, duration, through } = timeline;
  const shown = Math.min(preview ?? position, duration);
  const percent = (value: number) => (duration ? 100 * Math.min(1, value / duration) : 0) + '%';
  const target = (clientX: number) => {
    const track = drag.current!;
    return Math.min(1, Math.max(0, (clientX - track.left) / track.width)) * duration;
  };
  function cancel() {
    drag.current?.controller.abort();
    drag.current = null;
    setPreview(undefined);
  }

  useEffect(() => {
    const update = () => {
      const next = readTimeline(media);
      setTimeline((last) => last.position === next.position && last.duration === next.duration && last.through === next.through ? last : next);
    };
    const reset = () => { cancel(); update(); };
    const events = ['timeupdate', 'progress', 'durationchange', 'seeking', 'seeked', 'loadedmetadata'];
    events.forEach((event) => media.addEventListener(event, update));
    media.addEventListener('emptied', reset);
    reset();
    return () => {
      events.forEach((event) => media.removeEventListener(event, update));
      media.removeEventListener('emptied', reset);
      drag.current?.controller.abort();
    };
  }, [media]);

  return (
    <div className="media-progress" dir="ltr">
      <span>{clock(shown)}</span>
      <div
        className="media-track"
        data-preview={preview !== undefined}
        style={{ '--played': percent(shown), '--buffered': percent(through) } as CSSProperties}
      >
        <input
          type="range"
          aria-label={t('播放位置')}
          aria-valuetext={clock(shown)}
          min={0}
          max={duration || 1}
          step="any"
          value={shown}
          disabled={!duration}
          onPointerDown={(event) => {
            if (drag.current || !event.isPrimary || event.button !== 0 || !duration) return;
            event.preventDefault();
            const input = event.currentTarget;
            const { left, width } = input.getBoundingClientRect();
            if (!width) return;
            if (event.pointerType === 'mouse') input.closest<HTMLElement>('.media-surface')?.focus({ preventScroll: true });
            input.setPointerCapture(event.pointerId);
            const controller = new AbortController();
            const { signal } = controller;
            drag.current = { id: event.pointerId, left, width, controller };
            window.addEventListener('blur', cancel, { signal });
            document.addEventListener('visibilitychange', cancel, { signal });
            window.addEventListener('keydown', (key) => {
              if (key.key === 'Escape') key.preventDefault();
              if (key.key === 'Escape' || key.key === 'Tab') cancel();
            }, { signal });
            setPreview(target(event.clientX));
          }}
          onPointerMove={(event) => {
            if (drag.current?.id === event.pointerId) setPreview(target(event.clientX));
          }}
          onPointerUp={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            const pending = target(event.clientX);
            cancel();
            seekTo(media, pending);
            setTimeline(readTimeline(media));
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onBlur={cancel}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault();
              if (!drag.current) seekTo(media, position + (event.key === 'ArrowLeft' ? -5 : 5));
            }
          }}
          onChange={(event) => {
            // Keyboard and assistive technology changes have no pointer gesture.
            if (!drag.current && event.currentTarget === document.activeElement) {
              seekTo(media, event.currentTarget.valueAsNumber);
            }
          }}
        />
        {preview !== undefined && <span aria-hidden="true">{clock(shown)}</span>}
      </div>
      <span>{duration ? clock(duration) : '–:––'}</span>
    </div>
  );
}
