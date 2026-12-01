import type { MusicProfile } from '../shared/types';

export type SettingsCategory =
  | 'profile'
  | 'charts'
  | 'live-sync'
  | 'data-offline'
  | 'account-privacy'
  | 'about';

export const SETTINGS_CATEGORIES: {
  id: SettingsCategory;
  label: string;
  description: string;
}[] = [
  { id: 'profile', label: 'My Profile', description: 'Email, display name, musical role, and sign out' },
  { id: 'charts', label: 'Chord Charts', description: 'Default diagram, capo display, and chart zoom' },
  { id: 'live-sync', label: 'Live Sync', description: 'Recovery prompt, screen wake lock, and Focus cue' },
  { id: 'data-offline', label: 'Data & Offline', description: 'Local copies, sync status, and cache cleanup' },
  { id: 'account-privacy', label: 'Account & Privacy', description: 'Export personal data and account deletion' },
  { id: 'about', label: 'About', description: 'Privacy Policy, Terms of Service, and version' },
];

export type CapoDisplayMode = 'shapes_only' | 'shapes_and_concert';
export type ChartZoomPreset = 'compact' | 'standard' | 'large';

export interface UserSettingsPreferences {
  displayName?: string;
  musicProfile?: MusicProfile;
  preferredInstrument: 'piano' | 'guitar';
  capoDisplayMode: CapoDisplayMode;
  defaultChartZoom: ChartZoomPreset;
  showRecoveryPrompt: boolean;
  keepScreenAwake: boolean;
  focusReminder: boolean;
}

export const DEFAULT_USER_PREFERENCES: UserSettingsPreferences = {
  preferredInstrument: 'piano',
  capoDisplayMode: 'shapes_and_concert',
  defaultChartZoom: 'standard',
  showRecoveryPrompt: true,
  keepScreenAwake: true,
  focusReminder: false,
};

export function chartZoomPresetToPercent(preset?: ChartZoomPreset): number {
  if (preset === 'compact') return 85;
  if (preset === 'large') return 115;
  return 100;
}

export function isValidSettingsCategory(value?: string | null): value is SettingsCategory {
  return SETTINGS_CATEGORIES.some((c) => c.id === value);
}

function getPrefsStorageKey(userId?: string | null): string {
  return `chordly_user_prefs_${userId || 'anon'}`;
}

export function loadLocalUserPreferences(userId?: string | null): UserSettingsPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_USER_PREFERENCES };
  try {
    const raw = localStorage.getItem(getPrefsStorageKey(userId));
    const legacyInst = userId ? localStorage.getItem(`chordly_personal_instrument_${userId}`) : null;
    const parsed = raw ? (JSON.parse(raw) as Partial<UserSettingsPreferences>) : {};
    const inst =
      parsed.preferredInstrument === 'guitar' || parsed.preferredInstrument === 'piano'
        ? parsed.preferredInstrument
        : legacyInst === 'guitar' || legacyInst === 'piano'
          ? legacyInst
          : DEFAULT_USER_PREFERENCES.preferredInstrument;
    return {
      ...DEFAULT_USER_PREFERENCES,
      ...parsed,
      preferredInstrument: inst,
    };
  } catch {
    return { ...DEFAULT_USER_PREFERENCES };
  }
}

export function saveLocalUserPreferences(
  userId: string | null | undefined,
  prefs: UserSettingsPreferences
): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(getPrefsStorageKey(userId), JSON.stringify(prefs));
    if (userId) {
      localStorage.setItem(`chordly_personal_instrument_${userId}`, prefs.preferredInstrument);
    }
  } catch {}
}

export interface OfflineCachedChartEntry {
  storageKey: string;
  chartId: string;
  title: string;
  cachedAt: number | null;
}

export interface OfflineDataSummary {
  cachedLiveCharts: OfflineCachedChartEntry[];
  hasActiveEditDraft: boolean;
  draftHistoryCount: number;
  hasLiveEditDrafts: boolean;
  hasNewSongDraft: boolean;
  canClearDownloadedCopies: boolean;
}

export function inspectLocalOfflineData(workspaceId?: string | null): OfflineDataSummary {
  const summary: OfflineDataSummary = {
    cachedLiveCharts: [],
    hasActiveEditDraft: false,
    draftHistoryCount: 0,
    hasLiveEditDrafts: false,
    hasNewSongDraft: false,
    canClearDownloadedCopies: true,
  };
  if (typeof window === 'undefined') return summary;

  try {
    const livePrefix = workspaceId ? `chordly_live_chart_cache_${workspaceId}_` : 'chordly_live_chart_cache_';
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith(livePrefix)) {
        try {
          const parsed = JSON.parse(localStorage.getItem(key) || '{}') as {
            chart?: { id?: string; title?: string };
            cachedAt?: number;
          };
          const chartId = parsed?.chart?.id || key.slice(livePrefix.length);
          summary.cachedLiveCharts.push({
            storageKey: key,
            chartId,
            title: parsed?.chart?.title || chartId,
            cachedAt: typeof parsed?.cachedAt === 'number' ? parsed.cachedAt : null,
          });
        } catch {
          summary.cachedLiveCharts.push({
            storageKey: key,
            chartId: key.slice(livePrefix.length),
            title: 'Cached chart',
            cachedAt: null,
          });
        }
      } else if (key === 'chordly_active_edit_session') {
        summary.hasActiveEditDraft = true;
      } else if (key.startsWith('chordly_draft_history_')) {
        summary.draftHistoryCount += 1;
      } else if (key.startsWith('chordly_live_draft_')) {
        summary.hasLiveEditDrafts = true;
      } else if (key === 'chordly_draft_new_song_modal') {
        summary.hasNewSongDraft = true;
      }
    }
  } catch {}

  return summary;
}

/**
 * Removes downloaded/offline cached chart copies while preserving all unsaved drafts,
 * draft histories, and library originals.
 */
export function clearDownloadedOfflineCopies(workspaceId?: string | null): number {
  if (typeof window === 'undefined') return 0;
  const livePrefix = workspaceId ? `chordly_live_chart_cache_${workspaceId}_` : 'chordly_live_chart_cache_';
  const keysToDelete: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(livePrefix)) {
        keysToDelete.push(key);
      }
    }
    for (const key of keysToDelete) {
      localStorage.removeItem(key);
    }
  } catch {}
  return keysToDelete.length;
}
