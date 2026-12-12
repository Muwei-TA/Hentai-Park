import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { navigateClick } from './app/app-context.js';
import { useShelfScroll } from './shelf-scroll.js';
import { t } from './i18n.js';
import type { ApiWork, DiscoveryShelf } from './api.js';
import {domainDimension,domainMedia,domainOrder as publicDomainOrder} from '@hentai-park/domain-model';

export const categoryLabels: Record<string, string> = {feed:'吃瓜',doujin:'本子',anime:'里番',aiDrama:'AI短剧',jav:'JAV',adult:'成人视频',shortvideo:'短视频',recording:'录播',gallery:'三次元美图',illustration:'二次元美图',game:'游戏资源',onlineGame:'在线游戏',other:'创作社区',live:'直播',novel:'小说',tavern:'酒馆',asmr:'音声'};
export const domainOrder = [...publicDomainOrder];
export function categoryInScope(category:string,dimension:string,media:string) {
  const dimensionMatches=dimension==='all'||(dimension==='twoD'&&!domainDimension.threeD.includes(category as never))||(dimension==='threeD'&&!domainDimension.twoD.includes(category as never));
  const kind=domainMedia.image.includes(category as never)?'image':domainMedia.video.includes(category as never)?'video':domainMedia.voice.includes(category as never)?'voice':'other';
  return dimensionMatches&&(media==='all'||media===kind);
}
export const mediaLabels: Record<string, string> = { comic: '漫画', novel: '小说', video: '视频', voice: '音声', article: '文章', game: '游戏', tavern: '角色卡', mixed: '混合', unknown: '未知' };
export const domainHref = (category: string) => '/domain/' + encodeURIComponent(category);
export function shelfHref(shelf: DiscoveryShelf) {
  const base = '/source/' + encodeURIComponent(shelf.source);
  return shelf.sectionIndex !== undefined ? base : shelf.feedKey ? base + '?feed=' + encodeURIComponent(shelf.feedKey) : base;
}

