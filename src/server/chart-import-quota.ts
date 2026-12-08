import { adminClient } from '../lib/supabase/admin';
import { ApiError } from './http';
import { logWarn } from './logger';

interface QuotaBucket {
  dayStart: number;
  count: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const globalStore = globalThis as typeof globalThis & {
  __chordlyChartImportQuota?: {
    buckets: Map<string, QuotaBucket>;
    activeByUser: Map<string, number>;
    activeGlobal: number;
    alertedDay: number | null;
  };
};

function getState() {
  if (!globalStore.__chordlyChartImportQuota) {
    globalStore.__chordlyChartImportQuota = {
      buckets: new Map(),
      activeByUser: new Map(),
      activeGlobal: 0,
      alertedDay: null,
    };
  }
  return globalStore.__chordlyChartImportQuota;
}

function readPositiveInt(envName: string, fallback: number): number {
  const raw = process.env[envName];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getChartImportLimits() {
  const globalDailyLimit = readPositiveInt('CHART_IMPORT_GLOBAL_DAILY_LIMIT', 500);
  return {
    userDailyLimit: readPositiveInt('CHART_IMPORT_USER_DAILY_LIMIT', 15),
    workspaceDailyLimit: readPositiveInt('CHART_IMPORT_WORKSPACE_DAILY_LIMIT', 40),
    globalDailyLimit,
    globalAlertThreshold: readPositiveInt(
      'CHART_IMPORT_GLOBAL_ALERT_THRESHOLD',
      Math.max(1, Math.floor(globalDailyLimit * 0.8))
    ),
    userConcurrencyLimit: readPositiveInt('CHART_IMPORT_USER_CONCURRENCY_LIMIT', 1),
    globalConcurrencyLimit: readPositiveInt('CHART_IMPORT_GLOBAL_CONCURRENCY_LIMIT', 10),
  };
}

function currentDayStart(now = Date.now()): number {
  return Math.floor(now / DAY_MS) * DAY_MS;
}

function getCount(key: string, dayStart: number): number {
  const bucket = getState().buckets.get(key);
  if (!bucket || bucket.dayStart !== dayStart) return 0;
  return bucket.count;
}

function setCount(key: string, dayStart: number, count: number): void {
  getState().buckets.set(key, { dayStart, count: Math.max(0, count) });
}

export function resetChartImportQuotasForTests(): void {
  const state = getState();
  state.buckets.clear();
  state.activeByUser.clear();
  state.activeGlobal = 0;
  state.alertedDay = null;
}

export interface QuotaReservation {
  release: (succeeded: boolean) => Promise<void>;
}

/**
 * Atomically checks concurrency limits and reserves a per-account, per-workspace,
 * and global quota slot before contacting the paid external transcription provider.
 * Throws 429 when any limit is exceeded.
 */
export async function reserveChartImportQuota(params: {
  userId: string;
  workspaceId: string;
}): Promise<QuotaReservation> {
  const { userId, workspaceId } = params;
  const limits = getChartImportLimits();
  const state = getState();

  // 1. Enforce concurrency limits first
  const userActive = state.activeByUser.get(userId) ?? 0;
  if (userActive >= limits.userConcurrencyLimit) {
    throw new ApiError(429, 'rate_limited', 'Too many concurrent chart transcriptions for this account.');
  }
  if (state.activeGlobal >= limits.globalConcurrencyLimit) {
    throw new ApiError(429, 'rate_limited', 'Chart transcription service is busy. Please try again shortly.');
  }

  state.activeByUser.set(userId, userActive + 1);
  state.activeGlobal += 1;

  const releaseConcurrency = () => {
    const curUser = state.activeByUser.get(userId) ?? 0;
    if (curUser <= 1) state.activeByUser.delete(userId);
    else state.activeByUser.set(userId, curUser - 1);
    state.activeGlobal = Math.max(0, state.activeGlobal - 1);
  };

  const dayStart = currentDayStart();
  let usedPostgres = false;

  try {
    // 2. Reserve durable quota in Postgres when configured, else in-memory store
    const db = adminClient();
    if (db) {
      const { data, error } = await db.rpc('reserve_chart_import_quota', {
        p_user_id: userId,
        p_workspace_id: workspaceId,
        p_user_limit: limits.userDailyLimit,
        p_workspace_limit: limits.workspaceDailyLimit,
        p_global_limit: limits.globalDailyLimit,
      });

      if (!error && data && typeof data === 'object') {
        usedPostgres = true;
        const result = data as { allowed?: boolean; reason?: string; global_used?: number };
        if (!result.allowed) {
          throw new ApiError(429, 'quota_exceeded', 'Chart transcription quota exceeded. Please try again later.');
        }
        if (
          typeof result.global_used === 'number' &&
          result.global_used >= limits.globalAlertThreshold &&
          state.alertedDay !== dayStart
        ) {
          state.alertedDay = dayStart;
          logWarn('chart_import.budget_alert', {
            globalUsed: result.global_used,
            globalLimit: limits.globalDailyLimit,
          });
        }
      }
    }

    if (!usedPostgres) {
      const userKey = `usr:${userId}`;
      const wsKey = `ws:${workspaceId}`;
      const globalKey = 'global';

      const userUsed = getCount(userKey, dayStart);
      const wsUsed = getCount(wsKey, dayStart);
      const globalUsed = getCount(globalKey, dayStart);

      if (userUsed >= limits.userDailyLimit) {
        throw new ApiError(429, 'quota_exceeded', 'Account daily chart transcription quota exceeded.');
      }
      if (wsUsed >= limits.workspaceDailyLimit) {
        throw new ApiError(429, 'quota_exceeded', 'Workspace daily chart transcription quota exceeded.');
      }
      if (globalUsed >= limits.globalDailyLimit) {
        throw new ApiError(429, 'quota_exceeded', 'Global chart transcription budget limit reached.');
      }

      setCount(userKey, dayStart, userUsed + 1);
      setCount(wsKey, dayStart, wsUsed + 1);
      setCount(globalKey, dayStart, globalUsed + 1);

      if (globalUsed + 1 >= limits.globalAlertThreshold && state.alertedDay !== dayStart) {
        state.alertedDay = dayStart;
        logWarn('chart_import.budget_alert', {
          globalUsed: globalUsed + 1,
          globalLimit: limits.globalDailyLimit,
        });
      }
    }
  } catch (err) {
    releaseConcurrency();
    throw err;
  }

  let released = false;
  return {
    release: async (succeeded: boolean) => {
      if (released) return;
      released = true;
      releaseConcurrency();
      if (!succeeded) {
        if (usedPostgres) {
          const db = adminClient();
          if (db) {
            await db.rpc('release_chart_import_quota', {
              p_user_id: userId,
              p_workspace_id: workspaceId,
            }).then(() => {}, () => {});
            return;
          }
        }
        setCount(`usr:${userId}`, dayStart, getCount(`usr:${userId}`, dayStart) - 1);
        setCount(`ws:${workspaceId}`, dayStart, getCount(`ws:${workspaceId}`, dayStart) - 1);
        setCount('global', dayStart, getCount('global', dayStart) - 1);
      }
    },
  };
}
