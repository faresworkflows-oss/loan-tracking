-- 0003b_branches_selftest.sql — run AFTER 0003_branches.sql.
-- Builds throwaway branches, staff, borrowers and loans, checks every branch rule, then throws
-- everything away. The ONLY good result is an error that says:  SELFTEST PASSED
-- Any other message means something is wrong: send it to me. Nothing is kept either way.
-- Helper for this test only (temporary, gone when the session ends): inserts just the columns given.
create or replace function pg_temp.selftest_insert(p_table text, p_row jsonb) returns uuid
language plpgsql as $f$
declare cols text; v_id uuid;
begin
  select string_agg(quote_ident(k), ',') into cols from jsonb_object_keys(p_row) k
   where exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = p_table and column_name = k);
  execute format('insert into %I (%s) select %s from jsonb_populate_record(null::%I, $1) returning id',
                 p_table, cols, cols, p_table) using p_row into v_id;
  return v_id;
end $f$;

do $$
declare
  sa uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
  o3 uuid := gen_random_uuid();
  br_a uuid; br_b uuid; b1 uuid; b2 uuid; b3 uuid; b4 uuid; l1 uuid; l2 uuid; l3 uuid; l4 uuid;
  t_admin jsonb; t_borrower jsonb; t_loan jsonb; failed boolean; n int;

