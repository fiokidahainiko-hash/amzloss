-- ---------------------------------------------------------------------------
-- Routines, check-ins, follow-ups and the minimal deletion audit.
--
-- PREPARED, NOT APPLIED. This file is committed but has not been executed
-- against any database, staging or production. Applying it requires explicit
-- product-owner approval (D30).
--
-- Design source: Sections 21.2, 21.4 (C1-C6) and 22.3 of
-- DEBLOAT_AI_EXPERT_ROUTINE_IMPLEMENTATION_PLAN.md.
--
-- Properties enforced here:
--   * routine payloads are immutable (no UPDATE at all);
--   * ownership is checked on every child insert via a security-definer helper;
--   * deletion happens only through delete_own_routine(), which writes a
--     content-free audit row and then hard-deletes the routine;
--   * the audit row survives routine deletion (routine_id -> NULL) but is
--     removed when the account is deleted (user_id -> CASCADE);
--   * no routine content, and no content hash, is stored in the audit table.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Ownership helper
-- ---------------------------------------------------------------------------
-- SECURITY DEFINER so the policy can see the parent row without recursive RLS,
-- and so a child insert cannot reference another user's routine.
create or replace function public.owns_routine(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.routines r
     where r.id = target
       and r.user_id = (select auth.uid())
  );
$$;

revoke all on function public.owns_routine(uuid) from public;
revoke all on function public.owns_routine(uuid) from anon;
grant execute on function public.owns_routine(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- routines
-- ---------------------------------------------------------------------------
create table if not exists public.routines (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  client_routine_id text not null check (char_length(client_routine_id) between 1 and 120),
  scan_session_id uuid references public.scan_sessions (id) on delete set null,
  supersedes_routine_id uuid references public.routines (id) on delete set null,

  schema_version text not null,

  -- Provenance. Every unknown identifier stays NULL; nothing is invented (D8/D9).
  generation_source text not null check (generation_source in ('ai', 'fallback', 'import')),
  provider text,
  model_name text,
  prompt_version text,
  library_version text,
  engine_version text,
  measurement_version text,
  scan_schema_version text,
  contract_version text,
  provenance_source text not null default 'unknown'
    check (provenance_source in ('worker_reported', 'client_only', 'unknown')),
  verification_status text not null default 'unverified'
    check (verification_status in ('verified', 'unverified', 'not_applicable')),

  -- Inputs frozen at generation time (D7: minimal snapshots only).
  survey_snapshot jsonb not null,
  measurement_snapshot jsonb,
  history_snapshot jsonb,

  -- Output (D6: complete sanitised payload, not ids alone).
  routine jsonb not null,
  routine_hash text not null,

  duration_days integer not null check (duration_days between 1 and 14),
  weekly_frequency integer check (weekly_frequency is null or weekly_frequency between 1 and 7),

  created_at timestamptz not null default now(),

  unique (user_id, client_routine_id)
);

create index if not exists routines_user_created_idx
  on public.routines (user_id, created_at desc);
create index if not exists routines_scan_idx
  on public.routines (scan_session_id);

-- Immutability: an UPDATE is always an error. Deletion is a lifecycle event
-- handled by delete_own_routine(), never an in-place mutation.
create or replace function public.reject_routine_update()
returns trigger
language plpgsql
as $$
begin
  raise exception 'routines are immutable; create a new routine with supersedes_routine_id';
end;
$$;

drop trigger if exists routines_no_update on public.routines;
create trigger routines_no_update
  before update on public.routines
  for each row execute function public.reject_routine_update();

-- ---------------------------------------------------------------------------
-- routine_checkins
-- ---------------------------------------------------------------------------
create table if not exists public.routine_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  routine_id uuid not null references public.routines (id) on delete cascade,
  checkin_day integer not null check (checkin_day between 1 and 21),
  adherence text not null check (adherence in ('completed', 'partial', 'skipped')),
  discomfort boolean not null default false,
  discomfort_note text check (discomfort_note is null or char_length(discomfort_note) <= 500),
  notes text check (notes is null or char_length(notes) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (routine_id, checkin_day)
);

create index if not exists routine_checkins_routine_idx
  on public.routine_checkins (routine_id, checkin_day);

-- A check-in cannot point past the routine's own length (Section 22.9).
create or replace function public.enforce_checkin_day()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  routine_days integer;
begin
  select r.duration_days into routine_days
    from public.routines r
   where r.id = new.routine_id;

  if routine_days is null then
    raise exception 'routine-not-found';
  end if;
  if new.checkin_day > routine_days then
    raise exception 'checkin-day-outside-routine';
  end if;
  return new;
end;
$$;

drop trigger if exists routine_checkins_day_guard on public.routine_checkins;
create trigger routine_checkins_day_guard
  before insert or update on public.routine_checkins
  for each row execute function public.enforce_checkin_day();

-- ---------------------------------------------------------------------------
-- routine_followups
-- ---------------------------------------------------------------------------
create table if not exists public.routine_followups (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  routine_id uuid not null references public.routines (id) on delete cascade,
  followup_scan_session_id uuid references public.scan_sessions (id) on delete set null,
  adherence_summary jsonb,
  experience jsonb,
  discomfort_reported boolean not null default false,
  created_at timestamptz not null default now(),
  unique (routine_id)
);

-- ---------------------------------------------------------------------------
-- routine_audit_events (minimal, content-free)
-- ---------------------------------------------------------------------------
create table if not exists public.routine_audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  routine_id uuid references public.routines (id) on delete set null,
  action text not null check (action in ('created', 'deleted_by_owner', 'superseded')),
  created_at timestamptz not null default now()
);

