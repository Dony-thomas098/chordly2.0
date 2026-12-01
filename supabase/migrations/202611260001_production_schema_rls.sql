-- Step 3: Production Schema Alignment, Sync Columns, chart_revisions & RLS Hardening

-- 1. Create chart_revisions table for immutable chart version history
create table if not exists public.chart_revisions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  chart_id uuid not null,
  revision integer not null check (revision > 0),
  title text not null check (char_length(btrim(title)) between 1 and 200),
  content jsonb not null default '{"schemaVersion":1,"sections":[]}'::jsonb,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (chart_id, revision),
  foreign key (workspace_id, chart_id) references public.charts(workspace_id, id) on delete cascade
);

create index if not exists chart_revisions_by_chart
  on public.chart_revisions(workspace_id, chart_id, revision desc);

alter table public.chart_revisions enable row level security;
revoke all on public.chart_revisions from public, anon, authenticated;
grant select on public.chart_revisions to authenticated;

-- 2. Ensure every synced table has id, workspace_id, created_at, updated_at, deleted_at, revision
alter table public.folders
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists revision integer not null default 1;

alter table public.charts
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

alter table public.setlists
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

alter table public.setlist_items
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists revision integer not null default 1;

create unique index if not exists setlist_items_id_key on public.setlist_items(id);

alter table public.live_sessions
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

alter table public.lyric_folders
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists revision integer not null default 1;

alter table public.lyric_sheets
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

alter table public.lyric_setlists
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz;

alter table public.lyric_setlist_items
  add column if not exists id uuid not null default gen_random_uuid(),
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists deleted_at timestamptz,
  add column if not exists revision integer not null default 1;

create unique index if not exists lyric_setlist_items_id_key on public.lyric_setlist_items(id);

-- 3. Automatic updated_at maintenance trigger
create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'folders',
    'charts',
    'chart_revisions',
    'setlists',
    'setlist_items',
    'live_sessions',
    'lyric_folders',
    'lyric_sheets',
    'lyric_setlists',
    'lyric_setlist_items'
  ] loop
    execute format('drop trigger if exists touch_%I_updated_at on public.%I', tbl, tbl);
    execute format(
      'create trigger touch_%I_updated_at before update on public.%I for each row execute function private.touch_updated_at()',
      tbl,
      tbl
    );
  end loop;
end;
$$;

-- 4. Drop legacy permissive SELECT policies (name mismatch from earlier migrations)
drop policy if exists folder_read on public.folders;
drop policy if exists chart_read on public.charts;
drop policy if exists setlist_read on public.setlists;
drop policy if exists setlist_item_read on public.setlist_items;

-- 5. Enforce area-isolated SELECT and write RLS policies on all synced tables
drop policy if exists folders_read on public.folders;
create policy folders_read on public.folders for select to authenticated
  using (deleted_at is null and private.has_chords_access(workspace_id));

drop policy if exists folders_write on public.folders;
create policy folders_write on public.folders for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));

drop policy if exists charts_read on public.charts;
create policy charts_read on public.charts for select to authenticated
  using (deleted_at is null and trashed_at is null and private.has_chords_access(workspace_id));

drop policy if exists charts_write on public.charts;
create policy charts_write on public.charts for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));

drop policy if exists chart_revisions_read on public.chart_revisions;
create policy chart_revisions_read on public.chart_revisions for select to authenticated
  using (deleted_at is null and private.has_chords_access(workspace_id));

drop policy if exists chart_revisions_insert on public.chart_revisions;
create policy chart_revisions_insert on public.chart_revisions for insert to authenticated
  with check (private.can_manage_chords(workspace_id));

drop policy if exists setlists_read on public.setlists;
create policy setlists_read on public.setlists for select to authenticated
  using (deleted_at is null and private.has_chords_access(workspace_id));

drop policy if exists setlists_write on public.setlists;
create policy setlists_write on public.setlists for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));

drop policy if exists setlist_items_read on public.setlist_items;
create policy setlist_items_read on public.setlist_items for select to authenticated
  using (deleted_at is null and private.has_chords_access(workspace_id));

drop policy if exists setlist_items_write on public.setlist_items;
create policy setlist_items_write on public.setlist_items for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));

drop policy if exists lyric_folders_write on public.lyric_folders;
create policy lyric_folders_write on public.lyric_folders for all to authenticated
  using (private.can_manage_lyrics(workspace_id))
  with check (private.can_manage_lyrics(workspace_id));

drop policy if exists lyric_sheets_write on public.lyric_sheets;
create policy lyric_sheets_write on public.lyric_sheets for all to authenticated
  using (private.can_manage_lyrics(workspace_id))
  with check (private.can_manage_lyrics(workspace_id));

drop policy if exists lyric_setlists_write on public.lyric_setlists;
create policy lyric_setlists_write on public.lyric_setlists for all to authenticated
  using (private.can_manage_lyrics(workspace_id))
  with check (private.can_manage_lyrics(workspace_id));

drop policy if exists lyric_setlist_items_write on public.lyric_setlist_items;
create policy lyric_setlist_items_write on public.lyric_setlist_items for all to authenticated
  using (private.can_manage_lyrics(workspace_id))
  with check (private.can_manage_lyrics(workspace_id));

drop policy if exists live_sessions_read on public.live_sessions;
create policy live_sessions_read on public.live_sessions for select to authenticated
  using (deleted_at is null and private.member_role(workspace_id) is not null);

drop policy if exists live_sessions_write on public.live_sessions;
create policy live_sessions_write on public.live_sessions for all to authenticated
  using (private.can_manage_chords(workspace_id))
  with check (private.can_manage_chords(workspace_id));
