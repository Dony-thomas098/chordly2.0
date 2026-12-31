'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface UseAirGesturesOptions {
  enabled: boolean;
  onDisable: () => void;
  zoom: number;
  setZoom: React.Dispatch<React.SetStateAction<number>>;
  minZoom?: number;
  maxZoom?: number;
  scrollContainerRef: React.RefObject<HTMLElement | null>;
  onNextSong?: () => void;
  onPrevSong?: () => void;
}

export interface AirGestureState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  errorMessage: string | null;
  lastGesture: string | null;
  videoRef: React.RefObject<HTMLVideoElement | null>;
}

interface Landmark {
  x: number;
  y: number;
  z?: number;
}

const MEDIAPIPE_BUNDLE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';
const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';
const HAND_LANDMARKER_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

function dist2D(a: Landmark, b: Landmark) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function isFingerExtended(lm: Landmark[], tipIdx: number, pipIdx: number) {
  return dist2D(lm[tipIdx], lm[0]) > dist2D(lm[pipIdx], lm[0]) * 1.12;
}

/**
 * Opt-in camera-based touchless hand gesture controller:
 * - Open-palm swipe left/right -> Next / Prev song (with cooldown)
 * - Index finger pointing high/low -> Smooth scroll up / down
 * - Thumb + index pinch (other fingers curled) -> Zoom in / out
 */
