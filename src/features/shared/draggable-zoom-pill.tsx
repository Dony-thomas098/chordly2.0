'use client';

import React, { useEffect, useRef, useState } from 'react';

interface Position {
  x: number;
  y: number;
}

export interface DraggableZoomPillProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onReset?: () => void;
  min?: number;
  max?: number;
  className?: string;
  buttonClassName?: string;
  valueClassName?: string;
  storageKey?: string;
  title?: string;
}

function clampPosition(pos: Position, width: number, height: number): Position {
  if (typeof window === 'undefined') return pos;
  const pad = 8;
  const maxX = Math.max(pad, window.innerWidth - width - pad);
  const maxY = Math.max(pad, window.innerHeight - height - pad);
  return {
    x: Math.min(Math.max(pad, pos.x), maxX),
    y: Math.min(Math.max(pad, pos.y), maxY),
  };
}

export function DraggableZoomPill({
  zoom,
  onZoomIn,
  onZoomOut,
  onReset,
  min = 50,
  max = 180,
  className,
  buttonClassName,
  valueClassName,
  storageKey = 'chordly_floating_zoom_pos',
  title = 'Drag anywhere to move · Zoom controls',
}: DraggableZoomPillProps) {
  const pillRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<Position | null>(null);
  const [dragging, setDragging] = useState(false);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  // Restore saved position on mount and clamp on window resize
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as Position;
        if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
          const rect = pillRef.current?.getBoundingClientRect();
          setPos(clampPosition(parsed, rect?.width || 140, rect?.height || 40));
        }
      }
    } catch {}

    const handleResize = () => {
      setPos((prev) => {
        if (!prev) return prev;
        const rect = pillRef.current?.getBoundingClientRect();
        return clampPosition(prev, rect?.width || 140, rect?.height || 40);
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [storageKey]);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const el = pillRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      moved: false,
    };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {}
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 5) return;

    state.moved = true;
    suppressClickRef.current = true;
    setDragging(true);

    const rect = pillRef.current?.getBoundingClientRect();
    const next = clampPosition(
      { x: state.originX + dx, y: state.originY + dy },
      rect?.width || 140,
      rect?.height || 40
    );
    setPos(next);
  }

  function handlePointerEnd(e: React.PointerEvent<HTMLDivElement>) {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDragging(false);

    try {
      pillRef.current?.releasePointerCapture(e.pointerId);
    } catch {}

    if (state.moved) {
      setPos((latest) => {
        if (latest) {
          try {
            localStorage.setItem(storageKey, JSON.stringify(latest));
          } catch {}
        }
        return latest;
      });
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  }

  function guardClick(fn: () => void) {
    return (e: React.MouseEvent) => {
      if (suppressClickRef.current) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      fn();
    };
  }

  const positionStyle: React.CSSProperties = pos
    ? {
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        right: 'auto',
        bottom: 'auto',
        cursor: dragging ? 'grabbing' : 'grab',
        touchAction: 'none',
        userSelect: 'none',
        transition: dragging ? 'none' : undefined,
      }
    : {
        cursor: dragging ? 'grabbing' : 'grab',
        touchAction: 'none',
        userSelect: 'none',
      };

  return (
    <div
      ref={pillRef}
      className={className}
      style={positionStyle}
      title={title}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      <span
        aria-hidden="true"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          opacity: 0.65,
          fontSize: '0.78rem',
          letterSpacing: '-1px',
          padding: '0 2px',
          cursor: dragging ? 'grabbing' : 'grab',
        }}
      >
        ⋮⋮
      </span>
      <button
        type="button"
        className={buttonClassName}
        onClick={guardClick(onZoomOut)}
        disabled={zoom <= min}
        title="Zoom Out"
        aria-label="Zoom Out"
      >
        −
      </button>
      <span
        className={valueClassName}
        onDoubleClick={onReset ? guardClick(onReset) : undefined}
        title={onReset ? 'Double-click to reset to 100%' : undefined}
      >
        {zoom}%
      </span>
      <button
        type="button"
        className={buttonClassName}
        onClick={guardClick(onZoomIn)}
        disabled={zoom >= max}
        title="Zoom In"
        aria-label="Zoom In"
      >
        +
      </button>
    </div>
  );
}
