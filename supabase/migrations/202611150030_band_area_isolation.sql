-- Band Workspace Isolation: Separate Chords and Lyrics Areas
-- Grants are stored on membership, independent of musical roles.

alter table public.workspace_members
  add column if not exists chords_access boolean not null default false,
  add column if not exists lyrics_access boolean not null default false,
  add column if not exists chords_admin boolean not null default false,
  add column if not exists lyrics_admin boolean not null default false;

-- Backfill existing data
update public.workspace_members
set chords_access = true, lyrics_access = true, chords_admin = true, lyrics_admin = true
where role = 'owner' or workspace_id in (select id from public.workspaces where kind = 'personal');

update public.workspace_members
set chords_access = true, chords_admin = (role in ('owner','admin'))
where musical_role = 'instrument' and role <> 'owner' and workspace_id in (select id from public.workspaces where kind = 'band');

update public.workspace_members
set lyrics_access = true, lyrics_admin = (role in ('owner','admin'))
where musical_role = 'singer' and role <> 'owner' and workspace_id in (select id from public.workspaces where kind = 'band');

-- Add consistency check constraints
alter table public.workspace_members
  drop constraint if exists member_chords_admin_has_access,
  add constraint member_chords_admin_has_access check (not chords_admin or chords_access);

alter table public.workspace_members
  drop constraint if exists member_lyrics_admin_has_access,
  add constraint member_lyrics_admin_has_access check (not lyrics_admin or lyrics_access);

-- Area access check functions
create or replace function private.has_chords_access(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or m.role = 'owner' or m.chords_access = true)
  )
$$;
revoke execute on function private.has_chords_access(uuid) from public, anon;
grant execute on function private.has_chords_access(uuid) to authenticated;

create or replace function private.has_lyrics_access(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or m.role = 'owner' or m.lyrics_access = true)
  )
$$;
revoke execute on function private.has_lyrics_access(uuid) from public, anon;
grant execute on function private.has_lyrics_access(uuid) to authenticated;

create or replace function private.can_manage_chords(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or m.role = 'owner' or (m.chords_access = true and (m.chords_admin = true or m.role in ('owner','admin','editor'))))
  )
$$;
revoke execute on function private.can_manage_chords(uuid) from public, anon;
grant execute on function private.can_manage_chords(uuid) to authenticated;

create or replace function private.can_manage_lyrics(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or m.role = 'owner' or (m.lyrics_access = true and (m.lyrics_admin = true or m.role in ('owner','admin','editor'))))
  )
$$;
revoke execute on function private.can_manage_lyrics(uuid) from public, anon;
grant execute on function private.can_manage_lyrics(uuid) to authenticated;

-- Replace chart editor check with area-based check
create or replace function private.can_edit_charts(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_chords(workspace)
$$;

-- Update RLS policies for Chords Area
drop policy if exists charts_read on public.charts;
create policy charts_read on public.charts for select to authenticated
  using (private.has_chords_access(workspace_id));

drop policy if exists folders_read on public.folders;
create policy folders_read on public.folders for select to authenticated
  using (private.has_chords_access(workspace_id));

drop policy if exists setlists_read on public.setlists;
create policy setlists_read on public.setlists for select to authenticated
  using (private.has_chords_access(workspace_id));

drop policy if exists setlist_items_read on public.setlist_items;
create policy setlist_items_read on public.setlist_items for select to authenticated
  using (private.has_chords_access(workspace_id));

-- Update RLS policies for Lyrics Area
drop policy if exists lyric_sheets_read on public.lyric_sheets;
create policy lyric_sheets_read on public.lyric_sheets for select to authenticated
  using (private.has_lyrics_access(workspace_id));

drop policy if exists lyric_folders_read on public.lyric_folders;
create policy lyric_folders_read on public.lyric_folders for select to authenticated
  using (private.has_lyrics_access(workspace_id));

drop policy if exists lyric_setlists_read on public.lyric_setlists;
create policy lyric_setlists_read on public.lyric_setlists for select to authenticated
  using (private.has_lyrics_access(workspace_id));

drop policy if exists lyric_setlist_items_read on public.lyric_setlist_items;
create policy lyric_setlist_items_read on public.lyric_setlist_items for select to authenticated
  using (private.has_lyrics_access(workspace_id));

-- Update lyrics_command with area-based authorization
create or replace function public.lyrics_command(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  has_access boolean;
  editable boolean;
  folder public.lyric_folders;
  sheet public.lyric_sheets;
  target uuid;
  can_purge boolean;
  linked_chart uuid;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;

  has_access := private.has_lyrics_access(workspace);
  if not has_access then raise sqlstate 'PT403'; end if;

  if action not in ('read','trash-list') then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;

  editable := private.can_manage_lyrics(workspace);
  can_purge := coalesce(private.member_role(workspace) = 'owner' or (
    select lyrics_admin from public.workspace_members where workspace_id = workspace and user_id = auth.uid()
  ), false);

  if action = 'read' then return jsonb_build_object('editable',editable,'canPurge',can_purge); end if;
  if action = 'trash-list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'folder_id',s.folder_id,
        'revision',s.revision,'trashed_at',s.trashed_at) order by s.trashed_at desc)
      from public.lyric_sheets s where s.workspace_id = workspace and s.trashed_at is not null
    ),'[]'::jsonb);
  end if;
  if action = 'purge-sheet' then
    if not can_purge then raise sqlstate 'PT403'; end if;
  elsif not editable then raise sqlstate 'PT403'; end if;
  target := (input->>'id')::uuid;
  if action in ('create-sheet','update-sheet') and input ? 'chartId' then
    linked_chart := (input->>'chartId')::uuid;
    if linked_chart is not null and not exists (
      select 1 from public.charts
      where workspace_id = workspace and id = linked_chart and trashed_at is null
    ) then raise sqlstate 'PT404'; end if;
  end if;
  case action
    when 'create-folder' then
      insert into public.lyric_folders(workspace_id,parent_id,name)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'name')) returning * into folder;
      return to_jsonb(folder);
    when 'create-sheet' then
      insert into public.lyric_sheets(workspace_id,folder_id,title,lyrics,chart_id)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'title'),input->>'lyrics',linked_chart) returning * into sheet;
      return to_jsonb(sheet);
    when 'update-sheet' then
      update public.lyric_sheets set title = btrim(input->>'title'), lyrics = input->>'lyrics',
        chart_id = linked_chart, revision = revision + 1
        where id = target and workspace_id = workspace and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'delete-sheet' then
      update public.lyric_sheets set trashed_at = now(), revision = revision + 1
        where id = target and workspace_id = workspace and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'restore-sheet' then
      update public.lyric_sheets set trashed_at = null, revision = revision + 1
        where id = target and workspace_id = workspace and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'purge-sheet' then
      delete from public.lyric_setlist_items where workspace_id = workspace and sheet_id = target;
      delete from public.lyric_sheets where id = target and workspace_id = workspace and trashed_at is not null;
      if not found then raise sqlstate 'PT404'; end if;
    when 'delete-folder' then
      delete from public.lyric_folders where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
    else raise sqlstate 'PT400';
  end case;
  return '{}'::jsonb;
