import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { StatusMessage } from '@hentai-park/design-system';
import { api } from './api.js';
import { tabId } from './native.js';
import { t } from './i18n.js';
import { errorMessage } from './page-ui.js';

/**
 * Non-destructive App Lock overlay: keeps <App /> mounted underneath so reading position,
 * media position, form drafts and cached shelves survive a lock.
 */
export function AppLockGate({ initialLocked = false, onUnlock, children }: {
  initialLocked?: boolean;
  onUnlock: () => void | Promise<boolean>;
  children: ReactNode;
}) {
  const [locked, setLocked] = useState(initialLocked);
  const revision = useRef(0);
  const needsCheck = useRef(initialLocked);
  const dialog = useRef<HTMLDialogElement>(null);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    if (!locked) return;
    // A positioned div cannot cover existing modal dialogs in the browser's top layer.
    const modal = dialog.current!;
    modal.showModal();
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    return () => modal.close();
  }, [locked]);

  const reveal = useCallback(async (id: number) => {
    if (id !== revision.current || !needsCheck.current) return;
    // Keep the modal up until settings changed in another tab have been applied.
    const allowed = await onUnlock();
    if (initialLocked || id !== revision.current || allowed !== true) return;
    needsCheck.current = false;
    setPin('');
    setError('');
    setLocked(false);
    window.dispatchEvent(new Event('hp:resume-read'));
  }, [initialLocked, onUnlock]);

  useEffect(() => {
    // A late heartbeat must never unlock an overlay raised by a newer event.
    const check = async (reportActivity: boolean) => {
      const id = ++revision.current;
      try {
        let result = reportActivity ? await api.activity(tabId, !document.hidden) : await api.session.get();
        if (id !== revision.current) return;
        if (reportActivity && !result.sessionId && !document.hidden) {
          // Legacy instances only included the lock flag on their heartbeat.
          result = await api.session.get();
        }
        if (id !== revision.current) return;
        if (result.authenticated === false) window.dispatchEvent(new Event('hp:unauthorized'));
        else if (result.locked === true && !needsCheck.current) window.dispatchEvent(new Event('hp:app-locked'));
        else if (result.locked === false) await reveal(id);
      } catch (reason) {
        if (id === revision.current && needsCheck.current) setError(errorMessage(reason));
      }
    };
    const activity = () => void check(true);
    const onLocked = () => {
      revision.current++;
      needsCheck.current = true;
      setLocked(true);
    };
    window.addEventListener('hp:app-locked', onLocked);
    activity();
    const timer = setInterval(() => {
      if (!document.hidden) activity();
      else void check(false);
    }, 15000);
    document.addEventListener('visibilitychange', activity);
    window.addEventListener('focus', activity);
    return () => {
      revision.current++;
      clearInterval(timer);
      window.removeEventListener('hp:app-locked', onLocked);
      document.removeEventListener('visibilitychange', activity);
      window.removeEventListener('focus', activity);
    };
  }, [reveal]);

  const unlock = async (event: FormEvent) => {
    event.preventDefault();
    if (!pin.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      const id = ++revision.current;
      const next = await api.session.unlock(pin.trim());
      setPin('');
      if (!next.locked) await reveal(id);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div aria-hidden={locked || undefined} inert={locked || undefined}>
        {children}
      </div>
      {locked ? (
        <dialog
          ref={dialog}
          className="app-lock-overlay session-gate"
          aria-label={t('应用锁')}
          onCancel={event => event.preventDefault()}
          onKeyDown={event => event.stopPropagation()}
        >
          <form className="app-lock-card" onSubmit={(e) => void unlock(e)}>
            <h2>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <rect x="4" y="10" width="16" height="12" rx="3" />
                <path d="M7.5 10V7a4.5 4.5 0 0 1 9 0v3M12 14v4" />
              </svg>
              {t('实例已锁定')}
            </h2>
            <p className="muted">{t('输入应用锁 PIN（或实例访问凭据）继续浏览，已打开的页面状态将完整保留。')}</p>
            <label>
              <span className="sr-only">{t('应用锁 PIN')}</span>
              <input
                type="password"
                autoFocus
                required
                autoComplete="current-password"
                placeholder={t('输入应用锁 PIN')}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
              />
            </label>
            {error ? <StatusMessage tone="danger" title={t('解锁失败')}>{error}</StatusMessage> : null}
            <div>
              <button type="submit" className="primary-link" disabled={busy || !pin.trim()}>
                {busy ? t('正在解锁…') : t('解锁')}
              </button>
            </div>
          </form>
        </dialog>
      ) : null}
    </>
  );
}
