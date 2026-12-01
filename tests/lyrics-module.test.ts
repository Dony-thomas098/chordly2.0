import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

let currentUser: { id: string; email: string } = { id: 'usr-ly-owner', email: 'owner@lyrics.test' };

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

import { GET, PATCH, POST } from '../src/app/api/[...path]/route';
import { getContrastTheme, getSectionTagStyle, parseLyricsSections } from '../src/features/library/vocal-lead-sheet';
import {
  addServerWorkspaceMember,
  resetWorkspaceStoreForTests,
  saveServerWorkspace,
} from '../src/server/workspace-store';

function makeRequest(
  method: string,
  path: string,
  body?: unknown
): [Request, { params: Promise<{ path: string[] }> }] {
  const origin = 'http://localhost:3000';
  const [cleanPath] = path.split('?');
  const req = new Request(`${origin}/api/${path}`, {
    method,
    headers: {
      origin,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return [req, { params: Promise.resolve({ path: cleanPath.split('/') }) }];
}

describe('Lyrics module & area isolation (Step 11)', () => {
  const prevOrigin = process.env.APP_ORIGIN;
  const wsId = 'ws-lyrics-module';

  const owner = { id: 'usr-ly-owner', email: 'owner@lyrics.test' };
  const singerEditor = { id: 'usr-ly-singer', email: 'singer@lyrics.test' };
  const chordsEditor = { id: 'usr-ly-guitar', email: 'guitar@lyrics.test' };

  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
  });
  afterAll(() => {
    if (prevOrigin === undefined) delete process.env.APP_ORIGIN;
    else process.env.APP_ORIGIN = prevOrigin;
  });

  beforeEach(() => {
    resetWorkspaceStoreForTests();
    currentUser = owner;

    saveServerWorkspace({
      id: wsId,
      name: 'Worship Choir',
      kind: 'band',
      owner_id: owner.id,
      createdAt: new Date().toISOString(),
    });

    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: owner.id,
      role: 'owner',
      musicalRole: 'instrument',
      instrument: 'Piano',
      displayName: 'Owner',
      email: owner.email,
      chordsAccess: true,
      lyricsAccess: true,
      chordsAdmin: true,
      lyricsAdmin: true,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: singerEditor.id,
      role: 'editor',
      musicalRole: 'singer',
      instrument: null,
      displayName: 'Vocalist',
      email: singerEditor.email,
      chordsAccess: false,
      lyricsAccess: true,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
    addServerWorkspaceMember({
      workspaceId: wsId,
      userId: chordsEditor.id,
      role: 'editor',
      musicalRole: 'instrument',
      instrument: 'Guitar',
      displayName: 'Guitarist',
      email: chordsEditor.email,
      chordsAccess: true,
      lyricsAccess: false,
      chordsAdmin: false,
      lyricsAdmin: false,
      createdAt: new Date().toISOString(),
    });
  });

  it('parses [Section] tags and provides distinct stage contrast themes', () => {
    const sections = parseLyricsSections('[Verse 1]\nAmazing grace\n\n[Chorus]\nHow sweet the sound');
    expect(sections).toHaveLength(2);
    expect(sections[0].tag).toBe('Verse 1');
    expect(sections[0].lines).toEqual(['Amazing grace', '']);
    expect(sections[1].tag).toBe('Chorus');
    expect(sections[1].lines).toEqual(['How sweet the sound']);

    const high = getContrastTheme('high-contrast');
    const stage = getContrastTheme('stage-dark');
    expect(high.background).toBe('#ffffff');
    expect(stage.background).toBe('#09080f');
    expect(high.color).not.toBe(stage.color);
  });

  it('allows lyrics-only editor to create, edit, and view lyrics while blocking Chords UI/API', async () => {
    currentUser = singerEditor;

    // Create lyric sheet
    const createRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, {
        title: 'Way Maker (Vocals)',
        mode: 'lyrics',
        lyrics: '[Verse 1]\nYou are here\n[Chorus]\nWay maker',
      })
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()).data;

    // View lyric sheet & lyrics library
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(200);
    const viewRes = await GET(...makeRequest('GET', `workspaces/${wsId}/charts/${created.id}`));
    expect(viewRes.status).toBe(200);
    expect((await viewRes.json()).data.lyrics).toContain('[Chorus]');

    // Edit lyric sheet
    const patchRes = await PATCH(
      ...makeRequest('PATCH', `workspaces/${wsId}/charts/${created.id}`, {
        title: 'Way Maker (Updated)',
        lyrics: '[Chorus]\nMiracle worker',
        revision: created.revision,
      })
    );
    expect(patchRes.status).toBe(200);
    expect((await patchRes.json()).data.title).toBe('Way Maker (Updated)');

    // Blocked from Chords area
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/library`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/charts?mode=chords`))).status).toBe(403);
    expect(
      (await POST(...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Chord Hack' }))).status
    ).toBe(403);
  });

  it('blocks chords-only editor from Lyrics create/edit/view and restricts chart_id linking to admins', async () => {
    currentUser = owner;
    const chordRes = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, { title: 'Linked Chord Chart' })
    );
    const chordId = (await chordRes.json()).data.id;

    // Non-admin singer cannot link chart_id
    currentUser = singerEditor;
    const linkDenied = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, {
        title: 'Linked Lyric',
        mode: 'lyrics',
        lyrics: '[Verse 1]\nTest',
        chart_id: chordId,
      })
    );
    expect(linkDenied.status).toBe(403);

    // Owner CAN link chart_id
    currentUser = owner;
    const linkOk = await POST(
      ...makeRequest('POST', `workspaces/${wsId}/charts`, {
        title: 'Linked Lyric',
        mode: 'lyrics',
        lyrics: '[Verse 1]\nTest',
        chart_id: chordId,
      })
    );
    expect(linkOk.status).toBe(201);
    const lyricId = (await linkOk.json()).data.id;

    // Chords-only editor is blocked from Lyrics create/edit/view
    currentUser = chordsEditor;
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/lyrics`))).status).toBe(403);
    expect((await GET(...makeRequest('GET', `workspaces/${wsId}/charts/${lyricId}`))).status).toBe(403);
    expect(
      (
        await POST(
          ...makeRequest('POST', `workspaces/${wsId}/charts`, {
            title: 'Blocked Lyric',
            mode: 'lyrics',
          })
        )
      ).status
    ).toBe(403);
  });

  it('correctly provides styling for Song, Chorus, Bg, Ap, Charanam, and distinguishes instrumental sections', () => {
    const raw = `[Song]
