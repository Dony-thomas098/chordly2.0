drop function public.band_member_directory(uuid);

create function public.band_member_directory(workspace uuid)
returns table(user_id uuid, role text, musical_role text, instrument text, display_name text, email text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(private.member_role(workspace), '') not in ('owner','admin')
    or not exists (select 1 from public.workspaces w where w.id = workspace and w.kind = 'band')
    then raise sqlstate 'PT403'; end if;

  return query
    select m.user_id, m.role, m.musical_role, m.instrument,
      coalesce(nullif(left(btrim(u.raw_user_meta_data->>'full_name'),80),''),
        nullif(left(split_part(u.email,'@',1),80),''), 'Band member'), u.email::text
    from public.workspace_members m join auth.users u on u.id = m.user_id
    where m.workspace_id = workspace
    order by 5, m.user_id;
end;
$$;
revoke execute on function public.band_member_directory(uuid) from public, anon;
grant execute on function public.band_member_directory(uuid) to authenticated;
