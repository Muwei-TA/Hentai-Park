import { useEffect, useRef, useState } from 'react';

/** Read layout only on resize. Ordinary scrolling changes React state only at the two edges. */
export function useShelfScroll<ElementType extends HTMLElement>(identity: string, kind: 'links' | 'covers' | 'cards') {
  const track = useRef<ElementType>(null);
  const [edges, setEdges] = useState({ start: true, end: true, scrollable: false });
  useEffect(() => {
    const element = track.current;
    if (!element) return;
    const card = kind === 'links' ? null : element.querySelector<HTMLElement>('.work-card,.continue-card');
    const target = kind === 'covers' ? card?.querySelector<HTMLElement>('.cover') ?? card : card;
    let previous: typeof edges | undefined;
    const update = () => {
      const offset = Math.abs(element.scrollLeft);
      const overflow = element.scrollWidth - element.clientWidth;
      const start = offset <= 2, end = offset >= overflow - 2, scrollable = overflow > 2;
      if (previous && previous.start === start && previous.end === end && previous.scrollable === scrollable) return;
      previous = { start, end, scrollable };
      setEdges(previous);
    };
    const resize = () => {
      update();
      if (!target || !element.parentElement) return;
      const bounds = target.getBoundingClientRect();
      const center = bounds.top + bounds.height / 2 - element.parentElement.getBoundingClientRect().top;
      element.parentElement.style.setProperty('--shelf-control-center', center + 'px');
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    if (target) observer.observe(target);
    if (kind === 'links') for (const link of element.children) observer.observe(link);
    element.addEventListener('scroll', update, { passive: true });
    return () => {
      observer.disconnect();
      element.removeEventListener('scroll', update);
    };
  }, [identity, kind]);

  const move = (direction: number) => {
    const element = track.current;
    if (!element) return;
    const sign = getComputedStyle(element).direction === 'rtl' ? -1 : 1;
    element.scrollBy({
      left: direction * sign * element.clientWidth * 0.85,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };
  return { track, edges, move };
}
