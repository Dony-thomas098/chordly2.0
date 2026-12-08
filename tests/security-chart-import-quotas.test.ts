import { afterEach, describe, expect, it, vi } from 'vitest';

let mockUserId = 'usr-quota-1';

vi.mock('next/headers', () => ({ cookies: async () => new Map() }));
vi.mock('../src/lib/supabase/server', () => ({ serverClient: async () => ({}) }));
vi.mock('../src/server/auth', () => ({ resolveMockUserFromCookie: () => ({ id: mockUserId, email: 'q@test', name: 'Quota' }) }));
vi.mock('../src/server/authz', () => ({
  requireUser: async () => ({ id: mockUserId, email: 'q@test', name: 'Quota' }),
  requireArea: async () => ({}),
}));
vi.mock('../src/server/http', () => ({
  ApiError: class ApiError extends Error {
    constructor(readonly status: number, readonly code: string, message?: string) {
      super(message ?? code);
    }
  },
  requireOrigin: () => undefined,
  reply: (data: unknown) => Response.json({ data }),
  handle: async (run: () => Promise<Response>) => {
    try {
      return await run();
    } catch (error) {
      const failure = error as { status: number; code: string };
      return Response.json({ error: { code: failure.code } }, { status: failure.status });
    }
  },
}));

import { POST } from '../src/app/api/chart-import/route';
import { resetChartImportQuotasForTests } from '../src/server/chart-import-quota';

function pngRequest(workspace = 'ws-quota-1') {
  return new Request(`http://localhost/api/chart-import?workspace=${workspace}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'image/png',
      'X-Chart-Import-Consent': 'true',
    },
    body: Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
  });
}

function validOpenAiResponse() {
  return Response.json({
    status: 'completed',
    output: [
      {
        content: [
          {
            type: 'output_text',
            text: JSON.stringify({
              title: 'Quota Song',
              key: 'G',
              bpm: '120',
              timeSignature: '4/4',
              sections: [
                {
                  name: 'Verse',
                  lines: [{ startSeparator: '|', text: '', bars: [{ chord: 'G', separator: '|' }] }],
                },
              ],
              warnings: [],
            }),
          },
        ],
      },
    ],
  });
}

describe('Issue 12: Paid chart transcription quotas and concurrency limits', () => {
  afterEach(() => {
    resetChartImportQuotasForTests();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    mockUserId = 'usr-quota-1';
  });

  it('enforces per-account and per-workspace quotas with HTTP 429 without calling OpenAI', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('CHART_IMPORT_USER_DAILY_LIMIT', '2');
    vi.stubEnv('CHART_IMPORT_WORKSPACE_DAILY_LIMIT', '3');
    vi.stubEnv('CHART_IMPORT_GLOBAL_DAILY_LIMIT', '10');

    const provider = vi.fn(async () => validOpenAiResponse());
    vi.stubGlobal('fetch', provider);

    // User 1 uses 2/2 personal quota in ws-quota-1
    expect((await POST(pngRequest('ws-quota-1'))).status).toBe(200);
    expect((await POST(pngRequest('ws-quota-1'))).status).toBe(200);

    // User 1's 3rd request is rejected with 429 without calling OpenAI
    const overUser = await POST(pngRequest('ws-quota-1'));
    expect(overUser.status).toBe(429);
    expect(provider).toHaveBeenCalledTimes(2);

    // User 2 in the same workspace uses the remaining 1 workspace quota (3/3)
    mockUserId = 'usr-quota-2';
    expect((await POST(pngRequest('ws-quota-1'))).status).toBe(200);
    expect(provider).toHaveBeenCalledTimes(3);

    // User 3 in the same workspace hits workspace quota (429) without calling OpenAI
    mockUserId = 'usr-quota-3';
    const overWs = await POST(pngRequest('ws-quota-1'));
    expect(overWs.status).toBe(429);
    expect(provider).toHaveBeenCalledTimes(3);
  });

  it('enforces concurrency limits and releases quota reservations on failed provider calls', async () => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubEnv('CHART_IMPORT_USER_DAILY_LIMIT', '1');
    vi.stubEnv('CHART_IMPORT_USER_CONCURRENCY_LIMIT', '1');

    let resolveFirst!: (res: Response) => void;
    const firstPromise = new Promise<Response>((r) => {
      resolveFirst = r;
    });

    const provider = vi.fn(() => firstPromise);
    vi.stubGlobal('fetch', provider);

    // Start first request (in-flight)
    const req1 = POST(pngRequest('ws-quota-conc'));
    // Wait a microtask so req1 enters fetch
    await new Promise((r) => setTimeout(r, 10));

    // Concurrent second request from same user is rejected with 429 without calling OpenAI
    const req2 = await POST(pngRequest('ws-quota-conc'));
    expect(req2.status).toBe(429);
    expect(provider).toHaveBeenCalledTimes(1);

    // Fail the first provider call (502) -> must release both concurrency and quota!
    resolveFirst(new Response('Upstream error', { status: 500 }));
    const res1 = await req1;
    expect(res1.status).toBe(502);

    // Retry should now succeed because failed request released its reservation
    const retryProvider = vi.fn(async () => validOpenAiResponse());
    vi.stubGlobal('fetch', retryProvider);
    const retryRes = await POST(pngRequest('ws-quota-conc'));
    expect(retryRes.status).toBe(200);
    expect(retryProvider).toHaveBeenCalledTimes(1);
  });
});
