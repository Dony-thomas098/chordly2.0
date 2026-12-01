alter table public.charts
  add column trashed_at timestamptz,
  add column trashed_by uuid,
  add column trashed_by_name text;

alter policy chart_read on public.charts to authenticated using (
  trashed_at is null and private.member_role(workspace_id) is not null
);

create or replace function private.can_edit_charts(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'band' or (m.role in ('owner','admin','editor') and m.musical_role = 'instrument'))
  )
$$;

create function private.can_edit_workspace_assets(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workspace_members where workspace_id = workspace
    and user_id = auth.uid() and role in ('owner','admin','editor') and musical_role = 'instrument')
$$;
alter policy workspace_asset_insert on storage.objects with check (bucket_id = 'workspace-assets'
  and private.can_edit_workspace_assets(private.asset_workspace(name)));
alter policy workspace_asset_delete on storage.objects using (bucket_id = 'workspace-assets'
  and private.can_edit_workspace_assets(private.asset_workspace(name)));
revoke execute on function private.can_edit_workspace_assets(uuid) from public, anon;
grant execute on function private.can_edit_workspace_assets(uuid) to authenticated;

create function public.chart_trash(workspace uuid, action text, target uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  actor_name text;
  saved public.charts;
  live public.live_sessions;
  affected jsonb;
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action in ('trash','restore') then
    perform 1 from public.workspaces where id = workspace for update;
  end if;
  actor_role := private.member_role(workspace);
  if actor_role is null then raise sqlstate 'PT404'; end if;

  if action = 'purge' then
    return public.delete_library_item(workspace,'charts',target);
  end if;

  if action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id',c.id,'title',c.title,'trashed_at',c.trashed_at,
        'trashed_by_name',c.trashed_by_name,'folder_name',f.name) order by c.trashed_at desc)
      from public.charts c left join public.folders f on f.workspace_id = workspace and f.id = c.folder_id
      where c.workspace_id = workspace and c.trashed_at is not null
    ),'[]'::jsonb);
  end if;

  select * into saved from public.charts where workspace_id = workspace and id = target;
  if not found then raise sqlstate 'PT404'; end if;
  if action = 'usage' then
    if saved.trashed_at is not null then raise sqlstate 'PT404'; end if;
    select coalesce(jsonb_agg(s.name order by s.name),'[]'::jsonb) into affected
      from public.setlists s where s.workspace_id = workspace and exists (
        select 1 from public.setlist_items i where i.setlist_id = s.id and i.chart_id = target
      );
    return affected;
  end if;

  if not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
  if action = 'trash' then
    if saved.trashed_at is not null then return '{}'::jsonb; end if;
    select coalesce(nullif(btrim(raw_user_meta_data->>'full_name'),''), nullif(split_part(email,'@',1),''), 'Band member')
      into actor_name from auth.users where id = actor;
    update public.charts set trashed_at = clock_timestamp(), trashed_by = actor,
      trashed_by_name = left(actor_name,80), revision = revision + 1 where id = target;

    select * into live from public.live_sessions where workspace_id = workspace;
    if found and target = any(live.songs) then
      update public.live_sessions set
        songs = array(select song from unnest(live.songs) with ordinality as q(song, pos)
          where song <> target or pos = live.song_index order by pos),
        song_index = live.song_index - (select count(*)::integer
          from unnest(live.songs) with ordinality as q(song, pos) where song = target and pos < live.song_index),
        finish_removed_song = finish_removed_song or live.songs[live.song_index] = target,
        revision = revision + 1 where id = live.id;
    end if;
    -- Advance setlist revisions so a stale editor sees the availability change.
    update public.setlists s set revision = revision + 1 where s.workspace_id = workspace and exists (
      select 1 from public.setlist_items i where i.setlist_id = s.id and i.chart_id = target
    );
    return '{}'::jsonb;
  elsif action = 'restore' then
    if saved.trashed_at is not null then
      update public.charts set trashed_at = null, trashed_by = null, trashed_by_name = null,
        revision = revision + 1 where id = target returning * into saved;
    end if;
    return to_jsonb(saved);
  end if;
  raise sqlstate 'PT400';
end;
$$;

revoke execute on function public.chart_trash(uuid,text,uuid) from public, anon;
grant execute on function public.chart_trash(uuid,text,uuid) to authenticated;

