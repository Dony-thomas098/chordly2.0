create function public.remove_live_chart(workspace uuid, session_id uuid, expected_revision integer, source integer)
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
revoke execute on function public.remove_live_chart(uuid,uuid,integer,integer) from public, anon;
grant execute on function public.remove_live_chart(uuid,uuid,integer,integer) to authenticated;
