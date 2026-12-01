'use client';

import { capitalizeLyricHeadings, capitalizeName } from '../shared/display-name';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { LyricsPrint } from './lyrics-print';
import { downloadOfflineCharts } from './offline-chart';
import { LiveParticipantCounts } from '../live/live-participant-counts';
import styles from '../shared/studio.module.css';

type Folder = { id: string; name: string; parent_id: string | null };
type Summary = { id: string; title: string; folder_id: string | null; revision: number };
type Sheet = Summary & { lyrics: string; chart_id?: string | null };
type ChartMatch = { id: string; title: string; folder_name: string };
type TrashedSheet = Summary & { trashed_at: string };
type Directory = { canPurge?: boolean; editable: boolean; singer: boolean; folders: Folder[]; sheets: Summary[] };
type Setlist = { id: string; name: string; revision: number; songs: string[] };
type Rehearsal = { id: string; host: boolean; revision: number; list: Setlist; playableSongs?: string[]; index: number; song: Sheet };
type Api = <T>(path: string, input?: object, method?: 'POST' | 'PATCH' | 'DELETE') => Promise<T>;
type LyricCue = { cue: string | number; index: number; end: number };
type LiveLyrics = { id: string; name: string; index: number; count: number; chartId?: string; title?: string;
  lyrics: Pick<Sheet, 'id' | 'title' | 'lyrics'> | null;
  section?: LyricCue | null;
  sectionCueRevision?: number | null; revision?: number; chartRevision?: number;
  sections?: (LyricCue & { label: string })[] };

