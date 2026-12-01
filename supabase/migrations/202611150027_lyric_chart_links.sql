alter table public.lyric_sheets add column chart_id uuid;
alter table public.lyric_sheets add constraint lyric_sheets_chart_fk
  foreign key (workspace_id, chart_id) references public.charts(workspace_id,id)
  on delete set null (chart_id);
create unique index lyric_sheets_active_chart_link
  on public.lyric_sheets(workspace_id,chart_id)
  where chart_id is not null and trashed_at is null;

create or replace function public.lyrics_command(workspace uuid, action text, input jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  editable boolean;
  folder public.lyric_folders;
  sheet public.lyric_sheets;
  target uuid;
  can_purge boolean;
  linked_chart uuid;
begin
  if auth.uid() is null then raise sqlstate 'PT401'; end if;
  if private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  if action not in ('read','trash-list') then
    perform 1 from public.workspaces where id = workspace and kind = 'band' for update;
    if not found or private.member_role(workspace) is null then raise sqlstate 'PT404'; end if;
  end if;
  select exists(
    select 1 from public.workspace_members m
    where m.workspace_id = workspace and m.user_id = auth.uid()
      and m.musical_role = 'singer' and m.role in ('owner','admin','editor')
  ) into editable;
  can_purge := coalesce(private.member_role(workspace) in ('owner','admin'),false);
  if action = 'read' then return jsonb_build_object('editable',editable,'canPurge',can_purge); end if;
  if action = 'trash-list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object('id',s.id,'title',s.title,'folder_id',s.folder_id,
        'revision',s.revision,'trashed_at',s.trashed_at) order by s.trashed_at desc)
      from public.lyric_sheets s where s.workspace_id = workspace and s.trashed_at is not null
    ),'[]'::jsonb);
  end if;
  if action = 'purge-sheet' then
    if not can_purge then raise sqlstate 'PT403'; end if;
  elsif not editable then raise sqlstate 'PT403'; end if;
  target := (input->>'id')::uuid;
  if action in ('create-sheet','update-sheet') and input ? 'chartId' then
    linked_chart := (input->>'chartId')::uuid;
    if linked_chart is not null and not exists (
      select 1 from public.charts
      where workspace_id = workspace and id = linked_chart and trashed_at is null
    ) then raise sqlstate 'PT404'; end if;
  end if;
  case action
    when 'create-folder' then
      insert into public.lyric_folders(workspace_id,parent_id,name)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'name')) returning * into folder;
      return to_jsonb(folder);
    when 'create-sheet' then
      insert into public.lyric_sheets(workspace_id,folder_id,title,lyrics,chart_id)
        values(workspace,(input->>'folderId')::uuid,btrim(input->>'title'),input->>'lyrics',linked_chart) returning * into sheet;
      return to_jsonb(sheet);
    when 'update-sheet' then
      update public.lyric_sheets set title = btrim(input->>'title'), lyrics = input->>'lyrics',
        chart_id = case when input ? 'chartId' then linked_chart else chart_id end,
        revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is null and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'delete-sheet', 'trash-sheet' then
      update public.lyric_sheets set trashed_at = clock_timestamp(), revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is null
          and revision = (input->>'revision')::integer;
      if not found then raise sqlstate 'PT409'; end if;
    when 'restore-sheet' then
      update public.lyric_sheets set trashed_at = null, revision = revision + 1
        where id = target and workspace_id = workspace and trashed_at is not null
          and revision = (input->>'revision')::integer returning * into sheet;
      if not found then raise sqlstate 'PT409'; end if;
      return to_jsonb(sheet);
    when 'purge-sheet' then
      perform 1 from public.lyric_sheets where id = target and workspace_id = workspace
        and trashed_at is not null and revision = (input->>'revision')::integer;
      if not found or exists (select 1 from public.lyric_rehearsals
        where workspace_id = workspace and sheet_id = target) then raise sqlstate 'PT409'; end if;
      update public.lyric_setlists l set revision = revision + 1
        where l.workspace_id = workspace and exists (select 1 from public.lyric_setlist_items i
          where i.setlist_id = l.id and i.sheet_id = target);
      delete from public.lyric_setlist_items where workspace_id = workspace and sheet_id = target;
      delete from public.lyric_sheets where workspace_id = workspace and id = target;
    when 'delete-folder' then
      delete from public.lyric_folders where id = target and workspace_id = workspace;
      if not found then raise sqlstate 'PT404'; end if;
    else raise sqlstate 'PT400';
  end case;
  return '{}'::jsonb;
end;
$$;
