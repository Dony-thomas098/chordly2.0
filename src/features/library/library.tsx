'use client';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import styles from '../shared/studio.module.css';
import { createPortal, flushSync } from 'react-dom';
import { downloadOfflineCharts } from './offline-chart';
import { LiveParticipantCounts } from '../live/live-participant-counts';
import { ChartFields, chartKeys } from './chart-fields';
import { VisualSheet, visualSections } from './visual-sheet';
import { transposeBars, transposeLine, transposeText } from './transpose';

type Folder = { id: string; name: string; parent_id: string | null };
type Chart = { id: string; title: string; folder_id: string | null; revision: number; trashed_at?: string | null; musical_key?: string | null;
  content: { schemaVersion: 1; sections: unknown[]; text?: string; key?: string | null } };
type TrashedChart = { id: string; title: string; trashed_at: string; trashed_by_name: string | null; folder_name: string | null };
type LibraryData = { folders: Folder[]; charts: Chart[]; editable: boolean; singer: boolean; canPurge: boolean };
type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
type ChartDraft = { original: Chart; title: string; content: Chart['content'] };
type Setlist = { id: string; name: string; revision: number; songs: string[] };
type PresentationTab = {
  id: string; chart: Chart; steps: number; rehearsal?: { list: Setlist; index: number };
};
type LiveSession = { id: string; setlistId?: string | null; name: string; index: number; count: number; revision: number; host: boolean;
  chart: Chart | null; queuedChartIds?: string[]; backupHostId?: string | null; isBackupHost?: boolean; canTakeOver?: boolean;
  sectionLine?: number | null; sectionId?: string | null; sectionCueRevision?: number | null; handoffPending?: boolean;
  sharedDraft?: Pick<Chart, 'title' | 'content'> };