Vocal line 1
Vocal line 2

[Chorus]
Chorus line 1

[Bg1]

[Ap]
Ap vocal line

[Charanam]
Charanam line 1`;

    const parsed = parseLyricsSections(raw);
    expect(parsed).toHaveLength(5);
    expect(parsed[0].tag).toBe('Song');
    expect(parsed[0].lines.some((l) => l.trim().length > 0)).toBe(true);

    expect(parsed[1].tag).toBe('Chorus');
    expect(parsed[1].lines.some((l) => l.trim().length > 0)).toBe(true);

    // Bg1 has no vocal lines (instrumental break)
    expect(parsed[2].tag).toBe('Bg1');
    expect(parsed[2].lines.some((l) => l.trim().length > 0)).toBe(false);

    expect(parsed[3].tag).toBe('Ap');
    expect(parsed[3].lines.some((l) => l.trim().length > 0)).toBe(true);

    expect(parsed[4].tag).toBe('Charanam');
    expect(parsed[4].lines.some((l) => l.trim().length > 0)).toBe(true);

    // Verify distinct palette styling
    const songStyle = getSectionTagStyle('Song', 'parchment');
    const bgStyle = getSectionTagStyle('Bg1', 'parchment');
    const apStyle = getSectionTagStyle('Ap', 'parchment');
    const charanamStyle = getSectionTagStyle('Charanam', 'parchment');

    expect(songStyle.color).toBe('#7e22ce');
    expect(bgStyle.color).toBe('#15803d');
    expect(apStyle.color).toBe('#be185d');
    expect(charanamStyle.color).toBe('#c2410c');
  });
});
