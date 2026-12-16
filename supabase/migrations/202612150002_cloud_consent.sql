-- ---------------------------------------------------------------------------
-- Per-account cloud-storage consent.
--
-- PREPARED, NOT APPLIED. This file is committed but has not been executed
-- against any database, staging or production. Applying it requires explicit
-- approval. Until it is applied, the frontend must not report consent as
-- recorded and must not upload scans on the strength of a local flag.
--
-- One row per authenticated user. The row records the authenticated user's
-- latest cloud-storage decision, the disclosure/consent version they responded
-- to, and when that decision was recorded. Row Level Security limits every
-- operation to the authenticated owner. Records are removed only by the
-- existing auth.users -> on delete cascade path (account deletion).
-- ---------------------------------------------------------------------------

create table if not exists public.cloud_storage_consents (
  user_id uuid primary key references auth.users (id) on delete cascade,
  status text not null check (status in ('granted', 'declined', 'revoked')),
  consent_version text not null check (char_length(consent_version) between 1 and 64),
  recorded_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.cloud_storage_consents enable row level security;

revoke all on public.cloud_storage_consents from anon;
revoke all on public.cloud_storage_consents from public;
grant select, insert, update on public.cloud_storage_consents to authenticated;

drop trigger if exists cloud_storage_consents_set_updated_at on public.cloud_storage_consents;
create trigger cloud_storage_consents_set_updated_at
  before update on public.cloud_storage_consents
  for each row execute function public.set_updated_at();

drop policy if exists "cloud_consents_select_own" on public.cloud_storage_consents;
create policy "cloud_consents_select_own"
  on public.cloud_storage_consents for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "cloud_consents_insert_own" on public.cloud_storage_consents;
create policy "cloud_consents_insert_own"
  on public.cloud_storage_consents for insert
  to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "cloud_consents_update_own" on public.cloud_storage_consents;
create policy "cloud_consents_update_own"
  on public.cloud_storage_consents for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

comment on table public.cloud_storage_consents is
  'Per-user cloud-storage consent status, disclosure version and timestamp. Separate from AI-processing consent.';
comment on column public.cloud_storage_consents.status is
  'Latest recorded decision: granted, declined or revoked.';
comment on column public.cloud_storage_consents.consent_version is
  'Disclosure/consent version the user responded to.';
comment on column public.cloud_storage_consents.recorded_at is
  'When the latest decision was recorded.';
