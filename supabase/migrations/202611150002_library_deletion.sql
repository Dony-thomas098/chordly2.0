create function public.delete_library_item(workspace uuid, resource text, target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
  if resource = 'charts' then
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
revoke execute on function public.delete_library_item(uuid,text,uuid) from public, anon;
grant execute on function public.delete_library_item(uuid,text,uuid) to authenticated;
