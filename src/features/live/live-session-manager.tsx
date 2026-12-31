'use client';

/**
 * LiveSessionManager — Spec §3, §7.1, §7.2, §7.4
 *
 * Host lobby: start session from a saved setlist OR outside setlist (Quick Set by picking songs),
 * join lyrics or chords to make a multi-song set and perform, build/reorder the Live Queue,
 * view connected participants, designate backup host, and enter performance.
 *
 * Member view: join via band membership, view session info, enter performance.
 */

import React, { useState, useEffect, useMemo } from 'react';
import type { Workspace } from '../shared/types';
import type { LibraryFolder, LibrarySetlist, LibrarySong } from '../library/library-view';

type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

interface LiveSession {
  id: string;
  name: string;
  index: number;
  count: number;
  revision: number;
  host: boolean;
  joinCode?: string | null;
  backupHostId?: string | null;
  isBackupHost?: boolean;
  canTakeOver?: boolean;
  handoffPending?: boolean;
  chart: { id: string; title: string; content?: any; key?: string; lyrics?: string; mode?: 'chords' | 'lyrics' } | null;
  queuedChartIds?: string[];
}

interface BackupCandidate {
  user_id: string;
  display_name: string;
}

type QuickArea = 'chords' | 'lyrics';
const quickAreas: QuickArea[] = ['chords', 'lyrics'];
const quickAreaLabels = { chords: 'Chord charts', lyrics: 'Lyrics' };

function quickSongArea(song: LibrarySong): QuickArea {
  return song.mode ?? (song.lyrics && !song.key && !song.content?.sections?.length ? 'lyrics' : 'chords');
}

export interface LiveSessionManagerProps {
  activeWorkspace: Workspace;
  api: Api;
  setlists: LibrarySetlist[];
  songs?: LibrarySong[];
  folders?: LibraryFolder[];
  initialSetlist?: LibrarySetlist | null;
  initialQueuedSongIds?: string[] | null;
  /** Initial session if already active (from recovery) */
  initialSession?: LiveSession | null;
  /** Called when user is ready to enter the full-screen performance viewer */
  onEnterPerformance: (session: LiveSession) => void;
  /** Save current ad-hoc queue as a permanent setlist */
  onSaveSetlist?: (name: string, songIds: string[], serverId?: string) => void;
  /** Close the manager modal */
  onClose: () => void;
}

