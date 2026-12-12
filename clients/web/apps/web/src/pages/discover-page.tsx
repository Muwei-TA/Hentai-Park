import { useContext, useEffect, useState, type ReactNode } from 'react';
import { EmptyState, StatusMessage, confirmAction, showToast } from '@hentai-park/design-system';
import { api, historyScopeKey, type ApiWork, type Source } from '../api.js';
import { SourceCatalog, navigateClick } from '../app/app-context.js';
import { Arrow, FeatureIcon, categoryInScope, categoryLabels, domainHref, domainOrder } from '../browse-ui.js';
import { refreshBrowseSessions } from '../browse-session-cache.js';
import { HomeSourcePicker, useHomePreferences } from '../home-preferences.js';
import { siteResponseTimes } from '../site-speed.js';
import { HomeSource } from '../home-source.js';
import { t } from '../i18n.js';
import { errorMessage, useAsync, useServerVersion } from '../page-ui.js';
import { usePreferences } from '../preferences.js';
import { SearchBox } from '../shared/search-combobox.js';
import { WorkCard } from '../shared/work-card.js';
import { isWorkBlocked } from '@hentai-park/domain-model';
import { DiscoveryTranslation, useDiscoveryTranslation } from '../discovery-translation.js';

import { useShelfScroll } from '../shelf-scroll.js';
import { clock } from '../media-time.js';

function DomainNavigation({children, identity}: {children: ReactNode; identity: string}) {
  const {track, edges, move} = useShelfScroll<HTMLElement>(identity, 'links');
  return (
    <div className="domain-rail">
      <nav className="domain-nav" aria-label={t('内容领域')} ref={track}>{children}</nav>
      {edges.scrollable && (
        <div className="domain-pager">
          <button type="button" disabled={edges.start} onClick={() => move(-1)} aria-label={t('向前浏览') + ' · ' + t('内容领域')}><Arrow previous /></button>
          <button type="button" disabled={edges.end} onClick={() => move(1)} aria-label={t('向后浏览') + ' · ' + t('内容领域')}><Arrow /></button>
        </div>
      )}
    </div>
  );
}

