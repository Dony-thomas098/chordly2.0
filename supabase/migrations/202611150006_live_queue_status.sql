create or replace function public.band_live(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  session public.live_sessions;
  chart public.charts;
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
  ) then
    if action <> 'read' then delete from public.live_sessions where workspace_id = workspace; end if;
    session := null;
  end if;

  if action = 'start' then
    if session.id is not null then raise sqlstate 'PT409'; end if;
    insert into public.live_sessions(workspace_id,host_id,setlist_name,songs)
      select workspace,actor,s.name,array(
        select i.chart_id from public.setlist_items i where i.setlist_id = s.id order by i.position
      ) from public.setlists s where s.workspace_id = workspace and s.id = (input->>'setlistId')::uuid
        and exists (select 1 from public.setlist_items i where i.setlist_id = s.id)
      returning * into session;
    if not found then raise sqlstate 'PT404'; end if;
  elsif action in ('move','end') then
    if session.id is null or session.id is distinct from (input->>'sessionId')::uuid then raise sqlstate 'PT409'; end if;
    if session.host_id <> actor then raise sqlstate 'PT403'; end if;
    if action = 'end' then
      delete from public.live_sessions where workspace_id = workspace;
      return '{"session":null}';
    end if;
    if session.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    update public.live_sessions set song_index = (input->>'index')::integer, revision = revision + 1
      where workspace_id = workspace returning * into session;
  elsif action <> 'read' then raise sqlstate 'PT400';
  end if;

  if session.id is null then return '{"session":null}'; end if;
  select * into chart from public.charts where workspace_id = workspace and id = session.songs[session.song_index];
  return jsonb_build_object('session',jsonb_build_object(
    'id',session.id,'name',session.setlist_name,'index',session.song_index,
    'count',cardinality(session.songs),'revision',session.revision,'host',session.host_id = actor,
    'queuedChartIds',case when session.host_id = actor then to_jsonb(session.songs) else '[]'::jsonb end,
    'chart',case when chart.id is null then null else to_jsonb(chart) end
  ));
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
  if not exists (select 1 from public.charts where workspace_id = workspace and id = chart_id) then raise sqlstate 'PT404'; end if;
  update public.live_sessions set songs = array_append(songs, chart_id), revision = revision + 1
    where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;
