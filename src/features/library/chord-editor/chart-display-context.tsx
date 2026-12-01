'use client';

import React, { createContext, useContext } from 'react';

export type DiagramInstrument = 'piano' | 'guitar';

export interface ChartDisplayContextValue {
  defaultInstrument: DiagramInstrument;
  isPersonalWorkspace: boolean;
  onChangePersonalInstrument?: (instrument: DiagramInstrument) => void;
  capoFret: number;
  preferFlats?: boolean;
  getSongCapo?: (songId?: string | null) => number;
  setSongCapo?: (songId: string, fret: number) => void;
  capoDisplayMode?: 'shapes_only' | 'shapes_and_concert';
  defaultChartZoom?: 'compact' | 'standard' | 'large';
}

const ChartDisplayContext = createContext<ChartDisplayContextValue>({
  defaultInstrument: 'piano',
  isPersonalWorkspace: true,
  capoFret: 0,
});

export function ChartDisplayProvider({
  value,
  children,
}: {
  value: ChartDisplayContextValue;
  children: React.ReactNode;
}) {
  return (
    <ChartDisplayContext.Provider value={value}>
      {children}
    </ChartDisplayContext.Provider>
  );
}

export function useChartDisplay(): ChartDisplayContextValue {
  return useContext(ChartDisplayContext);
}

/**
 * Resolves a band member's instrument string into 'guitar' or 'piano'.
 * Guitar opens Guitar; Keyboard or Piano opens Piano; anything else defaults to Piano.
 */
export function resolveInstrumentDefault(instrument?: string | null): DiagramInstrument {
  const norm = (instrument || '').trim().toLowerCase();
  if (!norm) return 'piano';
  if (norm.includes('guitar')) return 'guitar';
  if (norm.includes('keyboard') || norm.includes('piano')) return 'piano';
  return 'piano';
}

export function isFlatKey(key?: string | null): boolean {
  const k = (key || '').trim();
  if (!k) return false;
  if (k.includes('b') || k.includes('♭')) return true;
  return /^F(?:m|maj|min)?$/i.test(k);
}
