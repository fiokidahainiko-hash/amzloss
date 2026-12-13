-- Debloat account system and permanent scan history.
-- Run in the Supabase SQL editor or with `supabase db push`.
-- Safe to re-run: tables, indexes, policies, and functions use IF NOT EXISTS
-- or DROP ... IF EXISTS where needed.

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
create table if not exists public.user_profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) <= 120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Scan sessions
-- ---------------------------------------------------------------------------
create table if not exists public.scan_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_scan_id text not null,
  created_at timestamptz not null default now(),
  scan_status text not null check (scan_status in ('valid', 'incomplete')),
  schema_version text not null,
  measurement_version text,
  scanner_version text,
  algorithm_version text,
  camera_metadata jsonb,
  survey_snapshot jsonb,
  capture_stages jsonb,
  measurements jsonb,
  capture_quality jsonb,
  frame_statistics jsonb,
  repeatability jsonb,
  classification_confidence jsonb,
  diagnostics jsonb,
  result_snapshot jsonb not null,
  routine_snapshot jsonb,
  -- One row per client scan per user. Retries and imports cannot duplicate it.
  unique (user_id, client_scan_id)
);

create index if not exists scan_sessions_user_created_idx
  on public.scan_sessions (user_id, created_at desc);
create index if not exists scan_sessions_created_idx
  on public.scan_sessions (created_at desc);

-- ---------------------------------------------------------------------------
-- Keep updated_at current
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists user_profiles_set_updated_at on public.user_profiles;
create trigger user_profiles_set_updated_at
  before update on public.user_profiles
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Create a profile row for every new auth user
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.user_profiles (id, display_name)
  values (
    new.id,
    nullif(coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, ''), '@', 1)), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.user_profiles enable row level security;
alter table public.scan_sessions enable row level security;

revoke all on public.user_profiles from anon;
revoke all on public.scan_sessions from anon;
grant select, insert, update on public.user_profiles to authenticated;
grant select, insert, update, delete on public.scan_sessions to authenticated;

drop policy if exists "profiles_select_own" on public.user_profiles;
create policy "profiles_select_own"
  on public.user_profiles for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_insert_own" on public.user_profiles;
create policy "profiles_insert_own"
  on public.user_profiles for insert
  to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.user_profiles;
create policy "profiles_update_own"
  on public.user_profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

drop policy if exists "profiles_delete_own" on public.user_profiles;
create policy "profiles_delete_own"
  on public.user_profiles for delete
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "scans_select_own" on public.scan_sessions;
create policy "scans_select_own"
  on public.scan_sessions for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "scans_insert_own" on public.scan_sessions;
create policy "scans_insert_own"
  on public.scan_sessions for insert
  to authenticated
  with check (user_id = (select auth.uid()));

-- USING restricts which existing row may be updated; WITH CHECK prevents the
-- owner from being changed to another user.
drop policy if exists "scans_update_own" on public.scan_sessions;
create policy "scans_update_own"
  on public.scan_sessions for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "scans_delete_own" on public.scan_sessions;
create policy "scans_delete_own"
  on public.scan_sessions for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Self-service account deletion
-- ---------------------------------------------------------------------------
-- Deleting auth.users cascades to user_profiles and scan_sessions. The function
-- runs as its owner (postgres) because browsers must never hold a service key.
create or replace function public.delete_own_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_own_account() from public;
revoke all on function public.delete_own_account() from anon;
grant execute on function public.delete_own_account() to authenticated;

comment on table public.scan_sessions is
  'Private facial scan history. Raw landmarks, images, and video are not stored.';
comment on column public.scan_sessions.result_snapshot is
  'Original sanitized result for the scan, kept even when measurement formulas change.';
