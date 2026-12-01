-- Allow a single lyrics sheet to link to multiple chord chart orchestrations
alter table public.lyric_sheets
  add column if not exists chart_ids uuid[] not null default '{}';

update public.lyric_sheets
set chart_ids = array[chart_id]
where chart_id is not null and (chart_ids is null or cardinality(chart_ids) = 0);

create index if not exists lyric_sheets_chart_ids_gin_idx
  on public.lyric_sheets using gin (chart_ids);
