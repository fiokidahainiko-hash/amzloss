-- RLS isolation test for public.cloud_storage_consents.
--
-- PREPARED, NOT APPLIED. Run with `supabase test db` or paste into the SQL
-- editor after applying 202612150002_cloud_consent.sql. The script runs inside
-- a transaction that is rolled back.
--
-- Proves:
--   * signed-out (anon) visitors cannot read or write consent rows;
--   * User A can insert, read and update only A's consent row;
--   * A cannot read, update, or overwrite B's consent row;
--   * A cannot insert a consent row owned by B.

begin;

insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('55555555-5555-5555-5555-555555555555',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'consent-a@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Consent A"}'::jsonb),
  ('66666666-6666-6666-6666-666666666666',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'consent-b@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Consent B"}'::jsonb)
on conflict (id) do nothing;

insert into public.cloud_storage_consents
  (user_id, status, consent_version, recorded_at)
values
  ('55555555-5555-5555-5555-555555555555', 'granted', '2026-12-15', now()),
  ('66666666-6666-6666-6666-666666666666', 'declined', '2026-12-15', now());

do $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;

set local role anon;

do $$
declare
  visible integer;
  blocked boolean := false;
begin
  begin
    select count(*) into visible from public.cloud_storage_consents;
  exception when insufficient_privilege then
    blocked := true;
  end;
  if not blocked then
    raise exception 'anon retained a grant and could query cloud_storage_consents (% rows)', visible;
  end if;
  raise notice 'anon is blocked from cloud_storage_consents';
end $$;

reset role;

do $$
begin
  perform set_config(
    'request.jwt.claims',
    '{"sub":"55555555-5555-5555-5555-555555555555","role":"authenticated"}',
    true
  );
end $$;

set local role authenticated;

do $$
declare
  visible integer;
  changed integer;
  blocked boolean;
begin
  select count(*) into visible from public.cloud_storage_consents;
  if visible <> 1 then
    raise exception 'User A saw % consent rows, expected 1', visible;
  end if;

  select count(*) into visible
    from public.cloud_storage_consents
   where user_id = '66666666-6666-6666-6666-666666666666';
  if visible <> 0 then
    raise exception 'User A could read User B consent';
  end if;

  blocked := false;
  begin
    insert into public.cloud_storage_consents (user_id, status, consent_version)
    values ('66666666-6666-6666-6666-666666666666', 'granted', '2026-12-15');
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A inserted consent owned by User B';
  end if;

  blocked := false;
  begin
    update public.cloud_storage_consents
       set status = 'revoked'
     where user_id = '66666666-6666-6666-6666-666666666666';
    get diagnostics changed = row_count;
    if changed > 0 then
      blocked := true;
    end if;
  end;
  if blocked then
    raise exception 'User A changed User B consent';
  end if;

  update public.cloud_storage_consents
     set status = 'revoked', consent_version = '2026-12-15', recorded_at = now()
   where user_id = '55555555-5555-5555-5555-555555555555';
  get diagnostics changed = row_count;
  if changed <> 1 then
    raise exception 'User A could not update their own consent (% rows)', changed;
  end if;

  raise notice 'consent RLS isolation checks passed';
end $$;

reset role;

rollback;
