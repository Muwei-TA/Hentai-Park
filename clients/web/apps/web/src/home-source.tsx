import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import type { ApiWork, Source, DiscoveryShelf } from './api.js';
import { navigateClick } from './app/app-context.js';
import { browseSession, pauseHiddenShelf } from './browse-session-cache.js';
import { ContentShelf } from './browse-ui.js';
import { useImageVisibility } from './cover-image.js';
import { pluginText, t } from './i18n.js';
import { errorMessage } from './page-ui.js';
import { usePreferences } from './preferences.js';

type ShelfProps = {
  source: Source;
  navigate: (url: string) => void;
  renderItem: (work: ApiWork) => ReactNode;
};

export function HomeSource({
  source, visible, directory, hiddenWorks = false, saving = false, onToggleHidden, navigate, renderItem,
}: ShelfProps & {
  visible: boolean;
  directory: boolean;
  hiddenWorks?: boolean;
  saving?: boolean;
  onToggleHidden?: () => void;
}) {
  const prefs = usePreferences();
  const directoryOnly = directory || prefs.settings.dataSavingMode !== 'off';
  const manifest = source.manifest ?? {};
  const capabilities = manifest.capabilities as Record<string, unknown> | undefined;
  const feeds = manifest.feeds as Array<{ key: string; options?: Array<{ key: string; default?: unknown }> }> | undefined;
  const feed = String(manifest.defaultFeed ?? feeds?.[0]?.key ?? '');
  const canLoad = visible && prefs.ready && !directoryOnly && !hiddenWorks && capabilities?.feed === true && !!feed;
  const { frame, ready } = useImageVisibility<HTMLElement>(canLoad);
  useEffect(() => {
    if (!canLoad) pauseHiddenShelf(source.source);
  }, [canLoad, source.source]);

  if (!visible) return null;
  const name = pluginText(manifest, String(manifest.name ?? source.source));
  const href = '/source/' + encodeURIComponent(source.source);
  if (directoryOnly) {
    return (
      <a className="source-directory-card" href={href} onClick={event => navigateClick(event, navigate, href)}>
        <span>{name}</span>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="m9 5 7 7-7 7" />
        </svg>
      </a>
    );
  }

  const options = Object.fromEntries((feeds?.find(item => item.key === feed)?.options ?? [])
    .filter(option => option.default !== undefined).map(option => [option.key, option.default]));
  const albumHref = feed && capabilities?.album === true
    ? '/album/' + encodeURIComponent(source.source) + '?scope=' + encodeURIComponent(JSON.stringify({ feed, options }))
    : undefined;
  const channelHref = '/channel/' + encodeURIComponent(source.source);
  const mediaKind = manifest.isPlayable === true || manifest.type === 'video' ? 'video' : String(manifest.type ?? 'comic');
  const toggleLabel = t(hiddenWorks ? '显示该站点的作品并自动加载' : '隐藏该站点的作品并停止自动加载');

  return (
    <section ref={frame} className="source-shelves" data-home-source={source.source}>
      <div className="section-header source-heading">
        <h2><a href={href} onClick={event => navigateClick(event, navigate, href)}>{name}</a></h2>
        <div className="source-heading-actions">
          {albumHref && <a href={albumHref} onClick={event => navigateClick(event, navigate, albumHref)}>{t('打开相册')}</a>}
          {capabilities?.feed === true && onToggleHidden && (
            <button
              className="source-visibility" disabled={saving} aria-pressed={hiddenWorks}
              aria-label={toggleLabel} title={toggleLabel} onClick={onToggleHidden}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
                <circle cx="12" cy="12" r="3" />
                {hiddenWorks && <path d="m3 3 18 18" />}
              </svg>
            </button>
          )}
          <a href={href} onClick={event => navigateClick(event, navigate, href)}>{t('进入站点')}</a>
        </div>
      </div>
      {canLoad ? (
        ready ? (
          <HomeFeed
            source={source} name={name} feed={feed} filters={JSON.stringify(options)}
            mediaKind={mediaKind} navigate={navigate} renderItem={renderItem}
          />
        ) : <HomeShelfSkeleton mediaKind={mediaKind} active={false} />
      ) : hiddenWorks ? null : capabilities?.subscription ? (
        <div className="source-feed-actions">
          <a className="chip" href={channelHref} onClick={event => navigateClick(event, navigate, channelHref)}>{t('打开频道')}</a>
          <p className="muted">{t('此站点不提供公开推荐，使用上方的可用入口浏览。')}</p>
        </div>
      ) : (
        <p className="muted">{t(capabilities?.reverseSearch || capabilities?.metadataSearch || manifest.rankingOnly
          ? '此站点不提供公开推荐，使用上方的可用入口浏览。'
          : '此来源不提供公开目录，可从已收藏作品或作品直达链接进入。')}</p>
      )}
    </section>
  );
}

