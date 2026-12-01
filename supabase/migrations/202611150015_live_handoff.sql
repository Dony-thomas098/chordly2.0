alter table public.live_sessions add column handoff_requested_by uuid;

create function public.live_handoff(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  current_session public.live_sessions;
  snapshot jsonb;
begin
  if actor is null or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action = 'heartbeat' then
    perform public.band_live(workspace, action, input);
    action := 'read';
  end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;
  select * into current_session from public.live_sessions where workspace_id = workspace;

  if action <> 'read' then
    if current_session.id is null or current_session.id is distinct from (input->>'sessionId')::uuid
      or current_session.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if action = 'request-handoff' then
      if current_session.backup_host_id is distinct from actor or current_session.host_id = actor
        then raise sqlstate 'PT403'; end if;
      update public.live_sessions set handoff_requested_by = actor, revision = revision + 1
        where workspace_id = workspace returning * into current_session;
    elsif action in ('approve-handoff','decline-handoff') then
      if current_session.host_id <> actor then raise sqlstate 'PT403'; end if;
      if current_session.handoff_requested_by is null
        or current_session.handoff_requested_by is distinct from current_session.backup_host_id
        or not exists (select 1 from public.workspace_members where workspace_id = workspace
          and user_id = current_session.handoff_requested_by) then raise sqlstate 'PT409'; end if;
      update public.live_sessions set
        host_id = case when action = 'approve-handoff' then current_session.handoff_requested_by else actor end,
        backup_host_id = case when action = 'approve-handoff' then null else current_session.backup_host_id end,
        host_last_seen_at = clock_timestamp(), handoff_requested_by = null, revision = revision + 1
        where workspace_id = workspace returning * into current_session;
    else raise sqlstate 'PT400';
    end if;
  end if;

  snapshot := public.band_live(workspace, 'read', '{}');
  if snapshot #>> '{session,id}' = current_session.id::text then
    return jsonb_set(snapshot, '{session,handoffPending}', to_jsonb(coalesce(
      (snapshot #>> '{session,revision}')::integer = current_session.revision
        and current_session.handoff_requested_by = current_session.backup_host_id
        and (actor = current_session.host_id or actor = current_session.backup_host_id)
        and exists (select 1 from public.workspace_members where workspace_id = workspace
          and user_id = current_session.handoff_requested_by), false)));
  end if;
  return snapshot;
end;
$$;
revoke execute on function public.live_handoff(uuid,text,jsonb) from public, anon;
grant execute on function public.live_handoff(uuid,text,jsonb) to authenticated;
