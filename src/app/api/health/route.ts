import { adminClient } from '../../../lib/supabase/admin';
import { loadEnv } from '../../../server/env';
import { logError, logInfo } from '../../../server/logger';

export const runtime = 'nodejs';
export const preferredRegion = 'bom1';

export async function GET() {
  const startedAt = Date.now();
  try {
    const env = loadEnv();
    const db = adminClient();

    let database: 'connected' | 'not_configured' | 'error' = 'not_configured';
    if (db) {
      const { error } = await db.from('workspaces').select('id').limit(1);
      if (error) {
        database = 'error';
        logError('health.database_check_failed', {
          code: error.code,
          message: error.message,
          durationMs: Date.now() - startedAt,
        });
        return Response.json(
          {
            status: 'degraded',
            timestamp: new Date().toISOString(),
            uptimeSeconds: Math.round(process.uptime()),
            environment: env.nodeEnv,
            database,
          },
          { status: 503, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      database = 'connected';
    }

    logInfo('health.ok', {
      database,
      durationMs: Date.now() - startedAt,
    });

    return Response.json(
      {
        status: 'ok',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
        environment: env.nodeEnv,
        database,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    logError('health.failed', {
      message: error instanceof Error ? error.message : String(error),
      durationMs: Date.now() - startedAt,
    });
    return Response.json(
      {
        status: 'error',
        timestamp: new Date().toISOString(),
        uptimeSeconds: Math.round(process.uptime()),
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