function ChartLinkPicker({ api, workspace, initialId, busy }: {
  api: Api; workspace: string; initialId?: string | null; busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<ChartMatch>();
  const [chartId, setChartId] = useState(initialId ?? '');
  const [result, setResult] = useState<{ query: string; charts: ChartMatch[]; failed?: boolean }>();
  const search = query.trim();

  useEffect(() => {
    if (!search) return;
    let active = true;
    const timer = window.setTimeout(() => {
      api<ChartMatch[]>('workspaces/' + workspace + '/charts/search?q=' + encodeURIComponent(search))
        .then((charts) => { if (active) setResult({ query: search, charts }); })
        .catch(() => { if (active) setResult({ query: search, charts: [], failed: true }); });
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [api, search, workspace]);

  const matches = search && result?.query === search ? result : undefined;
  return <fieldset disabled={busy}>
    <legend>Link to chord chart</legend>
    <input type="hidden" name="chartId" value={chartId} />
    {chartId && <p>{selected?.title ?? 'Current chord chart linked'}{' '}
      <button type="button" className={styles.secondary} onClick={() => {
        setChartId('');
        setSelected(undefined);
      }}>Remove link</button>
    </p>}
    <label>Search chord charts<input type="search" value={query} maxLength={200}
      onChange={(event) => setQuery(event.target.value)} /></label>
    {search && <div aria-live="polite">
      {!matches ? 'Searching…' : matches.failed ? 'Could not search chord charts.'
        : matches.charts.length === 0 ? 'No matching chord charts.' : null}
      {matches?.charts.map((chart) => <button type="button" key={chart.id} className={styles.secondary}
        onClick={() => { setChartId(chart.id); setSelected(chart); setQuery(''); }}>
        {chart.title} · {chart.folder_name}
      </button>)}
    </div>}
  </fieldset>;
}

export function LyricsLibrary({ id, name, api, close }: {
  id: string; name: string; api: Api; close: () => void;
}) {
  const endpoint = 'workspaces/' + id + '/lyrics';
  const [trash, setTrash] = useState<TrashedSheet[]>();
  const [directory, setDirectory] = useState<Directory>();
  const [folder, setFolder] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | 'new'>();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [setlists, setSetlists] = useState<Setlist[]>();
  const [favorites, setFavorites] = useState<string[]>();
  const [draft, setDraft] = useState<Setlist>();
  const [setlistSearch, setSetlistSearch] = useState('');
  const [sheetSearch, setSheetSearch] = useState('');
  const [addingLyrics, setAddingLyrics] = useState(false);
  const [rehearsalSearch, setRehearsalSearch] = useState('');
  const [rehearsal, setRehearsal] = useState<Rehearsal>();
  const [activeSetlistId, setActiveSetlistId] = useState<string>();
  const [printSheets, setPrintSheets] = useState<Sheet[]>([]);
  const closePrint = useCallback(() => setPrintSheets([]), []);
  const rehearsalDialog = useRef<HTMLDialogElement>(null);
  const liveDialog = useRef<HTMLDialogElement>(null);
  const [live, setLive] = useState<LiveLyrics>();
  const [liveNotice, setLiveNotice] = useState('');
  const liveId = live?.id;
  const livePath = 'workspaces/' + id + '/live/lyrics';
  const sectionTarget = useRef<HTMLElement>(null);
  const sectionIndex = live?.section?.index;
  const sectionEnd = live?.section?.end;
  const sectionCueRevision = live?.sectionCueRevision;
  const liveLines = live?.lyrics?.lyrics.split(/\r?\n/) ?? [];
  const [sendingCue, setSendingCue] = useState(false);
  const sectionCue = live?.section?.cue;
  const liveChartId = live?.chartId;
  const liveSongIndex = live?.index;
  const liveSheetId = live?.lyrics?.id;


  useEffect(() => {
    if (!liveId) return;
    liveDialog.current?.showModal();
    let active = true;
    let pending = false;
    async function refresh() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const { session } = await api<{ session: LiveLyrics | null }>(livePath);
        if (!active) return;
        if (!session || session.id !== liveId) {
          setLive(undefined);
          setMessage('The live session ended.');
        } else {
          setLive((current) => current?.id === session.id && (session.revision ?? 0) >= (current.revision ?? 0)
            ? session : current);
          setLiveNotice('');
        }
      } catch (error) {
        if (!active) return;
        if (typeof error === 'object' && error && 'status' in error && [401, 403, 404].includes(Number(error.status))) {
          setLive(undefined);
          setMessage('Live Sync access ended.');
        } else {
          setLiveNotice('Could not refresh lyrics. Reconnecting…');
        }
      } finally {
        pending = false;
      }
    }
    const timer = window.setInterval(refresh, 500);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [api, liveId, livePath]);

  useEffect(() => {
    if (sectionIndex !== undefined) sectionTarget.current?.scrollIntoView({ block: 'start' });
  }, [liveId, liveChartId, liveSongIndex, liveSheetId, sectionCue, sectionIndex, sectionCueRevision]);
  const setlistPath = 'workspaces/' + id + '/lyric-setlists';
  const favoritesPath = 'workspaces/' + id + '/lyric-favorites';
  const rehearsalPath = 'workspaces/' + id + '/lyric-rehearsal';
  const rehearsalId = rehearsal?.id;
  const playableSongs = rehearsal?.playableSongs ?? rehearsal?.list.songs ?? [];
  const canCheckRehearsal = Boolean(directory?.singer && setlists);
  const canFavorite = directory?.singer;

  useEffect(() => {
    if (!canFavorite) return;
    let active = true;
    api<string[]>(favoritesPath).then((result) => {
      if (active) setFavorites(result);
    }).catch(() => {
      if (active) setMessage('Could not load lyric favorites.');
    });
    return () => { active = false; };
  }, [api, canFavorite, favoritesPath]);

  useEffect(() => {
    if (rehearsal && !rehearsalDialog.current?.open) rehearsalDialog.current?.showModal();
  }, [rehearsal]);

  useEffect(() => {
    if (!canCheckRehearsal && !rehearsalId) return;
    let active = true;
    let pending = false;
    async function check() {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      try {
        const { session } = await api<{ session: Rehearsal | null }>(rehearsalPath);
        if (!active) return;
        setActiveSetlistId(session?.list.id);
        if (rehearsalId && session?.id !== rehearsalId) {
          setRehearsal((current) => current?.id === rehearsalId ? undefined : current);
          setMessage('The rehearsal ended.');
        } else if (session) {
          setRehearsal((current) => current?.id === session.id && current.revision <= session.revision
            && current.list.revision <= session.list.revision ? session : current);
        }
      } catch (error) {
        if (active && typeof error === 'object' && error && 'status' in error && [401, 403].includes(Number(error.status))) {
          setActiveSetlistId(undefined);
          setRehearsal(undefined);
          setMessage('Rehearsal access ended.');
        }
      } finally { pending = false; }
    }
    void check();
    const timer = window.setInterval(check, rehearsalId ? 1000 : 3000);
    document.addEventListener('visibilitychange', check);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [api, canCheckRehearsal, rehearsalId, rehearsalPath]);

  useEffect(() => {
    let active = true;
    api<Directory>(endpoint).then((result) => {
      if (active) setDirectory(result);
    }).catch(() => {
      if (active) setMessage('Could not load lyrics. Check that the lyrics library migration is applied.');
    });
    return () => { active = false; };
  }, [api, endpoint]);

  async function run(operation: () => Promise<void>, failure: string) {
    setBusy(true);
    setMessage('');
    try {
      await operation();
    } catch (error) {
      setMessage(typeof error === 'object' && error && 'status' in error && error.status === 409
        ? 'This item changed elsewhere. Reload the latest version before retrying.' : failure);
    } finally {
      setBusy(false);
    }
  }

  async function jumpToLiveSection(section: LyricCue) {
    if (!directory?.editable || !live?.revision || !live.chartRevision || sendingCue) return;
    setSendingCue(true);
    try {
      const { cue } = section;
      const { session } = await api<{ session: { revision: number; sectionCueRevision: number } }>(
        livePath.slice(0, -'/lyrics'.length), {
        action: 'section', sessionId: live.id, revision: live.revision, chartRevision: live.chartRevision,
        ...(typeof cue === 'number' ? { line: cue } : { sectionId: cue }),
      });
      setLive((current) => current?.id === live.id && current.lyrics?.id === live.lyrics?.id
        && (current.revision ?? 0) < session.revision ? { ...current, section,
          revision: session.revision, sectionCueRevision: session.sectionCueRevision } : current);
      setLiveNotice('');
    } catch {
      setLiveNotice('Could not jump to that section. Wait for Live Sync to refresh and try again.');
    } finally {
      setSendingCue(false);
    }
  }

  function navigate(next: string | null) {
    setFolder(next);
    setSheet(undefined);
    setMessage('');
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sheet || !directory?.editable || busy) return;
    const fields = new FormData(event.currentTarget);
    const title = String(fields.get('title')).trim();
    const lyrics = String(fields.get('lyrics'));
    const chartId = String(fields.get('chartId') ?? '') || null;
    const previousChartId = sheet === 'new' ? null : sheet.chart_id ?? null;
    const link = chartId === previousChartId ? {} : { chartId };
    if (!title) { setMessage('Enter a title.'); return; }
    void run(async () => {
      const saved = await api<Sheet>(endpoint, sheet === 'new'
        ? { action: 'create-sheet', folderId: folder, title, lyrics, ...link }
        : { action: 'update-sheet', id: sheet.id, revision: sheet.revision, title, lyrics, ...link });
      setDirectory((current) => current && {
        ...current, sheets: [...current.sheets.filter((item) => item.id !== saved.id), saved],
      });
      setSheet(saved);
      setEditing(false);
      setMessage('Lyrics saved.');
    }, 'Could not save the lyrics. Check that the selected chart is available and has no other linked lyric sheet.');
  }

  function saveSetlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !directory?.editable || busy || !draft.name.trim() || !draft.songs.length) return;
    void run(async () => {
      const { id, name, songs, revision } = draft;
      const saved = id ? await api<Setlist>(setlistPath + '/' + id, { name, songs, revision }, 'PATCH')
        : await api<Setlist>(setlistPath, { name, songs });
      setSetlists((current) => [...(current ?? []).filter((item) => item.id !== saved.id), saved]);
      setDraft(undefined);
      setMessage('Setlist saved.');
    }, 'Could not save the setlist.');
  }

  function enterRehearsal(list: Setlist) {
    if (busy) return;
    void run(async () => {
      const { session } = await api<{ session: Rehearsal | null }>(rehearsalPath,
        activeSetlistId === list.id ? undefined : { action: 'start', setlistId: list.id });
      if (session) {
        setActiveSetlistId(session.list.id);
        setRehearsal(session);
      } else setMessage('No rehearsal is running.');
    }, 'Could not open rehearsal. If one is already running, use Join rehearsal.');
  }

  function changeRehearsal(action: 'end' | 'move', index?: number) {
    if (!rehearsal?.host || busy) return;
    const { id, revision } = rehearsal;
    void run(async () => {
      const input = action === 'end' ? { action, sessionId: id, revision }
        : { action, sessionId: id, revision, sheetId: playableSongs[index!] };
      const { session } = await api<{ session: Rehearsal | null }>(rehearsalPath, input);
      setActiveSetlistId(session?.list.id);
      setRehearsal((current) => current?.id === id && (!session || current.revision <= session.revision)
        ? session ?? undefined : current);
    }, 'Could not update rehearsal. Try again after it syncs.');
  }

  function addRehearsalSong(sheetId: string) {
    if (!directory?.editable || !rehearsal?.host || busy || !sheetId) return;
    const { list } = rehearsal;
    if (list.songs.length >= 200 || list.songs.includes(sheetId)) return;
    void run(async () => {
      const saved = await api<Setlist>(setlistPath + '/' + list.id, {
        name: list.name, songs: [...list.songs, sheetId], revision: list.revision,
      }, 'PATCH');
      setSetlists((current) => current?.map((item) => item.id === saved.id ? saved : item));
      setRehearsal((current) => current?.list.id === saved.id && current.list.revision < saved.revision
        ? { ...current, list: saved, playableSongs: [...(current.playableSongs ?? list.songs), sheetId] } : current);
      setMessage('Song added to the setlist.');
    }, 'Could not add the song.');
  }

  function exportSetlist(list: Setlist, format: 'offline' | 'print') {
    void run(async () => {
      const songs: Sheet[] = [];
      for (let index = 0; index < list.songs.length; index += 6) {
        const batch = await Promise.all(list.songs.slice(index, index + 6)
          .map((id) => api<Sheet | null>(endpoint + '/' + id)));
        songs.push(...batch.filter((song): song is Sheet => song !== null));
      }
      if (!songs.length) { setMessage('No available lyric sheets in this setlist.'); return; }
      if (format === 'offline') {
        downloadOfflineCharts(list.name, songs.map((song) => ({ title: song.title, text: song.lyrics })));
        return;
      }
      setPrintSheets(songs);
    }, 'Could not prepare the lyrics. Try again.');
  }

  const currentFolder = directory?.folders.find((item) => item.id === folder);
  const folders = directory?.folders.filter((item) => item.parent_id === folder) ?? [];
  const sheets = directory?.sheets.filter((item) => item.folder_id === folder) ?? [];
  const empty = !folders.length && !sheets.length;
  const visibleSetlists = setlists?.filter((list) => list.name.toLowerCase().includes(setlistSearch.trim().toLowerCase()));
  const availableSheets = directory?.sheets.filter((item) => {
    const folderName = directory.folders.find((folder) => folder.id === item.folder_id)?.name ?? 'Library root';
    return !draft?.songs.includes(item.id)
      && (item.title + ' ' + folderName).toLowerCase().includes(sheetSearch.trim().toLowerCase());
  }) ?? [];
  const setlistEditor = directory && draft && <form className={styles.chartEditor} onSubmit={saveSetlist}>
    <label>Setlist name<input required maxLength={120} value={draft.name} disabled={busy}
      onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
    <label>Search lyric sheets by title or folder<input type="search" value={sheetSearch}
      onChange={(event) => setSheetSearch(event.target.value)} /></label>
    <label>Add a lyric sheet<select value="" disabled={busy || draft.songs.length >= 200} onChange={(event) => {
      const sheetId = event.target.value;
      if (sheetId) setDraft((current) => current && !current.songs.includes(sheetId)
        ? { ...current, songs: [...current.songs, sheetId] } : current);
    }}>
      <option value="">Choose a sheet</option>
      {availableSheets.map((item) => (
        <option key={item.id} value={item.id}>{capitalizeName(item.title)} · {directory.folders.find((folder) => folder.id === item.folder_id)?.name ?? 'Library root'}</option>
      ))}
    </select></label>
    {!availableSheets.length && <p>No available lyric sheets match your search.</p>}
    <ol>{draft.songs.map((song, index) => <li key={song}>
      <p>{directory.sheets.find((item) => item.id === song)?.title ?? 'Saved lyric sheet'}</p>
      <div className={styles.actions}>
        {([-1, 1] as const).map((offset) => <button type="button" className={styles.secondary} key={offset}
          disabled={busy || index + offset < 0 || index + offset >= draft.songs.length} onClick={() => {
            const songs = [...draft.songs];
            songs.splice(index, 1);
            songs.splice(index + offset, 0, song);
            setDraft({ ...draft, songs });
          }}>{offset < 0 ? 'Move up' : 'Move down'}</button>)}
        <button type="button" className={styles.secondary} disabled={busy}
          onClick={() => setDraft({ ...draft, songs: draft.songs.filter((id) => id !== song) })}>Remove</button>
      </div>
    </li>)}</ol>
    <div className={styles.actions}>
      <button disabled={busy || !draft.name.trim() || !draft.songs.length}>Save setlist</button>
      <button type="button" className={styles.secondary} disabled={busy} onClick={() => setDraft(undefined)}>Cancel</button>
    </div>
  </form>;

  return <section className={styles.card + ' ' + styles.library} aria-label={name + ' lyrics library'}>
    {printSheets.length > 0 && <LyricsPrint songs={printSheets} close={closePrint} orientation="portrait" />}
    <button className={styles.secondary} disabled={busy || editing} onClick={close}>Close lyrics library</button>
    <h2>{name} Lyrics</h2>
    {directory?.singer && <button className={styles.secondary} disabled={busy || editing || Boolean(rehearsal)}
      onClick={() => void run(async () => {
        const { session } = await api<{ session: LiveLyrics | null }>(livePath);
        setLiveNotice('');
        if (session) setLive(session);
        else setMessage('No live session is running.');
      }, 'Could not join the live session.')}>Join live session</button>}
    {message && <p role="status">{message}</p>}
    {!directory && !message && <p role="status">Loading lyrics…</p>}
    {directory && <>
      <button className={styles.secondary} disabled={busy || editing} onClick={() => {
        if (trash) { setTrash(undefined); return; }
        void run(async () => {
          const [latest, items] = await Promise.all([
            api<Directory>(endpoint), api<TrashedSheet[]>(endpoint + '/trash'),
          ]);
          setDirectory(latest);
          setTrash(items);
        }, 'Could not load Lyrics Trash. Check that the lyric sheet Trash migration is applied.');
      }}>{trash ? 'Close Trash' : 'Open Trash'}</button>
      {trash && <section className={styles.chartEditor} aria-label="Lyrics Trash">
        <h3>Lyrics Trash</h3>
        {!trash.length && <p>Trash is empty.</p>}
        {trash.length > 0 && <ul className={styles.requests}>{trash.map((item) => <li key={item.id}>
          <p>{capitalizeName(item.title)}</p>
          <p>Moved to Trash {new Date(item.trashed_at).toLocaleString()}</p>
          <div className={styles.actions}>
            {directory.editable && <button disabled={busy} onClick={() => void run(async () => {
              const restored = await api<Sheet>(endpoint, { action: 'restore-sheet', id: item.id, revision: item.revision });
              setDirectory((current) => current && { ...current, sheets: [...current.sheets.filter((entry) =>
                entry.id !== restored.id), restored].sort((a, b) => a.title.localeCompare(b.title)) });
              setTrash((current) => current?.filter((entry) => entry.id !== item.id));
              setMessage('Lyric sheet restored.');
            }, 'Could not restore the lyric sheet. Reopen Trash and try again.')}>Restore</button>}
            {directory.canPurge && <button className={styles.secondary} disabled={busy} onClick={() => {
              if (!window.confirm('Permanently delete "' + item.title + '"? This also removes it from lyric setlists.')) return;
              void run(async () => {
                await api(endpoint, { action: 'purge-sheet', id: item.id, revision: item.revision });
                setTrash((current) => current?.filter((entry) => entry.id !== item.id));
                if (directory.singer && setlists) setSetlists(await api<Setlist[]>(setlistPath));
                setMessage('Lyric sheet permanently deleted.');
              }, 'Could not permanently delete the lyric sheet. If it is playing, advance the rehearsal first.');
            }}>Delete permanently</button>}
          </div>
        </li>)}</ul>}
      </section>}
      {directory.singer && !editing && favorites && <section className={styles.chartEditor}>
        <h3>Favorites</h3>
        {favorites.length === 0 && <p>Star a lyric sheet to find it here.</p>}
        {directory.sheets.filter((item) => favorites.includes(item.id)).map((item) =>
          <button key={item.id} className={styles.secondary} disabled={busy} onClick={() => void run(async () => {
            setSheet(await api<Sheet>(endpoint + '/' + item.id));
            setFolder(item.folder_id);
          }, 'Could not open the lyric sheet.')}>{capitalizeName(item.title)}</button>
        )}
      </section>}
      {directory.singer && !editing && <section className={styles.chartEditor}>
        <h3>Lyrics setlists</h3>
        <button className={styles.secondary} disabled={busy} onClick={() => void run(async () => {
          setSetlists(await api<Setlist[]>(setlistPath));
        }, 'Could not load lyrics setlists. Check that the setlist migration is applied.')}>
          {setlists ? 'Refresh setlists' : 'Load setlists'}
        </button>
        {setlists && <>
          <label>Search setlists<input type="search" value={setlistSearch}
            onChange={(event) => setSetlistSearch(event.target.value)} /></label>
          {!setlists.length && <p>No lyrics setlists yet.</p>}
          {!!setlists.length && !visibleSetlists?.length && <p>No matching setlists.</p>}
          <ul className={styles.requests}>{visibleSetlists?.map((list) => <li key={list.id}>
            <h4>{capitalizeName(list.name)}</h4>
            <ol>{list.songs.map((id) => <li key={id}>{directory.sheets.find((item) => item.id === id)?.title ?? 'Saved lyric sheet'}</li>)}</ol>
            <div className={styles.actions}>
              <button disabled={busy || !list.songs.length} onClick={() => enterRehearsal(list)}>
                {activeSetlistId === list.id ? 'Join rehearsal' : 'Start rehearsal'}
              </button>
              <button className={styles.secondary} disabled={busy} onClick={() => exportSetlist(list, 'offline')}>Download for offline</button>
              <button className={styles.secondary} disabled={busy} onClick={() => exportSetlist(list, 'print')}>Print / Save as PDF</button>
              {directory.editable && <button className={styles.secondary} disabled={busy}
                onClick={() => { setSheetSearch(''); setDraft(list); }}>Edit setlist</button>}
              {directory.editable && <button className={styles.secondary} disabled={busy} onClick={() => {
                if (!window.confirm('Delete this lyrics setlist?')) return;
                void run(async () => {
                  await api(setlistPath + '/' + list.id + '?revision=' + list.revision, undefined, 'DELETE');
                  setSetlists((current) => current?.filter((item) => item.id !== list.id));
                  setDraft((current) => current?.id === list.id ? undefined : current);
                }, 'Could not delete the setlist.');
              }}>Delete setlist</button>}
            </div>
          </li>)}</ul>
          {directory.editable && <button disabled={busy} onClick={() => {
            setSheetSearch('');
            setDraft({ id: '', name: '', revision: 1, songs: [] });
          }}>
            New lyrics setlist
          </button>}
        </>}
        {!rehearsal && setlistEditor}
      </section>}
      {currentFolder && <div className={styles.actions}>
        <button className={styles.secondary} disabled={busy || editing}
          onClick={() => navigate(currentFolder.parent_id)}>Parent folder</button>
        <strong>{capitalizeName(currentFolder.name)}</strong>
        {directory.editable && empty && <button className={styles.secondary} disabled={busy || editing} onClick={() => {
          if (!window.confirm('Delete this empty folder?')) return;
          void run(async () => {
            await api(endpoint, { action: 'delete-folder', id: currentFolder.id });
            setDirectory((current) => current && {
              ...current, folders: current.folders.filter((item) => item.id !== currentFolder.id),
            });
            navigate(currentFolder.parent_id);
          }, 'Could not delete the folder. Check that it is empty.');
        }}>Delete empty folder</button>}
      </div>}
      {empty ? <p>This folder is empty.</p> : <ul className={styles.list}>
        {folders.map((item) => <li key={item.id}>
          <button className={styles.secondary} disabled={busy || editing} onClick={() => navigate(item.id)}>{capitalizeName(item.name)}</button>
          <span>Folder</span>
        </li>)}
        {sheets.map((item) => <li key={item.id}>
          <button className={styles.secondary} disabled={busy || editing} onClick={() => void run(async () => {
            setSheet(await api<Sheet>(endpoint + '/' + item.id));
          }, 'Could not open the lyric sheet.')}>{capitalizeName(item.title)}</button>
          <span>Lyrics</span>
        </li>)}
      </ul>}
      {directory.editable && !editing && <div className={styles.libraryControls}>
        <form onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          const name = String(new FormData(form).get('name')).trim();
          if (!name || busy) return;
          void run(async () => {
            const created = await api<Folder>(endpoint, { action: 'create-folder', folderId: folder, name });
            setDirectory((current) => current && { ...current, folders: [...current.folders, created] });
            form.reset();
          }, 'Could not create the folder.');
        }}>
          <label>Folder name<input name="name" required maxLength={120} /></label>
          <button disabled={busy}>Create folder</button>
        </form>
        <button className={styles.secondary} disabled={busy} onClick={() => {
          setSheet('new');
          setEditing(true);
        }}>New lyric sheet</button>
      </div>}
      {editing && sheet && <form className={styles.chartEditor} onSubmit={save}>
        <h3>{sheet === 'new' ? 'New lyric sheet' : 'Edit lyrics'}</h3>
        <label>Title<input name="title" required maxLength={200} readOnly={busy}
          defaultValue={sheet === 'new' ? '' : sheet.title} /></label>
        <label>Lyrics<textarea name="lyrics" rows={14} maxLength={60000} readOnly={busy}
          defaultValue={sheet === 'new' ? '' : sheet.lyrics} /></label>
        <ChartLinkPicker api={api} workspace={id} busy={busy}
          initialId={sheet === 'new' ? null : sheet.chart_id} />
        <div className={styles.actions}>
          <button disabled={busy}>Save lyrics</button>
          <button type="button" className={styles.secondary} disabled={busy} onClick={() => {
            if (sheet === 'new') setSheet(undefined);
            setEditing(false);
            setMessage('');
          }}>Cancel</button>
        </div>
      </form>}
      {!editing && sheet && sheet !== 'new' && <article className={styles.chartEditor}>
        <h3>{capitalizeName(sheet.title)}</h3>
        <div className={styles.actions}>
          {directory.editable && <>
            <button disabled={busy} onClick={() => setEditing(true)}>Edit lyrics</button>
            <button className={styles.secondary} disabled={busy} onClick={() => {
              if (!window.confirm('Move this lyric sheet to Trash? You can restore it later.')) return;
              void run(async () => {
                await api(endpoint, { action: 'trash-sheet', id: sheet.id, revision: sheet.revision });
                setDirectory((current) => current && {
                  ...current, sheets: current.sheets.filter((item) => item.id !== sheet.id),
                });
                setSheet(undefined);
                if (trash) setTrash(await api<TrashedSheet[]>(endpoint + '/trash'));
                setMessage('Lyric sheet moved to Trash.');
              }, 'Could not move the lyric sheet to Trash. Reload it and try again.');
            }}>Move to Trash</button>
          </>}
          {directory.singer && favorites && <button className={styles.secondary} disabled={busy}
            aria-pressed={favorites.includes(sheet.id)} onClick={() => void run(async () => {
              const starred = favorites.includes(sheet.id);
              await api(favoritesPath + '/' + sheet.id, {}, starred ? 'DELETE' : 'POST');
              setFavorites(starred ? favorites.filter((item) => item !== sheet.id) : [...favorites, sheet.id]);
            }, 'Could not update lyric favorites.')}>
            {favorites.includes(sheet.id) ? '★ Starred' : '☆ Star lyric sheet'}
          </button>}
          {directory.singer && <button className={styles.secondary} disabled={busy}
            onClick={() => setPrintSheets([sheet])}>Print this sheet / Save as PDF</button>}
          <button className={styles.secondary} disabled={busy} onClick={() => setSheet(undefined)}>Close sheet</button>
        </div>
        <pre>{capitalizeLyricHeadings(sheet.lyrics || 'This sheet is empty.')}</pre>
      </article>}
    </>}
    {live && <dialog ref={liveDialog} className={`${styles.presentation} ${styles.livePresentation} ${styles.liveLyricsPresentation}`} aria-labelledby="live-lyrics-title"
      onCancel={(event) => { event.preventDefault(); setLive(undefined); }}>
      <header>
        <div>
          <p>{capitalizeName(live.name)} · Song {live.index} of {live.count} · Following host</p>
          <h2 id="live-lyrics-title">{live.lyrics?.title ?? live.title ?? 'Live Sync'}</h2>
          <LiveParticipantCounts key={live.id} path={'workspaces/' + id + '/live'} session={live.id} api={api} />
        </div>
        <div className={styles.actions}>
          <button className={styles.secondary} onClick={() => setLive(undefined)}>Exit live view</button>
        </div>
      </header>
      {directory?.editable && !!live.sections?.length && <label>Jump to section
        <select value="" disabled={sendingCue} onChange={(event) => {
          const option = live.sections?.[Number(event.target.value)];
          if (event.target.value && option) void jumpToLiveSection(option);
        }}>
          <option value="">Choose a section</option>
          {live.sections.map(({ cue, label }, index) => <option key={cue} value={index}>{capitalizeName(label)}</option>)}
        </select>
      </label>}
      {liveNotice && <p role="status">{liveNotice}</p>}
      <div key={live.index} className={styles.presentationSheet} tabIndex={0} aria-label="Live lyrics">
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
          {sectionIndex !== undefined && sectionEnd !== undefined ? <>
            {sectionIndex > 0 && <span className={styles.liveLyricBlock}>{liveLines.slice(0, sectionIndex).join('\n')}</span>}
            <mark key={sectionCueRevision ?? sectionCue} ref={sectionTarget} className={styles.liveLyricCue + ' ' + styles.sectionHighlight}>
              {liveLines.slice(sectionIndex, sectionEnd).join('\n')}
            </mark>
            {sectionEnd < liveLines.length && <span className={styles.liveLyricBlock}>{liveLines.slice(sectionEnd).join('\n')}</span>}
          </> : live.lyrics ? live.lyrics.lyrics || 'This sheet is empty.' : 'No lyrics linked for this song.'}
        </pre>
      </div>
    </dialog>}
    {rehearsal && <dialog ref={rehearsalDialog} className={styles.presentation} aria-labelledby="lyrics-rehearsal-title"
      onCancel={(event) => { event.preventDefault(); if (!busy) setRehearsal(undefined); }}>
      <header>
        <div>
          <p>{capitalizeName(rehearsal.list.name)} · Song {rehearsal.index + 1} of {playableSongs.length} · {rehearsal.host ? 'Hosting' : 'Following host'}</p>
          <h2 id="lyrics-rehearsal-title">{capitalizeName(rehearsal.song.title)}</h2>
        </div>
        <div className={styles.actions}>
          {rehearsal.host && <>
            {directory?.editable && <button type="button" className={styles.secondary}
              disabled={busy || rehearsal.list.songs.length >= 200}
              aria-expanded={addingLyrics} onClick={() => {
                setAddingLyrics(!addingLyrics);
                setRehearsalSearch('');
                setDraft(undefined);
              }}>Add lyrics</button>}
            {directory?.editable && <button className={styles.secondary} disabled={busy} onClick={() => {
              setAddingLyrics(false);
              setSheetSearch('');
              setDraft(rehearsal.list);
            }}>Edit setlist</button>}
            <button disabled={busy || rehearsal.index === 0}
              onClick={() => changeRehearsal('move', rehearsal.index - 1)}>Previous song</button>
            <button disabled={busy || rehearsal.index === playableSongs.length - 1}
              onClick={() => changeRehearsal('move', rehearsal.index + 1)}>Next song</button>
            <button disabled={busy} onClick={() => changeRehearsal('end')}>End rehearsal</button>
          </>}
          <button className={styles.secondary} disabled={busy} onClick={() => setRehearsal(undefined)}>Exit rehearsal view</button>
        </div>
      </header>
      {message && <p role="status">{message}</p>}
      {rehearsal.host && directory?.editable && draft?.id === rehearsal.list.id && setlistEditor}
      {rehearsal.host && directory?.editable && addingLyrics && <div>
        <label>Search lyric sheets<input type="search" value={rehearsalSearch}
          onChange={(event) => setRehearsalSearch(event.target.value)} /></label>
        <label>Add song to setlist
        <select value="" disabled={busy || rehearsal.list.songs.length >= 200}
          onChange={(event) => addRehearsalSong(event.target.value)}>
          <option value="">Choose a lyric sheet</option>
          {directory.sheets.filter((item) => !rehearsal.list.songs.includes(item.id)).map((item) => {
            const folderName = directory.folders.find((folder) => folder.id === item.folder_id)?.name ?? 'Library root';
            const label = item.title + ' · ' + folderName;
            return label.toLowerCase().includes(rehearsalSearch.trim().toLowerCase())
              ? <option key={item.id} value={item.id}>{capitalizeName(label)}</option> : null;
          })}
        </select>
        </label>
      </div>}
      <div className={styles.presentationSheet} key={rehearsal.index} tabIndex={0}>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{capitalizeLyricHeadings(rehearsal.song.lyrics || 'This sheet is empty.')}</pre>
      </div>
    </dialog>}
  </section>;
}
