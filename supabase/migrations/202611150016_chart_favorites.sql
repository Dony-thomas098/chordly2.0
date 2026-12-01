create table public.chart_favorites (
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  workspace_id uuid not null,
  chart_id uuid not null,
  primary key (user_id, workspace_id, chart_id),
  foreign key (workspace_id, chart_id) references public.charts(workspace_id,id) on delete cascade
);
create index chart_favorites_chart on public.chart_favorites(workspace_id,chart_id);
alter table public.chart_favorites enable row level security;
revoke all on public.chart_favorites from public, anon, authenticated;
grant select, insert, delete on public.chart_favorites to authenticated;
create policy own_chart_favorites on public.chart_favorites for all to authenticated
  using (user_id = (select auth.uid()) and private.member_role(workspace_id) is not null)
  with check (user_id = (select auth.uid()) and private.member_role(workspace_id) is not null);
