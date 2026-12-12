import { useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { t } from './i18n.js';
import './reader-progress.css';

type ReaderProgressProps = {
  label: string;
  value: number;
  min: number;
  max: number;
  percent?: boolean;
  rtl?: boolean;
  atStart: boolean;
  atEnd: boolean;
  turn: (direction: number) => void;
  seek: (value: number) => void;
};

/** Pointer scrubbing is local until release. Keyboard and assistive changes apply immediately. */
export function useReadingRange(value: number, commitValue: (next: number) => void) {
  const drag = useRef<number | undefined>(undefined);
  const [preview, setPreview] = useState<number>();
  const finish = (event: PointerEvent<HTMLInputElement>, commit: boolean) => {
    if (drag.current !== event.pointerId) return;
    drag.current = undefined;
    setPreview(undefined);
    if (commit && event.currentTarget.valueAsNumber !== value) commitValue(event.currentTarget.valueAsNumber);
  };
  const range = {
    value: preview ?? value,
    onPointerDown(event: PointerEvent<HTMLInputElement>) {
      if (!event.isPrimary || event.button !== 0) return;
      drag.current = event.pointerId;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onChange(event: ChangeEvent<HTMLInputElement>) {
      if (drag.current !== undefined) setPreview(event.currentTarget.valueAsNumber);
      else commitValue(event.currentTarget.valueAsNumber);
    },
    onPointerUp: (event: PointerEvent<HTMLInputElement>) => finish(event, true),
    onPointerCancel: (event: PointerEvent<HTMLInputElement>) => finish(event, false),
    onLostPointerCapture: (event: PointerEvent<HTMLInputElement>) => finish(event, false),
  };
  return { range, preview };
}

export function ReaderProgress({ label, value, min, max, percent, rtl, atStart, atEnd, turn, seek }: ReaderProgressProps) {
  const { range, preview } = useReadingRange(value, seek);
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const shown = Math.max(min, Math.min(range.value, max));
  const text = percent ? shown + '%' : shown + ' / ' + max;
  const finishEdit = () => {
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };
  // A short touch track can have fewer pixels than a long book has pages.
  if (editing) return (
    <form
      className="reader-seek-row"
      dir="ltr"
      onSubmit={event => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem('position') as HTMLInputElement;
        if (input.valueAsNumber !== value) seek(input.valueAsNumber);
        finishEdit();
      }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        finishEdit();
      }}
    >
      <button type="button" aria-label={t('取消')} title={t('取消')} onClick={finishEdit}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></svg>
      </button>
      <input
        autoFocus
        required
        type="number"
        name="position"
        inputMode="numeric"
        aria-label={label}
        min={min}
        max={max}
        defaultValue={shown}
        onFocus={event => event.currentTarget.select()}
      />
      <span>{percent ? '%' : '/ ' + max}</span>
      <button type="submit" aria-label={label} title={label}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m4 12 5 5L20 6" /></svg>
      </button>
    </form>
  );
  return (
    <div className="reader-seek-row" dir={rtl ? 'rtl' : 'ltr'}>
      <button type="button" aria-label={t('上一页')} title={t('上一页')} disabled={atStart} onClick={() => turn(-1)}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7" /></svg>
      </button>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={text}
        min={min}
        max={max}
        {...range}
        value={shown}
        disabled={min === max}
      />
      <button
        type="button"
        className="reader-position"
        ref={trigger}
        title={label}
        aria-label={label + ' · ' + text}
        disabled={min === max}
        onClick={() => setEditing(true)}
        style={{ minWidth: percent ? '5ch' : (2 * String(max).length + 2) + 'ch' }}
      >
        <span dir="ltr" aria-live={preview === undefined ? 'polite' : 'off'}>{text}</span>
      </button>
      <button type="button" aria-label={t('下一页')} title={t('下一页')} disabled={atEnd} onClick={() => turn(1)}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7" /></svg>
      </button>
    </div>
  );
}
