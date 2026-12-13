-- 0003_branches.sql — branches for staff, borrowers and loans
--
-- Rules (agreed):
--   * Each staff member belongs to one branch and can be transferred.
--   * A borrower takes their employee's branch the first time they get one, and never moves
--     after that. Borrowers with no branch show as "Unassigned".
--   * A loan takes its borrower's branch when it is created. Payments count for their loan's branch.
--   * Giving an employee their FIRST branch also gives it to their current clients and those
--     clients' loans (fills in existing data).
--   * Transfer: the employee moves, their clients stay in the old branch and are handed to another
--     employee there, or left without an employee.
--   * Corrections (super admin, with a reason, kept in record_edits): a loan's branch, a borrower's
--     branch (with or without all their loans), or an employee put in the wrong branch (their
--     clients and loans move with them).
--   * Clients can only be handed to an employee in the same branch.
-- NOTHING IS DELETED. Safe to run more than once. Run AFTER 0002.

-- 0. Check the schema this file relies on --------------------------------------
do $$
declare missing text;
begin
  select string_agg(t||'.'||c, ', ') into missing
  from (values ('admins','id'),('admins','role'),('admins','active'),('admins','full_name'),
               ('borrowers','id'),('borrowers','officer_id'),('loans','id'),('loans','borrower_id'),
               ('record_edits','entity')) as req(t,c)
  where not exists (select 1 from information_schema.columns
                    where table_schema='public' and table_name=req.t and column_name=req.c);
  if missing is not null then
    raise exception 'Stopped, nothing changed: these columns were not found: %', missing; end if;
  if to_regprocedure('public.is_super_admin()') is null then
    raise exception 'Stopped, nothing changed: function is_super_admin() was not found'; end if;
end $$;

-- 1. Branches -----------------------------------------------------------------
create table if not exists branches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  location text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists branches_name_unique on branches (lower(name));
alter table branches enable row level security;
drop policy if exists branches_staff_read on branches;
create policy branches_staff_read on branches for select
  using (exists (select 1 from admins a where a.id = auth.uid() and a.active));

alter table admins    add column if not exists branch_id uuid references branches(id);
alter table borrowers add column if not exists branch_id uuid references branches(id);
alter table loans     add column if not exists branch_id uuid references branches(id);
create index if not exists idx_admins_branch    on admins(branch_id);
create index if not exists idx_borrowers_branch on borrowers(branch_id);
create index if not exists idx_loans_branch     on loans(branch_id);

-- Edit history can now also record staff and branch changes.
alter table record_edits drop constraint if exists record_edits_entity_check;
alter table record_edits add constraint record_edits_entity_check
  check (entity in ('loan','borrower','staff','branch'));

-- 2. Automatic rules (triggers) ------------------------------------------------
-- The correction functions below switch these checks off for their own transaction only.
create or replace function branch_bypass_on() returns boolean language sql stable as $$
  select coalesce(current_setting('app.branch_bypass', true), '') = 'on' $$;

-- Staff: a branch, once set, only changes through set_staff_branch().
create or replace function admins_branch_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not branch_bypass_on() and old.branch_id is not null
     and new.branch_id is distinct from old.branch_id then
    raise exception 'Use Transfer on the Staff page to move an employee to another branch';
  end if;
  return new;
end $$;
drop trigger if exists admins_branch_guard on admins;
create trigger admins_branch_guard before update of branch_id on admins
  for each row execute function admins_branch_guard();

