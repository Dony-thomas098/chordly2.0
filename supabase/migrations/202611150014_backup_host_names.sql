create function public.live_backup_candidates(workspace uuid)
returns table(user_id uuid, display_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or private.member_role(workspace) is null or not exists (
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
    order by 2, m.user_id;
end;
$$;
revoke execute on function public.live_backup_candidates(uuid) from public, anon;
grant execute on function public.live_backup_candidates(uuid) to authenticated;
