-- Step 8 follow-up: Atomic Postgres-backed invitation rate limiting on private.invitation_attempts

alter table private.invitation_attempts
  add column if not exists locked_until timestamptz;

create or replace function public.check_invite_rate_limit(
  p_principal text,
  p_max_attempts integer default 10,
  p_window_seconds integer default 900,
  p_lockout_seconds integer default 900,
  p_record_only boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  rec private.invitation_attempts;
  now_ts timestamptz := now();
begin
  select * into rec
  from private.invitation_attempts
  where principal = p_principal
  for update;

  if rec.locked_until is not null and rec.locked_until > now_ts then
    return false;
  end if;

  if not found or rec.window_start + make_interval(secs => p_window_seconds) <= now_ts then
    insert into private.invitation_attempts(principal, window_start, attempts, locked_until)
    values (p_principal, now_ts, 1, null)
    on conflict (principal) do update
      set window_start = now_ts,
          attempts = 1,
          locked_until = null;
    return true;
  end if;

  if not p_record_only and rec.attempts >= p_max_attempts then
    update private.invitation_attempts
    set locked_until = now_ts + make_interval(secs => p_lockout_seconds)
    where principal = p_principal;
    return false;
  end if;

  update private.invitation_attempts
  set attempts = rec.attempts + 1,
      locked_until = case
        when p_record_only and rec.attempts + 1 >= p_max_attempts
          then now_ts + make_interval(secs => p_lockout_seconds)
        else locked_until
      end
  where principal = p_principal;

  return true;
end;
$$;

revoke execute on function public.check_invite_rate_limit(text, integer, integer, integer, boolean) from public, anon, authenticated;
grant execute on function public.check_invite_rate_limit(text, integer, integer, integer, boolean) to service_role;
