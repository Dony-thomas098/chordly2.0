import { beforeAll, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  }),
}));

let currentUser = { id: 'usr-host-1', email: 'host@chordly.studio' };

vi.mock('../src/lib/supabase/server', () => ({
  serverClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: currentUser }, error: null }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: currentUser.id }, error: null }) }) }),
      update: () => ({ eq: async () => ({ data: null, error: null }) }),
    }),
  }),
}));
import {
  getGuitarVoicings,
  getLowestSoundingPitchClass,
  noteToPitchClass,
} from '../src/features/library/chord-editor/guitar-chords';
import {
  getChordNotes,
  splitBarChords,
  transposeChordString,
} from '../src/features/library/chord-editor/chord-symbol';
import {
  isFlatKey,
  resolveInstrumentDefault,
} from '../src/features/library/chord-editor/chart-display-context';
import {
  getBeatsPerBar,
  normalizeChartData,
} from '../src/features/library/chord-editor/chord-types';
import { GET, PATCH, POST } from '../src/app/api/[...path]/route';

function mockRequest(url: string, method: string, body?: unknown, userHeader = 'usr-host-1:host@chordly.studio:Host') {
  return new NextRequest(url, {
    method,
    headers: {
      origin: 'http://localhost:3000',
      'content-type': 'application/json',
      'x-chordly-mock-user': userHeader,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

describe('Guitar chord diagrams, instrument defaults, capo, and 2-chord bars', () => {
  beforeAll(() => {
    process.env.APP_ORIGIN = 'http://localhost:3000';
    process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
    process.env.CHORDLY_ENABLE_MOCK_AUTH = 'true';
  });
  it('provides verified C and G/B guitar voicings with B as lowest sounding note for G/B', () => {
    const cVoicings = getGuitarVoicings('C');
    expect(cVoicings.length).toBeGreaterThanOrEqual(1);
    expect(cVoicings[0].frets).toEqual([-1, 3, 2, 0, 1, 0]);
    expect(getChordNotes('C').noteNames).toEqual(['C', 'E', 'G']);

    const gbVoicings = getGuitarVoicings('G/B');
    expect(gbVoicings.length).toBeGreaterThanOrEqual(2);
    for (const v of gbVoicings) {
      expect(getLowestSoundingPitchClass(v.frets)).toBe(noteToPitchClass('B'));
    }

    const bbDVoicings = getGuitarVoicings('B♭/D');
    expect(bbDVoicings.length).toBeGreaterThanOrEqual(1);
    expect(getLowestSoundingPitchClass(bbDVoicings[0].frets)).toBe(noteToPitchClass('D'));

    // Higher neck shape labels starting fret > 1
    const cmVoicings = getGuitarVoicings('Cm');
    expect(cmVoicings[0].baseFret).toBe(3);

    // Unsupported/unverified shape returns empty array
    expect(getGuitarVoicings('F#m7b5/C#')).toEqual([]);
  });

  it('keeps standard slash chords like G/B as one chord while preserving multi-chord A/Bm', () => {
    expect(splitBarChords('G/B')).toEqual({ type: 'single', parts: ['G/B'] });
    expect(splitBarChords('B♭/D')).toEqual({ type: 'single', parts: ['B♭/D'] });
    expect(splitBarChords('A/Bm')).toEqual({ type: 'slash', parts: ['A', 'Bm'] });
  });

  it('resolves band instrument defaults accurately', () => {
    expect(resolveInstrumentDefault('Acoustic Guitar')).toBe('guitar');
    expect(resolveInstrumentDefault('Electric Guitar')).toBe('guitar');
    expect(resolveInstrumentDefault('Guitar')).toBe('guitar');
    expect(resolveInstrumentDefault('Keyboard / Piano')).toBe('piano');
    expect(resolveInstrumentDefault('Piano')).toBe('piano');
    expect(resolveInstrumentDefault('Drums')).toBe('piano');
    expect(resolveInstrumentDefault(null)).toBe('piano');
  });

  it('transposes concert chords and standard slash chords accurately for local capo', () => {
    // Concert Bb, Eb, F with Capo 3 -> G, C, D
    expect(transposeChordString('B♭', -3, isFlatKey('B♭'))).toBe('G');
    expect(transposeChordString('E♭', -3, isFlatKey('B♭'))).toBe('C');
    expect(transposeChordString('F', -3, isFlatKey('B♭'))).toBe('D');

    // Concert Bb, Eb, F with Capo 2 -> Ab, Db, Eb
    expect(transposeChordString('B♭', -2, isFlatKey('B♭'))).toBe('Ab');
    expect(transposeChordString('E♭', -2, isFlatKey('B♭'))).toBe('Db');
    expect(transposeChordString('F', -2, isFlatKey('B♭'))).toBe('Eb');

    // Standard slash chord Bb/D with Capo 3 -> G/B
    expect(transposeChordString('B♭/D', -3, isFlatKey('B♭'))).toBe('G/B');
  });

  it('preserves two chord events and beat timing through normalizeChartData and meter helpers', () => {
    expect(getBeatsPerBar('4/4')).toBe(4);
    expect(getBeatsPerBar('3/4')).toBe(3);
    expect(getBeatsPerBar('6/8')).toBe(6);

    const chart = normalizeChartData('Two-Chord Test', {
      key: 'G',
      timeSignature: '4/4',
      bpm: '120',
      sections: [
        {
          id: 'sec-1',
          name: 'Verse',
          lines: [
            {
              id: 'line-1',
              startSeparator: '||',
              bars: [
                {
                  id: 'bar-1',
                  chord: 'G  B',
                  events: [
                    { id: 'ev-1', chord: 'G', beat: 1 },
                    { id: 'ev-2', chord: 'B', beat: 3 },
                  ],
                  separator: '|',
                },
                {
                  id: 'bar-2',
                  chord: 'G/B',
                  separator: '||',
                },
              ],
            },
          ],
        },
      ],
    });

    const bar1 = chart.sections[0].lines[0].bars[0];
    expect(bar1.events).toEqual([
      { id: 'ev-1', chord: 'G', beat: 1 },
      { id: 'ev-2', chord: 'B', beat: 3 },
    ]);
    // Transposing up 1 semitone preserves each event independently
    expect(transposeChordString(bar1.events![0].chord, 1, true)).toBe('Ab');
    expect(transposeChordString(bar1.events![1].chord, 1, true)).toBe('C');
    expect(transposeChordString('G/B', 1, true)).toBe('Ab/C');
  });

  it('persists personal instrument and per-song capo via PATCH/GET /api/me', async () => {
    const patchRes = await PATCH(
      mockRequest('http://localhost:3000/api/me', 'PATCH', {
        preferred_instrument: 'guitar',
        capo: { songId: 'song-test-1', fret: 3 },
      }),
      { params: Promise.resolve({ path: ['me'] }) }
    );
    expect(patchRes.status).toBe(200);

    const getRes = await GET(
      mockRequest('http://localhost:3000/api/me', 'GET'),
      { params: Promise.resolve({ path: ['me'] }) }
    );
    const json = await getRes.json();
    expect(json.data.profile.preferred_instrument).toBe('guitar');
    expect(json.data.profile.capo_preferences['song-test-1']).toBe(3);
  });

  it('authorizes host concert-key Live Sync action and rejects followers', async () => {
    // Create a band workspace as host
    const wsRes = await POST(
      mockRequest('http://localhost:3000/api/workspaces', 'POST', {
        name: 'Capo Band',
        musicalRole: 'instrument',
        instrument: 'Keyboard / Piano',
      }),
      { params: Promise.resolve({ path: ['workspaces'] }) }
    );
    expect(wsRes.status).toBe(201);
    const ws = (await wsRes.json()).data;

    // Create a song in A
    const songRes = await POST(
      mockRequest(`http://localhost:3000/api/workspaces/${ws.id}/charts`, 'POST', {
        title: 'Test Song A',
        key: 'A',
        bpm: '120',
        content: {
          key: 'A',
          timeSignature: '4/4',
          sections: [
            {
              id: 's1',
              name: 'Chorus',
              lines: [
                {
                  id: 'l1',
                  bars: [
                    { id: 'b1', chord: 'A', separator: '|' },
                    { id: 'b2', chord: 'D', separator: '|' },
                    { id: 'b3', chord: 'E', separator: '||' },
                  ],
                },
              ],
            },
          ],
        },
      }),
      { params: Promise.resolve({ path: ['workspaces', ws.id, 'charts'] }) }
    );
    expect(songRes.status).toBe(201);
    const song = (await songRes.json()).data;

    // Start Live Sync session
    const startRes = await POST(
      mockRequest(`http://localhost:3000/api/workspaces/${ws.id}/live`, 'POST', {
        action: 'start',
        songs: [song.id],
      }),
      { params: Promise.resolve({ path: ['workspaces', ws.id, 'live'] }) }
    );
    expect(startRes.status).toBe(200);
    const session = (await startRes.json()).data.session;

    // Host changes concert key to Bb
    const keyRes = await POST(
      mockRequest(
        `http://localhost:3000/api/workspaces/${ws.id}/live`,
        'POST',
        { action: 'concert-key', sessionId: session.id, chartId: song.id, key: 'Bb', revision: session.revision }
      ),
      { params: Promise.resolve({ path: ['workspaces', ws.id, 'live'] }) }
    );
    expect(keyRes.status).toBe(200);
    const updatedSession = (await keyRes.json()).data.session;
    expect(updatedSession.chart.key).toBe('Bb');
    const updatedBars = updatedSession.chart.content.sections[0].lines[0].bars;
    expect(updatedBars.map((b: any) => b.chord)).toEqual(['Bb', 'Eb', 'F']);

    // Non-host follower cannot change concert key
    currentUser = { id: 'usr-follower-1', email: 'follower@chordly.studio' };
    const followerRes = await POST(
      mockRequest(
        `http://localhost:3000/api/workspaces/${ws.id}/live`,
        'POST',
        { action: 'concert-key', sessionId: session.id, chartId: song.id, key: 'C' },
      ),
      { params: Promise.resolve({ path: ['workspaces', ws.id, 'live'] }) }
    );
    expect(followerRes.status).toBe(403);
    currentUser = { id: 'usr-host-1', email: 'host@chordly.studio' };
  });
});