create index if not exists routine_audit_user_idx
  on public.routine_audit_events (user_id, created_at desc);

-- 'created' is recorded by the table, not by the client, so it cannot be skipped.
create or replace function public.record_routine_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.routine_audit_events (user_id, routine_id, action)
  values (new.user_id, new.id, 'created');
  return new;
end;
$$;

drop trigger if exists routines_audit_created on public.routines;
create trigger routines_audit_created
  after insert on public.routines
  for each row execute function public.record_routine_created();

-- ---------------------------------------------------------------------------
-- Authorised deletion
-- ---------------------------------------------------------------------------
create or replace function public.delete_own_routine(target_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  owned boolean;
begin
  if uid is null then
    raise exception 'not authenticated';
  end if;

  select exists (
    select 1 from public.routines r where r.id = target_id and r.user_id = uid
  ) into owned;

  if not owned then
    raise exception 'not authorised';
  end if;

  insert into public.routine_audit_events (user_id, routine_id, action)
  values (uid, target_id, 'deleted_by_owner');

  -- Child rows cascade. The audit row's routine_id becomes NULL via the FK.
  delete from public.routines where id = target_id and user_id = uid;
end;
$$;

revoke all on function public.delete_own_routine(uuid) from public;
revoke all on function public.delete_own_routine(uuid) from anon;
grant execute on function public.delete_own_routine(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.routines enable row level security;
alter table public.routine_checkins enable row level security;
alter table public.routine_followups enable row level security;
alter table public.routine_audit_events enable row level security;

revoke all on public.routines from anon;
revoke all on public.routine_checkins from anon;
revoke all on public.routine_followups from anon;
revoke all on public.routine_audit_events from anon;

-- routines: owner may select and insert. No UPDATE or DELETE policy exists, so
-- both are refused even for the owner; deletion goes through the function.
drop policy if exists "routines_select_own" on public.routines;
create policy "routines_select_own"
  on public.routines for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "routines_insert_own" on public.routines;
create policy "routines_insert_own"
  on public.routines for insert
  to authenticated
  with check (user_id = (select auth.uid()));

-- check-ins: owner-only, and the parent routine must belong to the same user.
drop policy if exists "checkins_select_own" on public.routine_checkins;
create policy "checkins_select_own"
  on public.routine_checkins for select
  to authenticated
  using (user_id = (select auth.uid()) and public.owns_routine(routine_id));

drop policy if exists "checkins_insert_own" on public.routine_checkins;
create policy "checkins_insert_own"
  on public.routine_checkins for insert
  to authenticated
  with check (user_id = (select auth.uid()) and public.owns_routine(routine_id));

-- Same-day correction only (D19). Later edits are refused by the policy.
drop policy if exists "checkins_update_same_day" on public.routine_checkins;
create policy "checkins_update_same_day"
  on public.routine_checkins for update
  to authenticated
  using (user_id = (select auth.uid()) and public.owns_routine(routine_id) and created_at::date = current_date)
  with check (user_id = (select auth.uid()) and public.owns_routine(routine_id));

-- follow-ups: owner-only, parent-owned.
drop policy if exists "followups_select_own" on public.routine_followups;
create policy "followups_select_own"
  on public.routine_followups for select
  to authenticated
  using (user_id = (select auth.uid()) and public.owns_routine(routine_id));

drop policy if exists "followups_insert_own" on public.routine_followups;
create policy "followups_insert_own"
  on public.routine_followups for insert
  to authenticated
  with check (user_id = (select auth.uid()) and public.owns_routine(routine_id));

drop policy if exists "followups_update_own" on public.routine_followups;
create policy "followups_update_own"
  on public.routine_followups for update
  to authenticated
  using (user_id = (select auth.uid()) and public.owns_routine(routine_id))
  with check (user_id = (select auth.uid()) and public.owns_routine(routine_id));

-- audit: the owner may read their own events. No insert/update/delete policy,
-- so only the security-definer triggers and functions can write.
drop policy if exists "audit_select_own" on public.routine_audit_events;
create policy "audit_select_own"
  on public.routine_audit_events for select
  to authenticated
  using (user_id = (select auth.uid()));

grant select, insert on public.routines to authenticated;
grant select, insert, update on public.routine_checkins to authenticated;
grant select, insert, update on public.routine_followups to authenticated;
grant select on public.routine_audit_events to authenticated;

revoke update, delete on public.routines from authenticated;
revoke delete on public.routine_checkins from authenticated;
revoke delete on public.routine_followups from authenticated;
revoke insert, update, delete on public.routine_audit_events from authenticated;
