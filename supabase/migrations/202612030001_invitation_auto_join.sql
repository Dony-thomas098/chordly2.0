-- Persist auto_join on band_invitations and support immediate membership on redeem
alter table public.band_invitations
  add column if not exists auto_join boolean not null default false;

create or replace function public.workspace_command(
  action text, workspace uuid, input jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  actor_role text;
  target_role text;
  band public.workspaces%rowtype;
  invitation public.band_invitations%rowtype;
  request public.membership_requests%rowtype;
  chart public.charts%rowtype;
  folder public.folders%rowtype;
  target uuid;
  secret text;
begin
  if actor is null then raise sqlstate 'PT401'; end if;

  if action = 'create' then
    insert into public.workspaces(kind,name,owner_id) values('band',btrim(input->>'name'),actor) returning * into band;
    insert into public.workspace_members(workspace_id,user_id,role,musical_role,instrument)
      values(band.id,actor,'owner',coalesce(input->>'musicalRole','instrument'),input->>'instrument');
    insert into private.workspace_audit(workspace_id,actor_id,operation) values(band.id,actor,action);
    return to_jsonb(band);
  end if;

  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  select * into band from public.workspaces where id = workspace for update;
  actor_role := private.member_role(workspace);
  if actor_role is null then raise sqlstate 'PT404'; end if;

  if action in ('create-folder','create-chart','update-chart') then
    if not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
    if action = 'create-folder' then
      insert into public.folders(workspace_id,parent_id,name)
        values(workspace,(input->>'parentId')::uuid,btrim(input->>'name')) returning * into folder;
      return to_jsonb(folder);
    elsif action = 'create-chart' then
      insert into public.charts(workspace_id,folder_id,title,content)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'title'), input->'content') returning * into chart;
    else
      update public.charts set title = btrim(input->>'title'), content = input->'content',
        folder_id = (input->>'folderId')::uuid, revision = revision + 1
        where workspace_id = workspace and id = (input->>'id')::uuid
        and revision = (input->>'revision')::bigint returning * into chart;
      if not found then
        if exists(select 1 from public.charts where workspace_id = workspace and id = (input->>'id')::uuid)
          then raise sqlstate 'PT409'; end if;
        raise sqlstate 'PT404';
      end if;
    end if;
    return to_jsonb(chart);
  end if;

  if band.kind <> 'band' then raise sqlstate 'PT403'; end if;
  if action = 'leave' then
    if actor_role = 'owner' then raise sqlstate 'PT409'; end if;
    delete from public.workspace_members where workspace_id = workspace and user_id = actor;
    insert into private.workspace_audit(workspace_id,actor_id,operation,subject_id) values(workspace,actor,action,actor);
    return '{}'::jsonb;
  end if;

  if actor_role not in ('owner','admin') then raise sqlstate 'PT403'; end if;
  target := (input->>'id')::uuid;
  case action
    when 'rename' then
      update public.workspaces set name = btrim(input->>'name') where id = workspace returning * into band;
    when 'invite' then
      update public.band_invitations set revoked_at = coalesce(revoked_at, now())
        where workspace_id = workspace and revoked_at is null;
      secret := encode(extensions.gen_random_bytes(16),'hex');
      insert into public.band_invitations(workspace_id,code_hash,max_uses,expires_at,auto_join)
        values(
          workspace,
          extensions.digest(secret,'sha256'),
          coalesce((input->>'maxUses')::integer,10),
          now() + make_interval(days => greatest(1, least(365, coalesce((input->>'expiresInDays')::integer, 7)))),
          coalesce((input->>'autoJoin')::boolean, (input->>'membershipPolicy') = 'auto_join', false)
        )
        returning * into invitation;
      target := invitation.id;
    when 'revoke' then
      update public.band_invitations set revoked_at = coalesce(revoked_at,now())
        where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
    when 'approve', 'reject' then
      select * into request from public.membership_requests where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
      if request.state <> 'pending' then raise sqlstate 'PT409'; end if;
      if action = 'approve' then
        insert into public.workspace_members(workspace_id,user_id,role,musical_role)
          values(workspace,request.user_id,'viewer',request.requested_musical_role) on conflict do nothing;
      end if;
      update public.membership_requests set state = case when action = 'approve' then 'approved' else 'rejected' end
        where id = target returning * into request;
    when 'remove', 'member-role', 'transfer' then
      select role into target_role from public.workspace_members where workspace_id = workspace and user_id = target;
      if not found then raise sqlstate 'PT404'; end if;
      if target_role = 'owner' or target = actor or (actor_role = 'admin' and target_role = 'admin')
        then raise sqlstate 'PT403'; end if;
      if action = 'transfer' then
        if actor_role <> 'owner' then raise sqlstate 'PT403'; end if;
        update public.workspace_members set role = 'admin' where workspace_id = workspace and user_id = actor;
        update public.workspace_members set role = 'owner' where workspace_id = workspace and user_id = target;
        update public.workspaces set owner_id = target where id = workspace returning * into band;
      elsif action = 'remove' then
        delete from public.workspace_members where workspace_id = workspace and user_id = target;
      else
        if input->>'role' is null or input->>'role' = 'owner'
          or (input->>'role' = 'admin' and actor_role <> 'owner') then raise sqlstate 'PT403'; end if;
        update public.workspace_members set role = input->>'role', musical_role = input->>'musicalRole',
          instrument = input->>'instrument' where workspace_id = workspace and user_id = target;
      end if;
    else raise sqlstate 'PT400';
  end case;
  insert into private.workspace_audit(workspace_id,actor_id,operation,subject_id) values(workspace,actor,action,target);
  return case action
    when 'invite' then (to_jsonb(invitation) - 'code_hash') || jsonb_build_object('code',secret)
    when 'approve' then to_jsonb(request)
    when 'reject' then to_jsonb(request)
    when 'rename' then to_jsonb(band)
    when 'transfer' then to_jsonb(band)
    else '{}'::jsonb end;
end;
$fn$;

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
