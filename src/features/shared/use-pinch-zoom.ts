'use client';

import { useRef, type TouchEvent } from 'react';

interface UsePinchZoomOptions {
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  min?: number;
  max?: number;
  disabled?: boolean;
}

/**
 * Enables two-finger touchscreen pinch-to-zoom on chart/lyrics containers
 * without interfering with single-finger scrolling.
 */
export function usePinchZoom({
  zoom,
  setZoom,
  min = 40,
  max = 250,
  disabled = false,
}: UsePinchZoomOptions) {
  const pinchStartRef = useRef<{ dist: number; startZoom: number } | null>(null);

  function getTouchDistance(touches: React.TouchList) {
    const dx = touches[0].clientX - touches[1].clientX;
    const dy = touches[0].clientY - touches[1].clientY;
    return Math.hypot(dx, dy);
  }

  function onTouchStart(e: TouchEvent) {
    if (disabled) return;
    if (e.touches.length === 2) {
      const dist = getTouchDistance(e.touches);
      if (dist > 10) {
        pinchStartRef.current = { dist, startZoom: zoom };
      }
    } else {
      pinchStartRef.current = null;
    }
  }

  function onTouchMove(e: TouchEvent) {
    if (disabled || !pinchStartRef.current || e.touches.length !== 2) return;
    const currentDist = getTouchDistance(e.touches);
    if (currentDist <= 10) return;
    const scale = currentDist / pinchStartRef.current.dist;
    const nextZoom = Math.round(Math.min(max, Math.max(min, pinchStartRef.current.startZoom * scale)));
    setZoom(nextZoom);
    if (e.cancelable) e.preventDefault();
  }

  function onTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) {
      pinchStartRef.current = null;
    }
  }

  return { onTouchStart, onTouchMove, onTouchEnd };
}
