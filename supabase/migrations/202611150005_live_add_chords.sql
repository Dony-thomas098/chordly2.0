create function public.append_live_chart(workspace uuid, session_id uuid, chart_id uuid, expected_revision integer)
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
  if cardinality(current_session.songs) >= 200 then raise sqlstate 'PT400'; end if;
  if not exists (select 1 from public.charts where workspace_id = workspace and id = chart_id) then raise sqlstate 'PT404'; end if;
  update public.live_sessions set songs = array_append(songs, chart_id), revision = revision + 1
    where workspace_id = workspace;
  return public.band_live(workspace,'read','{}');
end;
$$;
revoke execute on function public.append_live_chart(uuid,uuid,uuid,integer) from public, anon;
grant execute on function public.append_live_chart(uuid,uuid,uuid,integer) to authenticated;

create function public.search_workspace_charts(workspace uuid, query text)
returns table(id uuid, title text, folder_name text)
language sql stable set search_path = '' as $$
  select c.id, c.title, coalesce(f.name, 'Library root')
  from public.charts c left join public.folders f on f.workspace_id = c.workspace_id and f.id = c.folder_id
  where c.workspace_id = workspace and char_length(btrim(query)) between 1 and 200
    and (strpos(lower(c.title), lower(btrim(query))) > 0 or strpos(lower(coalesce(f.name, 'Library root')), lower(btrim(query))) > 0)
  order by c.title, c.id limit 50
$$;
revoke execute on function public.search_workspace_charts(uuid,text) from public, anon;
grant execute on function public.search_workspace_charts(uuid,text) to authenticated;
