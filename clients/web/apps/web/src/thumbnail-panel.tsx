import { useEffect, useRef, useState } from 'react';
import { directImageUrl, mediaUrl, request, type MediaTokenRequest } from './api.js';
import { navigateClick } from './app/app-context.js';
import { useImageVisibility } from './cover-image.js';
import { t } from './i18n.js';
import { useMediaGrant } from './media-grant.js';

export type Thumbnail = {
  index?: number;
  width?: number;
  height?: number;
  offsetX?: number;
  offsetY?: number;
  mediaAuthorization: MediaTokenRequest;
};

const emptyThumbnails: Thumbnail[] = [];
const identity = (item: Thumbnail) => JSON.stringify([
  item.index, item.mediaAuthorization.resourceKey, item.offsetX, item.offsetY,
]);

function ThumbnailImage({ item, page, href, navigate, attempt, retry }: {
  item: Thumbnail;
  page: number;
  attempt: number;
  retry: () => void;
  href?: string;
  navigate?: (href: string) => void;
}) {
  const { frame, ready } = useImageVisibility(true);
  const [failed, setFailed] = useState(false);
  // Sprites share a session-scoped direct URL. Cropping each tile must not issue
  // another authorization or create another renewal timer for the same sheet.
  const direct = directImageUrl(item.mediaAuthorization);
  const grant = useMediaGrant(ready && !direct ? item.mediaAuthorization : undefined, attempt);
  let url = direct ?? (grant.token ? mediaUrl(grant.token) : undefined);
  if (direct && attempt) {
    const target = new URL(direct, window.location.href);
    target.searchParams.set('retry', String(attempt));
    url = target.href;
  }

  const alt = t('页面预览') + ' ' + page;
  const unavailable = Boolean(grant.error) || failed;
  const content = !ready ? null : unavailable ? <span>{alt}</span> : !url ? (
    <span role="status">{t('正在读取图片')}</span>
  ) : item.width && item.height ? (
    <svg role="img" aria-label={alt} viewBox={`${item.offsetX ?? 0} ${item.offsetY ?? 0} ${item.width} ${item.height}`}>
      <image href={url} onError={() => setFailed(true)} />
    </svg>
  ) : (
    <img src={url} alt={alt} decoding="async" onError={() => setFailed(true)} />
  );

  return (
    <div className="work-thumbnail-link" ref={frame}>
      {href ? (
        <a href={href} aria-label={t('阅读第') + page + t('页')}
          onClick={event => { if (navigate) navigateClick(event, navigate, href); }}>
          {content}
        </a>
      ) : content}
      {unavailable && (
        <button type="button" className="chip" onClick={retry}>{t('重试图片')}</button>
      )}
    </div>
  );
}

export function ThumbnailPanel({ source, workId, available, total, readHref, navigate, initialItems = emptyThumbnails }: {
  source: string;
  workId: string;
  available: boolean;
  total?: number;
  readHref?: string;
  navigate?: (href: string) => void;
  initialItems?: Thumbnail[];
}) {
  const [items, setItems] = useState(initialItems);
  const [visible, setVisible] = useState(20);
  const [hasNext, setHasNext] = useState(available);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [automatic, setAutomatic] = useState(false);
  const [attempts, setAttempts] = useState(new Map<string, number>());
  const active = useRef<AbortController | undefined>(undefined);
  const sentinel = useRef<HTMLDivElement>(null);
  const seen = useRef(new Set<string>());
  const base = '/api/v1/works/' + [source, workId].map(encodeURIComponent).join('/');

  useEffect(() => {
    seen.current = new Set(initialItems.map(identity));
    setAttempts(previous => previous.size ? new Map() : previous);
    setItems(initialItems);
    setPage(1);
    setVisible(20);
    setAutomatic(false);
    setError('');
    setBusy(false);
    setHasNext(available && (total === undefined || initialItems.length < total));
    return () => {
      active.current?.abort();
      active.current = undefined;
    };
  }, [base, available, total, initialItems]);

  const more = async () => {
    if (active.current) return;
    setAutomatic(true);
    if (visible < items.length) {
      setVisible(n => n + 40);
      return;
    }
    if (!hasNext) return;
    const abort = new AbortController();
    active.current = abort;
    setBusy(true);
    setError('');
    try {
      const value = await request<{ items: Thumbnail[]; hasNext: boolean }>(
        base + '/thumbnails?page=' + page, { signal: abort.signal },
      );
      if (abort.signal.aborted) return;
      const fresh: Thumbnail[] = [];
      for (const item of value.items) {
        const key = identity(item);
        if (seen.current.has(key)) continue;
        seen.current.add(key);
        fresh.push(item);
      }
      if (!fresh.length && value.hasNext) throw new Error(t('来源未返回新的页面预览，请重试。'));
      setItems(previous => [...previous, ...fresh]);
      setVisible(n => n + fresh.length);
      setPage(n => n + 1);
      setHasNext(value.hasNext);
    } catch (reason) {
      if (!abort.signal.aborted) setError(String(reason));
    } finally {
      if (!abort.signal.aborted) {
        active.current = undefined;
        setBusy(false);
      }
    }
  };

  useEffect(() => {
    const target = sentinel.current;
    if (!target || !automatic || busy || error || (visible >= items.length && !hasNext) ||
        typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        void more();
      }
    }, { rootMargin: '200px' });
    observer.observe(target);
    return () => observer.disconnect();
  }, [automatic, busy, error, visible, items.length, hasNext, page]);

  if (!items.length && !available && !error) return null;
  return (
    <section className="work-thumbnail-section">
      <h2>{t('页面预览')}</h2>
      <div className="work-thumbnail-grid">
        {items.slice(0, visible).map((item, index) => {
          const number = (item.index ?? index) + 1;
          const sheet = item.mediaAuthorization.authorizationId;
          const attempt = attempts.get(sheet) ?? 0;
          return (
            <figure key={sheet + ':' + index}>
              <ThumbnailImage
                key={attempt}
                item={item}
                page={number}
                href={readHref ? readHref + '?page=' + number : undefined}
                navigate={navigate}
                attempt={attempt}
                retry={() => setAttempts(current => new Map(current).set(sheet, attempt + 1))}
              />
              <figcaption>{number}</figcaption>
            </figure>
          );
        })}
      </div>
      <div ref={sentinel} />
      {busy && <p role="status">{t('正在读取页面预览')}</p>}
      {error ? (
        <p role="status">{error}<button className="chip" onClick={() => void more()}>{t('重试')}</button></p>
      ) : (visible < items.length || hasNext) && (
        <button className="chip" disabled={busy} onClick={() => void more()}>{t('加载更多预览')}</button>
      )}
    </section>
  );
}
