-- Persist live_sessions.expires_at so expired sessions cannot be resurrected across workers.

alter table public.live_sessions
  add column if not exists expires_at timestamptz;

notify pgrst, 'reload schema';
