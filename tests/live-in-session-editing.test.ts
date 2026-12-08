import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

const hostUser = { id: 'usr-editor-host', email: 'host@live-edit.test' };
const bandEditor = { id: 'usr-editor-member', email: 'editor@live-edit.test' };
const singerMember = { id: 'usr-singer-member', email: 'singer@live-edit.test' };
const guestViewer = { id: 'usr-guest-viewer', email: 'guest@live-edit.test' };
let currentUser = hostUser;

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
}));

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser }, error: null }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    rpc: async () => ({ data: null, error: { code: 'PGRST202' } }),
  }),
}));

import { GET, POST } from '../src/app/api/[...path]/route';
import {
  resetLiveStoreForTests,
  upsertLiveSession,
  getLiveSession,
  generateUniqueJoinCode,
} from '../src/server/live-store';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
  upsertWorkspaceChart,
  loadWorkspaceData,
} from '../src/server/workspace-store';
import {
  saveLiveRecoveryDraft,
  loadLiveRecoveryDraft,
  clearLiveRecoveryDraft,
  findRecoverableLiveDrafts,
} from '../src/features/live/live-draft-recovery';
import { joinLiveSessionByCode } from '../src/server/live-guest';

describe('Phase 2: Live Sync In-Session Editing & Draft Recovery', () => {
  const wsId = 'ws-live-edit-test';
  let memoryStorage: Record<string, string> = {};
  const origin = 'http://localhost:3000';
  let prevOrigin: string | undefined;

  function makePost(pathStr: string, body?: any) {
    return new Request(`${origin}/api/${pathStr}`, {
      method: 'POST',
      headers: {
        origin,
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  function makeGet(pathStr: string) {
    return new Request(`${origin}/api/${pathStr}`, {
      method: 'GET',
      headers: { origin },
    });
  }

  async function parseData(res: Response): Promise<any> {
    const json = await res.json();
    return json?.data !== undefined ? json.data : json;
  }

  beforeEach(() => {
    prevOrigin = process.env.APP_ORIGIN;
    process.env.APP_ORIGIN = origin;
    resetLiveStoreForTests();
    resetWorkspaceStoreForTests();
    memoryStorage = {};

    const localStorageMock = {
      getItem: (key: string) => memoryStorage[key] || null,
      setItem: (key: string, val: string) => { memoryStorage[key] = String(val); },
      removeItem: (key: string) => { delete memoryStorage[key]; },
      clear: () => { memoryStorage = {}; },
    };
    vi.stubGlobal('localStorage', localStorageMock);
    vi.stubGlobal('window', { localStorage: localStorageMock });

    // Set up band workspace and members
    saveServerWorkspace({
      id: wsId,
      name: 'Holy Cross Band',
      kind: 'band',
      owner_id: hostUser.id,
      musical_role: 'instrument',
      createdAt: new Date().toISOString(),
    });

    // Host (owner)
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: hostUser.id,
      email: hostUser.email,
      role: 'owner',
      musicalRole: 'instrument',
      displayName: 'Host User',
      instrument: null,
      createdAt: new Date().toISOString(),
      chordsAdmin: true,
      lyricsAdmin: true,
    });

    // Editor (instrumentalist with chords write and lyrics read)
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: bandEditor.id,
      email: bandEditor.email,
      role: 'editor',
      musicalRole: 'instrument',
      displayName: 'Band Editor',
      instrument: null,
      createdAt: new Date().toISOString(),
      chordsAccess: true,
      lyricsAccess: true,
    });

    // Singer (singer with lyrics write and chords read)
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: singerMember.id,
      email: singerMember.email,
      role: 'editor',
      musicalRole: 'singer',
      displayName: 'Singer Member',
      instrument: null,
      createdAt: new Date().toISOString(),
      chordsAccess: false,
      lyricsAccess: true,
    });

    // Initial songs in library
    upsertWorkspaceChart(wsId, {
      id: 'chart-song-1',
      title: 'Malagha Vrindham',
      folder_id: null,
      key: 'C',
      bpm: '120',
      revision: 1,
      mode: 'chords',
      content: {
        schemaVersion: 1,
        sections: [
          {
            id: 'sec-intro',
            name: 'Intro',
            lines: [
              {
                id: 'line-1',
                bars: [
                  { id: 'b1', chord: 'C' },
                  { id: 'b2', chord: 'G' },
                  { id: 'b3', chord: 'Am' },
                  { id: 'b4', chord: 'F' },
                ],
              },
            ],
          },
          {
            id: 'sec-chorus',
            name: 'Chorus',
            lines: [
              {
                id: 'line-2',
                bars: [
                  { id: 'b5', chord: 'C' },
                  { id: 'b6', chord: 'G' },
                  { id: 'b7', chord: 'F' },
                  { id: 'b8', chord: 'C' },
                ],
              },
            ],
          },
        ],
      },
    });

    upsertWorkspaceChart(wsId, {
      id: 'chart-song-2',
      title: 'Way Maker',
      folder_id: null,
      key: 'G',
      bpm: '68',
      revision: 1,
      mode: 'chords',
      lyrics: 'You are here, moving in our midst...',
      content: {
        schemaVersion: 1,
        sections: [
          {
            id: 'sec-wm-verse',
            name: 'Verse 1',
            lines: [
              {
                id: 'line-wm-1',
                bars: [
                  { id: 'wm1', chord: 'G' },
                  { id: 'wm2', chord: 'D' },
                  { id: 'wm3', chord: 'Em' },
                  { id: 'wm4', chord: 'C' },
                ],
              },
            ],
          },
        ],
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  it('allows authorized editor to insert an 8-bar line with repeats, publish it atomically, and follower receives it while staying on current song', async () => {
    // 1. Host starts live performance with Song 1 and Song 2
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      setlistName: 'Sunday Morning',
      songs: ['chart-song-1', 'chart-song-2'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(startRes.status).toBe(200);
    const { session } = await parseData(startRes);
    expect(session.index).toBe(1);
    expect(session.chart.title).toBe('Malagha Vrindham');

    // 2. Band editor drafts an 8-bar line with repeats for Song 1
    currentUser = bandEditor;
    const updated8BarSections = [
      {
        id: 'sec-intro',
        name: 'Intro',
        lines: [
          {
            id: 'line-1',
            bars: [
              { id: 'b1', chord: 'C' },
              { id: 'b2', chord: 'G' },
              { id: 'b3', chord: 'Am' },
              { id: 'b4', chord: 'F' },
            ],
          },
          // Newly inserted 8-bar line with repeat settings
          {
            id: 'line-8bar',
            repeatCount: 2,
            repeatStyle: 'both',
            bars: [
              { id: 'b8-1', chord: 'Dm' },
              { id: 'b8-2', chord: 'G' },
              { id: 'b8-3', chord: 'C' },
              { id: 'b8-4', chord: 'Am' },
              { id: 'b8-5', chord: 'F' },
              { id: 'b8-6', chord: 'G' },
              { id: 'b8-7', chord: 'C' },
              { id: 'b8-8', chord: 'C7' },
            ],
          },
        ],
      },
      {
        id: 'sec-chorus',
        name: 'Chorus',
        lines: [
          {
            id: 'line-2',
            bars: [
              { id: 'b5', chord: 'C' },
              { id: 'b6', chord: 'G' },
              { id: 'b7', chord: 'F' },
              { id: 'b8', chord: 'C' },
            ],
          },
        ],
      },
    ];

    // 3. Editor selects "Apply to Live Sync" (publishes draft atomically)
    const pubReq = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham (Live Extended)',
      content: {
        schemaVersion: 1,
        sections: updated8BarSections,
      },
      key: 'C',
      bpm: '120',
      chartRevision: 1,
    });
    const pubRes = await POST(pubReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(pubRes.status).toBe(200);

    // 4. Follower with chords access syncs next live state -> receives updated chart with 8-bar line + repeats
    currentUser = bandEditor;
    const syncReq = makeGet(`workspaces/${wsId}/live`);
    const syncRes = await GET(syncReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(syncRes.status).toBe(200);
    const followerData = await parseData(syncRes);

    expect(followerData.session.index).toBe(1); // Host still on current song!
    expect(followerData.session.chart.title).toBe('Malagha Vrindham (Live Extended)');
    expect(followerData.session.chart.content.sections[0].lines).toHaveLength(2);
    expect(followerData.session.chart.content.sections[0].lines[1].bars).toHaveLength(8);
    expect(followerData.session.chart.content.sections[0].lines[1].repeatCount).toBe(2);

    // 5. Verify library copy remains untouched
    const wsData = loadWorkspaceData(wsId);
    const libChart = wsData.charts.find((c) => c.id === 'chart-song-1');
    expect(libChart?.title).toBe('Malagha Vrindham');
    expect(libChart?.content.sections[0].lines).toHaveLength(1);
  });

  it('publishes linked lyric updates scoped to session while keeping library unchanged', async () => {
    // 1. Host starts session
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      songs: ['chart-song-2'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const { session } = await parseData(startRes);

    // 2. Singer (authorized for lyrics) publishes live lyric override
    currentUser = singerMember;
    const lyricReq = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-lyrics',
      sessionId: session.id,
      chartId: 'chart-song-2',
      lyrics: '[Verse 1]\nYou are here, moving in our midst\n[Chorus]\nWay Maker, Miracle Worker!',
    });
    const lyricRes = await POST(lyricReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(lyricRes.status).toBe(200);

    // 3. Follower syncs and sees updated lyrics
    currentUser = bandEditor;
    const syncReq = makeGet(`workspaces/${wsId}/live`);
    const syncRes = await GET(syncReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const followerData = await parseData(syncRes);
    expect(followerData.session.chart.lyrics).toContain('Way Maker, Miracle Worker!');

    // 4. Library remains untouched
    const libChart = loadWorkspaceData(wsId).charts.find((c) => c.id === 'chart-song-2');
    expect(libChart?.lyrics).toBe('You are here, moving in our midst...');
  });

  it('pins draft to original song when host advances, publishes to original song, and shows updated version when host returns', async () => {
    // 1. Host starts session with 2 songs
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      songs: ['chart-song-1', 'chart-song-2'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const { session } = await parseData(startRes);

    // 2. Editor opens draft on Song 1 ('chart-song-1')
    currentUser = bandEditor;
    saveLiveRecoveryDraft({
      userId: bandEditor.id,
      sessionId: session.id,
      songId: 'chart-song-1',
      songTitle: 'Malagha Vrindham',
      editorType: 'chords',
      chartData: {
        title: 'Malagha Vrindham (Arrangement B)',
        sections: [],
      },
      updatedAt: Date.now(),
      hasUnappliedChanges: true,
    });

    // 3. Host moves to Song 2 ('chart-song-2')
    currentUser = hostUser;
    const moveReq = makePost(`workspaces/${wsId}/live`, {
      action: 'move',
      sessionId: session.id,
      index: 2,
      revision: session.revision,
    });
    const moveRes = await POST(moveReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(moveRes.status).toBe(200);

    // 4. Editor publishes draft for original Song 1 while host is on Song 2
    // Must NOT reject due to host navigation (no revision conflict on session move!)
    currentUser = bandEditor;
    const pubReq = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham (Arrangement B)',
      content: {
        schemaVersion: 1,
        sections: [
          {
            id: 'sec-chorus-b',
            name: 'Chorus B',
            lines: [{ id: 'l1', bars: [{ id: 'b1', chord: 'C' }] }],
          },
        ],
      },
    });
    const pubRes = await POST(pubReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(pubRes.status).toBe(200);

    // Host is still on Song 2
    const currentSync = await parseData(await GET(makeGet(`workspaces/${wsId}/live`), { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) }));
    expect(currentSync.session.index).toBe(2);
    expect(currentSync.session.chart.title).toBe('Way Maker');

    // 5. Host moves back to Song 1 -> updated version immediately appears!
    currentUser = hostUser;
    const backReq = makePost(`workspaces/${wsId}/live`, {
      action: 'move',
      sessionId: session.id,
      index: 1,
      revision: currentSync.session.revision,
    });
    const backRes = await POST(backReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const backData = await parseData(backRes);
    expect(backData.session.index).toBe(1);
    expect(backData.session.chart.title).toBe('Malagha Vrindham (Arrangement B)');
    expect(backData.session.chart.content.sections[0].name).toBe('Chorus B');
  });

  it('preserves section cues when cued section moves, and clears cue safely when section is deleted', async () => {
    // 1. Host starts session and cues section 'sec-chorus'
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      songs: ['chart-song-1'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const { session } = await parseData(startRes);

    const cueReq = makePost(`workspaces/${wsId}/live`, {
      action: 'section',
      sessionId: session.id,
      sectionId: 'sec-chorus',
      line: 2,
      revision: session.revision,
    });
    const cueRes = await POST(cueReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const cuedSession = (await parseData(cueRes)).session;
    expect(cuedSession.sectionId).toBe('sec-chorus');

    // 2. Editor inserts a new Bridge section BEFORE Chorus, moving Chorus to 3rd position
    currentUser = bandEditor;
    const pubReq1 = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham',
      content: {
        schemaVersion: 1,
        sections: [
          { id: 'sec-intro', name: 'Intro', lines: [] },
          { id: 'sec-bridge', name: 'Bridge', lines: [] },
          { id: 'sec-chorus', name: 'Chorus', lines: [] }, // moved but ID preserved!
        ],
      },
    });
    const pubRes1 = await POST(pubReq1, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const data1 = (await parseData(pubRes1)).session;
    expect(data1.sectionId).toBe('sec-chorus'); // Follower keeps following 'sec-chorus'!

    // 3. Editor deletes Chorus entirely in a subsequent update
    const pubReq2 = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham',
      content: {
        schemaVersion: 1,
        sections: [
          { id: 'sec-intro', name: 'Intro', lines: [] },
          { id: 'sec-bridge', name: 'Bridge', lines: [] },
        ],
      },
    });
    const pubRes2 = await POST(pubReq2, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const data2 = (await parseData(pubRes2)).session;
    expect(data2.sectionId).toBeNull(); // Cue safely cleared because section was removed!
  });

  it('detects simultaneous editing conflicts to the same chart draft without losing user work', async () => {
    // 1. Host starts session
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      songs: ['chart-song-1'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const { session } = await parseData(startRes);

    // 2. Host publishes an update to chart-song-1 (bumping live chart draft revision)
    const pub1 = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham (Host Edit)',
      content: { schemaVersion: 1, sections: [] },
      chartRevision: 1,
    });
    const res1 = await POST(pub1, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(res1.status).toBe(200);

    // 3. Band member attempts to publish with older chartRevision: 1 -> rejected with 409 Conflict
    currentUser = bandEditor;
    const pub2 = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham (Conflicting Member Edit)',
      content: { schemaVersion: 1, sections: [] },
      chartRevision: 1,
    });
    const res2 = await POST(pub2, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(res2.status).toBe(409);
  });

  it('rejects unauthorized publish attempts on server and allows guest read-only access to published drafts', async () => {
    // 1. Host starts session
    currentUser = hostUser;
    const startReq = makePost(`workspaces/${wsId}/live`, {
      action: 'start',
      songs: ['chart-song-1'],
    });
    const startRes = await POST(startReq, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    const { session } = await parseData(startRes);

    // 2. Singer (without chords permission) attempts to publish chord chart -> 403 Forbidden
    currentUser = singerMember;
    const chordPublishAttempt = makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Unauthorized Chord Edit',
      content: { schemaVersion: 1, sections: [] },
    });
    const forbiddenRes = await POST(chordPublishAttempt, { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });
    expect(forbiddenRes.status).toBe(403);

    // 3. Authorized host publishes live draft
    currentUser = hostUser;
    await POST(makePost(`workspaces/${wsId}/live`, {
      action: 'publish-chart',
      sessionId: session.id,
      chartId: 'chart-song-1',
      title: 'Malagha Vrindham (Published for Congregation)',
      content: { schemaVersion: 1, sections: [{ id: 's1', name: 'Verse 1', lines: [] }] },
    }), { params: Promise.resolve({ path: ['workspaces', wsId, 'live'] }) });

    // 4. Guest joins by join code and sees published update
    const liveMeta = getLiveSession(session.id);
    expect(liveMeta?.joinCode).toBeDefined();

    currentUser = guestViewer;
    const joinResult = await joinLiveSessionByCode(guestViewer.id, liveMeta!.joinCode!);
    expect(joinResult.session).toBeDefined();
    expect(joinResult.session.chart?.title).toBe('Malagha Vrindham (Published for Congregation)');
    expect(joinResult.session.isGuest).toBe(true);
  });

  it('preserves unapplied draft across simulated refresh and Back, and keeps draft private until explicitly applied', () => {
    const sessionId = 'sess-local-test-123';
    const songId = 'chart-song-1';
    const userId = bandEditor.id;

    // 1. User drafts an 8-bar line with repeat settings
    const draftChart = {
      title: 'Malagha Vrindham (Unapplied Draft)',
      key: 'D',
      bpm: '128',
      sections: [
        {
          id: 'sec-intro',
          name: 'Intro',
          lines: [
            {
              id: 'line-8bar',
              repeatCount: 4,
              bars: [
                { id: 'b1', chord: 'D' }, { id: 'b2', chord: 'A' },
                { id: 'b3', chord: 'Bm' }, { id: 'b4', chord: 'G' },
                { id: 'b5', chord: 'D' }, { id: 'b6', chord: 'A' },
                { id: 'b7', chord: 'G' }, { id: 'b8', chord: 'D' },
              ],
            },
          ],
        },
      ],
    };

    saveLiveRecoveryDraft({
      userId,
      sessionId,
      songId,
      songTitle: 'Malagha Vrindham',
      editorType: 'chords',
      chartData: draftChart,
      lastSectionId: 'sec-intro',
      updatedAt: Date.now(),
      hasUnappliedChanges: true,
    });

    // 2. Simulate refresh / Back by recovering draft from localStorage
    const recovered = loadLiveRecoveryDraft(userId, sessionId, songId, 'chords');
    expect(recovered).not.toBeNull();
    expect(recovered?.chartData.title).toBe('Malagha Vrindham (Unapplied Draft)');
    expect(recovered?.chartData.sections[0].lines[0].bars).toHaveLength(8);
    expect(recovered?.chartData.sections[0].lines[0].repeatCount).toBe(4);
    expect(recovered?.hasUnappliedChanges).toBe(true);

    // 3. Verify drafts for different songs or sessions remain strictly isolated
    const otherSong = loadLiveRecoveryDraft(userId, sessionId, 'chart-song-2', 'chords');
    expect(otherSong).toBeNull();

    // 4. Find recoverable drafts lists this draft for "Resume draft"
    const activeDrafts = findRecoverableLiveDrafts(userId, sessionId);
    expect(activeDrafts).toHaveLength(1);
    expect(activeDrafts[0].songTitle).toBe('Malagha Vrindham');

    // 5. Explicitly clear once applied
    clearLiveRecoveryDraft(userId, sessionId, songId, 'chords');
    expect(loadLiveRecoveryDraft(userId, sessionId, songId, 'chords')).toBeNull();
  });
});
