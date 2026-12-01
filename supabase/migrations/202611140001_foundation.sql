create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;
create extension if not exists pgcrypto with schema extensions;

create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  created_at timestamptz not null default now()
);
create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('personal','band')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  owner_id uuid not null references public.profiles,
  created_at timestamptz not null default now()
);
create unique index personal_workspace_per_user on public.workspaces(owner_id) where kind = 'personal';

create table public.workspace_members (
  workspace_id uuid references public.workspaces on delete cascade,
  user_id uuid references public.profiles on delete cascade,
  role text not null check (role in ('owner','admin','editor','viewer')),
  musical_role text not null default 'instrument' check (musical_role in ('instrument','singer')),
  instrument text check (char_length(instrument) between 1 and 80),
  primary key(workspace_id,user_id),
  check (musical_role = 'instrument' or instrument is null)
);
create unique index workspace_one_owner on public.workspace_members(workspace_id) where role = 'owner';
create index workspace_members_by_user on public.workspace_members(user_id,workspace_id);

create table public.band_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  code_hash bytea not null unique,
  expires_at timestamptz not null default now() + interval '7 days',
  revoked_at timestamptz,
  max_uses integer not null default 10 check (max_uses between 1 and 100),
  uses integer not null default 0 check (uses between 0 and max_uses)
);
create table public.membership_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  state text not null default 'pending' check (state in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);
create unique index membership_one_pending on public.membership_requests(workspace_id,user_id) where state = 'pending';

create table public.folders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  unique(workspace_id,id),
  foreign key(workspace_id,parent_id) references public.folders(workspace_id,id),
  check (parent_id is distinct from id)
);
create table public.charts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces on delete cascade,
  folder_id uuid,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  content jsonb not null default '{"schemaVersion":1,"sections":[]}'
    check (jsonb_typeof(content) = 'object' and content @> '{"schemaVersion":1}'
      and coalesce(jsonb_typeof(content->'sections') = 'array',false)
      and not jsonb_path_exists(content, '$.sections[*] ? (@.type() != "object")')
      and octet_length(content::text) <= 524288),
  revision bigint not null default 1 check (revision > 0),
  unique(workspace_id,id),
  foreign key(workspace_id,folder_id) references public.folders(workspace_id,id)
);
create table private.invitation_attempts (
  principal text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
create table private.workspace_audit (
  id bigint generated always as identity primary key,
  workspace_id uuid not null,
  actor_id uuid not null,
  operation text not null,
  subject_id uuid,
  created_at timestamptz not null default now()
);

create function private.provision_account()
returns trigger language plpgsql security definer set search_path = '' as $$
declare workspace uuid;
begin
  insert into public.profiles(id) values(new.id) on conflict do nothing;
  insert into public.workspaces(kind,name,owner_id) values('personal','Personal Workspace',new.id)
    on conflict (owner_id) where kind = 'personal' do nothing returning id into workspace;
  if workspace is not null then
    insert into public.workspace_members(workspace_id,user_id,role) values(workspace,new.id,'owner');
  end if;
  return new;
end;
$$;
create trigger provision_chordly_account after insert on auth.users
  for each row execute function private.provision_account();

-- Populate identities that predate the Chordly schema.
insert into public.profiles(id) select id from auth.users on conflict do nothing;
with personal as (
  insert into public.workspaces(kind,name,owner_id)
    select 'personal','Personal Workspace',id from public.profiles
    on conflict (owner_id) where kind = 'personal' do nothing
    returning id,owner_id
)
insert into public.workspace_members(workspace_id,user_id,role)
  select id,owner_id,'owner' from personal;

create function private.member_role(workspace uuid)
returns text language sql stable security definer set search_path = '' as $$
  select role from public.workspace_members where workspace_id = workspace and user_id = auth.uid()
$$;
create function private.can_edit_charts(workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.workspace_members where workspace_id = workspace
    and user_id = auth.uid() and role in ('owner','admin','editor') and musical_role = 'instrument')
$$;
create function private.asset_workspace(path text)
returns uuid language sql immutable set search_path = '' as $$
  select case when split_part(path,'/',1) ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
    and split_part(path,'/',2) <> '' then split_part(path,'/',1)::uuid end
$$;
revoke execute on all functions in schema private from public;
grant execute on function private.member_role(uuid), private.can_edit_charts(uuid), private.asset_workspace(text) to authenticated;

alter table public.profiles enable row level security;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.band_invitations enable row level security;
alter table public.membership_requests enable row level security;
alter table public.folders enable row level security;
alter table public.charts enable row level security;

revoke all on public.profiles,public.workspaces,public.workspace_members,public.band_invitations,
  public.membership_requests,public.folders,public.charts from public,anon,authenticated;
grant select on public.profiles,public.workspaces,public.workspace_members,public.membership_requests,
  public.folders,public.charts to authenticated;
grant select(id,workspace_id,expires_at,revoked_at,max_uses,uses) on public.band_invitations to authenticated;
create policy profiles_self on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy workspace_read on public.workspaces for select to authenticated using (private.member_role(id) is not null);
create policy member_read on public.workspace_members for select to authenticated using (private.member_role(workspace_id) is not null);
create policy invitation_read on public.band_invitations for select to authenticated using (private.member_role(workspace_id) in ('owner','admin'));
create policy request_read on public.membership_requests for select to authenticated
  using (user_id = (select auth.uid()) or private.member_role(workspace_id) in ('owner','admin'));
create policy folder_read on public.folders for select to authenticated using (private.member_role(workspace_id) is not null);
create policy chart_read on public.charts for select to authenticated using (private.member_role(workspace_id) is not null);

insert into storage.buckets(id,name,public,file_size_limit)
values('workspace-assets','workspace-assets',false,10485760);
create policy workspace_asset_read on storage.objects for select to authenticated
  using (bucket_id = 'workspace-assets' and private.member_role(private.asset_workspace(name)) is not null);
create policy workspace_asset_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'workspace-assets' and private.can_edit_charts(private.asset_workspace(name)));
create policy workspace_asset_delete on storage.objects for delete to authenticated
  using (bucket_id = 'workspace-assets' and private.can_edit_charts(private.asset_workspace(name)));