/** Only shelves that have entered the viewport open a persistent feed or subscribe to its updates. */
function HomeFeed({ source, name, feed, filters, mediaKind, navigate, renderItem }: ShelfProps & {
  name: string;
  feed: string;
  filters: string;
  mediaKind: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const identity = JSON.stringify([source.source, source.updatedAt, source.enabled, source.installed, source.manifest, feed, filters]);
  const session = useMemo(() => browseSession(source, feed, filters), [identity]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const { pages, loading, error } = snapshot;
  const hasPages = pages.length > 0;
  useEffect(() => session.retainVisibleShelf(), [session]);
  useEffect(() => {
    if (!error) void session.load();
  }, [session, snapshot, error]);

  useLayoutEffect(() => {
    const track = root.current?.querySelector<HTMLElement>('.shelf-carousel .shelf-track');
    if (!track) return;
    const key = JSON.stringify([source.source, feed, filters]);
    const saved = window.history.state?.hpShelfOffsets?.[key];
    track.scrollLeft = Number.isFinite(saved) ? saved : session.scrollLeft;
    const save = () => {
      if (track.isConnected && track.clientWidth) session.scrollLeft = track.scrollLeft;
    };
    const saveEntry = () => {
      if (!track.getClientRects().length) return;
      const state = window.history.state ?? {};
      window.history.replaceState({ ...state, hpShelfOffsets: { ...state.hpShelfOffsets, [key]: track.scrollLeft } }, '');
    };
    track.addEventListener('scroll', save, { passive: true });
    window.addEventListener('hp:before-navigate', saveEntry);
    return () => {
      track.removeEventListener('scroll', save);
      window.removeEventListener('hp:before-navigate', saveEntry);
    };
  }, [session, hasPages, source.source, feed, filters]);

  const items = useMemo(() => {
    const seen = new Set<string>();
    const unique: ApiWork[] = [];
    for (const page of pages) {
      // Sections precede ungrouped works. Full source pages retain their section boundaries.
      const grouped = page.sections?.flatMap(section => section.items) ?? [];
      const groupedIds = new Set(grouped.map(item => item.workId));
      for (const item of [...grouped, ...page.items.filter(item => !groupedIds.has(item.workId))]) {
        const key = JSON.stringify([item.source, item.workId]);
        if (!seen.has(key)) {
          seen.add(key);
          unique.push(item);
        }
      }
    }
    return unique;
  }, [pages]);
  const shelf: DiscoveryShelf = { key: source.source, source: source.source, feedKey: feed, title: name, items };
  const nextCursor = pages.at(-1)?.page.nextCursor;
  const loadNext = useCallback(() => { if (nextCursor) void session.load(true); }, [nextCursor, session]);

  return (
    <div ref={root} aria-busy={loading}>
      {hasPages ? (
        <ContentShelf
          shelf={shelf} heading={false} local navigate={navigate} renderItem={renderItem}
          onReachEnd={nextCursor && !loading && !error ? loadNext : undefined}
        />
      ) : !error ? <HomeShelfSkeleton mediaKind={mediaKind} active /> : null}
      {error ? (
        <div className="source-feed-status" role="status">
          <p>{errorMessage(error)}</p>
          <button className="chip" onClick={() => void session.retry()}>{t('重试')}</button>
        </div>
      ) : null}
    </div>
  );
}

function HomeShelfSkeleton({ mediaKind, active }: { mediaKind: string; active: boolean }) {
  // One placeholder reserves the same row height until the shelf enters the viewport.
  return (
    <div className={'shelf-track shelf-' + mediaKind + ' shelf-loading'} role="status" aria-label={t('正在加载')}>
      {Array.from({ length: active ? 8 : 1 }, (_, key) => <div key={key} aria-hidden="true" className="shelf-item" />)}
    </div>
  );
}
