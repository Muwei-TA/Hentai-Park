import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useReadingChrome } from './reading-chrome.js';
import { t } from './i18n.js';

/** Auxiliary reading controls stay available without displacing mobile content. */
export function ReaderTools({ title, children, focusPanel = false }: {
  title: string;
  children: ReactNode;
  focusPanel?: boolean;
}) {
  const chrome = useReadingChrome();
  const [open, setOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    // The novel panel manages its own focus to preserve a pending text selection.
    if (!chrome.mobile || !chrome.open || !focusPanel) return;
    const previous = document.activeElement;
    close.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [chrome.mobile, chrome.open, focusPanel]);

  useEffect(() => {
    if (!open || chrome.mobile) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
      if (summary.current?.parentElement?.contains(document.activeElement)) summary.current.focus({ preventScroll: true });
      setOpen(false);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [open, chrome.mobile]);

  return (
    <details
      className="reader-tools"
      open={chrome.mobile ? chrome.open : open}
      onToggle={event => {
        if (!chrome.mobile) setOpen(event.currentTarget.open);
      }}
    >
      <summary ref={summary}>{title}</summary>
      <div className="reader-tools-body">
        {chrome.mobile ? (
          <header className="reader-panel-heading">
            <strong>{title}</strong>
            <button type="button" ref={close} className="chip" onClick={chrome.toggle}>{t('关闭')}</button>
          </header>
        ) : null}
        {children}
      </div>
    </details>
  );
}