export function DiscoverPage({
  navigate,
  category,
  sitesOnly = false,
  homeMenu,
}: {
  navigate: (to: string) => void;
  category?: string;
  sitesOnly?: boolean;
  homeMenu?: ReactNode;
}) {
  const homePreferences = useHomePreferences();
  const translation = useDiscoveryTranslation();
  const prefs = usePreferences();
  const historyVersion = useServerVersion(['chapter.progressed', 'work.updated', 'account.updated']);
  const params = new URLSearchParams(window.location.search);
  const urlDim = params.get('dimension');
  const urlMedia = params.get('media');
  const savedDim = typeof prefs.settings.homeDimension === 'string' ? prefs.settings.homeDimension : 'all';
  const savedMedia = typeof prefs.settings.homeMedia === 'string' ? prefs.settings.homeMedia : 'all';
  const dimension = ['twoD', 'threeD'].includes(urlDim ?? '')
    ? urlDim!
    : ['twoD', 'threeD'].includes(savedDim)
      ? savedDim
      : 'all';
  const media = ['image', 'video', 'voice', 'other'].includes(urlMedia ?? '')
    ? urlMedia!
    : ['image', 'video', 'voice', 'other'].includes(savedMedia)
      ? savedMedia
      : 'all';

  const ordered = Array.isArray(prefs.settings.domainOrder) ? (prefs.settings.domainOrder as string[]) : [];
  const selected = Array.isArray(prefs.settings.homeCategories) ? (prefs.settings.homeCategories as string[]) : [];
  const categories = [
    ...ordered.filter((value) => domainOrder.includes(value)),
    ...domainOrder.filter((value) => !ordered.includes(value)),
  ].filter(
    (value) =>
      categoryInScope(value, dimension, media) &&
      (category || sitesOnly || !selected.length || selected.includes(String(value))),
  );
  const scopeCategories = !prefs.ready ? [] : category ? categories.filter((value) => value === category) : categories;
  const scope = scopeCategories.join(',');

  const destination = (value?: string, sites = false) => {
    const query = new URLSearchParams();
    if (dimension !== 'all') query.set('dimension', dimension);
    if (media !== 'all') query.set('media', media);
    return (sites ? '/sites' : value ? domainHref(value) : '/discover') + (query.size ? '?' + query : '');
  };

  const setScope = (name: 'dimension' | 'media', value: string) => {
    void prefs.save(name === 'dimension' ? { homeDimension: value } : { homeMedia: value });
    const query = new URLSearchParams(window.location.search);
    if (value === 'all') query.delete(name);
    else query.set(name, value);
    const nextDimension = name === 'dimension' ? value : dimension;
    const nextMedia = name === 'media' ? value : media;
    const nextCategory = category && categoryInScope(category, nextDimension, nextMedia) ? category : undefined;
    navigate((sitesOnly ? '/sites' : nextCategory ? domainHref(nextCategory) : '/discover') + (query.size ? '?' + query : ''));
  };

  const [retries, setRetries] = useState(0);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [hiddenHistory, setHiddenHistory] = useState<string[]>([]);
  const [removingHistory, setRemovingHistory] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);
  const [historyRefresh, setHistoryRefresh] = useState(0);

  useEffect(() => {
    if (prefs.ready) {
      setExpanded(Array.isArray(prefs.settings.homeExpandedDomains) ? (prefs.settings.homeExpandedDomains as string[]) : []);
    }
  }, [prefs.ready, prefs.settings.homeExpandedDomains]);

  const sources = useContext(SourceCatalog);
  const [knownSources, setKnownSources] = useState<Source[]>([]);
  useEffect(() => {
    if (sources.data) setKnownSources(sources.data);
  }, [sources.data]);

  /* Zero-scrape Continue Reading strip: uses enriched SQLite fields from GET /api/v1/history directly! */
  const history = useAsync(
    async () => {
      if (sitesOnly) return [];
      const page = await api.history({ categories: scope, limit: 20, uniqueWorks: true });
      return page.items.map((entry) => {
        const work: ApiWork | undefined = entry.workTitle
          ? {
              source: entry.source,
              workId: entry.workId,
              subtitle: entry.chapterTitle ?? undefined,
              title: entry.workTitle,
              sourceUrl: '',
              mediaKind: entry.mediaKind ?? 'comic',
              version: 1,
              updatedAt: entry.updatedAt ?? '',
              category: entry.category ?? 'comic',
              coverAuthorization: entry.coverAuthorization,
              capabilities: {} as ApiWork['capabilities'],
            }
          : undefined;
        return { entry, work };
      });
    },
    [scope, retries, sitesOnly],
    undefined,
    { refreshKey: historyVersion + historyRefresh, cacheKey: 'home-history:' + JSON.stringify([scope, sitesOnly]) },
  );

  useEffect(() => setHiddenHistory([]), [scope, sitesOnly]);
  const visibleHistory = (history.data ?? []).filter(({ entry, work }) =>
    !hiddenHistory.includes(historyScopeKey(entry)) && !(work && isWorkBlocked(work, prefs.settings)),
  );

  const removeHistory = async (key: string, title: string) => {
    if (removingHistory) return;
    setRemovingHistory(key);
    try {
      if (!await confirmAction({
        title: t('删除所选访问记录？收藏、已读状态和下载文件都会保留。'),
        description: title,
        confirmLabel: t('删除'),
        danger: true,
      })) return;
      await api.deleteHistoryEntries([key]);
      setHiddenHistory((value) => [...value, key]);
      window.dispatchEvent(new Event('hp:invalidate'));
    } catch (error) {
      showToast(errorMessage(error), 'danger');
    } finally {
      setRemovingHistory(undefined);
    }
  };

  const { track: continueTrack, edges: historyEdges, move: moveHistory } = useShelfScroll<HTMLDivElement>(
    JSON.stringify([visibleHistory.length, visibleHistory[0]?.entry.source, visibleHistory[0]?.entry.workId]), 'cards',
  );

  const sourcePositions = new Map(homePreferences.order.map((source, index) => [source, index]));
  const responseTimes = siteResponseTimes();
  const baselinePositions = new Map(
    (sources.data ?? knownSources).map((source, index) => [source.source, source.defaultOrder ?? index]),
  );
  const enabled = (sources.data ?? knownSources)
    .filter((item) => item.installed !== false && item.enabled)
    .sort(
      (a, b) =>
        (responseTimes?.get(a.source) ?? Number.MAX_SAFE_INTEGER) -
          (responseTimes?.get(b.source) ?? Number.MAX_SAFE_INTEGER) ||
        (sourcePositions.get(a.source) ?? Number.MAX_SAFE_INTEGER) -
          (sourcePositions.get(b.source) ?? Number.MAX_SAFE_INTEGER) ||
        (baselinePositions.get(a.source) ?? Number.MAX_SAFE_INTEGER) -
          (baselinePositions.get(b.source) ?? Number.MAX_SAFE_INTEGER),
    );
  const selectedSources = enabled.filter((item) => scopeCategories.includes(String(item.manifest?.category ?? 'other')));
  const metadataSources = enabled.filter((item) => {
    const manifest = item.manifest ?? {};
    const cap = manifest.capabilities as Record<string, unknown> | undefined;
    return (
      (manifest.metadataOnly === true || (manifest.rankingOnly === true && cap?.metadataDetail === true)) &&
      (scopeCategories.includes(String(manifest.category)) ||
        (Array.isArray(manifest.rankings) &&
          manifest.rankings.some((board: { category?: string }) => scopeCategories.includes(board.category ?? ''))))
    );
  });
  const utilitySources = selectedSources.filter(
    (item) => item.manifest?.rankingOnly === true || item.manifest?.reverseSearchOnly === true,
  );
  const searchable = selectedSources.filter((item) => {
    const cap = item.manifest?.capabilities as Record<string, unknown> | undefined;
    return !item.manifest?.metadataOnly && cap?.search === true;
  });

  const search = (query: string) => {
    const next = new URLSearchParams({ q: query });
    if (category) next.set('category', category);
    if (dimension !== 'all' || media !== 'all') {
      for (const item of searchable) next.append('sources', item.source);
    }
    navigate('/search?' + next);
  };

  const refreshHome = async () => {
    if (refreshing || !prefs.ready || prefs.settings.dataSavingMode !== 'off') return;
    setRefreshing(true);
    try {
      const feeds = selectedSources.filter(({ source, manifest }) =>
        !homePreferences.hidden.includes(source) &&
        (manifest?.capabilities as Record<string, unknown> | undefined)?.feed === true,
      );
      setHistoryRefresh(value => value + 1);
      const failures = await refreshBrowseSessions(feeds.map(item => item.source));
      if (failures) showToast(t('部分站点暂不可用'), 'danger');
      else showToast(t('已刷新推荐内容'), 'success');
    } catch (error) {
      showToast(errorMessage(error), 'danger');
    } finally {
      setRefreshing(false);
    }
  };

  const rankSources = selectedSources.filter(
    (item) => Array.isArray(item.manifest?.rankings) && item.manifest.rankings.length,
  );
  const reverseAvailable = enabled.some(
    (item) => (item.manifest?.capabilities as Record<string, unknown> | undefined)?.reverseSearch === true,
  );

  const domainNav = (
    <DomainNavigation identity={JSON.stringify([category, categories])}>
      {!category ? (
        <a href="/subscriptions" onClick={(event) => navigateClick(event, navigate, '/subscriptions')}>
          {t('订阅')}
        </a>
      ) : (
        <a href={destination()} onClick={(event) => navigateClick(event, navigate, destination())}>
          {t('全部')}
        </a>
      )}
      {categories.map((value) => (
        <a
          key={value}
          className={category === value ? 'active' : ''}
          aria-current={category === value ? 'page' : undefined}
          href={destination(value)}
          onClick={(event) => navigateClick(event, navigate, destination(value))}
        >
          {t(categoryLabels[value] ?? value)}
        </a>
      ))}
      {category ? (
        <a href="/subscriptions" onClick={(event) => navigateClick(event, navigate, '/subscriptions')}>
          {t('订阅')}
        </a>
      ) : null}
    </DomainNavigation>
  );

  useEffect(() => {
    document
      .querySelector<HTMLElement>('.domain-nav [aria-current="page"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [category, dimension, media]);

  const status = (loading: boolean, error: unknown) =>
    loading ? (
      <p role="status">{t('正在加载')}</p>
    ) : error ? (
      <StatusMessage tone="danger" title={t('此分区暂不可用')}>
        {errorMessage(error)}
        <button
          className="chip"
          onClick={() => {
            setRetries((value) => value + 1);
            window.dispatchEvent(new Event('hp:retry-read'));
          }}
        >
          {t('重试')}
        </button>
      </StatusMessage>
    ) : null;

  if (!prefs.ready) {
    return prefs.error ? (
      <StatusMessage tone="danger" title={t('加载失败')}>
        {prefs.error}
        <button className="chip" onClick={() => window.dispatchEvent(new Event('hp:invalidate'))}>{t('重试')}</button>
      </StatusMessage>
    ) : <p role="status">{t('加载中')}</p>;
  }
  return (
    <DiscoveryTranslation.Provider value={sitesOnly ? null : translation}>
      <header className="discovery-header">
        {homeMenu}
        <h1>{sitesOnly ? t('全部站点') : category ? t(categoryLabels[category] ?? category) : t('发现')}</h1>
        {!sitesOnly && searchable.length > 0 && (
          <div className="discovery-search">
            <SearchBox navigate={navigate} historyCategory={category} onSearch={search} />
          </div>
        )}
        <div className="discovery-actions">
          {!sitesOnly ? (
            <button type="button" className="tool-button" title={t('刷新推荐')} disabled={refreshing || !prefs.ready || prefs.settings.dataSavingMode !== 'off'} onClick={() => void refreshHome()}>
              <svg width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M4 11a8 8 0 0 1 14-4l2 3m0-6v6h-6M20 13a8 8 0 0 1-14 4l-2-3m0 6v-6h6"/>
              </svg>
              <span>{refreshing ? t('正在刷新…') : t('刷新推荐')}</span>
            </button>
          ) : null}
          {!sitesOnly && <>
            <button className="tool-button" title={t('翻译当前页面')} disabled={!translation.ready} onClick={() => void translation.start()}>
              <svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M3 6h12M9 3v3M6 10q2 5 6 6M13 6q-2 9-10 12M12 21l4.5-11 4.5 11m-7.5-3.5h6"/>
              </svg>
              <span>{t('翻译当前页面')}</span>
            </button>
            {translation.enabled && <button className="chip" onClick={translation.original}>{t('显示原文')}</button>}
          </>}
          {rankSources.length ? (
            <a
              className="feature-entry" title={t('排行榜')}
              href={'/rankings' + (category ? '?category=' + encodeURIComponent(category) : '')}
              onClick={(event) => navigateClick(event, navigate, event.currentTarget.getAttribute('href')!)}
            >
              <FeatureIcon name="rankings" />
              <span>{t('排行榜')}</span>
            </a>
          ) : null}
          {reverseAvailable ? (
            <a
              className="feature-entry" title={t('图片反搜')}
              href="/search?mode=reverse#reverse-search"
              onClick={(event) => navigateClick(event, navigate, '/search?mode=reverse#reverse-search')}
            >
              <FeatureIcon name="reverse" />
              <span>{t('图片反搜')}</span>
            </a>
          ) : null}
        </div>
      </header>

      <div className="discovery-filters" role="group" aria-label={t('内容范围与媒体筛选')}>
        <div className="scope-options">
          {(
            [
              ['all', '全部'],
              ['twoD', '二次元'],
              ['threeD', '三次元'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={dimension === val}
              onClick={() => setScope('dimension', val)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <div className="scope-options">
          {(
            [
              ['all', '全部'],
              ['image', '图片'],
              ['video', '视频'],
              ['voice', '音声'],
              ['other', '其他'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              aria-pressed={media === val}
              onClick={() => setScope('media', val)}
            >
              {t(label)}
            </button>
          ))}
        </div>
        {!sitesOnly && !category && (
          <a className="all-sites-entry"
            href={destination(undefined, true)}
            onClick={(event) => navigateClick(event, navigate, destination(undefined, true))}
          >
            {t('全部站点')} <span>{selectedSources.length}</span> <Arrow />
          </a>
        )}
        {searchable.length > 0 && !sitesOnly && <span className="sr-only">{t('搜索')} · {searchable.length} {t('个站点')}</span>}
      </div>
      {domainNav}

      {status(sources.loading && !knownSources.length, sources.error)}
      {homePreferences.error ? (
        <StatusMessage tone="warning" title={t('更新失败')}>
          {homePreferences.error}
          <button className="chip" onClick={() => void homePreferences.reload().catch(() => undefined)}>
            {t('重试')}
          </button>
        </StatusMessage>
      ) : null}

      {!sitesOnly && (history.loading || history.error || visibleHistory.length > 0) ? (
        <section className="section-block continue-section">
          <div className="section-header">
            <h2>{t('继续看')}</h2>
            {visibleHistory.length > 1 ? (
              <div className="shelf-actions history-header-arrows">
                <button className="chip" onClick={() => moveHistory(-1)} aria-label={t('向前浏览')}>
                  {t('上一页')}
                </button>
                <button className="chip" onClick={() => moveHistory(1)} aria-label={t('向后浏览')}>
                  {t('下一页')}
                </button>
              </div>
            ) : null}
            <a
              href={'/history' + (scope !== domainOrder.join(',') ? '?categories=' + encodeURIComponent(scope) : '')}
              onClick={(event) => navigateClick(event, navigate, event.currentTarget.getAttribute('href')!)}
            >
              {t('全部')} <Arrow />
            </a>
          </div>
          {history.error ? status(false, history.error) : null}
          <div className={'shelf-carousel continue-carousel' + (historyEdges.scrollable ? ' is-scrollable' : '')}>
            <button
              className="shelf-side shelf-side-start"
              disabled={historyEdges.start}
              aria-label={t('向前浏览') + ' · ' + t('继续看')}
              onClick={() => moveHistory(-1)}
            >
              <Arrow previous full />
            </button>
            <div
              className="continue-track"
              ref={continueTrack}
              onKeyDown={(event) => {
                if (event.target === event.currentTarget && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
                  event.preventDefault();
                  moveHistory(
                    (event.key === 'ArrowRight' ? 1 : -1) *
                      (getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1),
                  );
                }
              }}
              tabIndex={0}
              role="region"
              aria-label={t('继续看')}
            >
              {history.loading && !history.data?.length ? (
                <div className="continue-loading-skeleton" role="status" aria-label={t('正在加载')} />
              ) : null}
              {visibleHistory.map(({ entry, work }) => {
                const workHref = '/work/' + [entry.source, entry.workId].map(encodeURIComponent).join('/');
                const play = entry.nodeType
                  ? ['audio', 'video'].includes(entry.nodeType)
                  : work?.mediaKind === 'video' || work?.mediaKind === 'voice';
                const href = entry.chapterId
                  ? (play ? '/watch/' : '/read/') + [entry.source, entry.workId, entry.chapterId].map(encodeURIComponent).join('/')
                  : workHref;
                const historyKey = historyScopeKey(entry);
                const progressLabel =
                  entry.page != null
                    ? `${entry.page + 1}${entry.pageCount ? '/' + entry.pageCount : ''}P`
                    : entry.position != null
                      ? clock(entry.position)
                      : entry.chapterTitle ?? undefined;
                return work ? (
                  <WorkCard
                    key={historyKey}
                    work={work}
                    navigate={navigate}
                    cacheScope="cards"
                    openHref={href}
                    compact
                    progressLabel={progressLabel}
                    progressFraction={entry.page != null && entry.pageCount && entry.pageCount > 0
                      ? (entry.page + 1) / entry.pageCount
                      : entry.position != null && entry.duration && entry.duration > 0 ? entry.position / entry.duration : undefined}
                    onRemove={() => void removeHistory(historyKey, work.title)}
                  />
                ) : (
                  <article className="continue-card" key={historyKey}>
                    <div className="continue-card-heading">
                      <a href={href} onClick={(event) => navigateClick(event, navigate, href)}>
                        {entry.workId}
                      </a>
                      <button
                        className="chip continue-card-remove"
                        type="button"
                        onClick={() => void removeHistory(historyKey, entry.workTitle ?? entry.workId)}
                      >
                        {t('移除')}
                      </button>
                    </div>
                    <p>{entry.chapterTitle ?? entry.chapterId ?? t('作品')}</p>
                    <small>{progressLabel ?? entry.source}</small>
                  </article>
                );
              })}
            </div>
            <button
              className="shelf-side shelf-side-end"
              disabled={historyEdges.end}
              aria-label={t('向后浏览') + ' · ' + t('继续看')}
              onClick={() => moveHistory(1)}
            >
              <Arrow full />
            </button>
          </div>
        </section>
      ) : null}

      {(category || sitesOnly) && metadataSources.length ? (
        <section className="source-role-section" aria-label={t('作品资料')}>
          <div className="section-header">
            <h2>{t('作品资料')}</h2>
            {metadataSources.some(
              (item) => {
                const caps = item.manifest?.capabilities as Record<string, unknown> | undefined;
                return item.manifest?.metadataOnly && !item.manifest?.rankingOnly && (caps?.search || caps?.metadataSearch);
              },
            ) ? (
              <a
                className="navigation-link"
                href={'/search?scope=metadata' + (category ? '&category=' + encodeURIComponent(category) : '')}
                onClick={(event) => navigateClick(event, navigate, event.currentTarget.getAttribute('href')!)}
              >
                {t('搜索作品资料')}
              </a>
            ) : null}
          </div>
          <nav className="source-role-links" aria-label={t('资料站点')}>
            {metadataSources.map((item) => (
              <HomeSource
                key={item.source}
                source={item}
                visible
                directory
                navigate={navigate}
                renderItem={(work) => <WorkCard work={work} navigate={navigate} cacheScope="cards" />}
              />
            ))}
          </nav>
        </section>
      ) : null}

      {sitesOnly && utilitySources.length ? (
        <section className="source-role-section">
          <h2>{t('检索工具')}</h2>
          <nav className="source-role-links">
            {utilitySources.map((item) => (
              <HomeSource
                key={item.source}
                source={item}
                visible
                directory
                navigate={navigate}
                renderItem={(work) => <WorkCard work={work} navigate={navigate} cacheScope="cards" />}
              />
            ))}
          </nav>
        </section>
      ) : null}

      {scopeCategories.map((value) => {
        const domainSources = selectedSources.filter((item) => {
          if (String(item.manifest?.category ?? 'other') !== value) return false;
          if (sitesOnly) {
            return !item.manifest?.metadataOnly && !item.manifest?.rankingOnly && !item.manifest?.reverseSearchOnly;
          }
          const manifest = item.manifest ?? {};
          const capabilities = manifest.capabilities as Record<string, unknown> | undefined;
          return (
            !manifest.metadataOnly &&
            !manifest.rankingOnly &&
            !manifest.reverseSearchOnly &&
            (Boolean(category) || capabilities?.feed === true || capabilities?.subscription === true)
          );
        });
        if (!domainSources.length) return null;
        const open = Boolean(category || sitesOnly || expanded.includes(value));
        return (
          <section className="domain-section" key={value} aria-label={t(categoryLabels[value] ?? value)}>
            {!category ? (
              <div className="section-header domain-heading">
                <h2>{t(categoryLabels[value] ?? value)}</h2>
                <div className="domain-heading-actions">
                  {!sitesOnly && domainSources.length > 1 ? (
                    <>
                      <HomeSourcePicker sources={domainSources} preferences={homePreferences} />
                      <button
                        className="domain-expand"
                        aria-expanded={expanded.includes(value)}
                        aria-controls={'domain-sources-' + value}
                        disabled={!prefs.ready || prefs.busy}
                        onClick={() => {
                          const next = expanded.includes(value)
                            ? expanded.filter((item) => item !== value)
                            : [...expanded, value];
                          setExpanded(next);
                          void prefs.save({ homeExpandedDomains: next });
                        }}
                      >
                        {t(expanded.includes(value) ? '收起' : '展开')}
                      </button>
                    </>
                  ) : null}
                  <a href={destination(value)} onClick={(event) => navigateClick(event, navigate, destination(value))}>
                    {t('进入域')} <Arrow />
                  </a>
                </div>
              </div>
            ) : null}
            <div id={'domain-sources-' + value}>
              {domainSources.map((item, index) => (
                <HomeSource
                  key={JSON.stringify([item.source, item.updatedAt, item.manifest, retries, sitesOnly])}
                  source={item}
                  visible={!homePreferences.loading && (open || index === 0)}
                  directory={sitesOnly}
                  hiddenWorks={homePreferences.hidden.includes(item.source)}
                  saving={homePreferences.saving}
                  onToggleHidden={() => void homePreferences.toggleHidden(item.source).catch(() => undefined)}
                  navigate={navigate}
                  renderItem={(work) => <WorkCard work={work} navigate={navigate} cacheScope="cards" />}
                />
              ))}
            </div>
          </section>
        );
      })}

      {!sources.loading && !sources.error && !selectedSources.length ? (
        <>
          <EmptyState title={t('当前范围没有启用的站点')} detail={t('前往站点管理，安装或启用内容来源')} />
          <a className="primary-link" href="/sources" onClick={(event) => navigateClick(event, navigate, '/sources')}>
            {t('管理站点')}
          </a>
        </>
      ) : null}
    </DiscoveryTranslation.Provider>
  );
}