begin
  -- copy an existing row (if any) so every required column is filled, then override what matters
  select to_jsonb(a) into t_admin from admins a limit 1;
  select to_jsonb(b) into t_borrower from borrowers b limit 1;
  select to_jsonb(l) into t_loan from loans l limit 1;
  t_admin := coalesce(t_admin, '{}'::jsonb) - 'branch_id' - 'phone' - 'created_at';
  t_borrower := coalesce(t_borrower, '{}'::jsonb) - 'branch_id' - 'id';
  t_loan := coalesce(t_loan, jsonb_build_object('principal',1000,'total_payable',1050,'monthly_installment',1050,
             'start_date', current_date, 'outstanding_balance',1050)) - 'branch_id' - 'id';

  -- staff (each needs a login row)
  insert into auth.users(id, email, aud, role)
    select x, 'selftest-'||x||'@example.invalid', 'authenticated', 'authenticated' from unnest(array[sa,o1,o2,o3]) x;
  perform pg_temp.selftest_insert('admins', t_admin || jsonb_build_object(
    'id', sa, 'role', 'super_admin', 'active', true, 'full_name', 'TEST Super', 'email', 'selftest-sa@example.invalid'));
  perform pg_temp.selftest_insert('admins', t_admin || jsonb_build_object(
    'id', o1, 'role', 'officer', 'active', true, 'full_name', 'TEST One', 'email', 'selftest-o1@example.invalid'));
  perform pg_temp.selftest_insert('admins', t_admin || jsonb_build_object(
    'id', o2, 'role', 'officer', 'active', true, 'full_name', 'TEST Two', 'email', 'selftest-o2@example.invalid'));
  perform pg_temp.selftest_insert('admins', t_admin || jsonb_build_object(
    'id', o3, 'role', 'officer', 'active', true, 'full_name', 'TEST Three', 'email', 'selftest-o3@example.invalid'));

  -- act as the test super admin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', sa, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', sa::text, true);

  br_a := (create_branch('SELFTEST Branch A', 'Test')->>'branch_id')::uuid;
  br_b := (create_branch('SELFTEST Branch B', null)->>'branch_id')::uuid;

  -- an employee with no branch yet, with a client and a loan
  b1 := pg_temp.selftest_insert('borrowers', t_borrower || jsonb_build_object(
    'id', gen_random_uuid(), 'full_name','TEST B1','phone','+254799000001','email',null,'national_id','SELFTEST-1',
    'auth_user_id', null, 'officer_id', o1));
  l1 := pg_temp.selftest_insert('loans', t_loan || jsonb_build_object(
    'id', gen_random_uuid(), 'borrower_id', b1));
  if (select branch_id from borrowers where id=b1) is not null then raise exception 'FAIL 1: borrower got a branch too early'; end if;

  -- 1. first branch fills existing clients and loans
  perform set_staff_branch(o1, br_a);
  if (select branch_id from borrowers where id=b1) is distinct from br_a then raise exception 'FAIL 1a: client not filled'; end if;
  if (select branch_id from loans where id=l1) is distinct from br_a then raise exception 'FAIL 1b: loan not filled'; end if;

  -- 2. new borrower and new loan take the branch
  b2 := pg_temp.selftest_insert('borrowers', t_borrower || jsonb_build_object(
    'id', gen_random_uuid(), 'full_name','TEST B2','phone','+254799000002','email',null,'national_id','SELFTEST-2',
    'auth_user_id', null, 'officer_id', o1));
  l2 := pg_temp.selftest_insert('loans', t_loan || jsonb_build_object(
    'id', gen_random_uuid(), 'borrower_id', b2));
  if (select branch_id from borrowers where id=b2) is distinct from br_a then raise exception 'FAIL 2a'; end if;
  if (select branch_id from loans where id=l2) is distinct from br_a then raise exception 'FAIL 2b'; end if;

  perform set_staff_branch(o2, br_a);
  perform set_staff_branch(o3, br_b);

  -- 3. clients cannot be handed across branches, but can within one
  failed := false;
  begin update borrowers set officer_id = o3 where id = b1; exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 3a: client moved to another branch'; end if;
  update borrowers set officer_id = o2 where id = b1;

  -- 4. branch cannot be changed directly
  failed := false;
  begin update loans set branch_id = br_b where id = l1; exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 4a: loan branch changed directly'; end if;
  failed := false;
  begin update admins set branch_id = br_b where id = o1; exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 4b: staff branch changed directly'; end if;

  -- 5. transfer: employee moves, clients stay and go to the handover employee
  failed := false;
  begin perform set_staff_branch(o1, br_b, 'transfer', o3, 'Moving'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 5a: handover to another branch allowed'; end if;
  perform set_staff_branch(o1, br_b, 'transfer', o2, 'Moving to B');
  if (select branch_id from admins where id=o1) is distinct from br_b then raise exception 'FAIL 5b'; end if;
  if (select officer_id from borrowers where id=b2) is distinct from o2 then raise exception 'FAIL 5c'; end if;
  if (select branch_id from borrowers where id=b2) is distinct from br_a then raise exception 'FAIL 5d: client moved'; end if;
  if (select branch_id from loans where id=l2) is distinct from br_a then raise exception 'FAIL 5e: loan moved'; end if;

  -- 6. correct one loan
  perform correct_loan_branch(l2, br_b, 'Booked at B');
  if (select branch_id from loans where id=l2) is distinct from br_b then raise exception 'FAIL 6a'; end if;
  if not exists (select 1 from record_edits where entity='loan' and entity_id=l2 and action='branch_corrected') then
    raise exception 'FAIL 6b: no history'; end if;

  -- 7. correct a borrower, all loans with them; employee from the new branch takes over
  perform correct_loan_branch(l2, br_a, 'Back to A');
  perform correct_borrower_branch(b2, br_b, true, o1, 'Wrong branch');
  if (select branch_id from borrowers where id=b2) is distinct from br_b then raise exception 'FAIL 7a'; end if;
  if (select officer_id from borrowers where id=b2) is distinct from o1 then raise exception 'FAIL 7b'; end if;
  if (select branch_id from loans where id=l2) is distinct from br_b then raise exception 'FAIL 7c'; end if;

  -- 8. correct a borrower only (loans stay, to fix one by one); no one to take over -> no employee
  perform correct_borrower_branch(b2, br_a, false, null, 'Only borrower');
  if (select branch_id from borrowers where id=b2) is distinct from br_a then raise exception 'FAIL 8a'; end if;
  if (select officer_id from borrowers where id=b2) is not null then raise exception 'FAIL 8b'; end if;
  if (select branch_id from loans where id=l2) is distinct from br_b then raise exception 'FAIL 8c: loan moved'; end if;

  -- 9. employee put in the wrong branch: correction moves their clients and loans too
  b3 := pg_temp.selftest_insert('borrowers', t_borrower || jsonb_build_object(
    'id', gen_random_uuid(), 'full_name','TEST B3','phone','+254799000003','email',null,'national_id','SELFTEST-3',
    'auth_user_id', null, 'officer_id', o3));
  l3 := pg_temp.selftest_insert('loans', t_loan || jsonb_build_object(
    'id', gen_random_uuid(), 'borrower_id', b3));
  perform set_staff_branch(o3, br_a, 'correction', null, 'Was put in the wrong branch');
  if (select branch_id from admins where id=o3) is distinct from br_a then raise exception 'FAIL 9a'; end if;
  if (select branch_id from borrowers where id=b3) is distinct from br_a then raise exception 'FAIL 9b'; end if;
  if (select branch_id from loans where id=l3) is distinct from br_a then raise exception 'FAIL 9c'; end if;

  -- 10. borrower with no employee stays Unassigned
  b4 := pg_temp.selftest_insert('borrowers', t_borrower || jsonb_build_object(
    'id', gen_random_uuid(), 'full_name','TEST B4','phone','+254799000004','email',null,'national_id','SELFTEST-4',
    'auth_user_id', null, 'officer_id', null));
  l4 := pg_temp.selftest_insert('loans', t_loan || jsonb_build_object(
    'id', gen_random_uuid(), 'borrower_id', b4));
  if (select branch_id from loans where id=l4) is not null then raise exception 'FAIL 10'; end if;

  -- 11. an employee cannot use these actions
  perform set_config('request.jwt.claims', jsonb_build_object('sub', o2, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', o2::text, true);
  failed := false;
  begin perform create_branch('SELFTEST Branch C'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 11a: employee created a branch'; end if;
  failed := false;
  begin perform correct_loan_branch(l1, br_b, 'No'); exception when others then failed := true; end;
  if not failed then raise exception 'FAIL 11b: employee corrected a loan'; end if;

  raise exception 'SELFTEST PASSED';
end $$;
