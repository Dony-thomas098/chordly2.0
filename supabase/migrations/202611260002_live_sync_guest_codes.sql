-- Session codes and authenticated guest access for Live Sync.

alter table public.live_sessions
  add column if not exists join_code text;

create unique index if not exists live_sessions_active_join_code_idx
  on public.live_sessions(join_code)
  where deleted_at is null and join_code is not null;

create table if not exists public.live_session_guests (
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  preferred_view text not null default 'chords' check (preferred_view in ('chords', 'lyrics')),
  joined_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (session_id, user_id)
);

alter table public.live_session_guests enable row level security;
revoke all on public.live_session_guests from public, anon, authenticated;
grant select, update, delete on public.live_session_guests to authenticated;

drop policy if exists live_session_guests_read_own on public.live_session_guests;
create policy live_session_guests_read_own on public.live_session_guests
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists live_session_guests_update_own on public.live_session_guests;
create policy live_session_guests_update_own on public.live_session_guests
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists live_session_guests_delete_own on public.live_session_guests;
create policy live_session_guests_delete_own on public.live_session_guests
  for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists live_session_guests_host_manage on public.live_session_guests;
create policy live_session_guests_host_manage on public.live_session_guests
  for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));

notify pgrst, 'reload schema';
