'use client';

import React, { useEffect, useMemo, useState } from 'react';
import type { ChordChartData } from '../library/chord-editor/chord-types';
import type { SongBookmark } from '../shared/types';
import { buildSectionTargetOptions } from './bookmark-utils';

export interface AddBookmarkModalProps {
  isOpen: boolean;
  chart: ChordChartData;
  workspaceId: string;
  existingBookmarks: SongBookmark[];
  isOnline: boolean;
  initialSectionId?: string | null;
  onClose: () => void;
  onSave: (input: {
    workspaceId: string;
    chartId: string;
    sectionId: string | null;
    title: string | null;
    targetLabel: string;
    updateIfExists: boolean;
  }) => Promise<{ bookmark: SongBookmark; created: boolean; updated: boolean }>;
  onOpenExisting?: (bookmark: SongBookmark) => void;
}

export function AddBookmarkModal({
  isOpen,
  chart,
  workspaceId,
  existingBookmarks,
  isOnline,
  initialSectionId = null,
  onClose,
  onSave,
  onOpenExisting,
}: AddBookmarkModalProps) {
  const sectionOptions = useMemo(
    () => buildSectionTargetOptions(chart.sections || []),
    [chart.sections]
  );

  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(initialSectionId);
  const [title, setTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setSelectedSectionId(initialSectionId ?? null);
      setErrorMsg(null);
    }
  }, [isOpen, initialSectionId]);

  const targetLabel = useMemo(() => {
    if (!selectedSectionId) return 'Whole song';
    return sectionOptions.find((s) => s.sectionId === selectedSectionId)?.occurrenceLabel || 'Section';
  }, [selectedSectionId, sectionOptions]);

  const matchingExisting = useMemo(() => {
    const chartId = chart.id || '';
    if (!chartId) return null;
    return (
      existingBookmarks.find(
        (b) => b.chartId === chartId && (b.sectionId ?? null) === (selectedSectionId ?? null)
      ) ?? null
    );
  }, [existingBookmarks, chart.id, selectedSectionId]);

  useEffect(() => {
    if (matchingExisting && !errorMsg) {
      setTitle(matchingExisting.title || '');
    }
  }, [matchingExisting, errorMsg]);

  if (!isOpen) return null;

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!isOnline || !chart.id) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave({
        workspaceId,
        chartId: chart.id,
        sectionId: selectedSectionId,
        title: title.trim() || null,
        targetLabel,
        updateIfExists: Boolean(matchingExisting),
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error && err.message
          ? err.message
          : 'Failed to save bookmark. Your title has been kept — please retry.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add Bookmark"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 2000,
        background: 'rgba(6, 7, 10, 0.72)',
        backdropFilter: 'blur(6px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
      onClick={onClose}
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '430px',
          background: '#14161f',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          borderRadius: '16px',
          padding: '1.25rem',
          color: '#f9fafb',
          boxShadow: '0 24px 56px rgba(0, 0, 0, 0.55)',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.95rem',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>
            {matchingExisting ? 'Update Bookmark' : 'Add Bookmark'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#9d98a7',
              fontSize: '1.1rem',
              cursor: 'pointer',
            }}
          >
            ✕
          </button>
        </div>

        <div style={{ fontSize: '0.84rem', color: '#cbd5e1' }}>
          Target: <strong style={{ color: '#fbbf24' }}>{targetLabel}</strong> in{' '}
          <strong>{chart.title}</strong>
        </div>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.82rem', color: '#cbd5e1' }}>
          <span>Position</span>
          <select
            aria-label="Bookmark position"
            value={selectedSectionId ?? ''}
            onChange={(e) => setSelectedSectionId(e.target.value ? e.target.value : null)}
            style={{
              padding: '0.55rem 0.7rem',
              borderRadius: '9px',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              background: '#0c0d12',
              color: '#f9fafb',
              fontSize: '0.88rem',
            }}
          >
            <option value="">Whole song (start of chart)</option>
            {sectionOptions.map((sec) => (
              <option key={sec.sectionId} value={sec.sectionId}>
                {sec.occurrenceLabel}
              </option>
            ))}
          </select>
        </label>

        {matchingExisting && (
          <div
            style={{
              padding: '0.65rem 0.75rem',
              borderRadius: '10px',
              background: 'rgba(245, 158, 11, 0.12)',
              border: '1px solid rgba(245, 158, 11, 0.35)',
              fontSize: '0.8rem',
              color: '#fde68a',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '0.6rem',
            }}
          >
            <span>You already have a bookmark for {targetLabel}.</span>
            {onOpenExisting && (
              <button
                type="button"
                onClick={() => {
                  onOpenExisting(matchingExisting);
                  onClose();
                }}
                style={{
                  background: 'rgba(245, 158, 11, 0.22)',
                  border: '1px solid rgba(245, 158, 11, 0.5)',
                  color: '#fbbf24',
                  borderRadius: '7px',
                  padding: '0.28rem 0.6rem',
                  fontSize: '0.76rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                Open
              </button>
            )}
          </div>
        )}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', fontSize: '0.82rem', color: '#cbd5e1' }}>
          <span>Personal title (optional)</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Modulation bridge, Intro cue..."
            maxLength={120}
            style={{
              padding: '0.55rem 0.7rem',
              borderRadius: '9px',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              background: '#0c0d12',
              color: '#f9fafb',
              fontSize: '0.88rem',
            }}
          />
        </label>

        {!isOnline && (
          <div style={{ fontSize: '0.8rem', color: '#fcd34d' }}>
            You are offline. A connection is required to save bookmarks.
          </div>
        )}

        {errorMsg && (
          <div style={{ fontSize: '0.8rem', color: '#fca5a5' }} role="alert">
            {errorMsg}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.55rem', marginTop: '0.25rem' }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: '9px',
              border: '1px solid rgba(255, 255, 255, 0.14)',
              background: 'rgba(255, 255, 255, 0.04)',
              color: '#e5e7eb',
              fontSize: '0.84rem',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isOnline || saving || !chart.id}
            style={{
              padding: '0.5rem 1rem',
              borderRadius: '9px',
              border: '1px solid rgba(245, 158, 11, 0.6)',
              background: 'linear-gradient(135deg, #f59e0b, #d97706)',
              color: '#111218',
              fontSize: '0.84rem',
              fontWeight: 700,
              cursor: !isOnline || saving ? 'not-allowed' : 'pointer',
              opacity: !isOnline || saving ? 0.55 : 1,
            }}
          >
            {saving
              ? 'Saving...'
              : errorMsg
                ? 'Retry'
                : matchingExisting
                  ? 'Update Bookmark'
                  : 'Save Bookmark'}
          </button>
        </div>
      </form>
    </div>
  );
}