/** Keep source order and render keyed cards as direct scroll targets. */
export function ContentShelf({
  shelf, renderItem, navigate, heading = true, local = false, onReachEnd,
}: {
  shelf: DiscoveryShelf;
  renderItem: (work: ApiWork) => ReactNode;
  navigate: (url: string) => void;
  heading?: boolean;
  local?: boolean;
  onReachEnd?: () => void;
}) {
  const tail = useRef<HTMLDivElement>(null);
  const [showBlocked, setShowBlocked] = useState(false);
  const items = showBlocked ? shelf.items : shelf.items.filter(work => !work.blocked);
  const canObserve = typeof IntersectionObserver !== 'undefined';
  useEffect(() => {
    if (!tail.current || !onReachEnd || !canObserve) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        observer.disconnect();
        onReachEnd();
      }
    });
    observer.observe(tail.current);
    return () => observer.disconnect();
  }, [canObserve, onReachEnd, items.length]);
  const { track, edges, move } = useShelfScroll<HTMLDivElement>(
    JSON.stringify([shelf.source, items[0]?.workId, items.length]), 'covers',
  );
  const href = shelfHref(shelf);
  return (
    <section
      className="content-shelf"
      tabIndex={-1}
      id={shelf.sectionIndex === undefined ? undefined : 'section-' + shelf.source + '-' + shelf.sectionIndex}
      aria-label={shelf.title}
    >
      {heading || !local ? (
        <div className="section-header">
          {heading && <h3>{shelf.title}</h3>}
          {!local && (
            <div className="shelf-actions">
              <a className="shelf-entry-link" href={href} onClick={event => navigateClick(event, navigate, href)}>
                {shelf.sectionIndex !== undefined || !shelf.feedKey ? t('进入站点') : t('查看完整列表')}
                <span className="desktop-link-arrow" aria-hidden="true"><Arrow /></span>
              </a>
            </div>
          )}
        </div>
      ) : null}
      {shelf.items.some(work => work.blocked) && (
        <button className="chip" aria-pressed={showBlocked} onClick={() => setShowBlocked(value => !value)}>
          {showBlocked ? t('应用屏蔽规则') : t('临时显示原始结果')}
        </button>
      )}
      {items.length ? (
        <div className={'shelf-carousel' + (edges.scrollable ? ' is-scrollable' : '')}>
          <button
            className="shelf-side shelf-side-start"
            aria-label={t('向前浏览') + ' · ' + shelf.title}
            disabled={edges.start}
            onClick={() => move(-1)}
          ><Arrow previous full /></button>
          <div
            className={'shelf-track shelf-' + (items[0]?.mediaKind ?? 'comic')}
            ref={track}
            tabIndex={0}
            role="region"
            aria-label={shelf.title + ' · ' + t('横向浏览')}
            onKeyDown={event => {
              if (event.target !== event.currentTarget || (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft')) return;
              event.preventDefault();
              const direction = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
              move((event.key === 'ArrowRight' ? 1 : -1) * direction);
            }}
          >
            {items.map(work => (
              <Fragment key={JSON.stringify([work.source, work.workId])}>{renderItem(work)}</Fragment>
            ))}
            {onReachEnd && (canObserve
              ? <div ref={tail} className="shelf-tail" aria-hidden="true" />
              : <button className="chip" onClick={onReachEnd}>{t('加载更多作品')}</button>)}
          </div>
          <button
            className="shelf-side shelf-side-end"
            aria-label={t('向后浏览') + ' · ' + shelf.title}
            disabled={edges.end}
            onClick={() => move(1)}
          ><Arrow full /></button>
        </div>
      ) : (
        <p role="status">{shelf.items.length ? t('结果已被屏蔽规则过滤。') : t('此分区暂无内容')}</p>
      )}
    </section>
  );
}
export function Arrow({ previous = false, full = false }: { previous?: boolean; full?: boolean }) { return <svg className={previous ? 'arrow previous' : 'arrow'} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={full ? "M5 12h14m-7-7 7 7-7 7" : "m9 5 7 7-7 7"} /></svg>; }

export function FeatureIcon({ name }: { name: 'rankings' | 'reverse' }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{name === 'rankings' ? <><path d="M4 21V11h5v10M9 21V5h6v16M15 21v-7h5v7M2 21h20"/><path d="m11 2 1-1 1 1"/></> : <><rect x="3" y="3" width="14" height="14" rx="3"/><circle cx="7.5" cy="7.5" r="1"/><path d="m4 14 4-4 3 3 2-2"/><circle cx="16" cy="16" r="4"/><path d="m19 19 3 3"/></>}</svg>;
}

export function NavigationIcon({ name, className }: { name: string; className?: string }) {
  const paths: Record<string, string> = {
    '/discover': 'M22 12a10 10 0 1 0-20 0 10 10 0 1 0 20 0Z M16.5 7.5l-2.7 6.3-6.3 2.7 2.7-6.3Z',
    '/search': 'M10 3a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15 M15.5 16l5 5',
    '/sites': 'M3 3h7v7H3Z M14 3h7v7h-7Z M3 14h7v7H3Z M14 14h7v7h-7Z',
    '/tavern': 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-6 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M7 10h10 M7 14h5',
    '/library': 'M4 3h5v18H4Z M12 3v18 M16 4l5 16',
    '/history': 'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l4 2',
    '/downloads': 'M12 3v12m-5-5 5 5 5-5 M4 16v3q0 2 2 2h12q2 0 2-2v-3',
    '/subscriptions': 'M4 17h16l-2-4V9a6 6 0 0 0-12 0v4Z M10 20q2 3 4 0',
    '/settings': 'M4 6h5m4 0h7 M4 12h9m4 0h3 M4 18h2m4 0h10 M9 4h4v4H9Z M13 10h4v4h-4Z M6 16h4v4H6Z',
    '/sources': 'M12 2 2 7l10 5 10-5Z M2 12l10 5 10-5 M2 17l10 5 10-5',
  };
  return <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name] ?? paths['/discover']} /></svg>;
}
