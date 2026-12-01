create table if not exists public.live_presence (
  session_id uuid not null references public.live_sessions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  connection_id uuid not null,
  seen_at timestamptz not null,
  primary key (session_id, user_id, connection_id)
);

alter table public.live_presence enable row level security;
revoke all on public.live_presence from public, anon, authenticated;

create or replace function public.live_participant_counts(workspace uuid, session uuid, connection uuid, leaving boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  perform 1 from public.live_sessions s where s.id = session and s.workspace_id = workspace for key share;
  if not found then raise sqlstate 'PT404'; end if;

  if leaving then
    delete from public.live_presence p where p.session_id = session and p.user_id = actor and p.connection_id = connection;
    return '{}'::jsonb;
  end if;

  insert into public.live_presence values (session, actor, connection, clock_timestamp())
  on conflict (session_id, user_id, connection_id) do update set seen_at = excluded.seen_at;

  return (
    select jsonb_build_object(
      'singers', count(*) filter (where m.musical_role = 'singer'),
      'instrumentalists', count(*) filter (where m.musical_role is distinct from 'singer')
    )
    from public.workspace_members m
    where m.workspace_id = workspace and exists (
      select 1 from public.live_presence p where p.session_id = session and p.user_id = m.user_id
        and p.seen_at > clock_timestamp() - interval '20 seconds'
    )
  );
end;
$$;

revoke execute on function public.live_participant_counts(uuid,uuid,uuid,boolean) from public, anon;
grant execute on function public.live_participant_counts(uuid,uuid,uuid,boolean) to authenticated;

notify pgrst, 'reload schema';
