-- Harden live_session_guests entitlements:
-- 1. Revoke broad UPDATE from authenticated so guests cannot rewrite session_id, workspace_id, or user_id.
-- 2. Bind (session_id, workspace_id) to live_sessions(id, workspace_id) via a composite foreign key.
-- 3. Provide a narrowly scoped RPC for updating preferred_view only.

revoke update on public.live_session_guests from authenticated;
drop policy if exists live_session_guests_update_own on public.live_session_guests;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'live_sessions_id_workspace_unique'
  ) then
    alter table public.live_sessions
      add constraint live_sessions_id_workspace_unique unique (id, workspace_id);
  end if;
end $$;

delete from public.live_session_guests g
where not exists (
  select 1 from public.live_sessions s
  where s.id = g.session_id
    and s.workspace_id = g.workspace_id
    and s.deleted_at is null
);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'live_session_guests_session_workspace_fkey'
  ) then
    alter table public.live_session_guests
      add constraint live_session_guests_session_workspace_fkey
      foreign key (session_id, workspace_id)
      references public.live_sessions(id, workspace_id)
      on delete cascade;
  end if;
end $$;

create or replace function public.set_guest_preferred_view(
  target_session_id uuid,
  view_mode text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_updated_view text;
begin
  if v_uid is null then
    raise exception 'authentication_required' using errcode = '42501';
  end if;

  if view_mode not in ('chords', 'lyrics') then
    raise exception 'invalid_input' using errcode = '22023';
  end if;

  update public.live_session_guests g
  set preferred_view = view_mode,
      last_seen_at = now()
  from public.live_sessions s
  where g.session_id = target_session_id
    and g.user_id = v_uid
    and s.id = g.session_id
    and s.workspace_id = g.workspace_id
    and s.deleted_at is null
  returning g.preferred_view into v_updated_view;

  if v_updated_view is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return v_updated_view;
end;
$$;

revoke all on function public.set_guest_preferred_view(uuid, text) from public;
grant execute on function public.set_guest_preferred_view(uuid, text) to authenticated;

notify pgrst, 'reload schema';
