-- Persist session-scoped live overrides (concert key transpositions and in-session chart/lyric edits)
-- across serverless instances and connected band devices.

alter table public.live_sessions
  add column if not exists overrides jsonb not null default '{}'::jsonb;
