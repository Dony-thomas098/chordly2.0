import { z } from 'zod';
import { flushLiveStoreWrites } from './live-store';
import { logError } from './logger';
import { captureServerException } from './sentry';
import { flushWorkspaceStoreWrites } from './workspace-store';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message?: string,
    readonly extra?: Record<string, unknown>
  ) {
    super(message ?? code);
  }
}

export function reply(data: unknown, status = 200) {
  return Response.json({ data }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function handle(run: () => Promise<Response>) {
  try {
    const response = await run();
    await Promise.all([flushWorkspaceStoreWrites(), flushLiveStoreWrites()]);
    return response;
  } catch (error) {
    const failure = error instanceof ApiError ? error
      : error instanceof z.ZodError ? new ApiError(400, 'invalid_input', error.issues[0]?.message || 'Invalid input')
      : error instanceof SyntaxError ? new ApiError(400, 'invalid_input', 'Malformed JSON payload')
      : new ApiError(500, 'internal_error', 'An unexpected server error occurred');
    if (failure.status >= 500) {
      logError('api.server_error', {
        code: failure.code,
        status: failure.status,
        message: error instanceof Error ? error.message : failure.message,
      });
      await captureServerException(error, { code: failure.code, status: failure.status });
    }
    return Response.json(
      { error: { code: failure.code, message: failure.message }, ...(failure.extra ?? {}) },
      {
        status: failure.status,
        headers: { 'Cache-Control': 'private, no-store' },
      }
    );
  }
}

export function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  const configured = process.env.APP_ORIGIN;
  if (configured) {
    try {
      if (origin === new URL(configured).origin) return true;
    } catch {}
  }

  // In non-production, also allow localhost / local LAN origins
  if (process.env.NODE_ENV !== 'production') {
    try {
      const originUrl = new URL(origin);
      const isLocalhost = originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';
      const isLocalIp =
        /^192\.168\.\d+\.\d+$/.test(originUrl.hostname) ||
        /^10\.\d+\.\d+\.\d+$/.test(originUrl.hostname) ||
        /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(originUrl.hostname);
      if (isLocalhost || isLocalIp) return true;
    } catch {}
  }

  return false;
}

export function corsHeaders(request: Request): Record<string, string> {
  const origin = request.headers.get('origin');
  if (!origin || !isAllowedOrigin(origin)) {
    return { Vary: 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-CSRF-Token',
    Vary: 'Origin',
  };
}

export function requireOrigin(request: Request) {
  const configured = process.env.APP_ORIGIN;
  if (!configured) throw new ApiError(503, 'app_origin_missing');
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site') {
    throw new ApiError(403, 'invalid_origin');
  }
  const origin = request.headers.get('origin');
  if (!isAllowedOrigin(origin)) {
    throw new ApiError(403, 'invalid_origin');
  }
}

export async function body(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    throw new ApiError(415, 'expected_json');
  }
  const reader = request.body?.getReader();
  if (!reader) throw new ApiError(400, 'invalid_input');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let raw = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512_000) {
        await reader.cancel();
        throw new ApiError(413, 'payload_too_large');
      }
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } catch (error) {
    if (error instanceof TypeError) throw new ApiError(400, 'invalid_input');
    throw error;
  } finally {
    reader.releaseLock();
  }
}

const databaseStatuses: Record<string, [number, string]> = {
  PT400: [400, 'invalid_input'],
  PT401: [401, 'authentication_required'],
  PT403: [403, 'forbidden'],
  PT404: [404, 'not_found'],
  PT409: [409, 'conflict'],
  '23503': [400, 'invalid_reference'],
  '23514': [400, 'invalid_input'],
  '23502': [400, 'invalid_input'],
  '22P02': [400, 'invalid_input'],
};

export function checked<T>({ data, error }: { data: T; error: { code: string } | null }): NonNullable<T> {
  if (error) {
    const [status, code] = databaseStatuses[error.code] ?? [500, 'internal_error'];
    throw new ApiError(status, code);
  }
  if (data == null) throw new ApiError(404, 'not_found');
  return data;
}
