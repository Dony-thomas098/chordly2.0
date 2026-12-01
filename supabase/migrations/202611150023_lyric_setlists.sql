create function private.is_band_singer(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid() and m.musical_role = 'singer' and w.kind = 'band')
$$;
revoke execute on function private.is_band_singer(uuid) from public, anon;
grant execute on function private.is_band_singer(uuid) to authenticated;

alter table public.lyric_sheets add unique (workspace_id,id);
create table public.lyric_setlists (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  revision integer not null default 1,
  unique (workspace_id,id)
);
create table public.lyric_setlist_items (
  workspace_id uuid not null,
  setlist_id uuid not null,
  sheet_id uuid not null,
  position integer not null check (position between 1 and 200),
  primary key (setlist_id,position),
  unique (setlist_id,sheet_id),
  foreign key (workspace_id,setlist_id) references public.lyric_setlists(workspace_id,id) on delete cascade,
  foreign key (workspace_id,sheet_id) references public.lyric_sheets(workspace_id,id)
);
create index lyric_setlist_items_sheet on public.lyric_setlist_items(workspace_id,sheet_id);
alter table public.lyric_setlists enable row level security;
alter table public.lyric_setlist_items enable row level security;
revoke all on public.lyric_setlists, public.lyric_setlist_items from public, anon, authenticated;
grant select on public.lyric_setlists, public.lyric_setlist_items to authenticated;
create policy lyric_setlists_read on public.lyric_setlists for select to authenticated
  using (private.is_band_singer(workspace_id));
create policy lyric_setlist_items_read on public.lyric_setlist_items for select to authenticated
  using (private.is_band_singer(workspace_id));

create function public.save_lyric_setlist(workspace uuid, title text, songs uuid[], target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare saved public.lyric_setlists;
begin
  if not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if not coalesce((public.lyrics_command(workspace,'read','{}')->>'editable')::boolean,false)
    then raise sqlstate 'PT403'; end if;
  if songs is null or cardinality(songs) not between 1 and 200
    or cardinality(songs) <> (select count(distinct item) from unnest(songs) as entries(item))
    then raise sqlstate 'PT400'; end if;
  if target is null then
    insert into public.lyric_setlists(workspace_id,name) values(workspace,btrim(title)) returning * into saved;
  else
    update public.lyric_setlists set name = btrim(title), revision = revision + 1
      where id = target and workspace_id = workspace and revision = expected_revision returning * into saved;
    if not found then raise sqlstate 'PT409'; end if;
    delete from public.lyric_setlist_items where setlist_id = saved.id;
  end if;
  insert into public.lyric_setlist_items(workspace_id,setlist_id,sheet_id,position)
    select workspace,saved.id,song,position from unnest(songs) with ordinality as ordered(song,position);
  return to_jsonb(saved) || jsonb_build_object('songs',songs);
end;
$$;
revoke execute on function public.save_lyric_setlist(uuid,text,uuid[],uuid,integer) from public, anon;
grant execute on function public.save_lyric_setlist(uuid,text,uuid[],uuid,integer) to authenticated;

create function public.delete_lyric_setlist(workspace uuid, target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if not coalesce((public.lyrics_command(workspace,'read','{}')->>'editable')::boolean,false)
    then raise sqlstate 'PT403'; end if;
  delete from public.lyric_setlists
    where workspace_id = workspace and id = target and revision = expected_revision;
  if not found then raise sqlstate 'PT409'; end if;
  return '{}'::jsonb;
end;
$$;
revoke execute on function public.delete_lyric_setlist(uuid,uuid,integer) from public, anon;
grant execute on function public.delete_lyric_setlist(uuid,uuid,integer) to authenticated;
