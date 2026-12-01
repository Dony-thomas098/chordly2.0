alter table public.live_sessions
  add column source_setlist_id uuid,
  add column finish_removed_song boolean not null default false,
  drop constraint live_sessions_songs_check,
  add constraint live_sessions_songs_check check (cardinality(songs) between 1 and 201);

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
        select i.chart_id from public.setlist_items i where i.setlist_id = s.id order by i.position
      ),s.id from public.setlists s where s.workspace_id = workspace and s.id = (input->>'setlistId')::uuid
        and exists (select 1 from public.setlist_items i where i.setlist_id = s.id)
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
    playing_position := array_position(songs, playing);
    update public.live_sessions set
      setlist_name = saved.name,
      songs = case when playing_position is null then array_prepend(playing,songs) else songs end,
      song_index = coalesce(playing_position,1),
      finish_removed_song = playing_position is null,
      revision = revision + 1
      where id = live.id;
  end if;
  return to_jsonb(saved) || jsonb_build_object('songs',songs);
end;
$$;
