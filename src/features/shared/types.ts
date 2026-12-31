export type Workspace = {
  id: string;
  name: string;
  kind: 'personal' | 'band';
  owner_id: string;
  member_role?: 'owner' | 'admin' | 'editor' | 'viewer';
  musical_role?: 'instrument' | 'singer';
  instrument?: string | null;
  chords_access?: boolean;
  lyrics_access?: boolean;
  chords_admin?: boolean;
  lyrics_admin?: boolean;
  organization?: string;
  description?: string;
  membershipPolicy?: 'approval' | 'auto_join' | 'open';
};

export type MusicProfile = { role: 'singer' } | { role: 'instrument'; instrument: string };

export type Account = {
  email: string;
  userId: string;
  displayName?: string;
  musicProfile?: MusicProfile;
  workspaces: Workspace[];
  preferredInstrument?: 'piano' | 'guitar';
  capoBySong?: Record<string, number>;
  capoDisplayMode?: 'shapes_only' | 'shapes_and_concert';
  defaultChartZoom?: 'compact' | 'standard' | 'large';
  showRecoveryPrompt?: boolean;
  keepScreenAwake?: boolean;
  focusReminder?: boolean;
};

export type JoinRequest = {
  id: string;
  user_id: string;
  state: 'pending' | 'approved' | 'rejected';
  requested_musical_role?: 'singer' | 'instrument';
};

export type BandMember = {
  user_id: string;
  role: 'owner' | 'admin' | 'editor' | 'viewer';
  musical_role: 'instrument' | 'singer';
  instrument: string | null;
  display_name: string;
  email?: string | null;
  chords_access?: boolean;
  lyrics_access?: boolean;
  chords_admin?: boolean;
  lyrics_admin?: boolean;
};

export type BandInvitation = {
  id: string;
  workspace_id: string;
  code?: string;
  expires_at: string;
  revoked_at?: string | null;
  max_uses: number;
  uses: number;
};

export function isTestWorkspace(name?: string | null, id?: string | null): boolean {
  const normName = (name || '').toLowerCase().trim();
  const normId = (id || '').toLowerCase().trim();
  if (
    normName === 'test1' ||
    normName === 'tes3' ||
    normName === 'test 1' ||
    normName === 'test' ||
    normName === 'test band' ||
    normName === 'integration band'
  ) {
    return true;
  }
  if (/^tes[t]?\d+$/i.test(normName) || /^test[-_]/i.test(normName) || /^test\s+/i.test(normName)) {
    return true;
  }
  if (normId.startsWith('ws-test-') || normId === 'test1' || normId === 'tes3') {
    return true;
  }
  return false;
}

export interface LibraryFolder {
  id: string;
  name: string;
  parent_id?: string | null;
  themeId: string;
  manualOrder: number;
  updatedAt?: string;
  mode?: 'chords' | 'lyrics';
  created_by?: string;
  revision?: number;
}

export interface LibrarySong {
  id: string;
  folder_id: string | null;
  title: string;
  key?: string | null;
  bpm?: string | null;
  timeSignature?: string | null;
  content?: {
    schemaVersion?: 1;
    text?: string;
    rawText?: string;
    sections?: unknown[];
    key?: string | null;
    bpm?: string | null;
    timeSignature?: string | null;
  };
  lyrics?: string;
  chart_id?: string | null;
  chart_ids?: string[];
  linked_charts?: { id: string; title: string }[];
  revision?: number;
  updatedAt?: string;
  trashed_at?: string | null;
  trashed_by_name?: string | null;
  created_by?: string;
  mode?: 'chords' | 'lyrics';
}

export interface SetlistSongOverride {
  songId: string;
  key?: string;
  bpm?: string;
}

export interface LibrarySetlist {
  id: string;
  name: string;
  songsCount?: number;
  updatedAt?: string;
  updatedTimestamp?: number;
  songs?: string[];
  description?: string;
  isFavorite?: boolean;
  isPinned?: boolean;
  eventDate?: string;
  mode?: 'chords' | 'lyrics';
  revision?: number;
  workspaceId?: string;
  songOverrides?: Record<string, { key?: string; bpm?: string }>;
}

export interface RecentlyOpenedRecord {
  songId: string;
  title: string;
  key?: string;
  bpm?: string;
  openedAt: number;
  mode?: 'chords' | 'lyrics';
}

export interface SongBookmark {
  id: string;
  userId: string;
  workspaceId: string;
  chartId: string;
  sectionId: string | null;
  barId?: string | null;
  title?: string | null;
  note?: string | null;
  targetLabel?: string | null;
  createdAt: string;
  updatedAt: string;
  /** Server-resolved accessibility flags (optional when offline/local) */
  accessible?: boolean;
  unavailableReason?: 'deleted' | 'revoked' | null;
}

export interface SongFavorite {
  id: string;
  userId: string;
  workspaceId: string;
  itemId: string;
  songId: string;
  version: 'chords' | 'lyrics';
  titleSnapshot?: string | null;
  createdAt: string;
  updatedAt: string;
  accessible?: boolean;
  unavailableReason?: 'deleted' | 'revoked' | null;
}


