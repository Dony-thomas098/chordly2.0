create or replace function private.can_edit_charts(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.workspace_members m join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and m.musical_role = 'instrument' and (w.kind = 'band' or m.role in ('owner','admin','editor'))
  )
$$;

create or replace function public.delete_library_item(workspace uuid, resource text, target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.workspaces where id = workspace for update;
  if coalesce(private.member_role(workspace),'') not in ('owner','admin') then raise sqlstate 'PT403'; end if;
  if not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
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