export function Library({ id, name, band, api, close }: {
  id: string; name: string; band: boolean; api: Api; close: () => void;
}) {
  const base = 'workspaces/' + id;
  const draftForm = useRef<HTMLFormElement>(null);
  const liveForm = useRef<HTMLFormElement>(null);
  const liveOriginal = useRef<Chart | undefined>(undefined);
  const drafts = useRef(new Map<string, ChartDraft>());
  const reviewDialog = useRef<HTMLDialogElement>(null);
  const afterReview = useRef<(() => void) | undefined>(undefined);
  const [reviewing, setReviewing] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [conflict, setConflict] = useState<{ id: string; latest?: Chart }>();
  const [, refreshDraftReview] = useState(0);

  const stash = useCallback((original?: Chart, form = draftForm.current) => {
    if (!original || !form) return;
    const fields = new FormData(form);
    const title = String(fields.get('title') ?? '').trim();
    const text = String(fields.get('text') ?? '');
    const key = String(fields.get('musicalKey') ?? '') || null;
    const visual = fields.get('visualSections');
    const sections = typeof visual === 'string' ? JSON.parse(visual) : original.content.sections;
    if (title === original.title && text === (original.content.text ?? '') && key === (original.content.key ?? null)
      && JSON.stringify(sections) === JSON.stringify(original.content.sections)) {
      drafts.current.delete(original.id);
    } else {
      drafts.current.set(original.id, { original, title, content: { ...original.content, text, sections, key } });
    }
  }, []);

  const reviewDrafts = useCallback((next?: () => void) => {
    if (!drafts.current.size) { next?.(); return; }
    afterReview.current = next;
    setDraftError('');
    setConflict(undefined);
    setReviewing(true);
  }, []);

  const finishLive = useCallback((next?: () => void) => {
    stash(liveOriginal.current, liveForm.current);
    reviewDrafts(next);
  }, [reviewDrafts, stash]);

  useEffect(() => {
    if (reviewing && !reviewDialog.current?.open) reviewDialog.current?.showModal();
  }, [reviewing]);
  const [data, setData] = useState<LibraryData>();
  const [favorites, setFavorites] = useState<string[]>();
  const [favoritesError, setFavoritesError] = useState(false);
  useEffect(() => {
    let active = true;
    api<string[]>(base + '/favorites').then((ids) => {
      if (active) setFavorites(ids);
    }).catch(() => {
      if (active) setFavoritesError(true);
    });
    return () => { active = false; };
  }, [api, base]);
  const [trash, setTrash] = useState<TrashedChart[]>();
  const [folder, setFolder] = useState<string | null>(null);
  const [chart, setChart] = useState<Chart | 'new' | null>(null);
  const [steps, setSteps] = useState(0);
  const transposeControls = <div className={styles.actions} role="group" aria-label="Transpose">
    <button type="button" className={styles.secondary} aria-label="Transpose down one semitone"
      disabled={steps <= -12} onClick={() => setSteps((value) => Math.max(-12, value - 1))}>−</button>
    <output aria-live="polite">Transpose {steps > 0 ? '+' : ''}{steps}</output>
    <button type="button" className={styles.secondary} aria-label="Transpose up one semitone"
      disabled={steps >= 12} onClick={() => setSteps((value) => Math.min(12, value + 1))}>+</button>
    <button type="button" className={styles.secondary} disabled={!steps} onClick={() => setSteps(0)}>Reset</button>
  </div>;
  const [printCharts, setPrintCharts] = useState<Chart[]>([]);
  const [printOptions, setPrintOptions] = useState<{ key: string; steps: number }[]>([]);
  const [printing, setPrinting] = useState(false);
  const printSettings = useRef<HTMLDialogElement>(null);
  const [showPrintPicker, setShowPrintPicker] = useState(false);
  const [printQuery, setPrintQuery] = useState('');
  const [printSelection, setPrintSelection] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [presentEditing, setPresentEditing] = useState(false);
  const viewedChartId = chart && chart !== 'new' ? chart.id : null;
  useEffect(() => {
    if (!viewedChartId || editing || presentEditing) return;
    let active = true;
    let checking = false;
    async function check() {
      if (checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const latest = await api<Chart>(base + '/charts/' + viewedChartId);
        if (!active) return;
        setChart((current) => current && current !== 'new' && current.id === latest.id
          && latest.revision > current.revision ? latest : current);
        setData((current) => current && {
          ...current,
          charts: current.charts.map((item) => item.id === latest.id && latest.revision > item.revision
            ? { ...item, title: latest.title, revision: latest.revision, content: latest.content } : item),
        });
      } catch {
        // Keep the visible chart during a network interruption and retry on the next check.
      } finally {
        checking = false;
      }
    }
    void check();
    const timer = window.setInterval(check, 2000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [api, base, editing, presentEditing, viewedChartId]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [setlists, setSetlists] = useState<Setlist[]>();
  const [draft, setDraft] = useState<Setlist>();
  const [rehearsal, setRehearsal] = useState<{ list: Setlist; index: number }>();
  const [songPicker, setSongPicker] = useState<'viewer' | 'present'>();
  const rehearsalViewer = useRef<HTMLElement>(null);
  const presentation = useRef<HTMLDialogElement>(null);
  const [presentTabs, setPresentTabs] = useState<PresentationTab[]>([]);
  const [activePresentTab, setActivePresentTab] = useState<string>();
  const [showPresentPicker, setShowPresentPicker] = useState(false);
  const liveDialog = useRef<HTMLDialogElement>(null);
  const [live, setLive] = useState<LiveSession>();
  const [liveNotice, setLiveNotice] = useState('');
  const [liveDraft, setLiveDraft] = useState<{ sessionId: string; chart: Chart }>();
  const [addingChords, setAddingChords] = useState(false);
  const [showQueue, setShowQueue] = useState(false);
  const [backupMembers, setBackupMembers] = useState<{ user_id: string; display_name: string }[]>();
  const [queuedTitles, setQueuedTitles] = useState<Record<string, string>>({});
  const [chordQuery, setChordQuery] = useState('');
  const [chordResults, setChordResults] = useState<{ query: string; matches: { id: string; title: string; folder_name: string }[]; failed?: boolean }>();
  const [hostSetlists, setHostSetlists] = useState<Setlist[]>();
  const [hostSetlistId, setHostSetlistId] = useState('');
  const hostSetlist = hostSetlists?.find((list) => list.id === hostSetlistId);
  const [hostLyrics, setHostLyrics] = useState<{
    list: Setlist; titles: Map<string, string> | null;
  }>();
  useEffect(() => {
    if (!hostSetlist) return;
    let active = true;
    api<{ chart_id: string; title: string }[]>(base + '/setlists/' + hostSetlist.id + '/lyrics')
      .then((sheets) => {
        if (active) setHostLyrics({ list: hostSetlist, titles: new Map(sheets.map((sheet) => [sheet.chart_id, sheet.title])) });
      })
      .catch(() => {
        if (active) setHostLyrics({ list: hostSetlist, titles: null });
      });
    return () => { active = false; };
  }, [api, base, hostSetlist]);
  const [hostOrder, setHostOrder] = useState<string[]>();
  const [hostSearch, setHostSearch] = useState('');
  const [hostName, setHostName] = useState('');
  const [hostSongs, setHostSongs] = useState<string[]>([]);
  const livePath = base + '/live';
  const liveId = live?.id;
  const liveChartId = live?.chart?.id;
  const sectionLine = live?.sectionLine;
  const sectionId = live?.sectionId;
  const sectionCueRevision = live?.sectionCueRevision;
  const sections = live?.chart?.content.sections ?? [];
  const jumpSections = sectionId !== undefined && visualSections(sections) ? sections : null;
  const liveLines = live?.chart?.content.text?.split(/\r?\n/) ?? [];
  const livePreview = live?.sharedDraft;
  const liveContent = livePreview?.content ?? live?.chart?.content;
  const displayLines = livePreview ? liveContent?.text?.split(/\r?\n/) ?? [] : liveLines;
  const displayLine = sectionLine && displayLines[sectionLine - 1] === liveLines[sectionLine - 1]
    ? sectionLine : null;
  const nextSection = displayLines.findIndex((line, index) => displayLine != null
    && index >= displayLine && /^\[[^\[\]]+\]$/.test(line.trim()));
  const sectionTarget = useRef<HTMLElement>(null);
  useEffect(() => {
    if (sectionLine || sectionId) sectionTarget.current?.scrollIntoView({ block: 'start' });
  }, [liveId, liveChartId, sectionLine, sectionId, sectionCueRevision, liveDraft]);
  const isLiveHost = live?.host;
  const supportsHeartbeat = live?.isBackupHost !== undefined;
  const query = chordQuery.trim();
  useEffect(() => {
    if (!addingChords || !query || !liveId) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const matches = await api<{ id: string; title: string; folder_name: string }[]>(
          base + '/charts/search?q=' + encodeURIComponent(query),
        );
        if (active) setChordResults({ query, matches });
      } catch {
        if (active) setChordResults({ query, matches: [], failed: true });
      }
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [addingChords, api, base, liveId, query]);
  const [activeSession, setActiveSession] = useState<LiveSession | null>(null);
  const activeSetlistId = (live ?? activeSession)?.setlistId;

  useEffect(() => {
    if (!band || liveId) return;
    let active = true;
    let pending = false;
    async function checkSession() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const { session } = await api<{ session: LiveSession | null }>(livePath);
        if (active) setActiveSession(session);
      } catch {
        if (active) setActiveSession(null);
      } finally {
        pending = false;
      }
    }
    void checkSession();
    const timer = window.setInterval(checkSession, 3000);
    document.addEventListener('visibilitychange', checkSession);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkSession);
    };
  }, [api, band, liveId, livePath]);

  const hasSetlists = !!setlists;
  useEffect(() => {
    if (!band || !hasSetlists) return;
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const lists = await api<Setlist[]>(base + '/setlists');
        if (active) setSetlists(lists);
      } catch {
        // Keep the last successful list until the next refresh.
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refresh, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [api, band, base, hasSetlists]);

  useEffect(() => {
    if (!liveId) return;
    if (!liveDialog.current?.open) liveDialog.current?.showModal();
    let active = true;
    let pending = false;
    let lastHeartbeat = 0;
    async function sync() {
      if (pending || (!isLiveHost && document.visibilityState !== 'visible')) return;
      pending = true;
      try {
        const heartbeat = isLiveHost && supportsHeartbeat && Date.now() - lastHeartbeat >= 5000;
        const { session } = await api<{ session: LiveSession | null }>(livePath,
          heartbeat ? { action: 'heartbeat', sessionId: liveId } : undefined);
        if (heartbeat) lastHeartbeat = Date.now();
        if (!active) return;
        if (!session || session.id !== liveId) {
          finishLive();
          liveOriginal.current = undefined;
          setLiveDraft(undefined);
          setDraft(undefined);
          setLive(undefined);
          setStatus('The live session ended.');
          return;
        }
        setLive((current) => current?.id === session.id && session.revision >= current.revision
          && (session.revision > current.revision || !session.chart || !current.chart
            || session.chart.revision >= current.chart.revision) ? session : current);
      } catch (error) {
        if (!active) return;
        if (typeof error === 'object' && error && 'status' in error && [401, 403, 404].includes(Number(error.status))) {
          finishLive();
          liveOriginal.current = undefined;
          setLiveDraft(undefined);
          setDraft(undefined);
          setLive(undefined);
          setStatus('Live session access ended.');
        } else {
          setLiveNotice('Connection interrupted. Reconnecting…');
        }
      } finally {
        pending = false;
      }
    }
    void sync();
    const timer = window.setInterval(sync, 1000);
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('online', sync);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('online', sync);
    };
  }, [api, finishLive, isLiveHost, liveId, livePath, supportsHeartbeat]);
  useEffect(() => {
    if (rehearsal && !presentation.current?.open) rehearsalViewer.current?.focus();
  }, [rehearsal]);
  useEffect(() => {
    let active = true;
    api<LibraryData>(base + '/library').then((result) => {
      if (active) setData(result);
    }).catch(() => { if (active) setStatus('Could not load the library. Reopen it to retry.'); });
    return () => { active = false; };
  }, [api, base]);

  async function run(action: () => Promise<void>, failure: string,
    conflict = 'This chart changed. Copy your edits before reopening the latest version.') {
    setBusy(true);
    setStatus('');
    try { await action(); }
    catch (error) {
      setStatus(typeof error === 'object' && error && 'status' in error && error.status === 409
        ? conflict : failure);
    } finally { setBusy(false); }
  }

  function createFolder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const name = String(new FormData(form).get('name')).trim();
    if (!name) { setStatus('Enter a folder name.'); return; }
    void run(async () => {
      const created = await api<Folder>(base + '/folders', { name, parentId: folder });
      setData((current) => current && { ...current, folders: [...current.folders, created] });
      form.reset();
      setStatus('Folder created.');
    }, 'Could not create the folder.');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!chart || !data?.editable) return;
    if (chart !== 'new') {
      stash(drafts.current.get(chart.id)?.original ?? chart, event.currentTarget);
      const draft = drafts.current.get(chart.id);
      if (!rehearsal && draft) {
        if (!draft.title) { setStatus('Enter a chart title.'); return; }
        void run(async () => {
          const saved = await saveOriginal(draft);
          drafts.current.delete(chart.id);
          setChart(saved);
          setData((current) => current && { ...current,
            charts: current.charts.map((item) => item.id === saved.id ? saved : item) });
          setEditing(false);
          setPresentEditing(false);
          setStatus('Chart saved.');
        }, 'Could not save the chart. Your edits are still here.',
        'Someone else saved this chart first. Close the chart to review your draft and save a copy.');
        return;
      }
      setEditing(false);
      setPresentEditing(false);
      setStatus(drafts.current.has(chart.id) ? rehearsal
        ? 'Draft ready. End rehearsal to review and save your changes.'
        : 'Draft ready. Choose Review and save to share changes with your band.' : '');
      return;
    }
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get('title')).trim();
    if (!title) { setStatus('Enter a chart title.'); return; }
    const text = String(fields.get('text'));
    const visualSections = fields.get('visualSections');
    const sections = typeof visualSections === 'string' ? JSON.parse(visualSections)
      : [];
    void run(async () => {
      const saved = await api<Chart>(base + '/charts', { title, folderId: String(fields.get('folderId') ?? '') || null, content: {
        schemaVersion: 1, sections, text, key: String(fields.get('musicalKey') ?? '') || null,
      } });
      setData((current) => current && { ...current, charts: [...current.charts.filter((item) => item.id !== saved.id), saved] });
      setChart(saved);
      setEditing(false);
      setPresentEditing(false);
      setStatus('Chart saved.');
    }, 'Could not save the chart.');
  }

  const currentFolder = data?.folders.find((item) => item.id === folder);
  const folders = data?.folders.filter((item) => item.parent_id === folder) ?? [];
  const charts = data?.charts.filter((item) => item.folder_id === folder) ?? [];
  const pendingChart = chart && chart !== 'new' ? drafts.current.get(chart.id) : undefined;
  const displayedContent = pendingChart?.content ?? (chart && chart !== 'new' ? chart.content : undefined);
  const pendingLive = liveDraft ? drafts.current.get(liveDraft.chart.id) : undefined;

  function stashCurrent() {
    if (chart && chart !== 'new') stash(pendingChart?.original ?? chart);
    setEditing(false);
    setPresentEditing(false);
  }

  function exitChart(next?: () => void) {
    if (chart && chart !== 'new') stash(pendingChart?.original ?? chart);
    reviewDrafts(() => {
      setSongPicker(undefined);
      setEditing(false);
      setPresentEditing(false);
      presentation.current?.close();
      setChart(null);
      setRehearsal(undefined);
      next?.();
    });
  }

  function startPresent() {
    if (!chart || chart === 'new') return;
    const tab = { id: crypto.randomUUID(), chart, steps, rehearsal };
    setPresentTabs([tab]);
    setActivePresentTab(tab.id);
    setShowPresentPicker(false);
    presentation.current?.showModal();
  }

  function activatePresentTab(tab: PresentationTab, tabs: PresentationTab[] = presentTabs) {
    if (!chart || chart === 'new') return;
    stashCurrent();
    setPresentTabs(tabs.map((entry) => entry.id === activePresentTab ? { ...entry, chart, steps, rehearsal } : entry));
    setActivePresentTab(tab.id);
    setChart(tab.chart);
    setSteps(tab.steps);
    setRehearsal(tab.rehearsal);
    setSongPicker(undefined);
    setShowPresentPicker(false);
    setStatus('');
  }

  function openPresentTab(chartId: string) {
    const existing = presentTabs.find((entry) =>
      (entry.id === activePresentTab && chart && chart !== 'new' ? chart.id : entry.chart.id) === chartId);
    if (existing) {
      if (existing.id !== activePresentTab) activatePresentTab(existing);
      else setShowPresentPicker(false);
      return;
    }
    void run(async () => {
      const opened = await api<Chart | null>(base + '/charts/' + chartId);
      if (!opened) { setStatus('This chart is unavailable.'); return; }
      const tab = { id: crypto.randomUUID(), chart: opened, steps: 0 };
      activatePresentTab(tab, [...presentTabs, tab]);
    }, 'Could not open the chart in a new tab.');
  }

  function closePresentTab(tabId: string) {
    if (presentTabs.length < 2) return;
    const index = presentTabs.findIndex((tab) => tab.id === tabId);
    const remaining = presentTabs.filter((tab) => tab.id !== tabId);
    if (tabId === activePresentTab) activatePresentTab(remaining[Math.min(index, remaining.length - 1)], remaining);
    else setPresentTabs(remaining);
  }

  function exitPresent() {
    setSongPicker(undefined);
    stashCurrent();
    presentation.current?.close();
    if (!rehearsal || presentTabs.length > 1) reviewDrafts();
  }

  function saveOriginal({ original, title, content }: ChartDraft) {
    return api<Chart>(base + '/charts/' + original.id, {
      title, content, folderId: original.folder_id, revision: original.revision,
    }, 'PATCH');
  }

  async function resolveDraft(draft: ChartDraft, action: 'original' | 'copy' | 'discard') {
    setDraftError('');
    if (action !== 'discard') {
      if (!draft.title) { setDraftError('Enter a chart title before saving.'); return; }
      setBusy(true);
      try {
        const { original, content, title } = draft;
        const saved = action === 'original'
          ? await saveOriginal(draft)
          : await api<Chart>(base + '/charts', { title: (title.slice(0, 193) + ' (copy)'), content, folderId: original.folder_id });
        setData((current) => current && { ...current, charts: [...current.charts.filter((item) => item.id !== saved.id), saved] });
        setChart((current) => current && current !== 'new' && current.id === saved.id ? saved : current);
        setStatus(action === 'original' ? 'Chart saved.' : 'Chart copy saved.');
      } catch (error) {
        if (action === 'original' && typeof error === 'object' && error && 'status' in error && error.status === 409) {
          setDraftError('This chart changed while you were editing. Review the latest version or save your draft as a copy.');
          setConflict({ id: draft.original.id });
          try {
            const latest = await api<Chart>(base + '/charts/' + draft.original.id);
            setConflict({ id: draft.original.id, latest });
          } catch {
            setDraftError('This chart changed while you were editing. The latest version could not be loaded.');
          }
        } else {
          setDraftError('Could not save the draft. Try again.');
        }
        return;
      } finally { setBusy(false); }
    }
    drafts.current.delete(draft.original.id);
    setConflict(undefined);
    if (liveOriginal.current?.id === draft.original.id) {
      liveOriginal.current = undefined;
      setLiveDraft(undefined);
    }
    if (drafts.current.size) {
      refreshDraftReview((count) => count + 1);
    } else {
      reviewDialog.current?.close();
      setReviewing(false);
      afterReview.current?.();
      afterReview.current = undefined;
    }
  }
  function cancelReview() {
    if (busy) return;
    afterReview.current = undefined;
    reviewDialog.current?.close();
    setReviewing(false);
  }

  function exitLive() {
    finishLive(() => {
      liveOriginal.current = undefined;
      setLiveDraft(undefined);
      setDraft(undefined);
      setLive(undefined);
    });
  }

  function navigate(target: string | null) {
    exitChart(() => setFolder(target));
    setStatus('');
  }

  function openChart(id: string) {
    exitChart(() => void run(async () => {
      const opened = await api<Chart | null>(base + '/charts/' + id);
      if (!opened) { setStatus('This chart is unavailable. It may have been moved to Trash.'); return; }
      setChart(opened);
    }, 'Could not open the chart.'));
  }

  function play(list: Setlist, index: number) {
    const open = () => void run(async () => {
      const song = await api<Chart | null>(base + '/charts/' + list.songs[index]);
      if (!song) { setStatus('This song is unavailable. It may have been moved to Trash.'); return; }
      setChart(song);
      setEditing(false);
      setRehearsal({ list, index });
    }, 'Could not open this song.');
    if (rehearsal?.list.id === list.id) {
      stashCurrent();
      open();
    } else {
      exitChart(open);
    }
  }

  function addSong(list: Setlist, songId: string) {
    if (busy || !data?.editable || !songId || list.songs.includes(songId) || list.songs.length >= 200) return;
    void run(async () => {
      const saved = await api<Setlist>(base + '/setlists/' + list.id, {
        name: list.name, revision: list.revision, songs: [...list.songs, songId],
      }, 'PATCH');
      setRehearsal((current) => current?.list.id === saved.id ? { ...current, list: saved } : current);
      setSetlists((current) => current?.map((item) => item.id === saved.id ? saved : item));
      setHostSetlists((current) => current?.map((item) => item.id === saved.id ? saved : item));
      setSongPicker(undefined);
      setStatus('Song added to the setlist.');
    }, 'Could not add the song.', 'The setlist changed elsewhere. Refresh setlists and reopen the rehearsal to try again.');
  }

  function addSongControls(location: 'viewer' | 'present', list: Setlist) {
    if (!data?.editable) return null;
    const available = data.charts.filter((item) => !list.songs.includes(item.id));
    return <>
      <button type="button" className={styles.secondary} disabled={busy || list.songs.length >= 200}
        aria-expanded={songPicker === location} onClick={() => setSongPicker(songPicker === location ? undefined : location)}>
        Add song to setlist
      </button>
      {songPicker === location && (available.length ? <label>Choose a saved chart
        <select value="" disabled={busy} onChange={(event) => addSong(list, event.target.value)}>
          <option value="">Choose a chart</option>
          {available.map((item) => <option key={item.id} value={item.id}>
            {item.title} · {data.folders.find((folder) => folder.id === item.folder_id)?.name ?? 'Library root'}
          </option>)}
        </select>
      </label> : <p>All saved charts are already in this setlist.</p>)}
    </>;
  }

  async function loadCharts(ids: string[]) {
      const unique = [...new Set(ids)];
      const charts = new Map<string, Chart>();
      for (let index = 0; index < unique.length; index += 6) {
        const batch = await Promise.all(unique.slice(index, index + 6)
          .map((id) => api<Chart | null>(base + '/charts/' + id)));
        for (const chart of batch) if (chart) charts.set(chart.id, chart);
      }
      const available = ids.flatMap((id) => {
        const chart = charts.get(id);
        return chart ? [chart] : [];
      });
      if (!available.length) throw new Error('No available charts');
      return available;
  }

  function download(name: string, ids: string[]) {
    void run(async () => {
      const songs = await loadCharts(ids);
      downloadOfflineCharts(name, songs.map(({ title, content }) => ({
        title,
        text: content.text ?? '',
        sections: visualSections(content.sections) ? content.sections : undefined,
      })));
      setStatus('Offline file downloaded. Open it from Downloads without internet.');
    }, 'Could not download the charts. Check your connection and try again.');
  }

  function print(ids: string[]) {
    void run(async () => {
      const songs = await loadCharts(ids);
      flushSync(() => {
        setPrintOptions(songs.map((song) => ({ key: song.content.key ?? '', steps: 0 })));
        setPrintCharts(songs);
      });
      printSettings.current?.showModal();
    }, 'Could not prepare printing. Check that all charts are available and try again.');
  }

  function enterLive(setlistId?: string) {
    if (setlistId && !data?.editable) return;
    stashCurrent();
    liveOriginal.current = undefined;
    setLiveDraft(undefined);
    setDraft(undefined);
    setAddingChords(false);
    setShowQueue(false);
    setBackupMembers(undefined);
    setQueuedTitles({});
    setChordQuery('');
    setChordResults(undefined);
    void run(async () => {
      const result = await api<{ session: LiveSession | null }>(
        livePath, setlistId ? { action: 'start', setlistId } : undefined,
      ).catch((error: unknown) => {
        if (setlistId && typeof error === 'object' && error && 'status' in error && error.status === 409) {
          window.alert('A Live Sync session is already running in this band. Choose Join live session to join it, or ask the host to end it before starting a new one.');
          return null;
        }
        throw error;
      });
      if (!result) return;
      const { session } = result;
      setLiveNotice('');
      if (session) setLive(session);
      else setStatus('No live session is running.');
    }, setlistId ? 'Could not start Live Sync. Use Join live session if one is already running.'
      : 'Could not join the live session.');
  }

  function saveLiveChart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const original = liveOriginal.current;
    if (!live || !original || busy) return;
    const previous = drafts.current.get(original.id);
    stash(original, event.currentTarget);
    const draft = drafts.current.get(original.id);
    if (!draft && !previous) {
      liveOriginal.current = undefined;
      setLiveDraft(undefined);
      return;
    }
    setBusy(true);
    setLiveNotice('');
    void api<{ session: LiveSession | null }>(livePath, {
      action: 'publish-chart', sessionId: live.id, sessionRevision: live.revision,
      chartId: original.id, chartRevision: original.revision,
      title: draft?.title ?? original.title, content: draft?.content ?? original.content,
    }).then(({ session }) => {
      if (session) setLive((current) => current?.id === session.id &&
        current.revision <= session.revision ? session : current);
      liveOriginal.current = undefined;
      setLiveDraft(undefined);
    }).catch((error: { code?: string; status?: number }) => {
      setLiveNotice(error?.code === 'live_draft_unavailable'
        ? 'Apply 202611150017_live_chart_drafts.sql to share edits during Live Sync.'
        : error?.status === 409 ? 'The song, queue, or saved chart changed. Your edits are still here.'
          : 'Could not share the edits. Your draft is still here.');
    }).finally(() => setBusy(false));
  }

  function liveCommand(command: { action: 'move'; index: number } | { action: 'end' }
    | { action: 'append-chart'; chartId: string } | { action: 'reorder'; source: number; destination: number }
    | { action: 'remove-chart'; source: number } | { action: 'assign-backup'; userId: string | null }
    | { action: 'take-over' | 'request-handoff' | 'approve-handoff' | 'decline-handoff' }
    | ({ action: 'section'; chartRevision: number } & ({ line: number } | { sectionId: string }))) {
    if (!live) return;
    setBusy(true);
    setLiveNotice('');
    void api<{ session: LiveSession | null }>(livePath, command.action === 'end'
      ? { ...command, sessionId: live.id }
      : { ...command, sessionId: live.id, revision: live.revision })
      .then(({ session }) => {

        if (command.action === 'end' && !session) setDraft(undefined);
        setLive((current) => current?.id === live.id && (!session || session.revision >= current.revision)
          ? session ?? undefined : current);
        if (command.action === 'append-chart') {
          setLiveNotice('Chart added to the queue.');
        }
        if (command.action === 'assign-backup') {
          setBackupMembers(undefined);
          setLiveNotice(command.userId ? 'Backup host assigned.' : 'Backup host cleared.');
        }
      })
      .catch((error: { code?: string; status?: number }) => {
        if (error?.code === 'live_reorder_unavailable') {
          setLiveNotice('Run 202611150007_live_queue_order.sql in Supabase to enable moving charts.');
        } else if (command.action === 'take-over' && error?.status === 409) {
          setLiveNotice('The host connection or current song changed. Wait for the session to sync and try again.');
        } else if (command.action === 'reorder' && error?.status === 409) {
          setLiveNotice('The queue changed. Wait for it to sync, then try moving the chart again.');
        } else {
          setLiveNotice('Could not update the session. Try again after it syncs.');
        }
      })
      .finally(() => setBusy(false));
  }

  const trashPath = base + '/chart-trash';

  function openTrash() {
    void run(async () => {
      const [items, library] = await Promise.all([api<TrashedChart[]>(trashPath), api<LibraryData>(base + '/library')]);
      setTrash(items);
      setData(library);
    }, 'Could not load Trash. Check that the chord library Trash migration is applied.');
  }

  function trashChart(item: Chart) {
    void run(async () => {
      const affected = await api<string[]>(trashPath + '/' + item.id);
      const details = affected.length
        ? '\n\nUsed by these setlists: ' + affected.join(', ') + '. Restoring this chart makes it available there again.'
        : '';
      if (!window.confirm('Move "' + item.title + '" to Trash?' + details)) return;
      await api(trashPath + '/' + item.id, { action: 'trash' });
      drafts.current.delete(item.id);
      setChart(null);
      setRehearsal(undefined);
      setData((current) => current && { ...current, charts: current.charts.filter((entry) => entry.id !== item.id) });
      setPrintSelection((current) => current.filter((id) => id !== item.id));
      if (trash) setTrash(await api<TrashedChart[]>(trashPath));
      setStatus('Chart moved to Trash.');
    }, 'Could not move the chart to Trash.');
  }

  function changeTrash(item: TrashedChart, action: 'restore' | 'purge') {
    if (action === 'purge' && !window.confirm('Permanently delete "' + item.title + '"? This also removes it from setlists.')) return;
    void run(async () => {
      if (action === 'restore') {
        const restored = await api<Chart>(trashPath + '/' + item.id, { action: 'restore' });
        setData((current) => current && { ...current, charts: [...current.charts.filter((chart) => chart.id !== restored.id), restored] });
      } else {
        await api(base + '/charts/' + item.id, undefined, 'DELETE');
      }
      setTrash((current) => current?.filter((entry) => entry.id !== item.id));
      setStatus(action === 'restore' ? 'Chart restored.' : 'Chart permanently deleted.');
    }, 'Could not update Trash.', 'This chart is still playing in Live Sync or has already been restored.');
  }

  function deleteSetlist(target: string, title: string) {
    if (!window.confirm('Permanently delete the setlist "' + title + '"?')) return;
    void run(async () => {
      await api(base + '/setlists/' + target, undefined, 'DELETE');
      setSetlists((current) => current?.filter((item) => item.id !== target));
      setHostSetlists((current) => current?.filter((item) => item.id !== target));
      if (hostSetlistId === target) {
        setHostSetlistId('');
        setHostOrder(undefined);
      }
      setDraft((current) => current?.id === target ? undefined : current);
      if (rehearsal?.list.id === target) exitChart();
      setStatus('Setlist deleted.');
    }, 'Could not delete the setlist.');
  }

  function saveSetlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !data?.editable) return;
    const { id, name, songs, revision } = draft;
    void run(async () => {
      const saved = id
        ? await api<Setlist>(base + '/setlists/' + id, { name, songs, revision }, 'PATCH')
        : await api<Setlist>(base + '/setlists', { name, songs });
      setSetlists((current) => [...(current ?? []).filter((item) => item.id !== saved.id), saved]);
      setDraft(undefined);
      setStatus('Setlist saved.');
    }, 'Could not save the setlist.', 'The setlist changed while you were editing. Cancel and reopen it to start from the latest version.');
  }

  const setlistEditor = data && draft && <form className={styles.chartEditor} onSubmit={saveSetlist}>
    <label>Setlist name<input required maxLength={120} value={draft.name} disabled={busy}
      onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
    <label>Add a chart<select value="" disabled={busy || draft.songs.length >= 200} onChange={(event) => {
      const id = event.target.value;
      if (id) setDraft((current) => current && !current.songs.includes(id) && current.songs.length < 200
        ? { ...current, songs: [...current.songs, id] } : current);
    }}>
      <option value="">Choose a saved chart</option>
      {data.charts.filter((item) => !draft.songs.includes(item.id))
        .map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
    </select></label>
    <ol>{draft.songs.map((song, index) => <li key={index}>
      <p>{data.charts.find((item) => item.id === song)?.title ?? 'Saved chart'}</p>
      <div className={styles.actions}>
        {([-1, 1] as const).map((offset) => <button type="button" className={styles.secondary} key={offset}
          disabled={busy || index + offset < 0 || index + offset >= draft.songs.length} onClick={() => {
            const songs = [...draft.songs];
            songs.splice(index, 1);
            songs.splice(index + offset, 0, song);
            setDraft({ ...draft, songs });
          }}>{offset < 0 ? 'Move up' : 'Move down'}</button>)}
        <button type="button" className={styles.secondary} disabled={busy}
          onClick={() => setDraft({ ...draft, songs: draft.songs.filter((_, position) => position !== index) })}>Remove</button>
      </div>
    </li>)}</ol>
    <div className={styles.actions}>
      <button disabled={busy || !draft.name.trim()}>Save setlist</button>
      <button type="button" className={styles.secondary} disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
    </div>
    </form>;

  return <section className={styles.card + ' ' + styles.library}>
    {printing && printCharts.length > 0 && createPortal(<div className={styles.printDocument}>
      {printCharts.map((song, index) => <article className={styles.printSong} key={index}>
        <h1>{song.title}</h1>
        {printOptions[index].key && <p>Key {transposeBars(printOptions[index].key, printOptions[index].steps)}</p>}
        {visualSections(song.content.sections) ? <VisualSheet sections={song.content.sections} steps={printOptions[index].steps} />
          : <pre>{transposeText(song.content.text || 'This chart is empty.', printOptions[index].steps)}</pre>}
      </article>)}
    </div>, document.body)}
    <dialog ref={printSettings} className={styles.card} aria-labelledby="print-settings-title">
      <h2 id="print-settings-title">Print / Save as PDF</h2>
      <p>{printCharts.length === 1 ? printCharts[0].title : printCharts.length + ' charts'}</p>
      {printCharts.map((song, index) => {
        const { key, steps } = printOptions[index];
        function update(change: { key: string } | { steps: number }) {
          setPrintOptions((current) => current.map((option, position) =>
            position === index ? { ...option, ...change } : option));
        }
        return <fieldset key={index} className={styles.editorSection}>
          <legend>{index + 1}. {song.title}</legend>
          <label>Original key
            <select value={key} onChange={(event) => update({ key: event.target.value })}>
              <option value="">Unknown</option>
              {chartKeys.map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          <div className={styles.actions}>
            <button type="button" aria-label="Transpose down one semitone" disabled={steps <= -12}
              onClick={() => update({ steps: steps - 1 })}>−</button>
            <output aria-live="polite">Print key {key ? transposeBars(key, steps) : 'unknown'} · {steps > 0 ? '+' : ''}{steps} semitones</output>
            <button type="button" aria-label="Transpose up one semitone" disabled={steps >= 12}
              onClick={() => update({ steps: steps + 1 })}>+</button>
            <button type="button" className={styles.secondary} disabled={!steps} onClick={() => update({ steps: 0 })}>Reset</button>
          </div>
        </fieldset>;
      })}
      <div className={styles.actions}>
        <button type="button" onClick={() => {
          printSettings.current?.close();
          const finish = () => {
            setPrinting(false);
            setPrintCharts([]);
          };
          window.addEventListener('afterprint', finish, { once: true });
          flushSync(() => setPrinting(true));
          try {
            window.print();
          } catch {
            window.removeEventListener('afterprint', finish);
            finish();
            setStatus('Could not open print preview.');
          }
        }}>Open print preview</button>
        <button type="button" className={styles.secondary} onClick={() => printSettings.current?.close()}>Cancel</button>
      </div>
    </dialog>
    <dialog ref={reviewDialog} className={styles.card} aria-label="Unsaved chart changes"
      onCancel={(event) => { event.preventDefault(); cancelReview(); }}>
      <h2>Unsaved chart changes</h2>
      {draftError && <p role="status">{draftError}</p>}
      {[...drafts.current.values()].map((draft) => <section key={draft.original.id}>
        <h3>Save changes to {draft.title || draft.original.title}?</h3>
        <div className={styles.actions}>
          {data?.editable && <button disabled={busy} onClick={() => void resolveDraft(draft, 'copy')}>Save as a copy</button>}
          {data?.editable && <button disabled={busy || conflict?.id === draft.original.id}
            onClick={() => void resolveDraft(draft, 'original')}>Replace existing chords</button>}
          <button className={styles.secondary} disabled={busy} onClick={() => void resolveDraft(draft, 'discard')}>Discard edits</button>
        </div>
        {conflict?.id === draft.original.id && conflict.latest && <details>
          <summary>Review latest version</summary>
          <p>{conflict.latest.title}</p>
          {visualSections(conflict.latest.content.sections)
            ? <VisualSheet sections={conflict.latest.content.sections} steps={0} />
            : <pre>{conflict.latest.content.text}</pre>}
        </details>}
      </section>)}
      <button className={styles.secondary} disabled={busy} onClick={cancelReview}>Cancel</button>
    </dialog>
    <button className={styles.secondary} onClick={() => exitChart(close)} disabled={busy}>Close library</button>
    <h2>{name} library</h2>
    {currentFolder && <p><button className={styles.secondary} disabled={busy}
      onClick={() => navigate(currentFolder.parent_id)}>Parent folder</button> {currentFolder.name}</p>}
    {status && <p role="status">{status}</p>}
    {!data && !status && <p role="status">Loading library…</p>}
    {data && <>
      {!data.singer && <section className={styles.chartEditor}>
        <h3>Favorites</h3>
        {favoritesError ? <p>Could not load favorites.</p> : !favorites ? <p role="status">Loading favorites…</p>
          : !favorites.length ? <p>Star a chart to find it here.</p>
          : <ul className={styles.list}>{data.charts.filter((item) => favorites.includes(item.id)).map((item) => (
            <li key={item.id}><button className={styles.secondary} disabled={busy}
              onClick={() => openChart(item.id)}>{item.title}</button></li>
          ))}</ul>}
      </section>}
      {!data.singer && <section className={styles.chartEditor}>
        <button className={styles.secondary} disabled={busy} aria-expanded={showPrintPicker}
          onClick={() => setShowPrintPicker(!showPrintPicker)}>
          {showPrintPicker ? 'Close print picker' : 'Print multiple charts'}
        </button>
        {showPrintPicker && <div className={styles.editorSection}>
          <label>Search by chart or folder <input type="search" value={printQuery}
            onChange={(event) => setPrintQuery(event.target.value)} /></label>
          <ul className={styles.requests}>
            {data.charts.map((item) => {
              const folderPath: string[] = [];
              const seen = new Set<string>();
              let parentId = item.folder_id;
              while (parentId && !seen.has(parentId)) {
                seen.add(parentId);
                const parent = data.folders.find((folder) => folder.id === parentId);
                if (!parent) break;
                folderPath.unshift(parent.name);
                parentId = parent.parent_id;
              }
              const path = folderPath.join(' / ') || 'Library root';
              if (!(item.title + ' ' + path).toLowerCase().includes(printQuery.trim().toLowerCase())) return null;
              return <li key={item.id}>
                <label><input type="checkbox" checked={printSelection.includes(item.id)} disabled={busy}
                  onChange={(event) => {
                    const selected = event.target.checked;
                    setPrintSelection((current) => selected ? [...current, item.id] : current.filter((id) => id !== item.id));
                  }} /> {item.title} · {path}</label>
              </li>;
            })}
          </ul>
          <div className={styles.actions}>
            <button disabled={busy || !printSelection.length} onClick={() => print(printSelection)}>
              Print / Save as PDF ({printSelection.length})
            </button>
            <button className={styles.secondary} disabled={busy || !printSelection.length}
              onClick={() => setPrintSelection([])}>Clear selection</button>
          </div>
        </div>}
      </section>}
      {band && <section className={styles.chartEditor} aria-labelledby="live-sync-heading">
        <h3 id="live-sync-heading">Live Sync</h3>
        {(live ?? activeSession) && <p role="status"><span className={styles.liveBadge}>Live Sync active</span></p>}
        <div className={styles.actions}>
          <button className={styles.secondary} disabled={busy} onClick={() => enterLive()}>Join live session</button>
          {data.editable && <button className={styles.secondary} disabled={busy} onClick={() => void run(async () => {
            const lists = await api<Setlist[]>(base + '/setlists');
            const available = lists.filter((list) => list.songs.length > 0);
            setHostSetlists(available);
            setHostOrder(undefined);
            setHostSetlistId((current) => available.some((list) => list.id === current) ? current : '');
          }, 'Could not load setlists for Live Sync.')}>{hostSetlists ? 'Refresh host setlists' : 'Host a session'}</button>}
        </div>
        {data.editable && hostSetlists && (hostSetlists.length ? <form className={styles.chartEditor} onSubmit={(event) => {
          event.preventDefault();
          if (hostSetlistId && !hostOrder) enterLive(hostSetlistId);
        }}>
          <label>Setlist
            <select required value={hostSetlistId} disabled={busy} onChange={(event) => {
              setHostSetlistId(event.target.value);
              setHostOrder(undefined);
            }}>
              <option value="">Choose a setlist</option>
              {hostSetlists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
            </select>
          </label>
          {hostSetlist && <div>
            <h4>Charts in play order</h4>
            {hostLyrics?.list !== hostSetlist && <p role="status">Checking linked lyrics…</p>}
            {hostLyrics?.list === hostSetlist && !hostLyrics.titles &&
              <p role="status">Could not check linked lyrics. Refresh host setlists to retry.</p>}
            <ol>
              {(hostOrder ?? hostSetlist.songs).map((chartId, index, songs) => (
                <li key={index}>
                  {data.charts.find((chart) => chart.id === chartId)?.title ?? 'Saved chart'}
                  {hostLyrics?.list === hostSetlist && hostLyrics.titles && (() => {
                    const title = hostLyrics.titles.get(chartId);
                    return title ? ' · Lyrics: ' + title : ' · No lyrics linked';
                  })()}
                  {data.editable && <div className={styles.actions}>
                    {([-1, 1] as const).map((offset) => <button key={offset} type="button" className={styles.secondary}
                      disabled={busy || index + offset < 0 || index + offset >= songs.length} onClick={() => {
                        const order = [...songs];
                        order.splice(index, 1);
                        order.splice(index + offset, 0, chartId);
                        setHostOrder(order);
                      }}>{offset < 0 ? 'Move up' : 'Move down'}</button>)}
                  </div>}
                </li>
              ))}
            </ol>
            {hostOrder && <div className={styles.actions}>
              <button type="button" disabled={busy} onClick={() => void run(async () => {
                const saved = await api<Setlist>(base + '/setlists/' + hostSetlist.id, {
                  name: hostSetlist.name, songs: hostOrder, revision: hostSetlist.revision,
                }, 'PATCH');
                setHostSetlists((current) => current?.map((list) => list.id === saved.id ? saved : list));
                setSetlists((current) => current?.map((list) => list.id === saved.id ? saved : list));
                setHostOrder(undefined);
                setStatus('Setlist order saved.');
              }, 'Could not save the order. Refresh the host setlists and try again.')}>Save order</button>
              <button type="button" className={styles.secondary} disabled={busy}
                onClick={() => setHostOrder(undefined)}>Cancel changes</button>
            </div>}
          </div>}
          <button disabled={busy || !hostSetlist || !!hostOrder}>Start Live Sync</button>
        </form> : <p>No saved setlists with songs.</p>)}
        {hostSetlists && data.editable && <form className={styles.chartEditor} onSubmit={(event) => {
          event.preventDefault();
          if (!hostName.trim() || !hostSongs.length) return;
          void run(async () => {
            const saved = await api<Setlist>(base + '/setlists', { name: hostName.trim(), songs: hostSongs });
            setHostSetlists((current) => [...(current ?? []), saved]);
            setSetlists((current) => current && [...current, saved]);
            setHostSetlistId(saved.id);
            setHostOrder(undefined);
            setHostName('');
            setHostSongs([]);
            setHostSearch('');
            setStatus('Host setlist saved and selected. Click Start Live Sync when ready.');
          }, 'Could not save the host setlist.');
        }}>
          <h4>Build a setlist from charts</h4>
          <label>Setlist name<input required maxLength={120} disabled={busy}
            value={hostName} onChange={(event) => setHostName(event.target.value)} /></label>
          <label>Search charts across folders<input type="search" disabled={busy}
            value={hostSearch} onChange={(event) => setHostSearch(event.target.value)} /></label>
          {data.charts.filter((item) => {
            const folderName = data.folders.find((entry) => entry.id === item.folder_id)?.name ?? 'Library root';
            return (item.title + ' ' + folderName).toLowerCase().includes(hostSearch.trim().toLowerCase());
          }).map((item) => <button type="button" className={styles.secondary} key={item.id}
            disabled={busy || hostSongs.length >= 200 || hostSongs.includes(item.id)}
            onClick={() => setHostSongs((current) => current.includes(item.id) || current.length >= 200
              ? current : [...current, item.id])}>
            {hostSongs.includes(item.id) ? 'Added' : 'Add'} {item.title} · {data.folders.find((entry) => entry.id === item.folder_id)?.name ?? 'Library root'}
          </button>)}
          {hostSongs.length > 0 && <ol>{hostSongs.map((id, index) => <li key={index}>
            {data.charts.find((item) => item.id === id)?.title ?? 'Saved chart'}{' '}
            <button type="button" className={styles.secondary} disabled={busy}
              onClick={() => setHostSongs((current) => current.filter((_, position) => position !== index))}>Remove</button>
          </li>)}</ol>}
          <button disabled={busy || !hostName.trim() || !hostSongs.length}>Save and select setlist</button>
        </form>}
      </section>}
      {!data.singer && <section className={styles.chartEditor}>
        <h3>Setlists</h3>
        <button className={styles.secondary} disabled={busy} onClick={() => void run(async () => {
          setSetlists(await api<Setlist[]>(base + '/setlists'));
        }, 'Could not load setlists.')}>{setlists ? 'Refresh setlists' : 'Load setlists'}</button>
        {setlists && <>
          <ul className={styles.requests}>{setlists.map((list) => <li key={list.id}>
            <p>{list.name} · {list.songs.length} songs</p>
            {list.songs.length > 0 && <ol>{list.songs.map((id, index) => {
              const song = data.charts.find((item) => item.id === id);
              return <li key={index}>{song?.title ?? 'Saved chart'} · {song?.content?.key ?? song?.musical_key ?? 'Key not set'}</li>;
            })}</ol>}
            <div className={styles.actions}>
              {(!band || data.editable || activeSetlistId === list.id) && <button disabled={busy || (!list.songs.length && activeSetlistId !== list.id)}
                onClick={() => band ? enterLive(activeSetlistId === list.id ? undefined : list.id) : play(list, 0)}>
                {activeSetlistId === list.id ? 'Join rehearsal' : 'Start rehearsal'}
              </button>}
              {!data.singer && <><button className={styles.secondary} disabled={busy || !list.songs.length}
                onClick={() => download(list.name, list.songs)}>Download for offline</button>
              <button className={styles.secondary} disabled={busy || !list.songs.length}
                onClick={() => print(list.songs)}>Print / Save as PDF</button></>}
              {data.editable && <button className={styles.secondary} disabled={busy}
                onClick={() => setDraft(list)}>Edit setlist</button>}
              {data.canPurge && <button className={styles.secondary} disabled={busy}
                onClick={() => deleteSetlist(list.id, list.name)}>Delete setlist</button>}
            </div>
            {!list.songs.length && <p>Add a saved chart to this setlist to start rehearsal.</p>}
          </li>)}</ul>
          {!setlists.length && <p>No setlists yet.</p>}
          {data.editable && <button disabled={busy} onClick={() => setDraft({ id: '', name: '', revision: 1, songs: [] })}>New setlist</button>}
        </>}
        {!live && setlistEditor}
      </section>}
      {folders.length || charts.length ? <ul className={styles.list}>
        {folders.map((item) => <li key={item.id}><button className={styles.secondary} disabled={busy}
          onClick={() => navigate(item.id)}>{item.name}</button><span>Folder</span></li>)}
        {charts.map((item) => <li key={item.id}><button className={styles.secondary} disabled={busy}
          onClick={() => openChart(item.id)}>{item.title}</button><span>Chart</span></li>)}
      </ul> : <p>This folder is empty.</p>}
      {!data.singer && <button className={styles.secondary} disabled={busy}
        onClick={() => trash ? setTrash(undefined) : openTrash()}>{trash ? 'Close Trash' : 'Open Trash'}</button>}
      {!data.singer && trash && <section className={styles.chartEditor} aria-label="Trash">
        <h3>Trash</h3>
        {!trash.length && <p>Trash is empty.</p>}
        {trash.length > 0 && <ul className={styles.requests}>{trash.map((item) => <li key={item.id}>
          <p>{item.title} · {item.folder_name ?? 'Library root'}</p>
          <p>Moved by {item.trashed_by_name ?? 'Band member'} · {new Date(item.trashed_at).toLocaleString()}</p>
          <div className={styles.actions}>
            {data.editable && <button disabled={busy} onClick={() => changeTrash(item, 'restore')}>Restore</button>}
            {data.canPurge && <button className={styles.secondary} disabled={busy}
              onClick={() => changeTrash(item, 'purge')}>Delete permanently</button>}
          </div>
        </li>)}</ul>}
      </section>}
      {data.editable && <div className={styles.libraryControls}>
        <form onSubmit={createFolder}>
          <label>Folder name<input name="name" required maxLength={120} /></label>
          <button disabled={busy}>Create folder</button>
        </form>
        <button className={styles.secondary} disabled={busy} onClick={() => exitChart(() => setChart('new'))}>New chart</button>
      </div>}
      {chart && chart !== 'new' && !editing && <article className={styles.chartEditor}
        ref={rehearsalViewer} tabIndex={-1} aria-label={chart.title}>
        {rehearsal && <>
          <p>{rehearsal.list.name} · Song {rehearsal.index + 1} of {rehearsal.list.songs.length}</p>
          <div className={styles.actions}>
            <button disabled={busy || rehearsal.index === 0} onClick={() => play(rehearsal.list, rehearsal.index - 1)}>Previous song</button>
            <button disabled={busy || rehearsal.index + 1 === rehearsal.list.songs.length}
              onClick={() => play(rehearsal.list, rehearsal.index + 1)}>Next song</button>
            {addSongControls('viewer', rehearsal.list)}
          </div>
        </>}
        <div className={styles.actions}>
          <button disabled={busy} onClick={startPresent}>Present</button>
          {data.editable && <button className={styles.secondary} disabled={busy} onClick={() => setEditing(true)}>Edit chart</button>}
          <button className={styles.secondary} disabled={busy} onClick={() => exitChart()}>
            {rehearsal ? 'End rehearsal' : 'Close chart'}
          </button>
          {!rehearsal && pendingChart && <button disabled={busy} onClick={() => reviewDrafts()}>Review and save</button>}
          {!data.singer && favorites && <button className={styles.secondary} disabled={busy}
            aria-pressed={favorites.includes(chart.id)} onClick={() => {
              const starred = favorites.includes(chart.id);
              void run(async () => {
                const path = base + '/favorites/' + chart.id;
                if (starred) await api(path, undefined, 'DELETE');
                else await api(path, {});
                setFavorites((current) => starred ? current?.filter((id) => id !== chart.id)
                  : [...new Set([...(current ?? []), chart.id])]);
              }, 'Could not update this favorite.');
            }}>{favorites.includes(chart.id) ? '★ Starred' : '☆ Star chart'}</button>}
          {!data.singer && <><button className={styles.secondary} disabled={busy} onClick={() => print([chart.id])}>Print / Save as PDF</button>
          <button className={styles.secondary} disabled={busy}
            onClick={() => download(chart.title, [chart.id])}>Download for offline</button></>}
          {data.editable && <button className={styles.secondary} disabled={busy}
            onClick={() => trashChart(chart)}>Move to Trash</button>}
        </div>
        <h3>{chart.title}</h3>
        {transposeControls}
        {displayedContent && visualSections(displayedContent.sections) ? <VisualSheet sections={displayedContent.sections} steps={steps} />
          : displayedContent?.text ? <pre className={styles.chartSheet} tabIndex={0} aria-label="Chord chart">{transposeText(displayedContent.text, steps)}</pre>
          : !displayedContent?.sections.length && <p>This chart is empty.</p>}
        {chart.content.sections.length > 0 && !visualSections(chart.content.sections) && <details>
          <summary>Structured chart sections</summary><pre>{JSON.stringify(chart.content.sections, null, 2)}</pre>
        </details>}
        <dialog ref={presentation} className={styles.presentation} aria-labelledby="present-title"
          onCancel={(event) => {
            event.preventDefault();
            if (!busy) exitPresent();
          }}>
          <nav className={styles.presentationTabs} aria-label="Open chord charts">
            {presentTabs.map((tab) => {
              const selected = tab.id === activePresentTab;
              const title = selected ? chart.title : tab.chart.title;
              return <div key={tab.id} className={styles.presentationTab}>
                <button type="button" disabled={busy} aria-pressed={selected}
                  onClick={() => { if (!selected) activatePresentTab(tab); }}>{title}</button>
                {presentTabs.length > 1 && <button type="button" disabled={busy}
                  aria-label={'Close tab for ' + title} onClick={() => closePresentTab(tab.id)}>&#215;</button>}
              </div>;
            })}
            <button type="button" className={styles.secondary} aria-label="Open another chart"
              aria-expanded={showPresentPicker} disabled={busy} onClick={() => setShowPresentPicker(!showPresentPicker)}>+</button>
          </nav>
          {showPresentPicker && <label>Open chart in a new tab
            <select value="" disabled={busy} onChange={(event) => {
              if (event.target.value) openPresentTab(event.target.value);
            }}>
              <option value="">Choose a chart</option>
              {data.charts.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>}
          <header>
            <div>
              {rehearsal && <p>{rehearsal.list.name} · Song {rehearsal.index + 1} of {rehearsal.list.songs.length}</p>}
              <h2 id="present-title">{chart.title}</h2>
            </div>
            <div className={styles.actions}>
              {rehearsal && !presentEditing && <>
                <button disabled={busy || rehearsal.index === 0}
                  onClick={() => play(rehearsal.list, rehearsal.index - 1)}>Previous song</button>
                <button disabled={busy || rehearsal.index + 1 >= rehearsal.list.songs.length}
                  onClick={() => play(rehearsal.list, rehearsal.index + 1)}>Next song</button>
                {addSongControls('present', rehearsal.list)}
              </>}
              {data.editable && !presentEditing && <button className={styles.secondary} disabled={busy}
                onClick={() => setPresentEditing(true)}>Edit chart</button>}
              <button className={styles.secondary} disabled={busy} onClick={exitPresent}>Exit Present</button>
              {!rehearsal && !presentEditing && pendingChart && <button disabled={busy}
                onClick={() => reviewDrafts()}>Review and save</button>}
              {rehearsal && <button className={styles.secondary} disabled={busy}
                onClick={() => exitChart()}>End rehearsal</button>}
            </div>
          </header>
          {status && <p role="status">{status}</p>}
          {presentEditing ? <div className={styles.presentationSheet}>
            <form ref={draftForm} className={styles.chartEditor} onSubmit={save}>
              <label>Chart title<input name="title" required maxLength={200} readOnly={busy} defaultValue={pendingChart?.title ?? chart.title} /></label>
              <ChartFields text={pendingChart?.content.text ?? chart.content.text ?? ''}
                musicalKey={(pendingChart?.content ?? chart.content).key}
                sections={pendingChart?.content.sections ?? chart.content.sections} busy={busy} />
              <div className={styles.actions}>
                <button disabled={busy}>{rehearsal ? 'Done editing' : 'Save chart'}</button>
              </div>
            </form>
          </div> : <div className={styles.presentationSheet} key={chart.id + ':' + rehearsal?.index} tabIndex={0} aria-label="Chord chart">
            {transposeControls}
            {displayedContent && visualSections(displayedContent.sections) ? <VisualSheet sections={displayedContent.sections} steps={steps} />
              : displayedContent?.text && <pre>{transposeText(displayedContent.text, steps)}</pre>}
            {chart.content.sections.length > 0 && !visualSections(chart.content.sections) && <details>
              <summary>Structured chart sections</summary><pre>{JSON.stringify(chart.content.sections, null, 2)}</pre>
            </details>}
            {!displayedContent?.text && !displayedContent?.sections.length && <p>This chart is empty.</p>}
          </div>}
        </dialog>
      </article>}
      {chart && (chart === 'new' || editing) && <form ref={draftForm} className={styles.chartEditor} key={chart === 'new' ? chart : chart.id + ':' + chart.revision} onSubmit={save}>
        <h3>{chart === 'new' ? 'New chart' : chart.title}</h3>
        <label>Chart title<input name="title" required maxLength={200} readOnly={!data.editable || busy}
          defaultValue={chart === 'new' ? '' : pendingChart?.title ?? chart.title} /></label>
        {chart === 'new' && <label>Save to folder<select name="folderId" defaultValue={folder ?? ''} disabled={busy}>
          <option value="">Library root</option>
          {data.folders.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>}
        <ChartFields text={chart === 'new' ? '' : pendingChart?.content.text ?? chart.content.text ?? ''}
          musicalKey={chart === 'new' ? undefined : (pendingChart?.content ?? chart.content).key}
          sections={chart === 'new' ? [] : pendingChart?.content.sections ?? chart.content.sections} busy={busy || !data.editable} />
        {data.editable && <button disabled={busy}>{chart !== 'new' && rehearsal ? 'Done editing' : 'Save chart'}</button>}
        <button className={styles.secondary} type="button" disabled={busy} onClick={() => {
          if (chart === 'new') setChart(null);
          else exitChart();
        }}>{chart === 'new' ? 'Cancel' : rehearsal ? 'End rehearsal' : 'Close chart'}</button>
        {chart !== 'new' && chart.content.sections.length > 0 && <details>
          <summary>Structured chart sections</summary><pre>{JSON.stringify(chart.content.sections, null, 2)}</pre>
        </details>}
      </form>}
    </>}
    {live && <dialog ref={liveDialog} className={`${styles.presentation} ${styles.livePresentation}`} aria-labelledby="live-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) exitLive(); }}>
      <header>
        <div>
          <p><span className={styles.liveBadge}>Live Sync active</span></p>
          <p>{live.name} · Song {live.index} of {live.count} · {live.host ? 'Hosting' : (live.isBackupHost ?? live.canTakeOver) ? 'Backup host' : 'Following host'}</p>
          <h2 id="live-title">{livePreview?.title || live.chart?.title || 'Chart unavailable'}</h2>
          <LiveParticipantCounts key={live.id} path={livePath} session={live.id} api={api} />
          {livePreview && <p>Session edit · Visible to everyone in Live Sync</p>}
        </div>
        <div className={styles.actions}>
          {live.host && <>
            <button disabled={busy || live.index === 1} onClick={() => liveCommand({ action: 'move', index: live.index - 1 })}>Previous song</button>
            <button disabled={busy || live.index === live.count} onClick={() => liveCommand({ action: 'move', index: live.index + 1 })}>Next song</button>
            <button disabled={busy || live.count >= 200} aria-expanded={addingChords}
              onClick={() => setAddingChords(!addingChords)}>Add chords</button>
            <button disabled={busy || !live.queuedChartIds} aria-expanded={showQueue}
              onClick={() => setShowQueue(!showQueue)}>{showQueue ? 'Hide queue' : 'Manage live queue'}</button>
            {live.canTakeOver !== undefined && <button disabled={busy} aria-expanded={!!backupMembers}
              onClick={() => {
                if (backupMembers) { setBackupMembers(undefined); return; }
                setBusy(true);
                setLiveNotice('');
                void api<{ user_id: string; display_name: string }[]>(livePath + '/members')
                  .then(setBackupMembers)
                  .catch((error: { code?: string }) => setLiveNotice(error?.code === 'backup_names_unavailable'
                    ? 'Run 202611150014_backup_host_names.sql in Supabase to load member names.'
                    : 'Could not load band members.'))
                  .finally(() => setBusy(false));
              }}>Backup host</button>}
            <button disabled={busy} onClick={() => finishLive(() => liveCommand({ action: 'end' }))}>End session</button>
          </>}
          {live.isBackupHost && !live.canTakeOver && <span>Takeover is available when the host disconnects.</span>}
          {!live.host && live.canTakeOver && <button disabled={busy} onClick={() => {
            if (window.confirm('Take over as host of this live session?')) liveCommand({ action: 'take-over' });
          }}>Take over as host</button>}
          {data?.editable && live.chart && !live.chart.trashed_at && !liveDraft && <button className={styles.secondary} disabled={busy} onClick={() => {
            if (live.chart) {
              liveOriginal.current = drafts.current.get(live.chart.id)?.original ?? live.chart;
              setLiveDraft({ sessionId: live.id, chart: live.chart });
            }
          }}>Edit chart</button>}
          {data?.editable && live.setlistId && !draft && <button className={styles.secondary} disabled={busy}
            onClick={() => void run(async () => {
              const lists = await api<Setlist[]>(base + '/setlists');
              setSetlists(lists);
              const selected = lists.find((list) => list.id === live.setlistId);
              if (selected) setDraft(selected);
              else setLiveNotice('This setlist is no longer available.');
            }, 'Could not load the setlist.')}>Edit setlist</button>}
          <button className={styles.secondary} disabled={busy} onClick={exitLive}>Exit live view</button>
        </div>
      </header>
      {liveNotice && <p role="status">{liveNotice}</p>}
      {draft && status && <p role="status">{status}</p>}
      {draft?.id === live.setlistId && setlistEditor}
      {live.chart && !liveDraft && transposeControls}
      {live.host && live.handoffPending && <section aria-label="Backup host request">
        <p role="status">Your backup host is asking to take control.</p>
        <div className={styles.actions}>
          <button disabled={busy} onClick={() => {
            if (window.confirm('Hand over Live Sync controls to the backup host?')) {
              liveCommand({ action: 'approve-handoff' });
            }
          }}>Approve handoff</button>
          <button className={styles.secondary} disabled={busy}
            onClick={() => liveCommand({ action: 'decline-handoff' })}>Decline</button>
        </div>
      </section>}
      {!live.host && live.isBackupHost && live.handoffPending !== undefined && !live.canTakeOver && (
        <button disabled={busy || live.handoffPending}
          onClick={() => liveCommand({ action: 'request-handoff' })}>
          {live.handoffPending ? 'Waiting for host approval' : 'Request host control'}
        </button>
      )}
      {live.host && live.chart && live.sectionLine !== undefined && (jumpSections || liveLines.some((line) => /^\[[^\[\]]+\]$/.test(line.trim()))) && (
        <label>Jump to section <select disabled={busy} value={sectionId ?? sectionLine ?? ''} onChange={(event) => {
          if (live.chart && event.target.value) liveCommand({
            action: 'section', chartRevision: live.chart.revision,
            ...(jumpSections ? { sectionId: event.target.value } : { line: Number(event.target.value) }),
          });
        }}>
          <option value="" disabled>Choose a section</option>
          {jumpSections ? jumpSections.map((section, index) => (
            <option key={section.id} value={section.id}>{index + 1}. {section.name}</option>
          )) : liveLines.map((line, index) => /^\[[^\[\]]+\]$/.test(line.trim())
            && <option key={index} value={index + 1}>{line.trim().slice(1, -1)}</option>)}
        </select></label>
      )}
      {live.host && backupMembers && <form key={live.backupHostId ?? 'none'} className={styles.actions} onSubmit={(event) => {
        event.preventDefault();
        const selected = String(new FormData(event.currentTarget).get('backup') ?? '');
        liveCommand({ action: 'assign-backup', userId: selected || null });
      }}>
        <label>Backup host <select name="backup" disabled={busy} defaultValue={live.backupHostId ?? ''}>
          <option value="">No backup host</option>
          {backupMembers.map((member) => (
            <option key={member.user_id} value={member.user_id}>{member.display_name}
              {backupMembers.some((other) => other.user_id !== member.user_id
                && other.display_name.toLowerCase() === member.display_name.toLowerCase())
                ? ' · ' + member.user_id.slice(0, 8) : ''}
            </option>
          ))}
        </select></label>
        <button disabled={busy}>Save backup host</button>
      </form>}
      {live.host && addingChords && <section className={styles.chordPicker}>
        <label>Search by chart title or folder <input type="search" maxLength={200} value={chordQuery}
          onChange={(event) => {
            setChordResults(undefined);
            setChordQuery(event.target.value);
          }} /></label>
        {query && (chordResults?.query !== query ? <p role="status">Searching…</p>
          : chordResults.failed ? <p role="status">Could not search charts. Try another search.</p>
          : !chordResults.matches.length ? <p role="status">No matching charts.</p>
          : <ul className={styles.list}>{chordResults.matches.map((item) => <li key={item.id}>
            <span>{item.title} · {item.folder_name}</span>
            {live.queuedChartIds?.includes(item.id) ? <span>Added</span> : (
              <button disabled={busy || live.count >= 200 || !live.queuedChartIds}
                aria-label={'Add ' + item.title + ' to queue'}
              onClick={() => {
                setQueuedTitles((current) => ({ ...current, [item.id]: item.title }));
                liveCommand({ action: 'append-chart', chartId: item.id });
              }}>Add</button>
            )}
          </li>)}</ul>)}
      </section>}
      {live.host && showQueue && live.queuedChartIds && <section className={styles.chordPicker} aria-label="Live song order">
        <h3>Live queue</h3>
        <p>Switch songs before removing the chart currently playing.</p>
        <ol className={styles.requests}>{live.queuedChartIds.map((chartId, index, songs) => {
          const title = queuedTitles[chartId] ?? data?.charts.find((item) => item.id === chartId)?.title ?? 'Saved chart';
          return <li key={index}>
            <p>{index + 1}. {title}{index + 1 === live.index && ' · Now playing'}</p>
            <div className={styles.actions}>
              {([-1, 1] as const).map((offset) => <button key={offset} className={styles.secondary}
                disabled={busy || index + offset < 0 || index + offset >= songs.length}
                aria-label={(offset < 0 ? 'Move up ' : 'Move down ') + title}
                onClick={() => liveCommand({ action: 'reorder', source: index + 1, destination: index + offset + 1 })}>
                {offset < 0 ? 'Move up' : 'Move down'}
              </button>)}
              <button className={styles.secondary} disabled={busy || index + 1 === live.index}
                aria-label={'Remove ' + title + ' from the live queue'} onClick={() => {
                  if (window.confirm('Remove “' + title + '” from the live queue?')) {
                    liveCommand({ action: 'remove-chart', source: index + 1 });
                  }
                }}>Remove</button>
            </div>
          </li>;
        })}</ol>
      </section>}
      {liveDraft?.sessionId === live.id ? <div className={styles.presentationSheet}>
        <form ref={liveForm} className={styles.chartEditor} onSubmit={saveLiveChart}>
          <h3>Editing {liveDraft.chart.title}</h3>
          <label>Chart title<input name="title" required maxLength={200} readOnly={busy} defaultValue={pendingLive?.title ?? liveDraft.chart.title} /></label>
          <ChartFields text={pendingLive?.content.text ?? liveDraft.chart.content.text ?? ''}
            musicalKey={(pendingLive?.content ?? liveDraft.chart.content).key}
            sections={pendingLive?.content.sections ?? liveDraft.chart.content.sections} busy={busy} />
          <div className={styles.actions}>
            <button disabled={busy}>Share draft</button>
          </div>
        </form>
      </div> : <div key={live.index} className={styles.presentationSheet} tabIndex={0} aria-label="Chord chart">
        {liveContent && visualSections(liveContent.sections) ? (
          <VisualSheet key={sectionCueRevision} sections={liveContent.sections} activeLine={displayLine} activeId={sectionId} target={sectionTarget} steps={steps} />
        ) : liveContent?.text && <pre key={sectionCueRevision}>{displayLines.map((line, index) => (
          <span key={index} ref={index + 1 === displayLine ? (node) => { sectionTarget.current = node; } : undefined}
            className={displayLine != null && index + 1 >= displayLine
              && (nextSection === -1 || index < nextSection) ? styles.sectionHighlight : undefined}>
            {transposeLine(line, steps)}{index + 1 < displayLines.length ? '\n' : ''}
          </span>
        ))}</pre>}
        {!!liveContent?.sections.length && !visualSections(liveContent.sections) && <details>
          <summary>Structured chart sections</summary><pre>{JSON.stringify(liveContent.sections, null, 2)}</pre>
        </details>}
        {liveContent && !liveContent.text && !liveContent.sections.length && <p>This chart is empty.</p>}
      </div>}
    </dialog>}
  </section>;
}
