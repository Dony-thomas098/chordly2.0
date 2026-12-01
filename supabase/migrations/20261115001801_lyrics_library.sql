create table public.lyric_folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  unique(workspace_id,id),
  foreign key(workspace_id,parent_id) references public.lyric_folders(workspace_id,id)
);
create table public.lyric_sheets (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  folder_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  lyrics text not null check (char_length(lyrics) <= 60000),
  revision integer not null default 1,
  foreign key(workspace_id,folder_id) references public.lyric_folders(workspace_id,id)
);
alter table public.lyric_folders enable row level security;
alter table public.lyric_sheets enable row level security;
revoke all on public.lyric_folders, public.lyric_sheets from public, anon, authenticated;
grant select on public.lyric_folders, public.lyric_sheets to authenticated;
create policy lyric_folders_read on public.lyric_folders for select to authenticated using (private.member_role(workspace_id) is not null);
create policy lyric_sheets_read on public.lyric_sheets for select to authenticated using (private.member_role(workspace_id) is not null);

create function public.lyrics_command(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  editable boolean;
  folder public.lyric_folders;
  sheet public.lyric_sheets;
  target uuid;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action <> 'read' then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;
  select exists(
    select 1 from public.workspace_members m
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and m.musical_role = 'singer' and m.role in ('owner','admin','editor')
  ) into editable;
  if action = 'read' then return jsonb_build_object('editable',editable); end if;
  if not editable then raise sqlstate 'PT403'; end if;
  target := (input->>'id')::uuid;
  case action
    when 'create-folder' then
      insert into public.lyric_folders(workspace_id,parent_id,name)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'name')) returning * into folder;
      return to_jsonb(folder);
    when 'create-sheet' then
      insert into public.lyric_sheets(workspace_id,folder_id,title,lyrics)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'title'),input->>'lyrics') returning * into sheet;
      return to_jsonb(sheet);
    when 'update-sheet' then
      update public.lyric_sheets set title = btrim(input->>'title'), lyrics = input->>'lyrics', revision = revision + 1
        where id = target and workspace_id = workspace and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'delete-sheet' then
      delete from public.lyric_sheets where id = target and workspace_id = workspace and revision = (input->>'revision')::integer;
      if not found then raise sqlstate 'PT409'; end if;
    when 'delete-folder' then
      delete from public.lyric_folders where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
    else raise sqlstate 'PT400';
  end case;
  return '{}'::jsonb;
end;
$$;
revoke execute on function public.lyrics_command(uuid,text,jsonb) from public, anon;
grant execute on function public.lyrics_command(uuid,text,jsonb) to authenticated;
