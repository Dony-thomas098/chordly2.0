create or replace function private.has_chords_access(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or w.owner_id = m.user_id or m.role = 'owner' or (case m.musical_role when 'instrument' then true when 'singer' then false else m.chords_access end))
  )
$$;

create or replace function private.has_lyrics_access(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or w.owner_id = m.user_id or m.role = 'owner' or (case m.musical_role when 'instrument' then false when 'singer' then true else m.lyrics_access end))
  )
$$;

create or replace function private.can_manage_lyrics(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and (w.kind = 'personal' or w.owner_id = m.user_id or m.role = 'owner' or ((case m.musical_role when 'instrument' then false when 'singer' then true else m.lyrics_access end) and (m.lyrics_admin = true or m.role in ('owner','admin','editor'))))
  )
$$;

create or replace function private.can_manage_chords(workspace uuid, member_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.workspace_members m
    join public.workspaces w on w.id = m.workspace_id
    where m.workspace_id = workspace and m.user_id = member_id
      and (w.kind = 'personal' or w.owner_id = m.user_id or m.role = 'owner' or ((case m.musical_role when 'instrument' then true when 'singer' then false else m.chords_access end) and (m.chords_admin = true or m.role in ('owner','admin','editor'))))
  )
$$;
