create table public.lyric_favorites (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  workspace_id uuid not null,
  sheet_id uuid not null,
  primary key (user_id, workspace_id, sheet_id),
  foreign key (workspace_id, sheet_id) references public.lyric_sheets(workspace_id,id) on delete cascade
);
create index lyric_favorites_sheet on public.lyric_favorites(workspace_id,sheet_id);
alter table public.lyric_favorites enable row level security;
revoke all on public.lyric_favorites from public, anon, authenticated;
grant select, insert, delete on public.lyric_favorites to authenticated;
create policy own_lyric_favorites on public.lyric_favorites for all to authenticated
  using (user_id = (select auth.uid()) and private.is_band_singer(workspace_id))
  with check (user_id = (select auth.uid()) and private.is_band_singer(workspace_id));
