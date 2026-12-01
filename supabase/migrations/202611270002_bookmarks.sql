-- Bookmarks module: personal song and section bookmarks
create table if not exists public.bookmarks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chart_id text not null,
  section_id text null,
  bar_id text null,
  title text null,
  note text null,
  target_label text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bookmarks_user_idx on public.bookmarks (user_id, updated_at desc);
create index if not exists bookmarks_chart_idx on public.bookmarks (chart_id);

-- Enforce one whole-song bookmark per user and chart,
-- and one bookmark per user, chart, and stable section ID.
create unique index if not exists bookmarks_user_chart_whole_uidx
  on public.bookmarks (user_id, chart_id)
  where section_id is null;

create unique index if not exists bookmarks_user_chart_section_uidx
  on public.bookmarks (user_id, chart_id, section_id)
  where section_id is not null;

alter table public.bookmarks enable row level security;

drop policy if exists "bookmarks_select_own" on public.bookmarks;
create policy "bookmarks_select_own"
  on public.bookmarks
  for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "bookmarks_insert_own" on public.bookmarks;
create policy "bookmarks_insert_own"
  on public.bookmarks
  for insert
  to authenticated
  with check (user_id = auth.uid());

drop policy if exists "bookmarks_update_own" on public.bookmarks;
create policy "bookmarks_update_own"
  on public.bookmarks
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "bookmarks_delete_own" on public.bookmarks;
create policy "bookmarks_delete_own"
  on public.bookmarks
  for delete
  to authenticated
  using (user_id = auth.uid());
