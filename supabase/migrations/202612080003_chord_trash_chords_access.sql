-- Enforce canonical Chords read/write permissions inside public.chart_trash
-- so Lyrics-only members cannot read trashed chart titles, folder names, actor names, or setlist usage.

create or replace function public.chart_trash(workspace uuid, action text, target uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_role text;
  actor_name text;
  saved public.charts;
  live public.live_sessions;
  affected jsonb;
begin
  if actor is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if not private.has_chords_access(workspace) then raise sqlstate 'PT403'; end if;

  if action in ('trash', 'restore', 'purge') then
    perform 1 from public.workspaces where id = workspace for update;
    if not private.has_chords_access(workspace) then raise sqlstate 'PT403'; end if;
  end if;
  actor_role := private.member_role(workspace);
  if actor_role is null then raise sqlstate 'PT404'; end if;

  if action = 'purge' then
    if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
    return public.delete_library_item(workspace, 'charts', target);
  end if;

  if action = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'title', c.title,
        'trashed_at', c.trashed_at,
        'trashed_by_name', c.trashed_by_name,
        'folder_name', f.name
      ) order by c.trashed_at desc)
      from public.charts c
      left join public.folders f on f.workspace_id = workspace and f.id = c.folder_id
      where c.workspace_id = workspace and c.trashed_at is not null
    ), '[]'::jsonb);
  end if;

  select * into saved from public.charts where workspace_id = workspace and id = target;
  if not found then raise sqlstate 'PT404'; end if;
  if action = 'usage' then
    if saved.trashed_at is not null then raise sqlstate 'PT404'; end if;
    select coalesce(jsonb_agg(s.name order by s.name), '[]'::jsonb) into affected
      from public.setlists s where s.workspace_id = workspace and exists (
        select 1 from public.setlist_items i where i.setlist_id = s.id and i.chart_id = target
      );
    return affected;
  end if;

  if not private.can_manage_chords(workspace) then raise sqlstate 'PT403'; end if;
  if action = 'trash' then
    if saved.trashed_at is not null then return '{}'::jsonb; end if;
    select coalesce(nullif(btrim(raw_user_meta_data->>'full_name'), ''), nullif(split_part(email, '@', 1), ''), 'Band member')
      into actor_name from auth.users where id = actor;
    update public.charts set trashed_at = clock_timestamp(), trashed_by = actor,
      trashed_by_name = left(actor_name, 80), revision = revision + 1 where id = target;

    select * into live from public.live_sessions where workspace_id = workspace;
    if found and target = any(live.songs) then
      update public.live_sessions set
        songs = array(select song from unnest(live.songs) with ordinality as q(song, pos)
          where song <> target or pos = live.song_index order by pos),
        song_index = live.song_index - (select count(*)::integer
          from unnest(live.songs) with ordinality as q(song, pos) where song = target and pos < live.song_index),
        finish_removed_song = finish_removed_song or live.songs[live.song_index] = target,
        revision = revision + 1 where id = live.id;
    end if;
    update public.setlists s set revision = revision + 1 where s.workspace_id = workspace and exists (
      select 1 from public.setlist_items i where i.setlist_id = s.id and i.chart_id = target
    );
    return '{}'::jsonb;
  elsif action = 'restore' then
    if saved.trashed_at is not null then
      update public.charts set trashed_at = null, trashed_by = null, trashed_by_name = null,
        revision = revision + 1 where id = target returning * into saved;
    end if;
    return to_jsonb(saved);
  end if;
  raise sqlstate 'PT400';
end;
$$;

revoke execute on function public.chart_trash(uuid, text, uuid) from public, anon;
grant execute on function public.chart_trash(uuid, text, uuid) to authenticated;

notify pgrst, 'reload schema';
