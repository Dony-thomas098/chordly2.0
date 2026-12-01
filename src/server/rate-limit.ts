import { adminClient } from '../lib/supabase/admin';
import { ApiError } from './http';

interface AttemptBucket {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const WINDOW_SECONDS = 900;
const MAX_ATTEMPTS = 10;
const LOCKOUT_FAILURES = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const LOCKOUT_SECONDS = 900;

const attemptBuckets = new Map<string, AttemptBucket>();
const failureBuckets = new Map<string, AttemptBucket>();

export function extractClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return 'unknown';
}

function checkBucket(map: Map<string, AttemptBucket>, key: string, max: number, now: number): void {
  const bucket = map.get(key);
  if (!bucket) return;
  if (bucket.lockedUntil > now) {
    throw new ApiError(429, 'rate_limited', 'Too many invitation attempts. Please try again later.');
  }
  if (now - bucket.windowStart > WINDOW_MS) {
    map.delete(key);
    return;
  }
  if (bucket.count >= max) {
    bucket.lockedUntil = now + LOCKOUT_MS;
    throw new ApiError(429, 'rate_limited', 'Too many invitation attempts. Please try again later.');
  }
}

function incrementBucket(map: Map<string, AttemptBucket>, key: string, lockoutThreshold: number, now: number): void {
  const existing = map.get(key);
  if (!existing || now - existing.windowStart > WINDOW_MS) {
    map.set(key, { count: 1, windowStart: now, lockedUntil: 0 });
    return;
  }
  existing.count += 1;
  if (existing.count >= lockoutThreshold) {
    existing.lockedUntil = now + LOCKOUT_MS;
  }
}

async function checkPostgresBucket(
  principal: string,
  maxAttempts: number,
  recordOnly: boolean
): Promise<boolean | null> {
  const db = adminClient();
  if (!db) return null;
  const { data, error } = await db.rpc('check_invite_rate_limit', {
    p_principal: principal,
    p_max_attempts: maxAttempts,
    p_window_seconds: WINDOW_SECONDS,
    p_lockout_seconds: LOCKOUT_SECONDS,
    p_record_only: recordOnly,
  });
  if (error) {
    console.error('[rate-limit] Postgres check failed, falling back to in-memory:', error.message);
    return null;
  }
  return Boolean(data);
}

export async function enforceInviteRateLimit(request: Request, userId?: string | null): Promise<void> {
  const ip = extractClientIp(request);
  const principals = [
    { key: `ip:${ip}`, max: MAX_ATTEMPTS },
    { key: `fail:ip:${ip}`, max: LOCKOUT_FAILURES },
  ];
  if (userId) {
    principals.push(
      { key: `usr:${userId}`, max: MAX_ATTEMPTS },
      { key: `fail:usr:${userId}`, max: LOCKOUT_FAILURES }
    );
  }

  // Try Postgres-backed rate limit first when adminClient is configured
  const db = adminClient();
  if (db) {
    const ipAllowed = await checkPostgresBucket(`ip:${ip}`, MAX_ATTEMPTS, false);
    const ipFailAllowed = await checkPostgresBucket(`fail:ip:${ip}`, LOCKOUT_FAILURES, false);
    if (ipAllowed === false || ipFailAllowed === false) {
      throw new ApiError(429, 'rate_limited', 'Too many invitation attempts. Please try again later.');
    }
    if (userId) {
      const usrAllowed = await checkPostgresBucket(`usr:${userId}`, MAX_ATTEMPTS, false);
      const usrFailAllowed = await checkPostgresBucket(`fail:usr:${userId}`, LOCKOUT_FAILURES, false);
      if (usrAllowed === false || usrFailAllowed === false) {
        throw new ApiError(429, 'rate_limited', 'Too many invitation attempts. Please try again later.');
      }
    }
    if (ipAllowed !== null) return;
  }

  const now = Date.now();
  checkBucket(attemptBuckets, `ip:${ip}`, MAX_ATTEMPTS, now);
  checkBucket(failureBuckets, `fail:ip:${ip}`, LOCKOUT_FAILURES, now);
  incrementBucket(attemptBuckets, `ip:${ip}`, MAX_ATTEMPTS + 1, now);

  if (userId) {
    checkBucket(attemptBuckets, `usr:${userId}`, MAX_ATTEMPTS, now);
    checkBucket(failureBuckets, `fail:usr:${userId}`, LOCKOUT_FAILURES, now);
    incrementBucket(attemptBuckets, `usr:${userId}`, MAX_ATTEMPTS + 1, now);
  }
}

export async function recordInviteFailure(request: Request, userId?: string | null): Promise<void> {
  const ip = extractClientIp(request);
  const db = adminClient();
  if (db) {
    await checkPostgresBucket(`fail:ip:${ip}`, LOCKOUT_FAILURES, true);
    if (userId) {
      await checkPostgresBucket(`fail:usr:${userId}`, LOCKOUT_FAILURES, true);
    }
    return;
  }

  const now = Date.now();
  incrementBucket(failureBuckets, `fail:ip:${ip}`, LOCKOUT_FAILURES, now);
  if (userId) {
    incrementBucket(failureBuckets, `fail:usr:${userId}`, LOCKOUT_FAILURES, now);
  }
}

export function resetInviteRateLimitForTests(): void {
  attemptBuckets.clear();
  failureBuckets.clear();
}
