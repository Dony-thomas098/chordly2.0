-- Durable per-account, per-workspace, and global quotas for paid chart transcription.

create table if not exists private.chart_import_quotas (
  scope_key text primary key,
  window_start timestamptz not null default date_trunc('day', now()),
  used_count integer not null default 0 check (used_count >= 0)
);

create or replace function public.reserve_chart_import_quota(
  p_user_id text,
  p_workspace_id text,
  p_user_limit integer default 15,
  p_workspace_limit integer default 40,
  p_global_limit integer default 500
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day timestamptz := date_trunc('day', now());
  v_user_key text := 'usr:' || p_user_id;
  v_ws_key text := 'ws:' || p_workspace_id;
  v_global_key text := 'global';
  v_user_used integer := 0;
  v_ws_used integer := 0;
  v_global_used integer := 0;
begin
  -- Upsert rows in deterministic order to avoid deadlocks
  insert into private.chart_import_quotas(scope_key, window_start, used_count)
  values
    (v_global_key, v_day, 0),
    (v_user_key, v_day, 0),
    (v_ws_key, v_day, 0)
  on conflict (scope_key) do nothing;

  select case when window_start < v_day then 0 else used_count end
    into v_global_used
    from private.chart_import_quotas where scope_key = v_global_key for update;

  select case when window_start < v_day then 0 else used_count end
    into v_user_used
    from private.chart_import_quotas where scope_key = v_user_key for update;

  select case when window_start < v_day then 0 else used_count end
    into v_ws_used
    from private.chart_import_quotas where scope_key = v_ws_key for update;

  if v_user_used >= p_user_limit then
    return jsonb_build_object('allowed', false, 'reason', 'user_quota_exceeded', 'global_used', v_global_used);
  end if;
  if v_ws_used >= p_workspace_limit then
    return jsonb_build_object('allowed', false, 'reason', 'workspace_quota_exceeded', 'global_used', v_global_used);
  end if;
  if v_global_used >= p_global_limit then
    return jsonb_build_object('allowed', false, 'reason', 'global_budget_exceeded', 'global_used', v_global_used);
  end if;

  update private.chart_import_quotas
  set window_start = v_day,
      used_count = v_global_used + 1
  where scope_key = v_global_key;

  update private.chart_import_quotas
  set window_start = v_day,
      used_count = v_user_used + 1
  where scope_key = v_user_key;

  update private.chart_import_quotas
  set window_start = v_day,
      used_count = v_ws_used + 1
  where scope_key = v_ws_key;

  return jsonb_build_object(
    'allowed', true,
    'user_used', v_user_used + 1,
    'workspace_used', v_ws_used + 1,
    'global_used', v_global_used + 1
  );
end;
$$;

create or replace function public.release_chart_import_quota(
  p_user_id text,
  p_workspace_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day timestamptz := date_trunc('day', now());
begin
  update private.chart_import_quotas
  set used_count = greatest(0, used_count - 1)
  where scope_key in ('global', 'usr:' || p_user_id, 'ws:' || p_workspace_id)
    and window_start >= v_day;
end;
$$;

revoke execute on function public.reserve_chart_import_quota(text, text, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_chart_import_quota(text, text, integer, integer, integer) to service_role;

revoke execute on function public.release_chart_import_quota(text, text) from public, anon, authenticated;
grant execute on function public.release_chart_import_quota(text, text) to service_role;