end;
$$;

-- Update save_lyric_setlist with area access
create or replace function public.save_lyric_setlist(workspace uuid, title text, songs uuid[], target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare saved public.lyric_setlists;
begin
  if not private.has_lyrics_access(workspace) then raise sqlstate 'PT403'; end if;
  if not private.can_manage_lyrics(workspace) then raise sqlstate 'PT403'; end if;
  perform 1 from public.workspaces where id = workspace for update;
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

-- Update delete_lyric_setlist with area access
create or replace function public.delete_lyric_setlist(workspace uuid, target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_lyrics_access(workspace) then raise sqlstate 'PT403'; end if;
  if not private.can_manage_lyrics(workspace) then raise sqlstate 'PT403'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  delete from public.lyric_setlist_items where workspace_id = workspace and setlist_id = target;
  delete from public.lyric_setlists where workspace_id = workspace and id = target and revision = expected_revision;
  if not found then raise sqlstate 'PT409'; end if;
  return '{}'::jsonb;
end;
$$;

-- Recreate band_member_directory to expose area grants
drop function if exists public.band_member_directory(uuid);
create function public.band_member_directory(workspace uuid)
returns table(
  user_id uuid,
  role text,
  musical_role text,
  instrument text,
  display_name text,
  email text,
  chords_access boolean,
  lyrics_access boolean,
  chords_admin boolean,
  lyrics_admin boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(private.member_role(workspace), '') not in ('owner','admin')
    or not exists (select 1 from public.workspaces w where w.id = workspace and w.kind = 'band')
    then raise sqlstate 'PT403'; end if;

  return query
    select m.user_id, m.role, m.musical_role, m.instrument,
      coalesce(nullif(left(btrim(u.raw_user_meta_data->>'full_name'),80),''),
        nullif(left(split_part(u.email,'@',1),80),''), 'Band member'),
      u.email::text,
      m.chords_access, m.lyrics_access, m.chords_admin, m.lyrics_admin
    from public.workspace_members m join auth.users u on u.id = m.user_id
    where m.workspace_id = workspace
    order by 5, m.user_id;
end;
$$;
revoke execute on function public.band_member_directory(uuid) from public, anon;
grant execute on function public.band_member_directory(uuid) to authenticated;

-- Dedicated Band Owner Area Permissions Management
create or replace function public.update_member_area_permissions(
  workspace uuid,
  target_user uuid,
  chords_access boolean,
  lyrics_access boolean,
  chords_admin boolean,
  lyrics_admin boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  target_role text;
  final_chords_admin boolean := coalesce(chords_admin, false);
  final_lyrics_admin boolean := coalesce(lyrics_admin, false);
  final_chords_access boolean := coalesce(chords_access, false) or final_chords_admin;
  final_lyrics_access boolean := coalesce(lyrics_access, false) or final_lyrics_admin;
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  select role into actor_role from public.workspace_members where workspace_id = workspace and user_id = actor;
  if actor_role is null or actor_role <> 'owner' then raise sqlstate 'PT403'; end if;

  select role into target_role from public.workspace_members where workspace_id = workspace and user_id = target_user;
  if target_role is null then raise sqlstate 'PT404'; end if;

  -- Owner always retains full access
  if target_role = 'owner' then
    final_chords_access := true;
    final_lyrics_access := true;
    final_chords_admin := true;
    final_lyrics_admin := true;
  end if;

  update public.workspace_members
  set chords_access = final_chords_access,
      lyrics_access = final_lyrics_access,
      chords_admin = final_chords_admin,
      lyrics_admin = final_lyrics_admin
  where workspace_id = workspace and user_id = target_user;

  insert into private.workspace_audit(workspace_id, actor_id, operation, subject_id)
  values(workspace, actor, 'update-area-permissions', target_user);

  return jsonb_build_object(
    'user_id', target_user,
    'chords_access', final_chords_access,
    'lyrics_access', final_lyrics_access,
    'chords_admin', final_chords_admin,
    'lyrics_admin', final_lyrics_admin
  );
end;
$$;
revoke execute on function public.update_member_area_permissions(uuid,uuid,boolean,boolean,boolean,boolean) from public, anon;
grant execute on function public.update_member_area_permissions(uuid,uuid,boolean,boolean,boolean,boolean) to authenticated;