export function LiveSessionManager({
  activeWorkspace,
  api,
  setlists,
  songs = [],
  folders = [],
  initialSetlist,
  initialQueuedSongIds,
  initialSession,
  onEnterPerformance,
  onSaveSetlist,
  onClose,
}: LiveSessionManagerProps) {
  const wsId = activeWorkspace.id;

  // Session state
  const [session, setSession] = useState<LiveSession | null>(initialSession ?? null);
  const [loading, setLoading] = useState(!initialSession);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Mode Selection: 'setlist' (from saved setlist) vs 'quick' (outside setlist / pick songs) vs 'join' (join with code)
  const [modeTab, setModeTab] = useState<'setlist' | 'quick' | 'join'>(() => {
    if (initialQueuedSongIds && initialQueuedSongIds.length > 0) return 'quick';
    return 'setlist';
  });
  const [joinCodeInput, setJoinCodeInput] = useState('');

  // Setlist mode filters
  const [setlistFilter, setSetlistFilter] = useState<'all' | 'chords' | 'lyrics'>('all');
  const [selectedSetlistId, setSelectedSetlistId] = useState<string>(() => {
    if (initialSetlist?.id) return initialSetlist.id;
    return setlists[0]?.id ?? '';
  });

  // Quick Set (outside setlist) builder
  const [quickSongFilter, setQuickSongFilter] = useState<'all' | 'chords' | 'lyrics'>('all');
  const [quickFolderFilter, setQuickFolderFilter] = useState<string>('');
  const [quickSearch, setQuickSearch] = useState('');
  const [quickLibraries, setQuickLibraries] = useState<Partial<Record<QuickArea, { folders: LibraryFolder[]; songs: LibrarySong[] }>>>({});
  const [queuedSongIds, setQueuedSongIds] = useState<string[]>(() => {
    if (initialQueuedSongIds && initialQueuedSongIds.length > 0) return initialQueuedSongIds;
    return [];
  });
  const [customSetName, setCustomSetName] = useState('');
  const [savedSetlistNotice, setSavedSetlistNotice] = useState<string | null>(null);
  const [selectedSongIds, setSelectedSongIds] = useState<Set<string>>(new Set());

  // Backup & presence
  const [backupCandidates, setBackupCandidates] = useState<BackupCandidate[]>([]);
  const [selectedBackupId, setSelectedBackupId] = useState<string>('');
  const [participantCounts, setParticipantCounts] = useState<{ singers: number; instrumentalists: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const [showAddInLobby, setShowAddInLobby] = useState(false);
  const [copiedFeedback, setCopiedFeedback] = useState<'code' | 'link' | null>(null);

  // Filtered setlists
  const filteredSetlists = useMemo(() => {
    if (setlistFilter === 'chords') return setlists.filter((s) => !s.mode || s.mode === 'chords');
    if (setlistFilter === 'lyrics') return setlists.filter((s) => s.mode === 'lyrics');
    return setlists;
  }, [setlists, setlistFilter]);

  useEffect(() => {
    if (!filteredSetlists.length) {
      if (selectedSetlistId) setSelectedSetlistId('');
      return;
    }
    if (!filteredSetlists.some((s) => s.id === selectedSetlistId)) {
      setSelectedSetlistId(filteredSetlists[0].id);
    }
  }, [filteredSetlists, selectedSetlistId]);

  useEffect(() => {
    if (modeTab !== 'quick') return;
    let active = true;
    for (const area of quickAreas) {
      const resource = area === 'chords' ? 'library' : 'lyrics';
      void api<{ folders?: LibraryFolder[]; charts?: LibrarySong[]; sheets?: LibrarySong[] }>(`workspaces/${wsId}/${resource}`)
        .then((library) => {
          if (!active || !library) return;
          setQuickLibraries((previous) => ({
            ...previous,
            [area]: { folders: library.folders ?? [], songs: library.sheets ?? library.charts ?? [] },
          }));
        })
        .catch(() => undefined);
    }
    return () => { active = false; };
  }, [api, modeTab, wsId]);

  const quickFolderGroups = quickAreas.map((area) => {
    const entries = new Map((quickLibraries[area]?.folders ?? []).map((folder) => [folder.id, folder]));
    for (const folder of folders) {
      if ((folder.mode ?? 'chords') === area) entries.set(folder.id, folder);
    }
    return { area, folders: [...entries.values()].filter((folder) => folder.id !== '__unfiled__') };
  });
  const visibleFolderGroups = quickFolderGroups.filter(({ area }) => quickSongFilter === 'all' || quickSongFilter === area);

  const allSongs = useMemo(() => {
    const entries = new Map<string, LibrarySong>();
    for (const mode of quickAreas) {
      for (const song of quickLibraries[mode]?.songs ?? []) entries.set(song.id, { ...song, mode });
    }
    for (const song of songs) {
      const remote = entries.get(song.id);
      entries.set(song.id, { ...remote, ...song, mode: song.mode ?? remote?.mode ?? quickSongArea(song) });
    }
    return [...entries.values()];
  }, [songs, quickLibraries]);

  // Available library songs for Quick Set
  const availableSongs = useMemo(() => {
    const active = allSongs.filter((s) => !s.trashed_at);
    const query = quickSearch.trim().toLowerCase();
    return active.filter((s) => {
      const area = quickSongArea(s);
      if (quickFolderFilter === 'root') {
        if (s.folder_id) return false;
      } else if (quickFolderFilter) {
        if (`${area}:${s.folder_id}` !== quickFolderFilter) return false;
      }
      if (quickSongFilter !== 'all' && area !== quickSongFilter) return false;
      return !query || s.title.toLowerCase().includes(query) || (s.key || '').toLowerCase().includes(query);
    }).sort((left, right) => quickAreas.indexOf(quickSongArea(left)) - quickAreas.indexOf(quickSongArea(right)));
  }, [allSongs, quickFolderFilter, quickSongFilter, quickSearch]);
  const selectedAvailableSongs = availableSongs.filter((song) => selectedSongIds.has(song.id));

  // Map of songs by ID for quick lookup
  const songMap = useMemo(() => new Map(allSongs.map((s) => [s.id, s])), [allSongs]);

  // ── Fetch current session on mount ───────────────────────────────────────
  useEffect(() => {
    if (initialSession) { setLoading(false); return; }
    setLoading(true);
    api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`)
      .then(async (res) => {
        const fetched = res?.session ?? null;
        if (fetched && fetched.count === 0 && !fetched.chart) {
          if (fetched.host) {
            await api(`workspaces/${wsId}/live`, { action: 'end', sessionId: fetched.id }, 'POST').catch(() => {});
          }
          setSession(null);
          return;
        }
        setSession(fetched);
      })
      .catch(() => { setError('Could not connect to Live Sync service.'); })
      .finally(() => setLoading(false));
  }, [wsId]);

  // ── Poll for session updates while in lobby ──────────────────────────────
  useEffect(() => {
    if (!session?.id) return;
    const interval = setInterval(async () => {
      try {
        const res = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`);
        if (res?.session) {
          if (res.session.count === 0 && !res.session.chart) {
            if (res.session.host) {
              await api(`workspaces/${wsId}/live`, { action: 'end', sessionId: res.session.id }, 'POST').catch(() => {});
            }
            setSession(null);
            return;
          }
          setSession((prev) => ({
            ...res.session!,
            joinCode: res.session!.joinCode || prev?.joinCode || null,
          }));
        } else {
          setSession(null);
        }
      } catch {}
    }, 3000);
    return () => clearInterval(interval);
  }, [session?.id, wsId]);

  // ── Fetch backup candidates when host ────────────────────────────────────
  useEffect(() => {
    if (!session?.host) return;
    api<BackupCandidate[]>(`workspaces/${wsId}/live/members`)
      .then(setBackupCandidates)
      .catch(() => {});
  }, [session?.host, wsId]);

  // ── Poll participant counts ──────────────────────────────────────────────
  useEffect(() => {
    if (!session?.id) return;
    const connId = crypto.randomUUID();
    const ping = async () => {
      try {
        const res = await api<{ singers?: number; instrumentalists?: number }>(
          `workspaces/${wsId}/live/presence`,
          { session: session.id, connection: connId, leaving: false },
          'POST'
        );
        if (res && typeof res.singers === 'number') {
          setParticipantCounts({ singers: res.singers, instrumentalists: res.instrumentalists ?? 0 });
        }
      } catch {}
    };
    ping();
    const interval = setInterval(ping, 8000);
    return () => {
      clearInterval(interval);
      api(`workspaces/${wsId}/live/presence`, { session: session.id, connection: connId, leaving: true }, 'POST').catch(() => {});
    };
  }, [session?.id, wsId]);

  // ── Check pause state ────────────────────────────────────────────────────
  useEffect(() => {
    if (!session?.id) return;
    api<{ session: { paused: boolean } | null }>(`workspaces/${wsId}/live/recovery`)
      .then((res) => { if (res?.session) setPaused(res.session.paused); })
      .catch(() => {});
  }, [session?.id, wsId]);

  // ── Commands ─────────────────────────────────────────────────────────────
  async function ensureSongsSynced(songIds: string[]) {
    if (!songIds.length || !songs.length) return;
    const matched = songIds
      .map((sid) => songs.find((s) => s.id === sid))
      .filter((s): s is LibrarySong => Boolean(s));
    if (!matched.length) return;
    const payloadCharts = matched.map((s) => ({
      id: s.id,
      title: s.title,
      folder_id: s.folder_id || null,
      key: s.key ?? undefined,
      bpm: s.bpm !== undefined && s.bpm !== null ? String(s.bpm) : undefined,
      timeSignature: s.timeSignature ?? undefined,
      content: s.content
        ? {
            ...s.content,
            key: s.content.key ?? undefined,
            bpm: s.content.bpm !== undefined && s.content.bpm !== null ? String(s.content.bpm) : undefined,
            timeSignature: s.content.timeSignature ?? undefined,
          }
        : undefined,
      lyrics: s.lyrics ?? undefined,
      revision: s.revision ?? 1,
      mode: s.mode ?? 'chords',
    }));

    // Chunk below ~700 KB so Vercel's 4.5 MB limit (413) is never exceeded
    let batch: typeof payloadCharts = [];
    let batchBytes = 0;
    for (const c of payloadCharts) {
      const approxBytes = JSON.stringify(c).length;
      if (batch.length > 0 && (batchBytes + approxBytes > 700_000 || batch.length >= 15)) {
        await api(`workspaces/${wsId}/sync`, { charts: batch }).catch(() => {});
        batch = [];
        batchBytes = 0;
      }
      batch.push(c);
      batchBytes += approxBytes;
    }
    if (batch.length > 0) {
      await api(`workspaces/${wsId}/sync`, { charts: batch }).catch(() => {});
    }
  }

  function resolveLiveSongIds(songIds: string[]): string[] {
    const resolved: string[] = [];
    for (const sid of songIds) {
      const song = songMap.get(sid);
      if (song && (song.mode === 'lyrics' || !song.content?.sections?.length)) {
        if (song.chart_id) {
          resolved.push(song.chart_id);
          continue;
        }
        const normTitle = song.title.trim().toLowerCase();
        const linkedChord = allSongs.find(
          (c) => c.id !== song.id && c.mode !== 'lyrics' && c.title.trim().toLowerCase() === normTitle
        );
        if (linkedChord) {
          resolved.push(linkedChord.id);
          continue;
        }
      }
      resolved.push(sid);
    }
    return [...new Set(resolved)];
  }

  async function startLiveWithRetry(payload: Record<string, unknown>) {
    try {
      return await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`, payload, 'POST');
    } catch (err: any) {
      if (err?.status === 409) {
        const current = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`).catch(() => null);
        if (current?.session && current.session.count === 0 && !current.session.chart) {
          await api(`workspaces/${wsId}/live`, { action: 'end', sessionId: current.session.id }, 'POST').catch(() => {});
          return await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`, payload, 'POST');
        }
      }
      throw err;
    }
  }

  async function startFromSetlist() {
    if (!selectedSetlistId) { setError('Select a setlist to start.'); return; }
    setBusy(true); setError('');
    try {
      const selected = setlists.find((s) => s.id === selectedSetlistId);
      const isLocalWs = wsId.startsWith('ws-') || wsId.startsWith('demo-') || activeWorkspace.kind === 'personal';
      const resolvedSongs = resolveLiveSongIds(selected?.songs || []);
      if (resolvedSongs.length === 0) {
        setError('This setlist has no available charts to start Live Sync.');
        setBusy(false);
        return;
      }
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const uuidSongs = resolvedSongs.filter((id) => uuidRegex.test(id));
      const hasValidSetlistUuid = uuidRegex.test(selectedSetlistId);

      // Skip slow /sync round-trip when all songs already exist as server UUIDs
      if (resolvedSongs.length && (isLocalWs || uuidSongs.length < resolvedSongs.length)) {
        await ensureSongsSynced(resolvedSongs);
      }

      const isLyricsSetlist = selected?.mode === 'lyrics';
      const payload = isLocalWs
        ? { action: 'start', setlistId: selectedSetlistId, setlistName: selected?.name || 'Live Setlist', songs: resolvedSongs }
        : (isLyricsSetlist || !hasValidSetlistUuid) && uuidSongs.length > 0
          ? { action: 'start', setlistName: selected?.name || 'Live Setlist', songs: uuidSongs }
          : { action: 'start', ...(hasValidSetlistUuid ? { setlistId: selectedSetlistId } : {}), ...(uuidSongs.length > 0 ? { setlistName: selected?.name || 'Live Setlist', songs: uuidSongs } : {}) };
      const res = await startLiveWithRetry(payload);
      const newSession = res?.session;
      if (!newSession) throw new Error('no_session');
      setSession(newSession);
      if (!newSession.joinCode) {
        const reg = await api<{ ok?: boolean; joinCode?: string | null }>(`workspaces/${wsId}/live/register`, { sessionId: newSession.id }, 'POST').catch(() => null);
        if (reg?.joinCode) {
          setSession({ ...newSession, joinCode: reg.joinCode });
        }
      }
    } catch (err: any) {
      if (err?.status === 409) {
        const current = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`).catch(() => null);
        if (current?.session) {
          setSession(current.session);
          setError('');
          return;
        }
      }
      setError(err?.status === 409 ? 'A Live Sync session is already active for this band.' : 'Could not start session. Check that your setlist has available charts.');
    } finally {
      setBusy(false);
    }
  }

  async function startFromQuickSet(overrideSongs?: string[]) {
    const targetSongs = overrideSongs && overrideSongs.length > 0 ? overrideSongs : queuedSongIds;
    if (targetSongs.length === 0) {
      setError('Please select at least 1 song to make a live set.');
      return;
    }
    setBusy(true); setError('');
    try {
      const name = customSetName.trim() || `Live Set (${targetSongs.length} Songs)`;
      const isLocalWs = wsId.startsWith('ws-') || wsId.startsWith('demo-') || activeWorkspace.kind === 'personal';
      const validChartIds = targetSongs.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
      if (isLocalWs || validChartIds.length < targetSongs.length) {
        await ensureSongsSynced(targetSongs);
      }

      let setlistIdToStart: string | undefined = undefined;
      if (isLocalWs) {
        setlistIdToStart = 'ad-hoc-' + Date.now();
      } else {
        if (validChartIds.length > 0) {
          const saved = await api<{ id?: string }>(`workspaces/${wsId}/setlists`, {
            name,
            songs: validChartIds,
          }, 'POST').catch(() => null);
          if (saved?.id) {
            setlistIdToStart = saved.id;
            if (onSaveSetlist) {
              onSaveSetlist(name, validChartIds, saved.id);
            }
          }
        }
      }

      const payload = isLocalWs
        ? { action: 'start', setlistId: setlistIdToStart, setlistName: name, songs: targetSongs }
        : setlistIdToStart
          ? { action: 'start', setlistId: setlistIdToStart }
          : { action: 'start', setlistName: name, songs: targetSongs };

      const res = await startLiveWithRetry(payload);
      const newSession = res?.session;
      if (!newSession) throw new Error('no_session');
      setSession(newSession);
      if (!newSession.joinCode) {
        const reg = await api<{ ok?: boolean; joinCode?: string | null }>(`workspaces/${wsId}/live/register`, { sessionId: newSession.id }, 'POST').catch(() => null);
        if (reg?.joinCode) {
          setSession({ ...newSession, joinCode: reg.joinCode });
        }
      }
    } catch (err: any) {
      if (err?.status === 409) {
        const current = await api<{ session: LiveSession | null }>(`workspaces/${wsId}/live`).catch(() => null);
        if (current?.session) {
          setSession(current.session);
          setError('');
          return;
        }
      }
      setError(err?.status === 409 ? 'A Live Sync session is already active for this band.' : 'Could not start session with selected songs.');
    } finally {
      setBusy(false);
    }
  }

  function toggleSongSelected(songId: string) {
    setSelectedSongIds((prev) => {
      const next = new Set(prev);
      if (next.has(songId)) next.delete(songId);
      else next.add(songId);
      return next;
    });
  }

  function toggleSelectAll() {
    const allSelected = availableSongs.length > 0 && availableSongs.every((s) => selectedSongIds.has(s.id));
    if (allSelected) {
      setSelectedSongIds(new Set());
    } else {
      setSelectedSongIds(new Set(availableSongs.map((s) => s.id)));
    }
  }

  function handleAddSelected() {
    const toAdd = selectedAvailableSongs.map(({ id }) => id).filter((id) => !queuedSongIds.includes(id));
    if (toAdd.length > 0) {
      setQueuedSongIds((prev) => [...prev, ...toAdd]);
    }
    setSelectedSongIds(new Set());
  }

  function handleAddAllFiltered() {
    const missing = availableSongs.filter((s) => !queuedSongIds.includes(s.id)).map((s) => s.id);
    if (missing.length > 0) {
      setQueuedSongIds((prev) => [...prev, ...missing]);
    }
  }

  async function handleSaveQuickSetlist() {
    if (queuedSongIds.length === 0) {
      setError('Add songs to the Live Queue before saving as a setlist.');
      return;
    }
    const name = customSetName.trim() || `Live Set (${queuedSongIds.length} Songs)`;
    const isLocalWs = wsId.startsWith('ws-') || wsId.startsWith('demo-') || activeWorkspace.kind === 'personal';
    if (!isLocalWs) {
      const validChartIds = queuedSongIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
      if (validChartIds.length > 0) {
        try {
          const saved = await api<{ id?: string }>(`workspaces/${wsId}/setlists`, {
            name,
            songs: validChartIds,
          }, 'POST');
          if (saved?.id && onSaveSetlist) {
            onSaveSetlist(name, validChartIds, saved.id);
          }
        } catch (e) {
          console.error('Failed to save setlist to workspace:', e);
        }
      }
    } else if (onSaveSetlist) {
      onSaveSetlist(name, queuedSongIds);
    }
    setSavedSetlistNotice(`Saved as "${name}"`);
    setTimeout(() => {
      setSavedSetlistNotice(null);
    }, 4000);
  }

  async function handleAddAllAndStart() {
    const allIds = availableSongs.map((s) => s.id);
    if (allIds.length === 0) {
      setError('No matching songs found to start Live Sync.');
      return;
    }
    setQueuedSongIds(allIds);
    await startFromQuickSet(allIds);
  }

  async function appendSongToActiveSession(chartId: string) {
    if (!session?.id) return;
    setBusy(true);
    try {
      const res = await api<{ session: LiveSession | null }>(
        `workspaces/${wsId}/live`,
        { action: 'append-chart', sessionId: session.id, chartId },
        'POST'
      );
      if (res?.session) setSession(res.session);
      setShowAddInLobby(false);
    } catch {
      setError('Could not add song to live set.');
    } finally {
      setBusy(false);
    }
  }

  async function assignBackup() {
    if (!session || !selectedBackupId) return;
    setBusy(true);
    try {
      const res = await api<{ session: LiveSession | null }>(
        `workspaces/${wsId}/live`,
        {
          action: 'assign-backup',
          sessionId: session.id,
          revision: session.revision,
          userId: selectedBackupId || null,
        },
        'POST'
      );
      if (res?.session) setSession(res.session);
      setSelectedBackupId('');
    } catch {
      setError('Could not assign backup host.');
    } finally {
      setBusy(false);
    }
  }

  async function requestHandoff() {
    if (!session) return;
    setBusy(true);
    try {
      const res = await api<{ session: LiveSession | null }>(
        `workspaces/${wsId}/live`,
        { action: 'request-handoff', sessionId: session.id, revision: session.revision },
        'POST'
      );
      if (res?.session) setSession(res.session);
    } catch {
      setError('Could not request handoff.');
    } finally {
      setBusy(false);
    }
  }

  async function joinWithCode(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = joinCodeInput.trim();
    if (!trimmed) {
      setError('Enter a Live Sync session code.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const res = await api<{ session: LiveSession }>('live/join', { code: trimmed }, 'POST');
      if (res?.session) {
        onEnterPerformance(res.session);
      } else {
        setError('This Live Sync has ended. Ask the host for a new code.');
      }
    } catch (err: any) {
      if (err?.status === 410 || err?.status === 404 || err?.code === 'live_session_ended') {
        setError('This Live Sync has ended. Ask the host for a new code.');
      } else if (err?.status === 400) {
        setError('Enter a valid Live Sync session code.');
      } else {
        setError('Could not join Live Sync. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function takeOver() {
    if (!session) return;
    setBusy(true);
    try {
      const res = await api<{ session: LiveSession | null }>(
        `workspaces/${wsId}/live`,
        { action: 'take-over', sessionId: session.id, revision: session.revision },
        'POST'
      );
      if (res?.session) setSession(res.session);
    } catch {
      setError('Could not take over session.');
    } finally {
      setBusy(false);
    }
  }

  const isEligibleHost =
    activeWorkspace.kind === 'personal' ||
    activeWorkspace.member_role === 'owner' ||
    activeWorkspace.member_role === 'admin' ||
    activeWorkspace.member_role === 'editor' ||
    Boolean(activeWorkspace.chords_admin) ||
    Boolean(activeWorkspace.lyrics_admin);

  if (loading) {
    return (
      <ManagerShell onClose={onClose} wsName={activeWorkspace.name}>
        <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--nb-muted)' }}>Connecting to Live Sync…</div>
      </ManagerShell>
    );
  }

  // ── No active session: Start screen (From Setlist OR Outside Setlist) ─────
  if (!session) {
    return (
      <ManagerShell onClose={onClose} wsName={activeWorkspace.name}>
        {isEligibleHost ? (
          <div>
            <div style={{ display: 'flex', gap: '0.45rem', background: 'var(--nb-soft)', border: 'var(--nb-control-border)', padding: '0.3rem', borderRadius: '0.6rem', marginBottom: '1rem' }}>
              <button
                type="button"
                onClick={() => setModeTab('setlist')}
                style={{
                  flex: 1,
                  padding: '0.5rem 0.6rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  borderRadius: '0.45rem',
                  border: 'var(--nb-control-border)',
                  background: modeTab === 'setlist' ? 'var(--nb-lime)' : 'var(--nb-surface)',
                  color: modeTab === 'setlist' ? 'var(--nb-on-accent)' : 'var(--nb-ink)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease',
                }}
              >
                <span>📋</span> From Setlist
              </button>
              <button
                type="button"
                onClick={() => setModeTab('quick')}
                style={{
                  flex: 1,
                  padding: '0.5rem 0.6rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  borderRadius: '0.45rem',
                  border: 'var(--nb-control-border)',
                  background: modeTab === 'quick' ? 'var(--nb-lime)' : 'var(--nb-surface)',
                  color: modeTab === 'quick' ? 'var(--nb-on-accent)' : 'var(--nb-ink)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease',
                }}
              >
                <span>⚡</span> Quick Set
              </button>
              <button
                type="button"
                onClick={() => { setError(''); setModeTab('join'); }}
                style={{
                  flex: 1,
                  padding: '0.5rem 0.6rem',
                  fontSize: '0.84rem',
                  fontWeight: 600,
                  borderRadius: '0.45rem',
                  border: 'var(--nb-control-border)',
                  background: modeTab === 'join' ? 'var(--nb-lime)' : 'var(--nb-surface)',
                  color: modeTab === 'join' ? 'var(--nb-on-accent)' : 'var(--nb-ink)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.35rem',
                  transition: 'all 0.15s ease',
                }}
              >
                <span>🔗</span> Join with Code
              </button>
            </div>

            {/* TAB 1: FROM SAVED SETLIST */}
            {modeTab === 'setlist' && (
              <div>
                <p style={{ margin: '0 0 0.85rem', color: 'var(--nb-muted)', fontSize: '0.82rem', lineHeight: 1.45 }}>
                  Select any saved setlist. Instrumentalists follow chords while singers follow synchronized lyrics in real time.
                </p>

                {/* Filter Pills */}
                <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.75rem' }}>
                  {(['all', 'chords', 'lyrics'] as const).map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      onClick={() => setSetlistFilter(filter)}
                      style={{
                        padding: '0.3rem 0.65rem',
                        fontSize: '0.75rem',
                        fontWeight: 600,
                        borderRadius: '0.35rem',
                        border: 'var(--nb-control-border)',
                        background: setlistFilter === filter ? 'var(--nb-lime)' : 'var(--nb-surface)',
                        color: setlistFilter === filter ? 'var(--nb-on-accent)' : 'var(--nb-ink)',
                        cursor: 'pointer',
                        textTransform: 'capitalize',
                      }}
                    >
                      {filter === 'all' ? 'All Sets' : filter === 'chords' ? '🎸 Chords' : '🎤 Lyrics'}
                    </button>
                  ))}
                </div>

                <label style={{ display: 'block', marginBottom: '1rem' }}>
                  <select
                    value={selectedSetlistId}
                    onChange={(e) => setSelectedSetlistId(e.target.value)}
                    disabled={busy}
                    style={{
                      width: '100%', background: 'var(--nb-surface)', color: 'var(--nb-ink)', border: 'var(--nb-control-border)',
                      borderRadius: '0.45rem', padding: '0.6rem 0.75rem', fontSize: '0.88rem', outline: 'none',
                    }}
                  >
                    {filteredSetlists.length === 0 && <option value="">No setlists in this category</option>}
                    {filteredSetlists.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.mode === 'lyrics' ? '🎤 ' : '🎸 '} {s.name} ({s.songsCount ?? s.songs?.length ?? 0} songs)
                      </option>
                    ))}
                  </select>
                </label>

                {error && <p role="alert" style={{ color: 'var(--nb-danger-text)', fontSize: '0.82rem', margin: '0 0 0.75rem' }}>{error}</p>}

                <button
                  type="button"
                  onClick={startFromSetlist}
                  disabled={busy || !selectedSetlistId || filteredSetlists.length === 0}
                  style={{
                    width: '100%', background: 'var(--nb-lime)', color: 'var(--nb-on-accent)', border: 'var(--nb-control-border)',
                    borderRadius: '0.5rem', padding: '0.7rem', fontSize: '0.92rem', fontWeight: 700, cursor: 'pointer',
                    boxShadow: '2px 2px 0 var(--nb-on-accent)',
                  }}
                >
                  {busy ? 'Starting Live Sync…' : '🚀 Start Live Sync from Setlist'}
                </button>
              </div>
            )}

            {/* TAB 2: OUTSIDE SETLIST (QUICK SET BUILDER) */}
            {modeTab === 'quick' && (
              <div>
                <p style={{ margin: '0 0 0.75rem', color: 'var(--nb-muted)', fontSize: '0.82rem', lineHeight: 1.45 }}>
                  Build a custom set on the fly. Mix chord charts and lyrics sheets together without saving a setlist first.
                </p>

                {/* Queue Summary & Reorder Pill */}
                <div style={{ background: 'var(--nb-soft)', border: '1px solid rgba(212,175,55,0.25)', borderRadius: '0.5rem', padding: '0.6rem 0.75rem', marginBottom: '0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                    <span style={{ fontSize: '0.82rem', fontWeight: 700, color: 'var(--nb-accent-text)' }}>
                      Live Queue ({queuedSongIds.length} {queuedSongIds.length === 1 ? 'Song' : 'Songs'})
                    </span>
                    {queuedSongIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setQueuedSongIds([])}
                        style={{ background: 'none', border: 'none', color: 'var(--nb-danger-text)', fontSize: '0.72rem', cursor: 'pointer', padding: 0 }}
                      >
                        Clear All
                      </button>
                    )}
                  </div>

                  {queuedSongIds.length === 0 ? (
                    <p style={{ margin: 0, fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                      No songs in queue yet. Pick chords or lyrics below to build your set.
                    </p>
                  ) : (
                    <div style={{ maxHeight: '7.5rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                      {queuedSongIds.map((id, index) => {
                        const s = songMap.get(id);
                        if (!s) return null;
                        const isLyric = s.mode === 'lyrics' || Boolean(s.lyrics);
                        return (
                          <div
                            key={id}
                            style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                              background: 'rgba(255,255,255,0.04)', padding: '0.3rem 0.5rem', borderRadius: '0.35rem',
                              fontSize: '0.78rem',
                            }}
                          >
                            <span style={{ color: 'var(--nb-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1 }}>
                              <strong style={{ color: 'var(--nb-accent-text)', marginRight: '0.3rem' }}>{index + 1}.</strong>
                              <span style={{ marginRight: '0.3rem' }}>{isLyric ? '🎤' : '🎸'}</span>
                              {s.title}
                            </span>
                            <div style={{ display: 'flex', gap: '0.25rem', alignItems: 'center' }}>
                              {index > 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...queuedSongIds];
                                    const tmp = next[index - 1];
                                    next[index - 1] = next[index];
                                    next[index] = tmp;
                                    setQueuedSongIds(next);
                                  }}
                                  style={{ background: 'none', border: 'none', color: 'var(--nb-muted)', cursor: 'pointer', padding: '0 0.2rem' }}
                                  title="Move up"
                                >
                                  ▲
                                </button>
                              )}
                              {index < queuedSongIds.length - 1 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = [...queuedSongIds];
                                    const tmp = next[index + 1];
                                    next[index + 1] = next[index];
                                    next[index] = tmp;
                                    setQueuedSongIds(next);
                                  }}
                                  style={{ background: 'none', border: 'none', color: 'var(--nb-muted)', cursor: 'pointer', padding: '0 0.2rem' }}
                                  title="Move down"
                                >
                                  ▼
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setQueuedSongIds((prev) => prev.filter((item) => item !== id))}
                                style={{ background: 'none', border: 'none', color: 'var(--nb-danger-text)', cursor: 'pointer', padding: '0 0.2rem', marginLeft: '0.3rem' }}
                                title="Remove from queue"
                              >
                                ✕
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Save as Setlist Action & Custom Name */}
                  <div style={{ marginTop: '0.45rem', paddingTop: '0.45rem', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                    <input
                      type="text"
                      value={customSetName}
                      onChange={(e) => setCustomSetName(e.target.value)}
                      placeholder="Name this setlist (e.g. Sunday Service)…"
                      style={{
                        flex: 1,
                        background: 'rgba(0,0,0,0.3)',
                        border: '1px solid rgba(212,175,55,0.3)',
                        color: '#f3f4f6',
                        borderRadius: '0.35rem',
                        padding: '0.3rem 0.5rem',
                        fontSize: '0.76rem',
                        outline: 'none',
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleSaveQuickSetlist}
                      disabled={queuedSongIds.length === 0}
                      style={{
                        background: queuedSongIds.length > 0 ? 'rgba(212,175,55,0.2)' : 'rgba(255,255,255,0.04)',
                        border: '1px solid ' + (queuedSongIds.length > 0 ? '#d4af37' : 'rgba(255,255,255,0.1)'),
                        color: queuedSongIds.length > 0 ? 'var(--nb-accent-text)' : '#6b7280',
                        borderRadius: '0.35rem',
                        padding: '0.3rem 0.6rem',
                        fontSize: '0.74rem',
                        fontWeight: 600,
                        cursor: queuedSongIds.length > 0 ? 'pointer' : 'not-allowed',
                        whiteSpace: 'nowrap',
                      }}
                      title="Save this queue as a permanent setlist"
                    >
                      💾 Save as Setlist
                    </button>
                  </div>
                  {savedSetlistNotice && (
                    <div style={{ marginTop: '0.35rem', fontSize: '0.74rem', color: 'var(--nb-success-text)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
                      <span>✓</span> {savedSetlistNotice}
                    </div>
                  )}
                </div>

                {/* Available Library Songs Picker Filters */}
                <div style={{ display: 'flex', gap: '0.4rem', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
                  <input
                    type="text"
                    value={quickSearch}
                    onChange={(e) => setQuickSearch(e.target.value)}
                    placeholder="Search library songs…"
                    style={{
                      flex: 1, minWidth: '9rem', background: 'var(--nb-surface)', color: 'var(--nb-ink)', border: 'var(--nb-control-border)',
                      borderRadius: 'var(--nb-search-radius)', padding: '0.35rem 0.55rem', fontSize: '0.78rem',
                    }}
                  />
                  {(['all', 'chords', 'lyrics'] as const).map((filter) => (
                    <button
                      key={filter}
                      type="button"
                      aria-label={filter === 'all' ? 'All songs' : quickAreaLabels[filter]}
                      aria-pressed={quickSongFilter === filter}
                      onClick={() => {
                        if (filter !== 'all' && quickFolderFilter && quickFolderFilter !== 'root' && !quickFolderFilter.startsWith(`${filter}:`)) {
                          setQuickFolderFilter('');
                        }
                        setQuickSongFilter(filter);
                      }}
                      style={{
                        padding: '0.25rem 0.5rem',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        borderRadius: '0.35rem',
                        border: 'var(--nb-control-border)',
                        background: quickSongFilter === filter ? 'var(--nb-lime)' : 'var(--nb-surface)',
                        color: quickSongFilter === filter ? 'var(--nb-on-accent)' : 'var(--nb-ink)',
                        cursor: 'pointer',
                      }}
                    >
                      {filter === 'all' ? 'All' : filter === 'chords' ? '🎸' : '🎤'}
                    </button>
                  ))}
                  {(
                    <select
                      aria-label="Quick Set folder"
                      value={quickFolderFilter}
                      onChange={(e) => setQuickFolderFilter(e.target.value)}
                      style={{
                        background: 'var(--nb-surface)',
                        color: 'var(--nb-ink)',
                        border: 'var(--nb-control-border)',
                        borderRadius: '0.35rem',
                        padding: '0.25rem 0.45rem',
                        fontSize: '0.72rem',
                        outline: 'none',
                        cursor: 'pointer',
                      }}
                    >
                      <option value="">📁 All Folders</option>
                      <option value="root">📁 Library Root</option>
                      {visibleFolderGroups.filter((group) => group.folders.length > 0).map(({ area, folders: entries }) => (
                        <optgroup key={area} label={quickAreaLabels[area]}>
                          {entries.map((folder) => (
                            <option key={folder.id} value={`${area}:${folder.id}`}>{folder.name}</option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  )}
                </div>

                {/* Batch Action Toolbar */}
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginBottom: '0.4rem',
                    padding: '0.3rem 0.5rem',
                    background: 'rgba(255,255,255,0.03)',
                    borderRadius: '0.35rem',
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  <label style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.74rem', color: 'var(--nb-ink)', cursor: 'pointer', userSelect: 'none' }}>
                    <input
                      type="checkbox"
                      checked={availableSongs.length > 0 && availableSongs.every((s) => selectedSongIds.has(s.id))}
                      onChange={toggleSelectAll}
                      disabled={availableSongs.length === 0}
                      style={{ cursor: 'pointer' }}
                    />
                    <span style={{ fontWeight: 500 }}>Select All ({availableSongs.length})</span>
                  </label>
                  <div style={{ display: 'flex', gap: '0.35rem' }}>
                    {selectedAvailableSongs.length > 0 && (
                      <button
                        type="button"
                        onClick={handleAddSelected}
                        style={{
                          background: 'rgba(212,175,55,0.22)',
                          border: '1px solid #d4af37',
                          color: 'var(--nb-accent-text)',
                          borderRadius: '0.3rem',
                          padding: '0.22rem 0.55rem',
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          cursor: 'pointer',
                        }}
                      >
                        + Add Selected ({selectedAvailableSongs.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleAddAllFiltered}
                      disabled={availableSongs.length === 0}
                      style={{
                        background: 'rgba(212,175,55,0.12)',
                        border: '1px solid rgba(212,175,55,0.4)',
                        color: 'var(--nb-accent-text)',
                        borderRadius: '0.3rem',
                        padding: '0.22rem 0.55rem',
                        fontSize: '0.72rem',
                        fontWeight: 600,
                        cursor: availableSongs.length > 0 ? 'pointer' : 'not-allowed',
                      }}
                      title="Add all filtered songs into the live queue directly"
                    >
                      ⚡ Add All Filtered ({availableSongs.length})
                    </button>
                  </div>
                </div>

                <div style={{ maxHeight: '9rem', overflowY: 'auto', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '0.45rem', padding: '0.3rem', marginBottom: '0.85rem' }}>
                  {availableSongs.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '1rem', color: 'var(--nb-muted)', fontSize: '0.78rem' }}>No matching songs found.</div>
                  ) : (
                    availableSongs.map((s) => {
                      const isAdded = queuedSongIds.includes(s.id);
                      const area = quickSongArea(s);
                      const isLyric = area === 'lyrics';
                      const folderName = quickFolderGroups.find((group) => group.area === area)?.folders.find((folder) => folder.id === s.folder_id)?.name;
                      return (
                        <div
                          key={s.id}
                          style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '0.35rem 0.5rem', borderRadius: '0.35rem',
                            background: isAdded ? 'rgba(212,175,55,0.08)' : 'none',
                            marginBottom: '0.2rem',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', overflow: 'hidden', flex: 1, marginRight: '0.5rem' }}>
                            <input
                              type="checkbox"
                              checked={selectedSongIds.has(s.id)}
                              onChange={() => toggleSongSelected(s.id)}
                              style={{ marginRight: '0.45rem', cursor: 'pointer' }}
                              title="Select for batch adding"
                            />
                            <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              <span style={{ fontSize: '0.8rem', color: isAdded ? 'var(--nb-accent-text)' : 'var(--nb-ink)', fontWeight: isAdded ? 600 : 400 }}>
                                <span style={{ marginRight: '0.3rem' }}>{isLyric ? '🎤' : '🎸'}</span>
                                {s.title}
                              </span>
                              <span style={{ fontSize: '0.7rem', color: 'var(--nb-muted)', marginLeft: '0.4rem' }}>
                                {s.key ? `Key: ${s.key}` : ''} {s.bpm ? `· ${s.bpm} BPM` : ''}
                                {folderName && <span style={{ color: 'var(--nb-accent-text)', marginLeft: '0.3rem' }}>[{folderName}]</span>}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              if (isAdded) {
                                setQueuedSongIds((prev) => prev.filter((id) => id !== s.id));
                              } else {
                                setQueuedSongIds((prev) => [...prev, s.id]);
                              }
                            }}
                            style={{
                              background: isAdded ? 'rgba(239,68,68,0.15)' : 'rgba(212,175,55,0.15)',
                              color: isAdded ? 'var(--nb-danger-text)' : 'var(--nb-accent-text)',
                              border: '1px solid ' + (isAdded ? 'rgba(239,68,68,0.3)' : 'rgba(212,175,55,0.3)'),
                              borderRadius: '0.35rem',
                              padding: '0.2rem 0.5rem',
                              fontSize: '0.72rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {isAdded ? 'Remove' : '+ Add'}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                {error && <p role="alert" style={{ color: 'var(--nb-danger-text)', fontSize: '0.82rem', margin: '0 0 0.75rem' }}>{error}</p>}

                {queuedSongIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => startFromQuickSet()}
                    disabled={busy}
                    style={{
                      width: '100%', background: 'var(--nb-lime)', color: 'var(--nb-on-accent)', border: 'none',
                      borderRadius: '0.5rem', padding: '0.7rem', fontSize: '0.92rem', fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    {busy ? 'Starting Live Sync…' : `🚀 Start Live Performance (${queuedSongIds.length} Songs)`}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleAddAllAndStart}
                    disabled={busy || availableSongs.length === 0}
                    style={{
                      width: '100%',
                      background: availableSongs.length > 0 ? 'var(--nb-lime)' : 'var(--nb-soft)',
                      color: availableSongs.length > 0 ? 'var(--nb-on-accent)' : 'var(--nb-muted)',
                      border: 'none',
                      borderRadius: '0.5rem',
                      padding: '0.7rem',
                      fontSize: '0.92rem',
                      fontWeight: 700,
                      cursor: availableSongs.length > 0 ? 'pointer' : 'not-allowed',
                    }}
                    title="Add all filtered songs and start Live Sync directly"
                  >
                    {busy ? 'Starting Live Sync…' : `⚡ Add All (${availableSongs.length}) & Start Live Sync`}
                  </button>
                )}
              </div>
            )}

            {/* TAB 3: JOIN WITH CODE */}
            {modeTab === 'join' && (
              <form onSubmit={joinWithCode}>
                <p style={{ margin: '0 0 0.85rem', color: 'var(--nb-muted)', fontSize: '0.82rem', lineHeight: 1.45 }}>
                  Enter the Live Sync code shared by the host to follow along on your device.
                </p>
                <label style={{ display: 'block', marginBottom: '0.75rem' }}>
                  <span style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: 'var(--nb-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '0.35rem' }}>
                    Session Code
                  </span>
                  <input
                    type="text"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                    placeholder="e.g. D9CL3DP7"
                    maxLength={16}
                    style={{
                      width: '100%',
                      padding: '0.65rem 0.75rem',
                      background: 'var(--nb-surface)',
                      border: 'var(--nb-border)',
                      borderRadius: 'var(--nb-control-radius)',
                      color: 'var(--nb-ink)',
                      fontSize: '1.05rem',
                      fontWeight: 700,
                      letterSpacing: '0.12em',
                      textAlign: 'center',
                      textTransform: 'uppercase',
                      boxSizing: 'border-box',
                    }}
                  />
                </label>
                {error && <p style={{ margin: '0 0 0.75rem', color: 'var(--nb-danger-text)', fontSize: '0.82rem' }}>{error}</p>}
                <button
                  type="submit"
                  disabled={busy}
                  style={{
                    width: '100%',
                    padding: '0.7rem',
                    background: 'var(--nb-lime)',
                    color: 'var(--nb-on-accent)',
                    border: '2px solid var(--nb-line)',
                    borderRadius: 'var(--nb-control-radius)',
                    fontSize: '0.92rem',
                    fontWeight: 700,
                    cursor: busy ? 'wait' : 'pointer',
                  }}
                >
                  {busy ? 'Joining…' : 'Join Live Sync'}
                </button>
              </form>
            )}
          </div>
        ) : (
          <div style={{ padding: '0.5rem 0', color: 'var(--nb-muted)' }}>
            <p style={{ fontSize: '0.9rem', textAlign: 'center', margin: '0 0 0.75rem' }}>
              No active Live Sync session for this band. Join with a code below:
            </p>
            <form onSubmit={joinWithCode}>
              <input
                type="text"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                placeholder="Enter session code (e.g. D9CL3DP7)"
                maxLength={16}
                style={{
                  width: '100%',
                  padding: '0.6rem 0.75rem',
                  background: 'var(--nb-surface)',
                  border: 'var(--nb-border)',
                  borderRadius: 'var(--nb-control-radius)',
                  color: 'var(--nb-ink)',
                  fontSize: '0.95rem',
                  fontWeight: 700,
                  letterSpacing: '0.1em',
                  textAlign: 'center',
                  textTransform: 'uppercase',
                  boxSizing: 'border-box',
                  marginBottom: '0.65rem',
                }}
              />
              {error && <p style={{ margin: '0 0 0.65rem', color: 'var(--nb-danger-text)', fontSize: '0.82rem' }}>{error}</p>}
              <button
                type="submit"
                disabled={busy}
                style={{
                  width: '100%',
                  padding: '0.65rem',
                  background: 'var(--nb-lime)',
                  color: 'var(--nb-on-accent)',
                  border: '2px solid var(--nb-line)',
                  borderRadius: 'var(--nb-control-radius)',
                  fontSize: '0.9rem',
                  fontWeight: 700,
                  cursor: busy ? 'wait' : 'pointer',
                }}
              >
                {busy ? 'Joining…' : 'Join Live Sync'}
              </button>
            </form>
          </div>
        )}
      </ManagerShell>
    );
  }

  // ── Active session: Lobby & Join Screen ───────────────────────────────────
  return (
    <ManagerShell onClose={onClose} wsName={activeWorkspace.name}>
      {/* Session info */}
      <div style={{ marginBottom: '1rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.3rem' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: paused ? '#f59e0b' : '#22c55e', flexShrink: 0 }} aria-hidden="true" />
          <span style={{ fontSize: '0.78rem', color: paused ? 'var(--nb-accent-text)' : 'var(--nb-success-text)', fontWeight: 600 }}>
            {paused ? 'Paused' : 'Live'} · {session.name}
          </span>
        </div>
        <p style={{ margin: 0, fontSize: '0.85rem', color: 'var(--nb-ink)' }}>
          Currently on: <strong>{session.chart?.title ?? '—'}</strong> ({session.index}/{session.count})
        </p>
        {participantCounts && (
          <p style={{ margin: '0.25rem 0 0', fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
            {participantCounts.instrumentalists} instrumentalist{participantCounts.instrumentalists !== 1 ? 's' : ''}{' '}
            · {participantCounts.singers} singer{participantCounts.singers !== 1 ? 's' : ''}
          </p>
        )}
      </div>

      {/* Shareable Session Code & Link (Host / Backup Host) */}
      {(session.host || session.isBackupHost) && session.joinCode && (
        <div
          style={{
            marginBottom: '1rem',
            padding: '0.75rem 0.85rem',
            background: 'rgba(212,175,55,0.08)',
            border: '1px solid rgba(212,175,55,0.3)',
            borderRadius: '0.55rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.74rem', color: 'var(--nb-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', fontWeight: 700 }}>
              Guest Join Code
            </span>
            <code
              style={{
                fontSize: '1.05rem',
                fontWeight: 800,
                letterSpacing: '0.14em',
                color: 'var(--nb-accent-text)',
                background: 'rgba(0,0,0,0.35)',
                padding: '0.2rem 0.55rem',
                borderRadius: '0.35rem',
              }}
            >
              {session.joinCode}
            </code>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(session.joinCode!).catch(() => {});
                setCopiedFeedback('code');
                setTimeout(() => setCopiedFeedback(null), 1800);
              }}
              style={{
                flex: 1,
                background: 'var(--nb-soft)',
                color: 'var(--nb-ink)',
                border: '1px solid rgba(255,255,255,0.14)',
                borderRadius: '0.4rem',
                padding: '0.42rem 0.6rem',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {copiedFeedback === 'code' ? 'Copied!' : 'Copy code'}
            </button>
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/?liveCode=${encodeURIComponent(session.joinCode!)}`;
                navigator.clipboard?.writeText(url).catch(() => {});
                setCopiedFeedback('link');
                setTimeout(() => setCopiedFeedback(null), 1800);
              }}
              style={{
                flex: 1,
                background: 'var(--nb-soft)',
                color: 'var(--nb-accent-text)',
                border: '1px solid rgba(212,175,55,0.35)',
                borderRadius: '0.4rem',
                padding: '0.42rem 0.6rem',
                fontSize: '0.78rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {copiedFeedback === 'link' ? 'Copied link!' : 'Copy join link'}
            </button>
          </div>
        </div>
      )}

      {error && <p role="alert" style={{ color: 'var(--nb-danger-text)', fontSize: '0.82rem', margin: '0 0 0.75rem' }}>{error}</p>}

      {/* Enter Performance */}
      <button
        type="button"
        onClick={() => onEnterPerformance(session)}
        style={{
          width: '100%', background: 'var(--nb-lime)', color: 'var(--nb-on-accent)', border: 'none',
          borderRadius: '0.5rem', padding: '0.7rem', fontSize: '0.95rem', fontWeight: 700, cursor: 'pointer',
          marginBottom: '0.75rem',
        }}
      >
        {session.host ? '🎵 Enter Performance (Host)' : '🎵 Join & Perform in Sync'}
      </button>

      {/* Host Action: Add song on the fly to live set */}
      {session.host && (
        <div style={{ marginBottom: '0.75rem' }}>
          {!showAddInLobby ? (
            <button
              type="button"
              onClick={() => setShowAddInLobby(true)}
              style={{
                width: '100%', background: 'rgba(255,255,255,0.06)', color: 'var(--nb-ink)', border: '1px solid rgba(255,255,255,0.12)',
                borderRadius: '0.45rem', padding: '0.45rem', fontSize: '0.8rem', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.35rem',
              }}
            >
              <span>+</span> Add Another Song to Live Set
            </button>
          ) : (
            <div style={{ background: 'var(--nb-soft)', border: '1px solid rgba(212,175,55,0.3)', borderRadius: '0.45rem', padding: '0.5rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                <span style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--nb-accent-text)' }}>Add Song from Library</span>
                <button
                  type="button"
                  onClick={() => setShowAddInLobby(false)}
                  style={{ background: 'none', border: 'none', color: 'var(--nb-muted)', fontSize: '0.75rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
              </div>
              <div style={{ maxHeight: '6.5rem', overflowY: 'auto' }}>
                {songs.filter((s) => !s.trashed_at).slice(0, 8).map((s) => (
                  <div
                    key={s.id}
                    onClick={() => appendSongToActiveSession(s.id)}
                    style={{
                      padding: '0.3rem 0.4rem', borderRadius: '0.3rem', cursor: 'pointer', fontSize: '0.75rem', color: 'var(--nb-ink)',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    }}
                  >
                    <span>{s.mode === 'lyrics' ? '🎤' : '🎸'} {s.title}</span>
                    <span style={{ color: 'var(--nb-accent-text)', fontSize: '0.7rem' }}>+ Append</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Backup host: request handoff */}
      {session.isBackupHost && !session.host && (
        <div style={{ marginBottom: '0.75rem' }}>
          {session.canTakeOver ? (
            <button type="button" onClick={takeOver} disabled={busy}
              style={{ width: '100%', background: '#1e3a5f', color: '#93c5fd', border: '1px solid #3b82f6', borderRadius: '0.4rem', padding: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
              {busy ? 'Taking control…' : 'Take Control (host disconnected)'}
            </button>
          ) : !session.handoffPending ? (
            <button type="button" onClick={requestHandoff} disabled={busy}
              style={{ width: '100%', background: 'var(--nb-soft)', color: 'var(--nb-ink)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '0.4rem', padding: '0.5rem', fontSize: '0.85rem', cursor: 'pointer' }}>
              {busy ? 'Requesting…' : 'Request Handoff from Host'}
            </button>
          ) : (
            <p style={{ margin: 0, fontSize: '0.82rem', color: 'var(--nb-accent-text)', textAlign: 'center' }}>
              Handoff request pending — awaiting host approval
            </p>
          )}
        </div>
      )}

      {/* Host: assign backup */}
      {session.host && backupCandidates.length > 0 && (
        <details style={{ marginTop: '0.75rem' }}>
          <summary style={{ fontSize: '0.82rem', color: 'var(--nb-muted)', cursor: 'pointer', listStyle: 'none', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 9l6 6 6-6" /></svg>
            Backup Host Settings
          </summary>
          <div style={{ marginTop: '0.6rem', paddingLeft: '0.5rem' }}>
            {session.backupHostId && (
              <p style={{ margin: '0 0 0.5rem', fontSize: '0.78rem', color: 'var(--nb-muted)' }}>
                Current backup: <strong style={{ color: 'var(--nb-ink)' }}>
                  {backupCandidates.find((c) => c.user_id === session.backupHostId)?.display_name ?? 'Member'}
                </strong>
              </p>
            )}
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <select
                value={selectedBackupId}
                onChange={(e) => setSelectedBackupId(e.target.value)}
                disabled={busy}
                style={{ flex: 1, background: 'var(--nb-soft)', color: 'var(--nb-ink)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '0.4rem', padding: '0.4rem 0.5rem', fontSize: '0.82rem' }}
              >
                <option value="">Select backup host…</option>
                {backupCandidates.map((c) => (
                  <option key={c.user_id} value={c.user_id}>{c.display_name}</option>
                ))}
              </select>
              <button type="button" onClick={assignBackup} disabled={busy || !selectedBackupId}
                style={{ background: 'var(--nb-soft)', color: 'var(--nb-ink)', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '0.4rem', padding: '0.4rem 0.75rem', fontSize: '0.82rem', cursor: 'pointer' }}>
                Assign
              </button>
            </div>
          </div>
        </details>
      )}
    </ManagerShell>
  );
}

function ManagerShell({ children, onClose, wsName }: { children: React.ReactNode; onClose: () => void; wsName: string }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Live Sync"
      style={{
        position: 'fixed', inset: 0, zIndex: 7000,
        background: 'rgba(0,0,0,0.72)',
        backdropFilter: 'none',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        style={{
          background: 'var(--nb-surface)',
          border: 'var(--nb-border)',
          borderRadius: 'var(--nb-radius)',
          padding: '1.5rem',
          width: '100%',
          maxWidth: '28rem',
          boxShadow: 'var(--nb-shadow)',
          maxHeight: 'calc(100dvh - 2rem)',
          overflowY: 'auto',
          color: 'var(--nb-ink)',
          position: 'relative',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1.1rem' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--nb-accent-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" /><path d="M16.3 7.7c2.3 2.3 2.3 6.1 0 8.5" />
            <circle cx="12" cy="12" r="2" fill="var(--nb-accent-text)" stroke="none" />
            <path d="M7.7 7.7c-2.3 2.3-2.3 6.1 0 8.5" /><path d="M4.9 4.9C1 8.8 1 15.1 4.9 19" />
          </svg>
          <div style={{ flex: 1, marginLeft: '0.75rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem', color: 'var(--nb-ink)', fontWeight: 700 }}>Live Sync</h2>
            <p style={{ margin: 0, fontSize: '0.75rem', color: 'var(--nb-muted)' }}>{wsName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Live Sync"
            style={{
              background: 'var(--nb-surface)',
              border: 'var(--nb-control-border)',
              borderRadius: 'var(--nb-control-radius)',
              color: 'var(--nb-ink)',
              cursor: 'pointer',
              width: '36px',
              height: '36px',
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
