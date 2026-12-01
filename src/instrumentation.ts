import { getEnv } from './server/env';
import { logError } from './server/logger';
import { captureServerException } from './server/sentry';

/**
 * Next.js server startup hook.
 * Validates environment configuration before the server accepts requests.
 */
export function register(): void {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  getEnv();
}

/**
 * Next.js server request error hook for unhandled route/RSC errors.
 */
export async function onRequestError(
  error: unknown,
  request: { path?: string; method?: string },
  context: { routerKind?: string; routePath?: string; routeType?: string }
): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'edge') return;
  logError('next.unhandled_request_error', {
    path: request.path,
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
    message: error instanceof Error ? error.message : String(error),
  });
  await captureServerException(error, {
    path: request.path,
    method: request.method,
    routePath: context.routePath,
    routeType: context.routeType,
  });
}
