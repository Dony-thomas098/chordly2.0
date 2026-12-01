-- Reuse the setlist write policy for Live Sync hosts and backup candidates.

create function private.can_manage_chords(workspace uuid, member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = member_id
      and (w.kind = 'personal' or m.role = 'owner' or (m.chords_access = true and (m.chords_admin = true or m.role in ('owner','admin','editor'))))
  )
$$;
revoke execute on function private.can_manage_chords(uuid, uuid) from public, anon, authenticated;

create or replace function private.can_manage_chords(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_manage_chords(workspace, auth.uid())
$$;
revoke execute on function private.can_manage_chords(uuid) from public, anon;
grant execute on function private.can_manage_chords(uuid) to authenticated;

create or replace function public.band_live(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session public.live_sessions;
  chart public.charts;
  host_disconnected boolean;
  destination integer;
  lyrics_view boolean := action = 'lyrics-read';
  chart_payload jsonb;
  actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action is null then raise sqlstate 'PT400'; end if;
  if action = 'heartbeat' and not private.can_manage_chords(workspace) then
    action := 'read';
  end if;
  if lyrics_view then
    if not (private.is_band_singer(workspace) and private.has_lyrics_access(workspace)) then
      raise sqlstate 'PT403';
    end if;
    action := 'read';
  elsif action = 'read' and not private.has_chords_access(workspace) then
    raise sqlstate 'PT403';
  end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found then raise sqlstate 'PT404'; end if;
    if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
    if not private.can_manage_chords(workspace) then
      if action <> 'section' or not (private.is_band_singer(workspace) and private.can_manage_lyrics(workspace)) then
        raise sqlstate 'PT403';
      end if;
      lyrics_view := true;
    end if;
  end if;

  select * into session from public.live_sessions where workspace_id = workspace;
  if session.id is not null and not private.can_manage_chords(workspace, session.host_id)
    and not private.can_manage_chords(workspace, session.backup_host_id) then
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
      if input->>'userId' is not null and ((input->>'userId')::uuid = actor
        or not private.can_manage_chords(workspace, (input->>'userId')::uuid)) then raise sqlstate 'PT400'; end if;
      update public.live_sessions set backup_host_id = (input->>'userId')::uuid, revision = revision + 1
        where workspace_id = workspace returning * into session;
    else
      if session.backup_host_id is distinct from actor then raise sqlstate 'PT403'; end if;
      if not (session.host_last_seen_at <= clock_timestamp() - interval '20 seconds' or not private.can_manage_chords(workspace, session.host_id)) then raise sqlstate 'PT409'; end if;
      update public.live_sessions set host_id = actor, backup_host_id = null,
        host_last_seen_at = clock_timestamp(), revision = revision + 1
        where workspace_id = workspace returning * into session;
    end if;
  elsif action in ('move','end','section') then
    if session.id is null or session.id is distinct from (input->>'sessionId')::uuid then raise sqlstate 'PT409'; end if;
    if (session.host_id <> actor or lyrics_view) and not (
      action = 'section' and private.is_band_singer(workspace) and private.can_manage_lyrics(workspace) and exists (
        select 1 from public.lyric_sheets
        where workspace_id = workspace and chart_id = session.songs[session.song_index] and trashed_at is null
      )
    ) then raise sqlstate 'PT403'; end if;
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
        host_last_seen_at = case when session.host_id = actor then clock_timestamp() else session.host_last_seen_at end,
        section_cue_revision = revision + 1, revision = revision + 1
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
  host_disconnected := (session.host_last_seen_at <= clock_timestamp() - interval '20 seconds' or not private.can_manage_chords(workspace, session.host_id));
  select * into chart from public.charts where workspace_id = workspace and id = session.songs[session.song_index];
  if chart.id is not null then
    chart_payload := to_jsonb(chart);
    if lyrics_view then
      -- Only heading metadata is needed to match a chord cue to a lyric heading.
      chart_payload := jsonb_build_object(
        'id', chart.id, 'title', chart.title, 'revision', chart.revision,
        'content', jsonb_build_object(
          'sections', coalesce((
            select jsonb_agg(jsonb_build_object('id', value->'id', 'name', value->'name') order by position)
            from jsonb_array_elements(chart.content->'sections') with ordinality as sections(value, position)
          ), '[]'::jsonb),
          'text', (
            select string_agg(case when btrim(line) ~ '^[[][^][]+[]]$' then line else '' end, chr(10) order by position)
            from regexp_split_to_table(chart.content->>'text', E'\\r?\\n') with ordinality as lines(line, position)
          )
        )
      );
    end if;
  end if;
  return jsonb_build_object('session',jsonb_build_object(
    'setlistId',session.source_setlist_id, 'id',session.id,'name',session.setlist_name,'index',session.song_index,
    'count',cardinality(session.songs),'revision',session.revision,'host',not lyrics_view and session.host_id = actor and private.can_manage_chords(workspace),
    'backupHostId',case when not lyrics_view and session.host_id = actor and private.can_manage_chords(workspace) then session.backup_host_id end,
    'isBackupHost',not lyrics_view and private.can_manage_chords(workspace) and coalesce(session.backup_host_id = actor,false),
    'canTakeOver',not lyrics_view and private.can_manage_chords(workspace) and coalesce(session.backup_host_id = actor and host_disconnected,false),
    'queuedChartIds',case when not lyrics_view and session.host_id = actor and private.can_manage_chords(workspace) then to_jsonb(session.songs) else '[]'::jsonb end,
    'sectionId',case when chart.id = session.section_chart_id and exists (
      select 1 from jsonb_array_elements(chart.content->'sections') as section(value)
      where value->>'id' = session.section_id::text
    ) then session.section_id end,
    'sectionCueRevision',session.section_cue_revision,
    'sectionLine',case when chart.revision = session.section_chart_revision then session.section_line end,
    'chart',chart_payload
  ));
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
  if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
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
  if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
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

create or replace function public.reorder_live_queue(workspace uuid, session_id uuid, expected_revision integer, source integer, destination integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_session public.live_sessions;
  reordered uuid[];
  playing integer;
  actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
  select * into current_session from public.live_sessions where workspace_id = workspace and id = session_id;
  if not found then raise sqlstate 'PT404'; end if;
  if current_session.host_id <> actor then raise sqlstate 'PT403'; end if;
  if current_session.revision is distinct from expected_revision then raise sqlstate 'PT409'; end if;
  reordered := current_session.songs;
  if source is null or destination is null or source not between 1 and cardinality(reordered)
    or destination not between 1 and cardinality(reordered) or abs(source - destination) <> 1
    then raise sqlstate 'PT400'; end if;
  reordered[source] := current_session.songs[destination];
  reordered[destination] := current_session.songs[source];
  playing := case current_session.song_index when source then destination
    when destination then source else current_session.song_index end;
  update public.live_sessions set songs = reordered, song_index = playing, revision = revision + 1
    where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;

create or replace function public.remove_live_chart(workspace uuid, session_id uuid, expected_revision integer, source integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_session public.live_sessions;
  reordered uuid[];
  playing integer;
  actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
  select * into current_session from public.live_sessions where workspace_id = workspace and id = session_id;
  if not found then raise sqlstate 'PT404'; end if;
  if current_session.host_id <> actor then raise sqlstate 'PT403'; end if;
  if current_session.revision is distinct from expected_revision then raise sqlstate 'PT409'; end if;
  if source is null or source not between 1 and cardinality(current_session.songs) then raise sqlstate 'PT400'; end if;
  if cardinality(current_session.songs) = 1 or source = current_session.song_index then raise sqlstate 'PT409'; end if;
  select array_agg(song order by position) into reordered
    from unnest(current_session.songs) with ordinality as queue(song, position) where position <> source;
  playing := current_session.song_index - case when source < current_session.song_index then 1 else 0 end;
  update public.live_sessions set songs = reordered, song_index = playing, revision = revision + 1
    where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;

create or replace function public.live_handoff(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current_session public.live_sessions;
  snapshot jsonb;
begin
  if actor is null or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action = 'read' then
    if not private.has_chords_access(workspace) then raise sqlstate 'PT403'; end if;
  elsif action <> 'heartbeat' and not private.can_manage_chords(workspace) then
    raise sqlstate 'PT403';
  end if;
  if action = 'heartbeat' then
    perform public.band_live(workspace, action, input);
    action := 'read';
  end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
    if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
  end if;
  select * into current_session from public.live_sessions where workspace_id = workspace;

  if action <> 'read' then
    if current_session.id is null or current_session.id is distinct from (input->>'sessionId')::uuid
      or current_session.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if action = 'request-handoff' then
      if current_session.backup_host_id is distinct from actor or current_session.host_id = actor
        then raise sqlstate 'PT403'; end if;
      update public.live_sessions set handoff_requested_by = actor, revision = revision + 1
        where workspace_id = workspace returning * into current_session;
    elsif action in ('approve-handoff','decline-handoff') then
      if current_session.host_id <> actor then raise sqlstate 'PT403'; end if;
      if current_session.handoff_requested_by is null
        or current_session.handoff_requested_by is distinct from current_session.backup_host_id
        or not private.can_manage_chords(workspace, current_session.handoff_requested_by) then raise sqlstate 'PT409'; end if;
      update public.live_sessions set
        host_id = case when action = 'approve-handoff' then current_session.handoff_requested_by else actor end,
        backup_host_id = case when action = 'approve-handoff' then null else current_session.backup_host_id end,
        host_last_seen_at = clock_timestamp(), handoff_requested_by = null, revision = revision + 1
        where workspace_id = workspace returning * into current_session;
    else raise sqlstate 'PT400';
    end if;
  end if;

  snapshot := public.band_live(workspace, 'read', '{}');
  if snapshot #>> '{session,id}' = current_session.id::text then
    return jsonb_set(snapshot, '{session,handoffPending}', to_jsonb(coalesce(
      (snapshot #>> '{session,revision}')::integer = current_session.revision
        and private.can_manage_chords(workspace)
        and current_session.handoff_requested_by = current_session.backup_host_id
        and (actor = current_session.host_id or actor = current_session.backup_host_id)
        and private.can_manage_chords(workspace, current_session.handoff_requested_by), false)));
  end if;
  return snapshot;
end;
$$;

create or replace function public.live_backup_candidates(workspace uuid)
returns table(user_id uuid, display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not private.can_manage_chords(workspace) or not exists (
    select 1 from public.live_sessions where workspace_id = workspace and host_id = auth.uid()
  ) then raise sqlstate 'PT403'; end if;

  return query
    select m.user_id, coalesce(
      nullif(left(btrim(u.raw_user_meta_data->>'full_name'),80),''),
      nullif(left(split_part(u.email,'@',1),80),''),
      'Band member'
    )
    from public.workspace_members m join auth.users u on u.id = m.user_id
    where m.workspace_id = workspace and m.user_id <> auth.uid()
      and private.can_manage_chords(workspace, m.user_id)
    order by 2, m.user_id;
end;
$$;

notify pgrst, 'reload schema';
