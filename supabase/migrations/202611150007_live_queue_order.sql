create function public.reorder_live_queue(workspace uuid, session_id uuid, expected_revision integer, source integer, destination integer)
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
revoke execute on function public.reorder_live_queue(uuid,uuid,integer,integer,integer) from public, anon;
grant execute on function public.reorder_live_queue(uuid,uuid,integer,integer,integer) to authenticated;