export function useAirGestures({
  enabled,
  onDisable,
  zoom,
  setZoom,
  minZoom = 50,
  maxZoom = 220,
  scrollContainerRef,
  onNextSong,
  onPrevSong,
}: UseAirGesturesOptions): AirGestureState {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastGesture, setLastGesture] = useState<string | null>(null);

  const callbacksRef = useRef({
    onDisable,
    zoom,
    setZoom,
    minZoom,
    maxZoom,
    onNextSong,
    onPrevSong,
  });
  callbacksRef.current = {
    onDisable,
    zoom,
    setZoom,
    minZoom,
    maxZoom,
    onNextSong,
    onPrevSong,
  };

  const showGestureCue = useCallback((label: string) => {
    setLastGesture(label);
  }, []);

  useEffect(() => {
    if (!lastGesture) return;
    const t = setTimeout(() => setLastGesture(null), 1100);
    return () => clearTimeout(t);
  }, [lastGesture]);

  useEffect(() => {
    if (!enabled) {
      setStatus('idle');
      setErrorMessage(null);
      setLastGesture(null);
      return;
    }

    let cancelled = false;
    let stream: MediaStream | null = null;
    let handLandmarker: any = null;
    let rafId: number | null = null;
    let lastInferAt = 0;

    // Gesture tracking state
    const xHistory: Array<{ x: number; t: number }> = [];
    let lastSwipeAt = 0;
    let pinchAnchor: { ratio: number; startZoom: number } | null = null;

    async function start() {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setStatus('error');
        setErrorMessage('Camera is not supported in this browser.');
        return;
      }

      setStatus('loading');
      setErrorMessage(null);

      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 320 }, height: { ideal: 240 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }

        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          await video.play().catch(() => {});
        }

        const dynamicImport = new Function('u', 'return import(u)') as (u: string) => Promise<any>;
        const vision = await dynamicImport(MEDIAPIPE_BUNDLE_URL);
        if (cancelled) return;

        const filesetResolver = await vision.FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);
        if (cancelled) return;

        handLandmarker = await vision.HandLandmarker.createFromOptions(filesetResolver, {
          baseOptions: {
            modelAssetPath: HAND_LANDMARKER_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numHands: 1,
        });
        if (cancelled) {
          handLandmarker?.close?.();
          return;
        }

        setStatus('ready');

        const loop = (now: number) => {
          if (cancelled) return;
          rafId = requestAnimationFrame(loop);

          // Cap at ~12 FPS to keep battery and CPU usage low on stage
          if (now - lastInferAt < 80) return;
          lastInferAt = now;

          const vid = videoRef.current;
          if (!vid || vid.readyState < 2) return;

          let result: any;
          try {
            result = handLandmarker.detectForVideo(vid, now);
          } catch {
            return;
          }

          const lm: Landmark[] | undefined = result?.landmarks?.[0];
          if (!lm || lm.length < 21) {
            xHistory.length = 0;
            pinchAnchor = null;
            return;
          }

          const indexUp = isFingerExtended(lm, 8, 6);
          const middleUp = isFingerExtended(lm, 12, 10);
          const ringUp = isFingerExtended(lm, 16, 14);
          const pinkyUp = isFingerExtended(lm, 20, 18);
          const extendedCount = [indexUp, middleUp, ringUp, pinkyUp].filter(Boolean).length;

          const {
            zoom: currentZoom,
            setZoom: updateZoom,
            minZoom: zMin,
            maxZoom: zMax,
            onNextSong: goNext,
            onPrevSong: goPrev,
          } = callbacksRef.current;

          // 1. Open-palm swipe Left / Right -> Next / Prev Song
          if (extendedCount >= 3 && (goNext || goPrev)) {
            pinchAnchor = null;
            // Mirror X so moving hand right on screen feels natural
            const mirroredX = 1 - lm[9].x;
            xHistory.push({ x: mirroredX, t: now });
            while (xHistory.length > 0 && now - xHistory[0].t > 360) {
              xHistory.shift();
            }
            if (xHistory.length >= 3 && now - lastSwipeAt > 1400) {
              const dx = mirroredX - xHistory[0].x;
              if (dx > 0.24 && goPrev) {
                lastSwipeAt = now;
                xHistory.length = 0;
                goPrev();
                showGestureCue('← Previous Song');
                return;
              }
              if (dx < -0.24 && goNext) {
                lastSwipeAt = now;
                xHistory.length = 0;
                goNext();
                showGestureCue('Next Song →');
                return;
              }
            }
            return;
          }

          xHistory.length = 0;

          // 2. Index pointing high/low (middle, ring, pinky curled) -> Scroll Up / Down
          if (indexUp && !middleUp && !ringUp && !pinkyUp) {
            const palmSize = Math.max(0.05, dist2D(lm[0], lm[9]));
            const pinchRatio = dist2D(lm[4], lm[8]) / palmSize;

            // If thumb is spread away from index, check pinch zoom vs vertical scroll
            // Pinch mode engages when user holds thumb+index clearly together/apart in center zone,
            // while pointing near top/bottom scrolls.
            const y = lm[8].y;
            const scroller = scrollContainerRef.current;
            if (scroller && y < 0.32) {
              pinchAnchor = null;
              scroller.scrollBy({ top: -22, behavior: 'auto' });
              showGestureCue('↑ Scrolling Up');
              return;
            }
            if (scroller && y > 0.68) {
              pinchAnchor = null;
              scroller.scrollBy({ top: 22, behavior: 'auto' });
              showGestureCue('↓ Scrolling Down');
              return;
            }

            // Center zone -> Air Pinch Zoom (thumb tip + index tip distance)
            if (!pinchAnchor) {
              pinchAnchor = { ratio: pinchRatio, startZoom: currentZoom };
            } else {
              const deltaRatio = pinchRatio - pinchAnchor.ratio;
              if (Math.abs(deltaRatio) > 0.045) {
                const nextZoom = Math.round(
                  Math.min(zMax, Math.max(zMin, pinchAnchor.startZoom + deltaRatio * 110))
                );
                updateZoom(nextZoom);
                showGestureCue(`Zoom ${nextZoom}%`);
              }
            }
            return;
          }

          // 3. Closed pinch (both index & middle curled, thumb+index pinching)
          if (!middleUp && !ringUp && !pinkyUp) {
            const palmSize = Math.max(0.05, dist2D(lm[0], lm[9]));
            const pinchRatio = dist2D(lm[4], lm[8]) / palmSize;
            if (!pinchAnchor) {
              pinchAnchor = { ratio: pinchRatio, startZoom: currentZoom };
            } else {
              const deltaRatio = pinchRatio - pinchAnchor.ratio;
              if (Math.abs(deltaRatio) > 0.045) {
                const nextZoom = Math.round(
                  Math.min(zMax, Math.max(zMin, pinchAnchor.startZoom + deltaRatio * 110))
                );
                updateZoom(nextZoom);
                showGestureCue(`Zoom ${nextZoom}%`);
              }
            }
            return;
          }

          pinchAnchor = null;
        };

        rafId = requestAnimationFrame(loop);
      } catch (err: any) {
        if (cancelled) return;
        setStatus('error');
        const msg =
          err?.name === 'NotAllowedError'
            ? 'Camera permission denied.'
            : 'Could not start hand tracking.';
        setErrorMessage(msg);
      }
    }

    void start();

    return () => {
      cancelled = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (handLandmarker?.close) {
        try {
          handLandmarker.close();
        } catch {}
      }
      if (stream) {
        stream.getTracks().forEach((tr) => tr.stop());
      }
    };
  }, [enabled, scrollContainerRef, showGestureCue]);

  return { status, errorMessage, lastGesture, videoRef };
}
