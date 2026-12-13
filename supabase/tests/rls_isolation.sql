-- RLS isolation test for the Debloat scan database.
--
-- Run with `supabase test db` or paste into the SQL editor. The whole script
-- runs inside a transaction that is rolled back, so it leaves no rows behind.
--
-- It proves, at the database level:
--   * signed-out (anon) visitors read nothing;
--   * User A sees only A's scans and profile;
--   * A cannot insert a scan owned by B;
--   * A cannot move a scan's owner to B;
--   * A cannot delete B's scan;
--   * A cannot read B's survey snapshot.
--
-- This is database evidence, not a substitute for browser tests.

begin;

-- Seed two real auth users. The migration's trigger creates their profiles.
insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('11111111-1111-1111-1111-111111111111',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-a@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb),
  ('22222222-2222-2222-2222-222222222222',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'rls-b@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb)
on conflict (id) do nothing;

-- Seed one scan per user with fixed ids so later blocks can refer to them.
insert into public.scan_sessions
  (id, user_id, client_scan_id, scan_status, schema_version, result_snapshot, survey_snapshot)
values
  ('33333333-3333-3333-3333-333333333333',
   '11111111-1111-1111-1111-111111111111', 'scan-a', 'valid', '1.0.0',
   '{"faceShape":"longer"}'::jsonb, '{"goal":"A only"}'::jsonb),
  ('44444444-4444-4444-4444-444444444444',
   '22222222-2222-2222-2222-222222222222', 'scan-b', 'valid', '1.0.0',
   '{"faceShape":"shorter"}'::jsonb, '{"goal":"B only"}'::jsonb);

-- ---------------------------------------------------------------------------
-- Signed-out visitors: anon has no table grant, so a permission error is the
-- expected outcome. A readable row is a failure.
-- ---------------------------------------------------------------------------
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
    select count(*) into visible from public.scan_sessions;
  exception when insufficient_privilege then
    blocked := true;
  end;
  if not blocked then
    raise exception 'anon retained a table grant and could query scan_sessions (% rows)', visible;
  end if;
  raise notice 'anon is blocked from scan_sessions';
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- User A: sees only A's rows and cannot cross the ownership boundary.
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config(
    'request.jwt.claims',
    '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}',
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
  -- A sees exactly one scan, its own.
  select count(*) into visible from public.scan_sessions;
  if visible <> 1 then
    raise exception 'User A saw % rows, expected 1', visible;
  end if;

  select count(*) into visible
    from public.scan_sessions
   where id = '44444444-4444-4444-4444-444444444444';
  if visible <> 0 then
    raise exception 'User A could read User B scan';
  end if;

  -- A cannot read B's survey answers.
  select count(*) into visible
    from public.scan_sessions
   where survey_snapshot ->> 'goal' = 'B only';
  if visible <> 0 then
    raise exception 'User A could read User B survey answers';
  end if;

  -- A cannot insert a row owned by B.
  blocked := false;
  begin
    insert into public.scan_sessions
      (user_id, client_scan_id, scan_status, schema_version, result_snapshot)
    values (
      '22222222-2222-2222-2222-222222222222', 'forged', 'valid', '1.0.0', '{}'::jsonb
    );
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A inserted a scan owned by User B';
  end if;

  -- A cannot move ownership of their own scan to B.
  blocked := false;
  begin
    update public.scan_sessions
       set user_id = '22222222-2222-2222-2222-222222222222'
     where id = '33333333-3333-3333-3333-333333333333';
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A changed scan ownership to User B';
  end if;

  -- A cannot delete B's scan. The policy filters the row out, so row_count is 0.
  delete from public.scan_sessions
   where id = '44444444-4444-4444-4444-444444444444';
  get diagnostics changed = row_count;
  if changed <> 0 then
    raise exception 'User A deleted % of User B rows', changed;
  end if;

  -- Profile isolation: A sees only A's profile.
  select count(*) into visible from public.user_profiles;
  if visible <> 1 then
    raise exception 'User A saw % profiles, expected 1', visible;
  end if;

  raise notice 'RLS isolation checks passed';
end $$;

reset role;

rollback;
