import { z } from 'zod';
import { body, corsHeaders, handle, reply, requireOrigin } from '../../../../server/http';
import { logError } from '../../../../server/logger';
import { captureServerException } from '../../../../server/sentry';

export const runtime = 'nodejs';
export const preferredRegion = 'bom1';

const clientErrorSchema = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  message: z.string().trim().min(1).max(2000),
  stack: z.string().max(8000).optional(),
  route: z.string().trim().max(500).optional(),
  source: z.enum(['window.onerror', 'unhandledrejection']).optional(),
});

export function OPTIONS(request: Request) {
  const origin = request.headers.get('origin');
  const headers = corsHeaders(request);
  if (origin && !headers['Access-Control-Allow-Origin']) {
    return new Response(null, { status: 403, headers });
  }
  return new Response(null, { status: 204, headers });
}

export async function POST(request: Request) {
  const response = await handle(async () => {
    requireOrigin(request);
    const payload = clientErrorSchema.parse(await body(request));

    const err = new Error(payload.message);
    err.name = payload.name || 'ClientError';
    if (payload.stack) {
      err.stack = payload.stack;
    }

    logError('client.unhandled_error', {
      name: err.name,
      message: payload.message,
      route: payload.route,
      source: payload.source ?? 'window.onerror',
    });

    await captureServerException(err, {
      runtime: 'browser',
      route: payload.route,
      source: payload.source ?? 'window.onerror',
    });

    return reply({ accepted: true }, 202);
  });

  const headers = corsHeaders(request);
  for (const [k, v] of Object.entries(headers)) {
    response.headers.set(k, v);
  }
  return response;
}
