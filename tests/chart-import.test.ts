import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST } from '../src/app/api/chart-import/route';
import { chartImportSchema } from '../src/features/library/chord-editor/chart-import';
import { textToStructuredChart } from '../src/features/library/chord-editor/chord-types';
import { parseOcrToChordChartText } from '../src/features/library/chord-editor/photo-ocr';

vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('../src/lib/supabase/server', () => ({ serverClient: async () => ({}) }));
vi.mock('../src/server/authz', () => ({
  requireUser: async () => ({ id: 'user' }),
  requireArea: async () => ({}),
}));
vi.mock('../src/server/http', () => ({
  ApiError: class extends Error {
    constructor(readonly status: number, readonly code: string) { super(code); }
  },
  requireOrigin: () => undefined,
  reply: (data: unknown) => Response.json({ data }),
  handle: async (run: () => Promise<Response>) => {
    try { return await run(); } catch (error) {
      const failure = error as { status: number; code: string };
      return Response.json({ error: { code: failure.code } }, { status: failure.status });
    }
  },
}));

function request(
  bytes = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  consent = true
) {
  return new Request('http://localhost/api/chart-import?workspace=ws-personal', {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      ...(consent ? { 'X-Chart-Import-Consent': 'true' } : {}),
    },
    body: bytes,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('photo chart import', () => {
  it('round-trips a typed photo transcription through the JSON importer', () => {
    const chart = textToStructuredChart(
      'Photo chart', '[Link]\n||: F | - | Bb F | % :||\nBack to Song', '', '', '',
    );
    const downloaded = JSON.stringify({ ...chart, chartType: 'chords', schemaVersion: 1 });
    const imported = chartImportSchema.parse(JSON.parse(downloaded));

    expect(imported.sections[0].lines).toMatchObject([
      { startSeparator: '||:', bars: [
        { chord: 'F' }, { chord: '' }, { chord: 'Bb F' }, { chord: '%', separator: ':||' },
      ] },
      { isTextLine: true, text: 'Back to Song' },
    ]);
  });

  it('returns a structured draft with repeat bars, unidentified chords, and cues', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const transcription = {
      title: 'Photo chart', key: 'F', bpm: '', timeSignature: '',
      sections: [{ name: 'Link', lines: [
        { startSeparator: '||:', text: '', bars: [
          { chord: 'Bb F', separator: '|' },
          { chord: '', separator: '|' },
          { chord: '%', separator: ':||' },
        ] },
        { startSeparator: '||', text: 'Back to Song', bars: [] },
      ] }],
      warnings: ['Link bar 2 is unclear.'],
    };
    const provider = vi.fn(async (_url: string, _options: RequestInit) => Response.json({
      status: 'completed',
      output: [{ content: [{ type: 'output_text', text: JSON.stringify(transcription) }] }],
    }));
    vi.stubGlobal('fetch', provider);
    const response = await POST(request());
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(chartImportSchema.parse(data.chart)).toMatchObject({
      title: 'Photo chart',
      sections: [{ lines: [
        { startSeparator: '||:', bars: transcription.sections[0].lines[0].bars },
        { isTextLine: true, text: 'Back to Song' },
      ] }],
    });
    expect(data.warnings).toEqual(transcription.warnings);
    const sent = JSON.parse(String(provider.mock.calls[0][1].body));
    expect(sent.store).toBe(false);
    expect(sent.text.format.schema.additionalProperties).toBe(false);
    expect(sent.input[0].content[1].image_url).toMatch(/^data:image\/png;base64,/);
  });

  it('reports missing configuration and rejects mislabeled files before contacting the provider', async () => {
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);
    vi.stubEnv('OPENAI_API_KEY', '');
    expect((await POST(request())).status).toBe(503);
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    expect((await POST(request(Uint8Array.from([1, 2, 3])))).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
  });

  it('does not produce a chord chart from unreadable handwriting OCR', () => {
    const sample = [
      'LT rT classmate',
      '3/4 ON. (3O6Y DQEOMG EN',
      'Intro || ao | TGIF | [CIC | Cal | 17 | 2_leloI ||',
      'ee | DIGIDIGIDIGDIGE',
    ].join('\n');
    expect(parseOcrToChordChartText(sample).chordsText).toBe('');
  });

  it('parses OCR chord sheet text with sections, time signature, and bars', () => {
    const sample = [
      '3/4 Raja Daivaraja',
      'Intro || G | F | C | G ||',
      'Palavi || G | - | D7 | D ||',
      'BG || D | G | D | G ||',
    ].join('\n');

    const parsed = parseOcrToChordChartText(sample, 'song-photo.png');
    expect(parsed.timeSignature).toBe('3/4');
    expect(parsed.key).toBe('G');
    expect(parsed.chordsText).toContain('[Intro]');
    expect(parsed.chordsText).toContain('[Palavi]');
    expect(parsed.chordsText).toContain('[BG]');
    expect(parsed.chordsText).toContain('|| G | F | C | G ||');
  });

  it('requires explicit consent on /api/chart-import and defaults photo conversion to zero-network local OCR', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const provider = vi.fn();
    vi.stubGlobal('fetch', provider);

    // 1. Server rejects upload without explicit consent header
    const noConsentRes = await POST(request(undefined, false));
    expect(noConsentRes.status).toBe(400);
    expect(provider).not.toHaveBeenCalled();

    // 2. Client local mode sends zero network image bytes
    const { runPhotoConversion } = await import('../src/features/library/chord-editor/photo-json-page');
    const mockFile = new File([Uint8Array.from([137, 80, 78, 71])], 'chart.png', { type: 'image/png' });
    const fetchSpy = vi.fn();
    const localOcrSpy = vi.fn(async () => ({
      title: 'Local Song',
      key: 'G',
      timeSignature: '4/4',
      bpm: '120',
      chordsText: '[Verse]\n|| G | C ||',
    }));

    const localRes = await runPhotoConversion({
      photo: mockFile,
      mode: 'local',
      cloudConsent: false,
      workspaceId: 'ws-1',
      fetchFn: fetchSpy as unknown as typeof fetch,
      localOcrFn: localOcrSpy,
    });
    expect(localRes.usedBrowser).toBe(true);
    expect(localOcrSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 3. Cloud mode without consent is blocked
    await expect(
      runPhotoConversion({
        photo: mockFile,
        mode: 'cloud',
        cloudConsent: false,
        workspaceId: 'ws-1',
        fetchFn: fetchSpy as unknown as typeof fetch,
      })
    ).rejects.toThrow('cloud_consent_required');
    expect(fetchSpy).not.toHaveBeenCalled();

    // 4. Cloud mode with consent strips metadata first and sends consent header
    const strippedBlob = new Blob([Uint8Array.from([1, 2, 3])], { type: 'image/png' });
    const stripSpy = vi.fn(async () => ({ blob: strippedBlob, contentType: 'image/png' }));
    const cloudFetchSpy = vi.fn(async () =>
      Response.json({
        data: {
          chart: {
            title: 'Cloud Song',
            key: 'C',
            bpm: '100',
            timeSignature: '4/4',
            chartType: 'chords',
            sections: [{ id: 's1', name: 'Verse', lines: [{ id: 'l1', startSeparator: '|', bars: [{ id: 'b1', chord: 'C', separator: '|' }] }] }],
          },
        },
      })
    );
    const cloudRes = await runPhotoConversion({
      photo: mockFile,
      mode: 'cloud',
      cloudConsent: true,
      workspaceId: 'ws-1',
      fetchFn: cloudFetchSpy as unknown as typeof fetch,
      stripMetadataFn: stripSpy,
    });
    expect(cloudRes.usedBrowser).toBe(false);
    expect(stripSpy).toHaveBeenCalledTimes(1);
    expect(cloudFetchSpy).toHaveBeenCalledTimes(1);
    const [, init] = cloudFetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect((init.headers as Record<string, string>)['X-Chart-Import-Consent']).toBe('true');
    expect(init.body).toBe(strippedBlob);
  });
});
