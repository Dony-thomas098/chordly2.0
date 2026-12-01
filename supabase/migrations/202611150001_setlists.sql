create table public.setlists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  revision integer not null default 1,
  unique (workspace_id,id)
);
create table public.setlist_items (
  workspace_id uuid not null,
  setlist_id uuid not null,
  chart_id uuid not null,
  position integer not null check (position between 1 and 200),
  primary key (setlist_id,position),
  foreign key (workspace_id,setlist_id) references public.setlists(workspace_id,id) on delete cascade,
  foreign key (workspace_id,chart_id) references public.charts(workspace_id,id)
);
alter table public.setlists enable row level security;
alter table public.setlist_items enable row level security;
revoke all on public.setlists, public.setlist_items from public, anon, authenticated;
grant select on public.setlists, public.setlist_items to authenticated;
create policy setlist_read on public.setlists for select to authenticated
  using (private.member_role(workspace_id) is not null);
create policy setlist_item_read on public.setlist_items for select to authenticated
  using (private.member_role(workspace_id) is not null);

create function public.save_setlist(workspace uuid, title text, songs uuid[], target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare saved public.setlists;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
  if songs is null or cardinality(songs) > 200 then raise sqlstate 'PT400'; end if;
  if target is null then
    insert into public.setlists(workspace_id,name) values(workspace,btrim(title)) returning * into saved;
  else
    update public.setlists set name = btrim(title), revision = revision + 1
      where id = target and workspace_id = workspace and revision = expected_revision returning * into saved;
    if not found then
      if exists(select 1 from public.setlists where id = target and workspace_id = workspace)
        then raise sqlstate 'PT409'; end if;
      raise sqlstate 'PT404';
    end if;
    delete from public.setlist_items where setlist_id = saved.id;
  end if;
  insert into public.setlist_items(workspace_id,setlist_id,chart_id,position)
    select workspace,saved.id,song,ordinality from unnest(songs) with ordinality as ordered(song,ordinality);
  return to_jsonb(saved) || jsonb_build_object('songs',songs);
end;
$$;
revoke execute on function public.save_setlist(uuid,text,uuid[],uuid,integer) from public, anon;
grant execute on function public.save_setlist(uuid,text,uuid[],uuid,integer) to authenticated;
