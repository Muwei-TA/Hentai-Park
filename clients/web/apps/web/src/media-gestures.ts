import { useEffect, useState } from 'react';
import { seekTo } from './media-timeline.js';

/** Bind to the video itself so overlay controls, chats and vertical swipes keep their own events. */
export function useVideoGestures(
  media: HTMLMediaElement | null,
  live: boolean,
  toggle: () => void,
  reveal: () => void,
) {
  const [boost, setBoost] = useState(false);

  useEffect(() => {
    if (!(media instanceof HTMLVideoElement)) return;
    const video = media;
    let press: { x: number; y: number; id: number } | undefined;
    let hold: ReturnType<typeof setTimeout> | undefined;
    let tap: ReturnType<typeof setTimeout> | undefined;
    let rate: number | undefined;
    let edge = 0;

    function release() {
      press = undefined;
      clearTimeout(hold);
      if (rate !== undefined) {
        if (video.playbackRate === 2) video.playbackRate = rate;
        rate = undefined;
        setBoost(false);
      }
    }
    function cancel() {
      release();
      clearTimeout(tap);
      edge = 0;
    }
    function down(event: PointerEvent) {
      if (!event.isPrimary || event.button !== 0) return cancel();
      reveal();
      video.setPointerCapture(event.pointerId);
      press = { x: event.clientX, y: event.clientY, id: event.pointerId };
      if (!live) {
        hold = setTimeout(() => {
          rate = video.playbackRate;
          video.playbackRate = 2;
          setBoost(true);
        }, 450);
      }
    }
    function move(event: PointerEvent) {
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 12) {
        cancel();
      }
    }
    function up(event: PointerEvent) {
      if (press?.id !== event.pointerId) return;
      if (rate !== undefined) return cancel();
      release();
      const rect = video.getBoundingClientRect();
      const fraction = (event.clientX - rect.left) / rect.width;
      const direction = fraction < .2 ? -1 : fraction > .8 ? 1 : 0;
      // Only defer the first edge tap. A double tap should preserve play/pause state.
      if (direction && !live && Number.isFinite(video.duration)) {
        if (direction === edge) {
          cancel();
          seekTo(video, video.currentTime + direction * 5);
        } else {
          clearTimeout(tap);
          edge = direction;
          tap = setTimeout(() => { edge = 0; toggle(); }, 280);
        }
      } else {
        cancel();
        toggle();
      }
    }
    function contextMenu(event: MouseEvent) {
      if (rate !== undefined) event.preventDefault();
    }

    video.addEventListener('pointerdown', down);
    video.addEventListener('pointermove', move);
    video.addEventListener('pointerup', up);
    video.addEventListener('pointercancel', cancel);
    video.addEventListener('lostpointercapture', release);
    video.addEventListener('contextmenu', contextMenu);
    video.addEventListener('emptied', cancel);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', cancel);
    return () => {
      cancel();
      video.removeEventListener('pointerdown', down);
      video.removeEventListener('pointermove', move);
      video.removeEventListener('pointerup', up);
      video.removeEventListener('pointercancel', cancel);
      video.removeEventListener('lostpointercapture', release);
      video.removeEventListener('contextmenu', contextMenu);
      video.removeEventListener('emptied', cancel);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', cancel);
    };
  }, [media, live, toggle, reveal]);

  return boost;
}
