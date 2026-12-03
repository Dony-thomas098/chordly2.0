-- Persist auto_join on band_invitations and support immediate membership on redeem
alter table public.band_invitations
  add column if not exists auto_join boolean not null default false;

create or replace function public.redeem_band_invitation(code text, musical_role text)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  count_attempts integer;
  invitation public.band_invitations%rowtype;
  requested public.membership_requests%rowtype;
  workspace uuid;
  hashed bytea;
  cleaned text;
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if musical_role is null or musical_role not in ('singer','instrument') then raise sqlstate 'PT400'; end if;
  cleaned := replace(btrim(coalesce(code, '')), '-', '');
  if cleaned !~ '^[0-9a-zA-Z]{8,14}$' and cleaned !~ '^[0-9a-fA-F]{32}$' then return '{"outcome":"invalid"}'; end if;
  insert into private.invitation_attempts as rate(principal,window_start,attempts)
    values(actor::text,date_trunc('hour',now()),1)
    on conflict(principal) do update
      set attempts = case when rate.window_start = excluded.window_start then least(rate.attempts + 1,11) else 1 end,
        window_start = excluded.window_start returning attempts into count_attempts;
  if count_attempts > 10 then return '{"outcome":"rate_limited"}'; end if;
  hashed := extensions.digest(lower(cleaned),'sha256');
  select i.workspace_id into workspace from public.band_invitations i where i.code_hash = hashed;
  if not found then return '{"outcome":"invalid"}'; end if;
  perform 1 from public.workspaces w where w.id = workspace for update;
  select * into invitation from public.band_invitations where code_hash = hashed;
  if not found or invitation.revoked_at is not null or invitation.expires_at <= clock_timestamp()
    then return '{"outcome":"invalid"}'; end if;
  if private.member_role(workspace) is not null then return '{"outcome":"already_member"}'; end if;
  if invitation.uses >= invitation.max_uses then return '{"outcome":"invalid"}'; end if;

  if coalesce(invitation.auto_join, false) then
    insert into public.workspace_members(workspace_id,user_id,role,musical_role)
      values(workspace,actor,'viewer',musical_role) on conflict do nothing;
    update public.band_invitations set uses = uses + 1 where id = invitation.id;
    insert into private.workspace_audit(workspace_id,actor_id,operation,subject_id)
      values(workspace,actor,'auto-join',invitation.id);
    return jsonb_build_object('outcome','approved','workspaceId',workspace);
  end if;

  select * into requested from public.membership_requests r
    where r.workspace_id = workspace and r.user_id = actor and r.state = 'pending';
  if found then return jsonb_build_object('outcome','pending','requestId',requested.id); end if;
  insert into public.membership_requests(workspace_id,user_id,requested_musical_role) values(workspace,actor,musical_role) returning * into requested;
  update public.band_invitations set uses = uses + 1 where id = invitation.id;
  insert into private.workspace_audit(workspace_id,actor_id,operation,subject_id)
    values(workspace,actor,'redeem',requested.id);
  return jsonb_build_object('outcome','pending','requestId',requested.id);
end;
$fn$;