-- Staff getting their FIRST branch: their clients (and those clients' loans) get it too.
create or replace function admins_branch_first_fill() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.branch_id is not null and old.branch_id is null then
    update borrowers set branch_id = new.branch_id
     where officer_id = new.id and branch_id is null;     -- loans follow via borrowers_branch_fill_loans
  end if;
  return null;
end $$;
drop trigger if exists admins_branch_first_fill on admins;
create trigger admins_branch_first_fill after update of branch_id on admins
  for each row execute function admins_branch_first_fill();

-- Borrowers: take the employee's branch the first time; never cross branches after that.
create or replace function borrowers_branch_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_staff_branch uuid; v_staff_name text;
begin
  if branch_bypass_on() then return new; end if;
  if tg_op = 'UPDATE' and old.branch_id is not null and new.branch_id is distinct from old.branch_id then
    raise exception 'A borrower''s branch can only be changed by the super admin as a correction';
  end if;
  if new.officer_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.officer_id is not distinct from old.officer_id then return new; end if;
  select branch_id, coalesce(full_name, email) into v_staff_branch, v_staff_name
    from admins where id = new.officer_id;
  if v_staff_branch is null then return new; end if;       -- employee has no branch yet
  if new.branch_id is null then
    new.branch_id := v_staff_branch;
  elsif new.branch_id <> v_staff_branch then
    raise exception '% works in another branch. Borrowers stay in their branch, so choose an employee from the same branch.', v_staff_name;
  end if;
  return new;
end $$;
drop trigger if exists borrowers_branch_guard on borrowers;
create trigger borrowers_branch_guard before insert or update of officer_id, branch_id on borrowers
  for each row execute function borrowers_branch_guard();

-- Borrower getting a branch for the first time: their loans without a branch get it too.
create or replace function borrowers_branch_fill_loans() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.branch_id is not null and (tg_op = 'INSERT' or old.branch_id is null) then
    update loans set branch_id = new.branch_id where borrower_id = new.id and branch_id is null;
  end if;
  return null;
end $$;
drop trigger if exists borrowers_branch_fill_loans on borrowers;
create trigger borrowers_branch_fill_loans after insert or update of branch_id on borrowers
  for each row execute function borrowers_branch_fill_loans();

-- Loans: take the borrower's branch when created (or when edit_loan moves it to another borrower).
create or replace function loans_branch_default() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if branch_bypass_on() then return new; end if;
  if tg_op = 'INSERT' then
    if new.branch_id is null then
      select branch_id into new.branch_id from borrowers where id = new.borrower_id; end if;
  elsif new.borrower_id is distinct from old.borrower_id then
    select branch_id into new.branch_id from borrowers where id = new.borrower_id;
  elsif old.branch_id is not null and new.branch_id is distinct from old.branch_id then
    raise exception 'A loan''s branch can only be changed by the super admin as a correction';
  end if;
  return new;
end $$;
drop trigger if exists loans_branch_default on loans;
create trigger loans_branch_default before insert or update of borrower_id, branch_id on loans
  for each row execute function loans_branch_default();

-- 3. Super admin actions (called from the app; each checks the caller) ----------
create or replace function require_super_admin() returns uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or not is_super_admin() then
    raise exception 'Only the super admin can do this'; end if;
  return auth.uid();
end $$;

create or replace function require_reason(p_reason text) returns text language plpgsql immutable as $$
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Please give a reason'; end if;
  return trim(p_reason);
end $$;

-- Add a branch.
create or replace function create_branch(p_name text, p_location text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := require_super_admin(); v_id uuid; v_name text := nullif(trim(p_name), '');
begin
  if v_name is null then raise exception 'Please give the branch a name'; end if;
  if exists (select 1 from branches where lower(name) = lower(v_name)) then
    raise exception 'There is already a branch called %', v_name; end if;
  insert into branches(name, location) values (v_name, nullif(trim(p_location), '')) returning id into v_id;
  insert into record_edits(entity, entity_id, action, actor, reason, before, after)
    values ('branch', v_id, 'branch_created', v_actor, 'New branch', '{}'::jsonb,
            jsonb_build_object('name', v_name, 'location', nullif(trim(p_location), '')));
  return jsonb_build_object('ok', true, 'branch_id', v_id);
end $$;

-- Rename a branch, change its location, or close / reopen it.
create or replace function update_branch(p_branch uuid, p_name text, p_location text, p_active boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor uuid := require_super_admin(); b branches%rowtype; v_name text;
begin
  select * into b from branches where id = p_branch for update;
  if not found then raise exception 'Branch not found'; end if;
  v_name := coalesce(nullif(trim(p_name), ''), b.name);
  if lower(v_name) <> lower(b.name) and exists (select 1 from branches where lower(name) = lower(v_name)) then
    raise exception 'There is already a branch called %', v_name; end if;
  if coalesce(p_active, b.active) = false and b.active
     and exists (select 1 from admins where branch_id = p_branch and active) then
    raise exception 'Move or deactivate the staff in % before closing it', b.name; end if;
  update branches set name = v_name,
    location = case when p_location is null then b.location else nullif(trim(p_location), '') end,
    active = coalesce(p_active, b.active)
  where id = p_branch;
  insert into record_edits(entity, entity_id, action, actor, reason, before, after)
    select 'branch', b.id, 'branch_updated', v_actor, 'Branch details changed',
           jsonb_build_object('name', b.name, 'location', b.location, 'active', b.active),
           jsonb_build_object('name', n.name, 'location', n.location, 'active', n.active)
    from branches n where n.id = p_branch;
  return jsonb_build_object('ok', true);
end $$;

-- Give an employee a branch (first time), transfer them, or correct a wrong branch.
--   p_mode 'transfer':   clients stay in the old branch; p_handover_to takes them (must work in
--                        the old branch), or NULL leaves them without an employee.
--   p_mode 'correction': the employee was in the wrong branch; their clients and those clients'
--                        loans move with them.
create or replace function set_staff_branch(
  p_staff uuid, p_branch uuid, p_mode text default null, p_handover_to uuid default null,
  p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := require_super_admin(); s admins%rowtype; v_reason text;
  v_clients int; v_loans int := 0; h admins%rowtype;
begin
  select * into s from admins where id = p_staff for update;
  if not found then raise exception 'Staff member not found'; end if;
  if not exists (select 1 from branches where id = p_branch and active) then
    raise exception 'Choose an open branch'; end if;
  if s.branch_id = p_branch then raise exception 'They are already in that branch'; end if;
  select count(*) into v_clients from borrowers where officer_id = s.id;

  if s.branch_id is null then                                   -- first branch
    update admins set branch_id = p_branch where id = s.id;     -- trigger fills clients + loans
    insert into record_edits(entity, entity_id, action, actor, reason, before, after)
      values ('staff', s.id, 'branch_assigned', v_actor, coalesce(nullif(trim(p_reason), ''), 'First branch'),
              jsonb_build_object('branch_id', null),
              jsonb_build_object('branch_id', p_branch, 'clients_given_branch', v_clients));
    return jsonb_build_object('ok', true, 'mode', 'first', 'clients', v_clients);
  end if;

  v_reason := require_reason(p_reason);
  if p_mode = 'transfer' then
    if p_handover_to is not null then
      select * into h from admins where id = p_handover_to;
      if not found or not h.active then raise exception 'Choose an active employee to take over the clients'; end if;
      if h.id = s.id then raise exception 'Choose someone else to take over the clients'; end if;
      if h.branch_id is distinct from s.branch_id then
        raise exception '% does not work in the same branch, so cannot take over these clients', coalesce(h.full_name, h.email); end if;
    end if;
    update borrowers set officer_id = p_handover_to where officer_id = s.id;
    perform set_config('app.branch_bypass', 'on', true);
    update admins set branch_id = p_branch where id = s.id;
    perform set_config('app.branch_bypass', 'off', true);
    insert into record_edits(entity, entity_id, action, actor, reason, before, after)
      values ('staff', s.id, 'transferred', v_actor, v_reason,
              jsonb_build_object('branch_id', s.branch_id),
              jsonb_build_object('branch_id', p_branch, 'clients', v_clients, 'clients_handed_to', p_handover_to));
  elsif p_mode = 'correction' then
    perform set_config('app.branch_bypass', 'on', true);
    update admins set branch_id = p_branch where id = s.id;
    update loans set branch_id = p_branch
     where borrower_id in (select id from borrowers where officer_id = s.id)
       and (branch_id = s.branch_id or branch_id is null);
    get diagnostics v_loans = row_count;
    update borrowers set branch_id = p_branch where officer_id = s.id;
    perform set_config('app.branch_bypass', 'off', true);
    insert into record_edits(entity, entity_id, action, actor, reason, before, after)
      values ('staff', s.id, 'branch_corrected', v_actor, v_reason,
              jsonb_build_object('branch_id', s.branch_id),
              jsonb_build_object('branch_id', p_branch, 'clients_moved', v_clients, 'loans_moved', v_loans));
  else
    raise exception 'Choose Transfer or Correction';
  end if;
  return jsonb_build_object('ok', true, 'mode', p_mode, 'clients', v_clients, 'loans', v_loans);
end $$;

-- Correct one loan's branch.
create or replace function correct_loan_branch(p_loan uuid, p_branch uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_actor uuid := require_super_admin(); v_reason text := require_reason(p_reason); l loans%rowtype;
begin
  select * into l from loans where id = p_loan for update;
  if not found then raise exception 'Loan not found'; end if;
  if not exists (select 1 from branches where id = p_branch) then raise exception 'Branch not found'; end if;
  if l.branch_id is not distinct from p_branch then raise exception 'The loan is already in that branch'; end if;
  perform set_config('app.branch_bypass', 'on', true);
  update loans set branch_id = p_branch where id = l.id;
  perform set_config('app.branch_bypass', 'off', true);
  insert into record_edits(entity, entity_id, action, actor, reason, before, after)
    values ('loan', l.id, 'branch_corrected', v_actor, v_reason,
            jsonb_build_object('branch_id', l.branch_id), jsonb_build_object('branch_id', p_branch));
  return jsonb_build_object('ok', true);
end $$;

-- Correct a borrower's branch.
--   p_move_loans true:  all their loans move too.  false: only the borrower (fix loans one by one).
--   If their employee works in another branch, p_officer (an employee of the new branch) takes
--   them over, or NULL leaves them without an employee.
create or replace function correct_borrower_branch(
  p_borrower uuid, p_branch uuid, p_move_loans boolean, p_officer uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid := require_super_admin(); v_reason text := require_reason(p_reason);
  b borrowers%rowtype; v_officer uuid; v_officer_branch uuid; v_loans int := 0;
begin
  select * into b from borrowers where id = p_borrower for update;
  if not found then raise exception 'Borrower not found'; end if;
  if not exists (select 1 from branches where id = p_branch) then raise exception 'Branch not found'; end if;
  if b.branch_id is not distinct from p_branch and not p_move_loans then
    raise exception 'The borrower is already in that branch'; end if;

  v_officer := b.officer_id;
  select branch_id into v_officer_branch from admins where id = b.officer_id;
  if b.officer_id is not null and v_officer_branch is distinct from p_branch then
    v_officer := p_officer;
    if p_officer is not null and not exists
       (select 1 from admins where id = p_officer and active and branch_id = p_branch) then
      raise exception 'Choose an active employee who works in the new branch'; end if;
  end if;

  perform set_config('app.branch_bypass', 'on', true);
  update borrowers set branch_id = p_branch, officer_id = v_officer where id = b.id;
  if p_move_loans then
    update loans set branch_id = p_branch where borrower_id = b.id and branch_id is distinct from p_branch;
    get diagnostics v_loans = row_count;
  end if;
  perform set_config('app.branch_bypass', 'off', true);

  insert into record_edits(entity, entity_id, action, actor, reason, before, after)
    values ('borrower', b.id, 'branch_corrected', v_actor, v_reason,
            jsonb_build_object('branch_id', b.branch_id, 'officer_id', b.officer_id),
            jsonb_build_object('branch_id', p_branch, 'officer_id', v_officer, 'loans_moved', v_loans));
  return jsonb_build_object('ok', true, 'loans_moved', v_loans);
end $$;

-- 4. Who may call what ----------------------------------------------------------
revoke all on function branch_bypass_on(), require_super_admin(), require_reason(text),
  admins_branch_guard(), admins_branch_first_fill(), borrowers_branch_guard(),
  borrowers_branch_fill_loans(), loans_branch_default() from public, anon, authenticated;
revoke all on function create_branch(text,text), update_branch(uuid,text,text,boolean),
  set_staff_branch(uuid,uuid,text,uuid,text), correct_loan_branch(uuid,uuid,text),
  correct_borrower_branch(uuid,uuid,boolean,uuid,text) from public, anon;
-- Logged-in users may call these; each one refuses anyone who is not the super admin.
grant execute on function create_branch(text,text), update_branch(uuid,text,text,boolean),
  set_staff_branch(uuid,uuid,text,uuid,text), correct_loan_branch(uuid,uuid,text),
  correct_borrower_branch(uuid,uuid,boolean,uuid,text) to authenticated, service_role;
grant select on branches to authenticated, service_role;
