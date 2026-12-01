-- Add personal instrument preference and per-song capo settings to profiles
alter table public.profiles
  add column if not exists preferred_instrument text not null default 'piano'
    check (preferred_instrument in ('piano', 'guitar')),
  add column if not exists capo_preferences jsonb not null default '{}'::jsonb;
