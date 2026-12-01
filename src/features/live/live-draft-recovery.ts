/**
 * live-draft-recovery.ts — Client-side auto-save and recovery for in-session editing drafts.
 *
 * Scopes drafts to (userId, sessionId, originalSongId, editorType).
 * Restores unsaved changes after accidental Back, refresh, or tab close.
 * Draft recovery never publishes changes automatically.
 */

export interface LiveRecoveryDraft {
  userId: string;
  sessionId: string;
  songId: string;
  songTitle: string;
  editorType: 'chords' | 'lyrics';
  chartData?: any;
  lyricsData?: {
    title: string;
    lyrics: string;
    sheetId?: string | null;
  };
  lastSectionId?: string | null;
  lastLine?: number | null;
  updatedAt: number;
  hasUnappliedChanges: boolean;
  librarySaved?: boolean;
}

export function getLiveDraftKey(
  userId: string,
  sessionId: string,
  songId: string,
  editorType: 'chords' | 'lyrics'
): string {
  const safeUser = userId || 'guest';
  return `chordly_live_draft_${safeUser}_${sessionId}_${songId}_${editorType}`;
}

const INDEX_KEY = 'chordly_live_draft_index';

function getDraftIndex(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function addToDraftIndex(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getDraftIndex();
    if (!current.includes(key)) {
      current.push(key);
      localStorage.setItem(INDEX_KEY, JSON.stringify(current));
    }
  } catch {}
}

function removeFromDraftIndex(key: string): void {
  if (typeof window === 'undefined') return;
  try {
    const current = getDraftIndex().filter((k) => k !== key);
    localStorage.setItem(INDEX_KEY, JSON.stringify(current));
  } catch {}
}

export function saveLiveRecoveryDraft(draft: LiveRecoveryDraft): void {
  if (typeof window === 'undefined') return;
  const key = getLiveDraftKey(draft.userId, draft.sessionId, draft.songId, draft.editorType);
  try {
    localStorage.setItem(key, JSON.stringify(draft));
    addToDraftIndex(key);
  } catch {}
}

export function loadLiveRecoveryDraft(
  userId: string,
  sessionId: string,
  songId: string,
  editorType: 'chords' | 'lyrics'
): LiveRecoveryDraft | null {
  if (typeof window === 'undefined') return null;
  const key = getLiveDraftKey(userId, sessionId, songId, editorType);
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as LiveRecoveryDraft;
  } catch {
    return null;
  }
}

export function clearLiveRecoveryDraft(
  userId: string,
  sessionId: string,
  songId: string,
  editorType: 'chords' | 'lyrics'
): void {
  if (typeof window === 'undefined') return;
  const key = getLiveDraftKey(userId, sessionId, songId, editorType);
  try {
    localStorage.removeItem(key);
    removeFromDraftIndex(key);
  } catch {}
}

export function findRecoverableLiveDrafts(userId: string, sessionId?: string): LiveRecoveryDraft[] {
  if (typeof window === 'undefined') return [];
  const index = getDraftIndex();
  const results: LiveRecoveryDraft[] = [];
  const safeUser = userId || 'guest';

  for (const key of index) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const draft = JSON.parse(raw) as LiveRecoveryDraft;
      if (draft.userId === safeUser) {
        if (!sessionId || draft.sessionId === sessionId) {
          results.push(draft);
        }
      }
    } catch {}
  }
  return results.sort((a, b) => b.updatedAt - a.updatedAt);
}
