create table public.live_chart_drafts (
  session_id uuid references public.live_sessions(id) on delete cascade,
  chart_id uuid references public.charts(id) on delete cascade,
  chart_revision bigint not null,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  content jsonb not null check (
    jsonb_typeof(content) = 'object' and content @> '{"schemaVersion":1}'
    and coalesce(jsonb_typeof(content->'sections') = 'array',false)
    and not jsonb_path_exists(content, '$.sections[*] ? (@.type() != "object")')
    and octet_length(content::text) <= 524288
  ),
  primary key (session_id, chart_id)
);
alter table public.live_chart_drafts enable row level security;
revoke all on public.live_chart_drafts from public, anon, authenticated;

create function public.live_chart_snapshot(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  current_session public.live_sessions;
  original public.charts;
  snapshot jsonb;
  draft jsonb;
begin
  if action = 'publish-chart' then
    if auth.uid() is null or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or not private.can_edit_charts(workspace) then raise sqlstate 'PT403'; end if;
    select * into current_session from public.live_sessions where workspace_id = workspace
      and id = (input->>'sessionId')::uuid;
    if not found or current_session.revision is distinct from (input->>'sessionRevision')::integer
      then raise sqlstate 'PT409'; end if;
    if not exists (select 1 from public.workspace_members where workspace_id = workspace
      and user_id in (current_session.host_id,current_session.backup_host_id)) then raise sqlstate 'PT409'; end if;
    select * into original from public.charts where workspace_id = workspace and id = (input->>'chartId')::uuid
      and id = any(current_session.songs);
    if not found or original.revision is distinct from (input->>'chartRevision')::bigint
      then raise sqlstate 'PT409'; end if;
    insert into public.live_chart_drafts(session_id,chart_id,chart_revision,title,content)
      values(current_session.id,original.id,original.revision,input->>'title',input->'content')
      on conflict (session_id,chart_id) do update set chart_revision = excluded.chart_revision,
        title = excluded.title, content = excluded.content;
    update public.live_sessions set revision = revision + 1 where workspace_id = workspace;
    action := 'read';
  elsif action not in ('read','heartbeat') then raise sqlstate 'PT400';
  end if;

  snapshot := public.live_handoff(workspace,action,input);
  select jsonb_build_object('title', d.title, 'content', d.content) into draft
    from public.live_chart_drafts d
    where d.session_id = (snapshot #>> '{session,id}')::uuid
      and d.chart_id = (snapshot #>> '{session,chart,id}')::uuid
      and d.chart_revision = (snapshot #>> '{session,chart,revision}')::bigint;
  if draft is not null then return jsonb_set(snapshot, '{session,sharedDraft}', draft); end if;
  return snapshot;
end;
$$;
revoke execute on function public.live_chart_snapshot(uuid,text,jsonb) from public, anon;
grant execute on function public.live_chart_snapshot(uuid,text,jsonb) to authenticated;
