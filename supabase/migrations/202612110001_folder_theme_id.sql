-- Persist folder visual theme (cover color/motif) across sessions and server reloads.

alter table public.folders
  add column if not exists theme_id text;

alter table public.lyric_folders
  add column if not exists theme_id text;
