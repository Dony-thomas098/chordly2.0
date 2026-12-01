-- Favorites module: personal song-version favorites (chords & lyrics)
create table if not exists public.user_favorites (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  item_id text not null,
  song_id text not null,
  version text not null check (version in ('chords', 'lyrics')),
  title_snapshot text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, item_id, version)
);

create index if not exists user_favorites_user_idx on public.user_favorites (user_id, updated_at desc);
create index if not exists user_favorites_song_idx on public.user_favorites (song_id);

alter table public.user_favorites enable row level security;

drop policy if exists "user_favorites_select_own" on public.user_favorites;
create policy "user_favorites_select_own"
  on public.user_favorites
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "user_favorites_insert_own" on public.user_favorites;
create policy "user_favorites_insert_own"
  on public.user_favorites
  for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "user_favorites_update_own" on public.user_favorites;
create policy "user_favorites_update_own"
  on public.user_favorites
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "user_favorites_delete_own" on public.user_favorites;
create policy "user_favorites_delete_own"
  on public.user_favorites
  for delete
  to authenticated
  using (user_id = auth.uid());
