alter table public.lyric_sheets add column trashed_at timestamptz;
alter policy lyric_sheets_read on public.lyric_sheets to authenticated
  using (trashed_at is null and private.member_role(workspace_id) is not null);

create or replace function public.lyrics_command(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  editable boolean;
  folder public.lyric_folders;
  sheet public.lyric_sheets;
  target uuid;
  can_purge boolean;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action not in ('read','trash-list') then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;
  select exists(
    select 1 from public.workspace_members m
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and m.musical_role = 'singer' and m.role in ('owner','admin','editor')
  ) into editable;
  can_purge := coalesce(private.member_role(workspace) in ('owner','admin'),false);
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
  case action
    when 'create-folder' then
      insert into public.lyric_folders(workspace_id,parent_id,name)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'name')) returning * into folder;
      return to_jsonb(folder);
    when 'create-sheet' then
      insert into public.lyric_sheets(workspace_id,folder_id,title,lyrics)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'title'),input->>'lyrics') returning * into sheet;
      return to_jsonb(sheet);
    when 'update-sheet' then
      update public.lyric_sheets set title = btrim(input->>'title'), lyrics = input->>'lyrics', revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is null and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'delete-sheet', 'trash-sheet' then
      update public.lyric_sheets set trashed_at = clock_timestamp(), revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is null
          and revision = (input->>'revision')::integer;
      if not found then raise sqlstate 'PT409'; end if;
    when 'restore-sheet' then
      update public.lyric_sheets set trashed_at = null, revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is not null
          and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'purge-sheet' then
      perform 1 from public.lyric_sheets where id = target and workspace_id = workspace
        and trashed_at is not null and revision = (input->>'revision')::integer;
      if not found or exists (select 1 from public.lyric_rehearsals
        where workspace_id = workspace and sheet_id = target) then raise sqlstate 'PT409'; end if;
      update public.lyric_setlists l set revision = revision + 1
        where l.workspace_id = workspace and exists (select 1 from public.lyric_setlist_items i
          where i.setlist_id = l.id and i.sheet_id = target);
      delete from public.lyric_setlist_items where workspace_id = workspace and sheet_id = target;
      delete from public.lyric_sheets where workspace_id = workspace and id = target;
    when 'delete-folder' then
      delete from public.lyric_folders where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
    else raise sqlstate 'PT400';
  end case;
  return '{}'::jsonb;
end;
$$;

create or replace function public.lyric_rehearsal(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rehearsal public.lyric_rehearsals;
  list public.lyric_setlists;
  sheet public.lyric_sheets;
  song_ids uuid[];
  saved_song_ids uuid[];
  song_index integer;
  actor uuid := auth.uid();
begin
  if not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace for update;
    if not found or not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  end if;
  select * into rehearsal from public.lyric_rehearsals where workspace_id = workspace;
  if rehearsal.id is not null and not exists (
    select 1 from public.workspace_members where workspace_id = workspace and user_id = rehearsal.host_id and musical_role = 'singer'
  ) then
    if action = 'start' then delete from public.lyric_rehearsals where workspace_id = workspace; end if;
    rehearsal := null;
  end if;
  if action = 'start' then
    if rehearsal.id is not null then raise sqlstate 'PT409'; end if;
    insert into public.lyric_rehearsals(workspace_id,setlist_id,host_id,sheet_id)
      select workspace,i.setlist_id,actor,i.sheet_id from public.lyric_setlist_items i join public.lyric_sheets s on s.id = i.sheet_id
      where s.trashed_at is null and i.workspace_id = workspace and i.setlist_id = (input->>'setlistId')::uuid
      order by i.position limit 1 returning * into rehearsal;
    if not found then raise sqlstate 'PT404'; end if;
  elsif action in ('move','end') then
    if rehearsal.id is null or rehearsal.id is distinct from (input->>'sessionId')::uuid
      or rehearsal.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if rehearsal.host_id <> actor then raise sqlstate 'PT403'; end if;
    if action = 'end' then
      delete from public.lyric_rehearsals where workspace_id = workspace;
      return '{"session":null}';
    end if;
    if not exists (select 1 from public.lyric_setlist_items i join public.lyric_sheets s on s.id = i.sheet_id
      where s.trashed_at is null and i.workspace_id = workspace
      and i.setlist_id = rehearsal.setlist_id and i.sheet_id = (input->>'sheetId')::uuid)
      then raise sqlstate 'PT409'; end if;
    update public.lyric_rehearsals set sheet_id = (input->>'sheetId')::uuid, revision = revision + 1
      where workspace_id = workspace returning * into rehearsal;
  elsif action <> 'read' then raise sqlstate 'PT400';
  end if;

  if rehearsal.id is null then return '{"session":null}'; end if;
  select * into list from public.lyric_setlists where workspace_id = workspace and id = rehearsal.setlist_id;
  select array_agg(i.sheet_id order by i.position),
    array_agg(i.sheet_id order by i.position) filter (where s.trashed_at is null or i.sheet_id = rehearsal.sheet_id)
    into saved_song_ids, song_ids
    from public.lyric_setlist_items i join public.lyric_sheets s on s.id = i.sheet_id
    where i.workspace_id = workspace and i.setlist_id = rehearsal.setlist_id;
  if song_ids is null then return '{"session":null}'; end if;
  song_index := coalesce(array_position(song_ids,rehearsal.sheet_id),1);
  select * into sheet from public.lyric_sheets where workspace_id = workspace and id = song_ids[song_index];
  return jsonb_build_object('session',jsonb_build_object(
    'id',rehearsal.id,'host',rehearsal.host_id = actor,'revision',rehearsal.revision,
    'list',to_jsonb(list) || jsonb_build_object('songs',saved_song_ids),'playableSongs',song_ids,'index',song_index - 1,'song',to_jsonb(sheet)
  ));
end;
$$;
