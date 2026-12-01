create function public.append_live_setlist(workspace uuid, session_id uuid, setlist_id uuid, expected_revision integer)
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
    from public.setlist_items i where i.workspace_id = workspace and i.setlist_id = append_live_setlist.setlist_id;
  if added is null then raise sqlstate 'PT404'; end if;
  if cardinality(current_session.songs) + cardinality(added) > 200 then raise sqlstate 'PT400'; end if;
  update public.live_sessions set songs = songs || added, revision = revision + 1 where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;
revoke execute on function public.append_live_setlist(uuid,uuid,uuid,integer) from public, anon;
grant execute on function public.append_live_setlist(uuid,uuid,uuid,integer) to authenticated;