create or replace function public.delete_library_item(workspace uuid, resource text, target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if coalesce(private.member_role(workspace),'') not in ('owner','admin') then raise sqlstate 'PT403'; end if;
  if resource = 'charts' then
    if not exists (select 1 from public.charts where workspace_id = workspace and id = target
      and trashed_at is not null) then raise sqlstate 'PT409'; end if;
    if exists (select 1 from public.live_sessions where workspace_id = workspace
      and songs[song_index] = target) then raise sqlstate 'PT409'; end if;
    update public.setlists set revision = revision + 1
      where workspace_id = workspace and id in (
        select setlist_id from public.setlist_items where workspace_id = workspace and chart_id = target
      );
    delete from public.setlist_items where workspace_id = workspace and chart_id = target;
    delete from public.charts where workspace_id = workspace and id = target;
  elsif resource = 'setlists' then
    delete from public.setlists where workspace_id = workspace and id = target;
  else
    raise sqlstate 'PT400';
  end if;
  if not found then raise sqlstate 'PT404'; end if;
  return '{}'::jsonb;
end;
$$;

create function private.reject_trashed_chart_edits()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.trashed_at is not null and new.trashed_at is not null then
    raise sqlstate 'PT409';
  end if;
  return new;
end;
$$;

create trigger reject_trashed_chart_edits before update on public.charts
  for each row execute function private.reject_trashed_chart_edits();

create or replace function public.band_live(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session public.live_sessions;
  chart public.charts;
  host_disconnected boolean;
  destination integer;
  actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found then raise sqlstate 'PT404'; end if;
    if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;

  select * into session from public.live_sessions where workspace_id = workspace;
  if session.id is not null and not exists (
    select 1 from public.workspace_members where workspace_id = workspace and user_id = session.host_id
  ) and not exists (
    select 1 from public.workspace_members where workspace_id = workspace and user_id = session.backup_host_id
  ) then
    if action <> 'read' then delete from public.live_sessions where workspace_id = workspace; end if;
    session := null;
  end if;

  if action = 'heartbeat' then
    if session.id = (input->>'sessionId')::uuid and session.host_id = actor then
      update public.live_sessions set host_last_seen_at = clock_timestamp()
        where workspace_id = workspace returning * into session;
    end if;
  elsif action = 'start' then
    if session.id is not null then raise sqlstate 'PT409'; end if;
    insert into public.live_sessions(workspace_id,host_id,setlist_name,songs,source_setlist_id)
      select workspace,actor,s.name,array(
        select i.chart_id from public.setlist_items i join public.charts c on c.id = i.chart_id
        where i.setlist_id = s.id and c.trashed_at is null order by i.position
      ),s.id from public.setlists s where s.workspace_id = workspace and s.id = (input->>'setlistId')::uuid
        and exists (select 1 from public.setlist_items i join public.charts c on c.id = i.chart_id
          where i.setlist_id = s.id and c.trashed_at is null)
      returning * into session;
    if not found then raise sqlstate 'PT404'; end if;
  elsif action in ('assign-backup','take-over') then
    if session.id is null or session.id is distinct from (input->>'sessionId')::uuid
      or session.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if action = 'assign-backup' then
      if session.host_id <> actor then raise sqlstate 'PT403'; end if;
      if input->>'userId' is not null and ((input->>'userId')::uuid = actor or not exists (
        select 1 from public.workspace_members where workspace_id = workspace and user_id = (input->>'userId')::uuid
      )) then raise sqlstate 'PT400'; end if;
      update public.live_sessions set backup_host_id = (input->>'userId')::uuid, revision = revision + 1
        where workspace_id = workspace returning * into session;
    else
      if session.backup_host_id is distinct from actor then raise sqlstate 'PT403'; end if;
      if not (session.host_last_seen_at <= clock_timestamp() - interval '20 seconds' or not exists (
        select 1 from public.workspace_members where workspace_id = workspace and user_id = session.host_id
      )) then raise sqlstate 'PT409'; end if;
      update public.live_sessions set host_id = actor, backup_host_id = null,
        host_last_seen_at = clock_timestamp(), revision = revision + 1
        where workspace_id = workspace returning * into session;
    end if;
  elsif action in ('move','end','section') then
    if session.id is null or session.id is distinct from (input->>'sessionId')::uuid then raise sqlstate 'PT409'; end if;
    if session.host_id <> actor then raise sqlstate 'PT403'; end if;
    if action = 'end' then
      delete from public.live_sessions where workspace_id = workspace;
      return '{"session":null}';
    end if;
    if session.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if action = 'section' then
      select * into chart from public.charts where workspace_id = workspace and id = session.songs[session.song_index];
      if not found or chart.revision is distinct from (input->>'chartRevision')::bigint then raise sqlstate 'PT409'; end if;
      if input->>'sectionId' is not null then
        if not exists (select 1 from jsonb_array_elements(chart.content->'sections') as section(value)
          where value->>'id' = input->>'sectionId') then raise sqlstate 'PT400'; end if;
      elsif not exists (
        select 1 from regexp_split_to_table(chart.content->>'text', E'\\r?\\n') with ordinality as lines(line,number)
        where number = (input->>'line')::integer and btrim(line) ~ '^[[][^][]+[]]$'
      ) then raise sqlstate 'PT400'; end if;
      update public.live_sessions set section_id = (input->>'sectionId')::uuid, section_chart_id = chart.id,
        section_line = (input->>'line')::integer, section_chart_revision = chart.revision,
        host_last_seen_at = clock_timestamp(), revision = revision + 1
        where workspace_id = workspace returning * into session;
    else
      destination := (input->>'index')::integer;
      if destination is null or destination not between 1 and cardinality(session.songs)
        or (session.finish_removed_song and destination = session.song_index) then raise sqlstate 'PT400'; end if;
      update public.live_sessions set section_id = null, section_chart_id = null,
        section_line = null, section_chart_revision = null, host_last_seen_at = clock_timestamp(),
        songs = case when session.finish_removed_song then
          session.songs[:session.song_index - 1] || session.songs[session.song_index + 1:]
          else session.songs end,
        song_index = destination - case when session.finish_removed_song and destination > session.song_index then 1 else 0 end,
        finish_removed_song = false, revision = revision + 1
        where workspace_id = workspace returning * into session;
    end if;
  elsif action <> 'read' then raise sqlstate 'PT400';
  end if;

  if session.id is null then return '{"session":null}'; end if;
  host_disconnected := (session.host_last_seen_at <= clock_timestamp() - interval '20 seconds' or not exists (
        select 1 from public.workspace_members where workspace_id = workspace and user_id = session.host_id
      ));
  select * into chart from public.charts where workspace_id = workspace and id = session.songs[session.song_index];
  return jsonb_build_object('session',jsonb_build_object(
    'setlistId',session.source_setlist_id, 'id',session.id,'name',session.setlist_name,'index',session.song_index,
    'count',cardinality(session.songs),'revision',session.revision,'host',session.host_id = actor,
    'backupHostId',case when session.host_id = actor then session.backup_host_id end,
    'isBackupHost',coalesce(session.backup_host_id = actor,false),
    'canTakeOver',coalesce(session.backup_host_id = actor and host_disconnected,false),
    'queuedChartIds',case when session.host_id = actor then to_jsonb(session.songs) else '[]'::jsonb end,
    'sectionId',case when chart.id = session.section_chart_id and exists (
      select 1 from jsonb_array_elements(chart.content->'sections') as section(value)
      where value->>'id' = session.section_id::text
    ) then session.section_id end,
    'sectionLine',case when chart.revision = session.section_chart_revision then session.section_line end,
    'chart',case when chart.id is null then null else to_jsonb(chart) end
  ));
end;
$$;

create or replace function public.save_setlist(workspace uuid, title text, songs uuid[], target uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  saved public.setlists;
  live public.live_sessions;
  playing uuid;
  playing_position integer;
  available_songs uuid[];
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
  select * into live from public.live_sessions
    where workspace_id = workspace and source_setlist_id = saved.id;
  if found then
    playing := live.songs[live.song_index];
    available_songs := array(select song from unnest(songs) with ordinality as q(song,pos)
      join public.charts c on c.id = song where c.trashed_at is null order by pos);
    playing_position := array_position(available_songs, playing);
    update public.live_sessions set
      setlist_name = saved.name,
      songs = case when playing_position is null then array_prepend(playing,available_songs) else available_songs end,
      song_index = coalesce(playing_position,1),
      finish_removed_song = playing_position is null,
      revision = revision + 1
      where id = live.id;
  end if;
  return to_jsonb(saved) || jsonb_build_object('songs',songs);
end;
$$;

create or replace function public.append_live_setlist(workspace uuid, session_id uuid, setlist_id uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_session public.live_sessions;
  added uuid[];
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  select * into current_session from public.live_sessions where workspace_id = workspace and id = session_id;
  if not found then raise sqlstate 'PT404'; end if;
  if current_session.host_id <> auth.uid() then raise sqlstate 'PT403'; end if;
  if current_session.revision is distinct from expected_revision then raise sqlstate 'PT409'; end if;
  select array_agg(i.chart_id order by i.position) into added
    from public.setlist_items i join public.charts c on c.id = i.chart_id and c.trashed_at is null where i.workspace_id = workspace and i.setlist_id = append_live_setlist.setlist_id;
  if added is null then raise sqlstate 'PT404'; end if;
  if cardinality(current_session.songs) + cardinality(added) > 200 then raise sqlstate 'PT400'; end if;
  update public.live_sessions set songs = songs || added, revision = revision + 1 where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;

create or replace function public.append_live_chart(workspace uuid, session_id uuid, chart_id uuid, expected_revision integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_session public.live_sessions;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  select * into current_session from public.live_sessions where workspace_id = workspace and id = session_id;
  if not found then raise sqlstate 'PT404'; end if;
  if current_session.host_id <> auth.uid() then raise sqlstate 'PT403'; end if;
  if current_session.revision is distinct from expected_revision then raise sqlstate 'PT409'; end if;
  if chart_id = any(current_session.songs) then return public.band_live(workspace,'read','{}'); end if;
  if cardinality(current_session.songs) >= 200 then raise sqlstate 'PT400'; end if;
  if not exists (select 1 from public.charts where workspace_id = workspace and id = chart_id and trashed_at is null) then raise sqlstate 'PT404'; end if;
  update public.live_sessions set songs = array_append(songs, chart_id), revision = revision + 1
    where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;
