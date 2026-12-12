import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { t, useLanguage } from './i18n.js';
import { usePreferences, useWakeLock } from './preferences.js';
import { buildSpreads, lowerBound, tapAction, visiblePageAt } from './reader-geometry.js';
import { ReaderOrientation } from './reader-orientation.js';
import { ReaderTools } from './reader-tools.js';
import { ReaderProgress } from './reader-progress.js';
import { useReadingChrome } from './reading-chrome.js';
import { api, type ComicReaderMode, type WorkReaderMode, type ImageTransform } from './api.js';
import { ReaderPageActions, type SelectedReaderPage } from './reader-page-actions.js';
import { errorMessage, useAsync, useServerVersion } from './page-ui.js';

type Layout = 'scroll' | 'single' | 'double';

export function ImageReaderLayout({
  source,
  workId,
  count,
  title,
  initialPage = 0,
  onPageChange,
  renderPage,
  pageTransform,
  pageNumber,
  pageSizes,
  controls,
  notice,
  chapterFooter,
}: {
  source: string;
  workId: string;
  count: number;
  title?: string;
  initialPage?: number;
  onPageChange?: (page: number) => void;
  renderPage: (index: number, active: boolean, cropMargins: boolean) => ReactNode;
  pageTransform: (index: number) => ImageTransform | undefined;
  pageNumber?: (index: number) => number;
  pageSizes?: readonly { width?: number; height?: number }[];
  controls?: ReactNode;
  notice?: ReactNode;
  chapterFooter?: ReactNode;
}) {
  const chrome = useReadingChrome();
  const language = useLanguage();
  const [landscape, setLandscape] = useState(() => innerWidth > innerHeight);
  const [page, setPage] = useState(Math.min(initialPage, Math.max(0, count - 1)));
  const [zoom, setZoom] = useState(1);
  const [separated, setSeparated] = useState(false);
  const prefs = usePreferences();
  const p = prefs.settings;
  const modeRevision = useServerVersion(['work.updated']);
  const [modeAttempt, retryMode] = useState(0);
  const workMode = useAsync(signal => api.readerMode(source, workId, signal), [source, workId, modeAttempt], undefined, { refreshKey: modeRevision });
  const [savedMode, setSavedMode] = useState<WorkReaderMode>();
  const [savingMode, setSavingMode] = useState(false);
  const [modeError, setModeError] = useState('');
  const selectedMode = savedMode && (!workMode.data || savedMode.version > workMode.data.version) ? savedMode : workMode.data;
  const effectiveMode = selectedMode?.mode ?? p.readerMode;
  useWakeLock(p.keepScreenOn === true);
  const rtl = effectiveMode === 'rightToLeft';
  const cropMargins = p.readerCrop === true;
  const layout: Layout = effectiveMode === 'vertical' ? 'scroll'
    : p.readerDual === 'always' || (p.readerDual === 'landscape' && landscape) ? 'double' : 'single';

  useEffect(() => {
    if (prefs.ready) setSeparated(Number(p.readerGap) > 0);
  }, [prefs.ready, p.readerGap]);

  useEffect(() => {
    const update = () => setLandscape(innerWidth > innerHeight);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const root = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const figureAt = useCallback((index: number) => layout === 'scroll'
    ? strip.current?.children.item(index) as HTMLElement | null
    : strip.current?.querySelector<HTMLElement>(`figure[data-page-index="${index}"]`), [layout]);
  const [selectedPage, setSelectedPage] = useState<SelectedReaderPage>();
  const hold = useRef<{ timer: number; x: number; y: number } | undefined>(undefined);
  function cancelHold() {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = undefined;
  }
  useEffect(() => cancelHold, [source, workId, title]);
  function openActions(index: number) {
    const figure = figureAt(index);
    if (!figure) return false;
    cancelHold();
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
    swipe.current = null;
    setSelectedPage({ index: pageNumber?.(index) ?? index, figure, transform: pageTransform(index) });
    return true;
  }
  const viewport = useRef<HTMLDivElement>(null);
  const save = useRef(onPageChange);
  const current = useRef(page);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const pinch = useRef<{ dist: number; zoom: number } | null>(null);
  const pendingTap = useRef<{ timer: number; x: number; y: number; run: () => void } | null>(null);
  const zoomAnchor = useRef<{ element: Element; x: number; y: number; fractionX: number; fractionY: number } | null>(null);
  const anchorPage = useRef<number | null>(initialPage > 0 ? initialPage : null);
  const userScrolling = useRef(false);
  const [aspects, setAspects] = useState<Record<number, number>>({});
  const [half, setHalf] = useState<'left' | 'right' | undefined>();
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set());

  useEffect(() => () => {
    if (pendingTap.current) window.clearTimeout(pendingTap.current.timer);
    pendingTap.current = null;
  }, [layout, count, title]);

  useLayoutEffect(() => {
    const point = zoomAnchor.current;
    zoomAnchor.current = null;
    const view = viewport.current;
    if (!point || !view || !view.contains(point.element)) return;
    const bounds = point.element.getBoundingClientRect();
    view.scrollBy({ left: bounds.left + bounds.width * point.fractionX - point.x,
      top: bounds.top + bounds.height * point.fractionY - point.y, behavior: 'instant' });
    const adjusted = point.element.getBoundingClientRect();
    window.scrollBy({ top: adjusted.top + adjusted.height * point.fractionY - point.y, behavior: 'instant' });
  }, [zoom]);

  useEffect(() => {
    if (layout !== 'scroll' || !strip.current) {
      setVisiblePages(old => old.size ? new Set() : old);
      return;
    }
    const visible = new Set<number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.pageIndex);
          if (entry.isIntersecting) visible.add(index);
          else visible.delete(index);
        }
        setVisiblePages(new Set(visible));
      },
      { rootMargin: '600px 0px' },
    );
    for (const figure of strip.current.children) observer.observe(figure);
    return () => observer.disconnect();
  }, [layout, count]);

  useLayoutEffect(() => {
    const pages = strip.current;
    if (layout !== 'scroll' || !cropMargins || !pages) return;
    // Cropping finishes after decoding. Preserve the displayed dimensions even when a
    // canvas is removed, without measuring layout or retaining any of its pixels.
    const remember = (canvas: HTMLCanvasElement) => {
      if (canvas.hidden || !canvas.width || !canvas.height) return;
      const figure = canvas.closest<HTMLElement>('figure[data-page-index]');
      figure?.style.setProperty('--cropped-aspect', String(canvas.width / canvas.height));
    };
    const observer = new MutationObserver(changes => {
      for (const { target } of changes) if (target instanceof HTMLCanvasElement) remember(target);
    });
    observer.observe(pages, { subtree: true, attributeFilter: ['hidden', 'width', 'height'] });
    pages.querySelectorAll('canvas').forEach(remember);
    return () => observer.disconnect();
  }, [layout, cropMargins]);

  save.current = onPageChange;
  current.current = page;

  const dual = layout === 'double';
  const split = layout === 'single' && p.readerSplitWide === true;
  // Scroll and ordinary single-page reading have a 1:1 index. Only build spreads when needed.
  const spreads = useMemo(() => dual || split
    ? buildSpreads(count, aspects, dual, p.readerCoverSingle === true, split, rtl)
    : undefined, [count, aspects, dual, split, p.readerCoverSingle, rtl]);
  let spreadIndex = spreads ? lowerBound(spreads.length, i => spreads[i]!.pages.at(-1)! >= page) : page;
  if (half && spreads?.[spreadIndex + 1]?.half === half && spreads[spreadIndex + 1]!.pages[0] === page) spreadIndex++;
  const spread = spreads?.[spreadIndex];
  const start = spread?.pages[0] ?? page;
  const step = spread?.pages.length ?? 1;
  const spreadCount = spreads?.length ?? count;
  const preload = Number(p.preloadPages);

  // Keep scroll positions and keyboard focus points stable without mounting offscreen images.
  const scrollFigure = useCallback((index: number, content?: ReactNode) => {
    const { width, height } = pageSizes?.[index] ?? {};
    return (
      <figure
        key={index}
        data-page-index={index}
        tabIndex={0}
        className={content ? undefined : 'reader-page-placeholder'}
        style={width && height && width > 0 && height > 0 ? { '--page-aspect': width / height } as CSSProperties : undefined}
        aria-label={t('第 {value0} 页', { value0: (pageNumber?.(index) ?? index) + 1 })}
      >
        {content}
        {separated && p.readerShowPageNumber ? <figcaption>— {index + 1} —</figcaption> : null}
      </figure>
    );
  }, [pageSizes, pageNumber, language, separated, p.readerShowPageNumber]);
  const placeholders = useMemo(() => layout === 'scroll'
    ? Array.from({ length: count }, (_, i) => scrollFigure(i))
    : [], [layout, count, scrollFigure]);
  const first = Math.max(0, start - preload);
  const end = Math.min(count, start + step + preload);
  const figures = placeholders.slice();
  if (layout === 'scroll') {
    const active = new Set(visiblePages);
    for (let index = first; index < end; index++) active.add(index);
    for (const index of active) {
      if (index < count && prefs.ready) figures[index] = scrollFigure(index, renderPage(index, true, cropMargins));
    }
  } else {
    for (let index = first; index < end; index++) {
      const side = index === start ? spread?.half : undefined;
      figures.push(
        <figure
          key={index}
          data-page-index={index}
          data-half={side}
          hidden={index < start || index >= start + step}
          tabIndex={0}
          aria-label={t('第 {value0} 页', { value0: (pageNumber?.(index) ?? index) + 1 })}
          style={{
            gridColumn: dual && step === 1 ? '1 / -1' : undefined,
            overflow: side ? 'hidden' : undefined,
            maxWidth: side ? 'calc(75dvh * ' + aspects[index]! / 2 + ')' : undefined,
          }}
        >
          {renderPage(index, prefs.ready, cropMargins)}
          {p.readerShowPageNumber ? <figcaption>{t('第 ')}{index + 1}{t(' 页')}</figcaption> : null}
        </figure>,
      );
    }
  }

  const select = useCallback(
    (index: number) => {
      const value = Math.max(0, Math.min(count - 1, index));
      // Long animated seeks would mount and fetch every page crossed on the way.
      const adjacent = Math.abs(value - current.current) <= 1;
      userScrolling.current = false;
      anchorPage.current = layout === 'scroll' ? value : null;
      current.current = value;
      setPage(value);
      save.current?.(value);
      if (layout === 'scroll') {
        figureAt(value)?.scrollIntoView({
          block: 'start',
          behavior: adjacent && p.readerAnimate && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant',
        });
      } else {
        viewport.current?.scrollIntoView({ block: 'nearest' });
      }
    },
    [count, layout, p.readerAnimate, figureAt],
  );

  const move = (direction: number) => {
    if (layout === 'scroll') {
      select(page + direction);
      return;
    }
    const nextIndex = Math.max(0, Math.min(spreadCount - 1, spreadIndex + direction));
    const next = spreads?.[nextIndex];
    setHalf(next?.half);
    select(next?.pages[0] ?? nextIndex);
  };

  useEffect(() => {
    const keyboard = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.hidden ||
        document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input,textarea,select,button,a,[contenteditable="true"],dialog'))
      ) {
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(e.key)) {
        e.preventDefault();
        const direction = e.key === 'PageDown' || e.key === (rtl ? 'ArrowLeft' : 'ArrowRight') ? 1 : -1;
        if (layout === 'scroll') {
          userScrolling.current = true;
          window.scrollBy({ top: direction * Math.round(innerHeight * 0.8), behavior: 'instant' });
        } else {
          move(direction);
        }
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [select, start, spreadIndex, spreadCount, spreads, rtl]);

  useEffect(() => {
    if (!prefs.ready || effectiveMode !== 'vertical' || layout !== 'scroll') return;
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!userScrolling.current) return;
      const pages = strip.current;
      if (!pages || pages.children.length !== count) return;
      const best = visiblePageAt(count, current.current, innerHeight,
        index => pages.children[index]!.getBoundingClientRect());
      if (best >= 0 && best !== current.current) {
        current.current = best;
        setPage(best);
        save.current?.(best);
      }
    };
    const schedule = () => {
      if (userScrolling.current && !frame) frame = requestAnimationFrame(update);
    };
    // 图片解码、页面恢复和控件获焦也会滚动文档。只有用户滚动正文时才据此写回页码。
    const begin = () => {
      userScrolling.current = true;
      // 浏览器合成线程可以在主线程收到 wheel 前已经滚动。读取本帧的实际页面。
      schedule();
    };
    const pointer = (event: PointerEvent) => {
      userScrolling.current = event.button === 1 || event.clientX >= document.documentElement.clientWidth;
    };
    const keyboard = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && ['ArrowUp', 'ArrowDown', 'Home', 'End', ' '].includes(event.key)
        && !(event.target instanceof Element && event.target.closest('input,textarea,select,button,a,[contenteditable="true"],dialog'))) begin();
    };
    const end = () => {
      if (frame) cancelAnimationFrame(frame);
      if (userScrolling.current) update();
      userScrolling.current = false;
    };
    window.addEventListener('wheel', begin, { passive: true });
    window.addEventListener('touchmove', begin, { passive: true });
    window.addEventListener('pointerdown', pointer);
    window.addEventListener('keydown', keyboard);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('scrollend', end);
    return () => {
      userScrolling.current = false;
      window.removeEventListener('wheel', begin);
      window.removeEventListener('touchmove', begin);
      window.removeEventListener('pointerdown', pointer);
      window.removeEventListener('keydown', keyboard);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('scrollend', end);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [layout, count, prefs.ready, effectiveMode]);

  useLayoutEffect(() => {
    const pages = strip.current;
    if (layout !== 'scroll' || !pages) return;
    if (current.current > 0) anchorPage.current = current.current;
    let frame = 0;
    let width = innerWidth;
    const release = () => { anchorPage.current = null; };
    const restore = () => {
      frame = 0;
      const index = anchorPage.current;
      if (index !== null) figureAt(index)?.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    const reflow = () => {
      if (!frame && anchorPage.current !== null) frame = requestAnimationFrame(restore);
    };
    const resize = () => {
      if (width === innerWidth) return;
      width = innerWidth;
      if (current.current > 0) {
        anchorPage.current = current.current;
        reflow();
      }
    };
    window.addEventListener('resize', resize);
    // 上方图片解码也会改变保存页的位置，而保存页本身的高度可能没有变化。
    const observer = new ResizeObserver(reflow);
    observer.observe(pages);
    pages.addEventListener('load', reflow, true);
    window.addEventListener('wheel', release, { capture: true, passive: true });
    window.addEventListener('pointerdown', release, true);
    window.addEventListener('touchmove', release, { capture: true, passive: true });
    window.addEventListener('keydown', release, true);
    reflow();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
      pages.removeEventListener('load', reflow, true);
      window.removeEventListener('wheel', release, true);
      window.removeEventListener('pointerdown', release, true);
      window.removeEventListener('touchmove', release, true);
      window.removeEventListener('keydown', release, true);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [layout, count, figureAt]);

  const changeMode = async (mode: ComicReaderMode | null) => {
    if (!selectedMode || savingMode) return;
    setSavingMode(true);
    setModeError('');
    try {
      const saved = await api.setReaderMode(source, workId, mode, selectedMode.version);
      setSavedMode(saved);
      setHalf(undefined);
    } catch (error) {
      setModeError(errorMessage(error));
      retryMode(attempt => attempt + 1);
    } finally {
      setSavingMode(false);
    }
  };

  const pager = (
    <div className="reader-floating-bar image-reader-pagination">
      <ReaderProgress
        label={t('跳转到指定页')}
        min={1}
        max={Math.max(1, count)}
        value={page + 1}
        rtl={rtl}
        atStart={spreadIndex === 0}
        atEnd={spreadIndex >= spreadCount - 1}
        turn={move}
        seek={target => {
          setHalf(undefined);
          select(target - 1);
        }}
      />
    </div>
  );

  return (
    <div ref={root} className={'comic-reader' + (cropMargins ? ' reader-crop' : '')}>
      {notice}
      {prefs.error ? <p role="status">{prefs.error}</p> : null}
      {modeError || workMode.error ? <p role="alert">{modeError || errorMessage(workMode.error)}
        <button className="chip" onClick={() => { setModeError(''); retryMode(attempt => attempt + 1); }}>{t('重试')}</button>
      </p> : null}

      <div className="comic-reader-head">
        {title ? <h1 className="reader-heading">{title}</h1> : null}
        {layout !== 'scroll' && !chrome.mobile ? pager : null}
        <div className={chrome.mobile ? 'mobile-reading-panel' : 'comic-tools'} hidden={chrome.mobile && !chrome.open}>
          <ReaderTools title={t('阅读器控制')} focusPanel>
            <div className="reader-controls" role="toolbar" aria-label={t('阅读器控制')}>
              <label>
                {t('阅读模式（仅本作）')}
                <select
                  aria-label={t('阅读模式（仅本作）')}
                  value={layout === 'scroll' ? 'vertical' : rtl ? 'rightToLeft' : 'leftToRight'}
                  disabled={!selectedMode || savingMode}
                  onChange={e => void changeMode(e.target.value as ComicReaderMode)}
                >
                  <option value="vertical">{t('上下滚动')}</option>
                  <option value="rightToLeft">{t('从右到左（日漫）')}</option>
                  <option value="leftToRight">{t('从左到右')}</option>
                </select>
              </label>

              {selectedMode?.mode && <>
                {selectedMode.mode !== p.readerMode && <button className="chip" disabled={prefs.busy || savingMode}
                  onClick={() => void prefs.save({readerMode:selectedMode.mode})}>{t('设为默认')}</button>}
                <button className="chip" disabled={savingMode} onClick={() => void changeMode(null)}>{t('跟随默认')}</button>
              </>}
              {layout !== 'scroll' ? (
                <label>
                  {t('阅读布局')}
                  <select
                    aria-label={t('阅读布局')}
                    value={layout}
                    onChange={e => void prefs.save({ readerDual: e.target.value === 'double' ? 'always' : 'off' })}
                  >
                    <option value="single">{t('单页')}</option>
                    <option value="double">{t('双页')}</option>
                  </select>
                </label>
              ) : (
                <label>
                  {t('滚动样式')}
                  <select
                    aria-label={t('滚动样式')}
                    value={separated ? 'separated' : 'seamless'}
                    onChange={(event) => {
                      const next = event.target.value === 'separated';
                      setSeparated(next);
                      void prefs.save({ readerGap: next ? 16 : 0, ...(next ? { readerShowPageNumber: true } : {}) });
                    }}
                  >
                    <option value="seamless">{t('无缝连续')}</option>
                    <option value="separated">{t('留缝与页码')}</option>
                  </select>
                </label>
              )}

              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={cropMargins}
                  onChange={(e) => void prefs.save({ readerCrop: e.target.checked })}
                />
                {t('自动切白边')}
              </label>

              <span className="reader-control-group" role="group" aria-label={t('缩放比例')}>
                <button
                  className="chip"
                  aria-label={t('缩小')}
                  disabled={zoom <= 0.5}
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(1))))}
                >
                  −
                </button>
                <span role="status" aria-label={t('缩放比例')}>
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  className="chip"
                  aria-label={t('放大')}
                  disabled={zoom >= 3}
                  onClick={() => setZoom((z) => Math.min(3, Number((z + 0.1).toFixed(1))))}
                >
                  +
                </button>
              </span>

              <details className="reader-advanced">
                <summary>{t('高级加载设置')}</summary>
                <label>
                  {t('预加载页数')}
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={Number(p.preloadPages)}
                    disabled={!prefs.ready || prefs.busy}
                    onChange={(e) => void prefs.save({ preloadPages: Number(e.target.value) })}
                  />
                </label>
              </details>
              <a href="/settings?section=reading">{t('阅读设置')}</a>
              {controls}
              <button type="button" className="chip" onClick={() => openActions(page)}>{t('漫画页面')} · {t('更多')}</button>
              <ReaderOrientation value={p.readerOrientation} />
            </div>
          </ReaderTools>
        </div>
      </div>

      <div
        ref={viewport}
        className="image-reader-viewport"
        data-layout={layout}
        style={
          {
            background: String(p.readerBackground),
            filter: `brightness(${1 - Number(p.readerDim)}) sepia(${Number(p.readerWarm)}) grayscale(${p.readerGrayscale ? 1 : 0}) invert(${p.readerInvert ? 1 : 0})`,
            '--reader-zoom': zoom,
          } as CSSProperties
        }
        tabIndex={0}
        aria-label={t('漫画页面')}
        onPointerDown={event => {
          if (event.pointerType !== 'touch') return;
          cancelHold();
          if (!event.isPrimary || !(event.target instanceof Element) || !event.target.closest('img,canvas')) return;
          const figure = event.target.closest<HTMLElement>('figure[data-page-index]');
          if (!figure) return;
          const index = Number(figure.dataset.pageIndex);
          hold.current = { x: event.clientX, y: event.clientY, timer: window.setTimeout(() => openActions(index), 550) };
        }}
        onPointerMove={event => {
          if (hold.current && Math.hypot(event.clientX - hold.current.x, event.clientY - hold.current.y) > 8) cancelHold();
        }}
        onPointerUp={cancelHold}
        onPointerCancel={cancelHold}
        onWheel={(e) => {
          if (e.ctrlKey) {
            e.preventDefault();
            setZoom((z) => Math.max(0.5, Math.min(3, Number((z * (e.deltaY < 0 ? 1.12 : 0.89)).toFixed(2)))));
          }
        }}
        onClick={(e) => {
          if (selectedPage || (e.target instanceof Element && e.target.closest('button,a,input')) || window.getSelection()?.toString()) return;
          const previous = pendingTap.current;
          if (previous) {
            window.clearTimeout(previous.timer);
            pendingTap.current = null;
            if (Math.hypot(e.clientX - previous.x, e.clientY - previous.y) <= 32) {
              const element = (e.target instanceof Element && e.target.closest('img,canvas,figure')) || e.currentTarget;
              const bounds = element.getBoundingClientRect();
              if (bounds.width && bounds.height) {
                zoomAnchor.current = { element, x: e.clientX, y: e.clientY,
                  fractionX: (e.clientX - bounds.left) / bounds.width, fractionY: (e.clientY - bounds.top) / bounds.height };
              }
              anchorPage.current = null;
              userScrolling.current = false;
              setZoom((z) => (z > 1.05 ? 1 : 2));
              return;
            }
            previous.run();
          }
          const box = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - box.left) / box.width;
          const y = layout === 'scroll' ? e.clientY / innerHeight : (e.clientY - box.top) / box.height;
          const action = p.tapToPage
            ? tapAction(x, y, Number(p.readerTapLayout), layout === 'scroll', rtl, p.readerTapInvertH === true, p.readerTapInvertV === true)
            : 0;
          const run = () => {
            if (action) move(action);
            else if (chrome.mobile) chrome.toggle();
            else {
              const tools = root.current?.querySelector<HTMLDetailsElement>('details.reader-tools');
              if (tools) tools.open = !tools.open;
            }
          };
          const timer = window.setTimeout(() => { pendingTap.current = null; run(); }, 260);
          pendingTap.current = { timer, x: e.clientX, y: e.clientY, run };
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) {
            const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
            const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
            pinch.current = { dist: Math.hypot(dx, dy), zoom };
            swipe.current = null;
            return;
          }
          if (layout === 'scroll' || zoom > 1 || e.touches.length !== 1) {
            swipe.current = null;
            return;
          }
          const pt = e.touches[0]!;
          swipe.current = { x: pt.clientX, y: pt.clientY };
        }}
        onTouchMove={(e) => {
          if (e.touches.length === 2 && pinch.current) {
            const dx = e.touches[0]!.clientX - e.touches[1]!.clientX;
            const dy = e.touches[0]!.clientY - e.touches[1]!.clientY;
            const ratio = Math.hypot(dx, dy) / Math.max(1, pinch.current.dist);
            setZoom(Math.max(0.5, Math.min(3, Number((pinch.current.zoom * ratio).toFixed(2)))));
          }
        }}
        onTouchEnd={(e) => {
          pinch.current = null;
          const a = swipe.current;
          const b = e.changedTouches[0];
          swipe.current = null;
          if (!a || !b) return;
          const dx = b.clientX - a.x;
          const dy = b.clientY - a.y;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) move((dx < 0) !== rtl ? 1 : -1);
        }}
        onTouchCancel={() => {
          swipe.current = null;
          pinch.current = null;
        }}
      >
        <div
          ref={strip}
          onContextMenu={event => {
            const figure = (event.target as Element).closest<HTMLElement>('figure[data-page-index]');
            if (figure && openActions(Number(figure.dataset.pageIndex))) {
              event.preventDefault();
              figure.focus({ preventScroll: true });
            }
          }}
          onKeyDown={event => {
            const target = event.target as HTMLElement;
            if (target.matches('figure[data-page-index]') &&
              (event.key === 'Enter' || event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) &&
              openActions(Number(target.dataset.pageIndex))) event.preventDefault();
          }}
          onLoadCapture={event => {
            const image = event.target;
            if (!(image instanceof HTMLImageElement) || !image.naturalHeight) return;
            const figure = image.closest<HTMLElement>('figure[data-page-index]');
            if (!figure) return;
            const index = Number(figure.dataset.pageIndex);
            const ratio = image.naturalWidth / image.naturalHeight;
            figure.style.setProperty('--loaded-aspect', String(ratio));
            if (ratio !== aspects[index] && (ratio > 1 || aspects[index])) {
              setAspects(old => ({ ...old, [index]: ratio }));
            }
          }}
          className={
            'comic-pages ' +
            (layout === 'scroll'
              ? 'scroll-pages' + (separated ? ' separated-pages' : '')
              : layout === 'single'
                ? 'single-page'
                : 'double-page')
          }
          style={{
            width: zoom * 100 + '%',
            marginInline: zoom <= 1 ? 'auto' : 0,
            direction: rtl ? 'rtl' : 'ltr',
            gap: layout === 'scroll' ? (separated ? Number(p.readerGap) : 0) : Number(p.readerGap),
          }}
        >
          {figures}
        </div>
      </div>

      {layout === 'scroll' || chrome.mobile ? pager : null}

      {selectedPage && <ReaderPageActions page={selectedPage} close={() => setSelectedPage(undefined)} />}
      {chapterFooter}
    </div>
  );
}
