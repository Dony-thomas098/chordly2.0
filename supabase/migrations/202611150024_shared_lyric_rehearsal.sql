create table public.lyric_rehearsals (
  workspace_id uuid primary key references public.workspaces on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  setlist_id uuid not null,
  host_id uuid not null,
  sheet_id uuid not null,
  revision integer not null default 1,
  foreign key (workspace_id,setlist_id) references public.lyric_setlists(workspace_id,id) on delete cascade
);
alter table public.lyric_rehearsals enable row level security;
revoke all on public.lyric_rehearsals from public, anon, authenticated;

create function public.lyric_rehearsal(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rehearsal public.lyric_rehearsals;
  list public.lyric_setlists;
  sheet public.lyric_sheets;
  song_ids uuid[];
  song_index integer;
  actor uuid := auth.uid();
begin
  if not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace for update;
    if not found or not private.is_band_singer(workspace) then raise sqlstate 'PT403'; end if;
  end if;
  select * into rehearsal from public.lyric_rehearsals where workspace_id = workspace;
  if rehearsal.id is not null and not exists (
    select 1 from public.workspace_members where workspace_id = workspace and user_id = rehearsal.host_id and musical_role = 'singer'
  ) then
    if action = 'start' then delete from public.lyric_rehearsals where workspace_id = workspace; end if;
    rehearsal := null;
  end if;
  if action = 'start' then
    if rehearsal.id is not null then raise sqlstate 'PT409'; end if;
    insert into public.lyric_rehearsals(workspace_id,setlist_id,host_id,sheet_id)
      select workspace,i.setlist_id,actor,i.sheet_id from public.lyric_setlist_items i
      where i.workspace_id = workspace and i.setlist_id = (input->>'setlistId')::uuid
      order by i.position limit 1 returning * into rehearsal;
    if not found then raise sqlstate 'PT404'; end if;
  elsif action in ('move','end') then
    if rehearsal.id is null or rehearsal.id is distinct from (input->>'sessionId')::uuid
      or rehearsal.revision is distinct from (input->>'revision')::integer then raise sqlstate 'PT409'; end if;
    if rehearsal.host_id <> actor then raise sqlstate 'PT403'; end if;
    if action = 'end' then
      delete from public.lyric_rehearsals where workspace_id = workspace;
      return '{"session":null}';
    end if;
    if not exists (select 1 from public.lyric_setlist_items i where i.workspace_id = workspace
      and i.setlist_id = rehearsal.setlist_id and i.sheet_id = (input->>'sheetId')::uuid)
      then raise sqlstate 'PT409'; end if;
    update public.lyric_rehearsals set sheet_id = (input->>'sheetId')::uuid, revision = revision + 1
      where workspace_id = workspace returning * into rehearsal;
  elsif action <> 'read' then raise sqlstate 'PT400';
  end if;

  if rehearsal.id is null then return '{"session":null}'; end if;
  select * into list from public.lyric_setlists where workspace_id = workspace and id = rehearsal.setlist_id;
  select array_agg(i.sheet_id order by i.position) into song_ids from public.lyric_setlist_items i
    where i.workspace_id = workspace and i.setlist_id = rehearsal.setlist_id;
  if song_ids is null then return '{"session":null}'; end if;
  song_index := coalesce(array_position(song_ids,rehearsal.sheet_id),1);
  select * into sheet from public.lyric_sheets where workspace_id = workspace and id = song_ids[song_index];
  return jsonb_build_object('session',jsonb_build_object(
    'id',rehearsal.id,'host',rehearsal.host_id = actor,'revision',rehearsal.revision,
    'list',to_jsonb(list) || jsonb_build_object('songs',song_ids),'index',song_index - 1,'song',to_jsonb(sheet)
  ));
end;
$$;
revoke execute on function public.lyric_rehearsal(uuid,text,jsonb) from public, anon;
grant execute on function public.lyric_rehearsal(uuid,text,jsonb) to authenticated;
