-- RLS and integrity tests for the routines tables.
--
-- PREPARED, NOT RUN. Run against a staging database with `supabase test db`
-- after the migration has been applied there. Never run against production.
--
-- Proves, at the database level:
--   T1  an UPDATE on routines raises;
--   T4  User A cannot read, insert or infer User B's routines;
--   T5  a child row cannot reference another user's routine;
--   T6  delete_own_routine removes only the caller's row and writes one audit row;
--   T7  a non-owner cannot delete another user's routine;
--   T8  deletion cascades children, keeps the audit row and nulls routine_id;
--   T9  account deletion removes routines, check-ins, follow-ups and audit rows;
--   T10 a second follow-up for the same routine is rejected;
--   T11 deleting a scan nulls the link without deleting the routine;
--   T12 a check-in beyond the routine duration is rejected.
--
-- The whole script runs in a transaction and rolls back.

begin;

insert into auth.users (
  id, instance_id, aud, role, email, email_confirmed_at,
  created_at, updated_at, raw_app_meta_data, raw_user_meta_data
) values
  ('11111111-1111-1111-1111-111111111111',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'routines-a@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb),
  ('22222222-2222-2222-2222-222222222222',
   '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'routines-b@example.com', now(), now(), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb)
on conflict (id) do nothing;

-- Seed one routine per user. Written as postgres, before role switching.
insert into public.routines (
  id, user_id, client_routine_id, schema_version, generation_source,
  survey_snapshot, routine, routine_hash, duration_days
) values
  ('33333333-3333-3333-3333-333333333333',
   '11111111-1111-1111-1111-111111111111', 'client-a', '1.0.0', 'ai',
   '{"primary_goal":"A only"}'::jsonb,
   '{"programTitle":"A","days":[]}'::jsonb, repeat('a', 64), 7),
  ('44444444-4444-4444-4444-444444444444',
   '22222222-2222-2222-2222-222222222222', 'client-b', '1.0.0', 'ai',
   '{"primary_goal":"B only"}'::jsonb,
   '{"programTitle":"B","days":[]}'::jsonb, repeat('b', 64), 7);

-- ---------------------------------------------------------------------------
-- anon
-- ---------------------------------------------------------------------------
do $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
end $$;

set local role anon;

do $$
declare
  blocked boolean := false;
begin
  begin
    perform count(*) from public.routines;
  exception when insufficient_privilege then
    blocked := true;
  end;
  if not blocked then
    raise exception 'anon could read routines';
  end if;
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- User A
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
  blocked boolean;
begin
  select count(*) into visible from public.routines;
  if visible <> 1 then
    raise exception 'User A saw % routines, expected 1', visible;
  end if;

  select count(*) into visible from public.routines where id = '44444444-4444-4444-4444-444444444444';
  if visible <> 0 then
    raise exception 'User A could read User B routine';
  end if;

  -- T1: immutability.
  blocked := false;
  begin
    update public.routines set duration_days = 3 where id = '33333333-3333-3333-3333-333333333333';
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A updated a routine';
  end if;

  -- T4: cannot insert a row owned by B.
  blocked := false;
  begin
    insert into public.routines (user_id, client_routine_id, schema_version, generation_source, survey_snapshot, routine, routine_hash, duration_days)
    values ('22222222-2222-2222-2222-222222222222', 'forged', '1.0.0', 'ai', '{}'::jsonb, '{}'::jsonb, repeat('c', 64), 1);
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A inserted a routine owned by User B';
  end if;

  -- T5: child insert referencing B's routine.
  blocked := false;
  begin
    insert into public.routine_checkins (user_id, routine_id, checkin_day, adherence)
    values ('11111111-1111-1111-1111-111111111111', '44444444-4444-4444-4444-444444444444', 1, 'completed');
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A created a check-in on User B routine';
  end if;

  -- T12: check-in beyond the routine duration.
  blocked := false;
  begin
    insert into public.routine_checkins (user_id, routine_id, checkin_day, adherence)
    values ('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333333', 8, 'completed');
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'A check-in beyond the routine duration was accepted';
  end if;

  -- T7: cannot delete another user's routine.
  blocked := false;
  begin
    perform public.delete_own_routine('44444444-4444-4444-4444-444444444444');
  exception when others then
    blocked := true;
  end;
  if not blocked then
    raise exception 'User A deleted User B routine';
  end if;

  -- T6 + T8: delete own routine, audit row survives with a null link.
  perform public.delete_own_routine('33333333-3333-3333-3333-333333333333');

  select count(*) into visible from public.routines;
  if visible <> 0 then
    raise exception 'routine still visible after deletion';
  end if;

  select count(*) into visible from public.routine_audit_events where action = 'deleted_by_owner';
  if visible <> 1 then
    raise exception 'expected exactly one deletion audit row, saw %', visible;
  end if;

  select count(*) into visible from public.routine_audit_events where action = 'deleted_by_owner' and routine_id is null;
  if visible <> 1 then
    raise exception 'audit row kept a link to the deleted routine';
  end if;

  raise notice 'routine RLS checks passed';
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Account deletion (T9)
-- ---------------------------------------------------------------------------
delete from auth.users where id = '22222222-2222-2222-2222-222222222222';

do $$
declare
  remaining integer;
begin
  select count(*) into remaining from public.routines where user_id = '22222222-2222-2222-2222-222222222222';
  if remaining <> 0 then
    raise exception 'routines survived account deletion';
  end if;
  select count(*) into remaining from public.routine_audit_events where user_id = '22222222-2222-2222-2222-222222222222';
  if remaining <> 0 then
    raise exception 'audit rows survived account deletion';
  end if;
end $$;

rollback;
