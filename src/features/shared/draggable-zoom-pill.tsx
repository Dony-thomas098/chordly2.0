'use client';

import React from 'react';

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
  title = 'Zoom controls',
}: DraggableZoomPillProps) {
  return (
    <div className={className} title={title}>
      <button
        type="button"
        className={buttonClassName}
        onClick={onZoomOut}
        disabled={zoom <= min}
        title="Zoom Out"
        aria-label="Zoom Out"
      >
        −
      </button>
      <span
        className={valueClassName}
        onDoubleClick={onReset}
        title={onReset ? 'Double-click to reset to 100%' : undefined}
      >
        {zoom}%
      </span>
      <button
        type="button"
        className={buttonClassName}
        onClick={onZoomIn}
        disabled={zoom >= max}
        title="Zoom In"
        aria-label="Zoom In"
      >
        +
      </button>
    </div>
  );
}
