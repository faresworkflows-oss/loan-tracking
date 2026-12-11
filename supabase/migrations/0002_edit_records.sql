-- 0002_edit_records.sql — admin corrections for loans and borrowers
-- NOTHING IS DELETED: edits update rows in place and every edit is kept in record_edits
-- (who, when, why, before, after). Safe to run more than once.

-- 1. Edit history ------------------------------------------------------------
create table if not exists record_edits (
  id uuid primary key default gen_random_uuid(),
  entity text not null check (entity in ('loan','borrower')),
  entity_id uuid not null,
  action text not null,
  actor uuid,
  reason text not null,
  before jsonb not null,
  after jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_record_edits_entity on record_edits(entity, entity_id, created_at desc);
alter table record_edits enable row level security;
drop policy if exists record_edits_super_admin_read on record_edits;
create policy record_edits_super_admin_read on record_edits for select using (is_super_admin());

-- 2. Phone normaliser (07.., 01.., 254.., +254.. -> +254..) -------------------
create or replace function normalize_ke_phone(p text) returns text
language plpgsql immutable as $$
declare d text := regexp_replace(coalesce(p,''), '[\s\-\(\)]', '', 'g');
begin
  if d ~ '^\+254[17][0-9]{8}$' then return d; end if;
  if d ~ '^254[17][0-9]{8}$'   then return '+'||d; end if;
  if d ~ '^0[17][0-9]{8}$'     then return '+254'||substr(d,2); end if;
  if d ~ '^[17][0-9]{8}$'      then return '+254'||d; end if;
  return null;
end $$;

-- 3. Loan maths: 5% of principal per week, flat. One place only. -------------
create or replace function loan_plan(p_principal numeric, p_term_weeks int, p_frequency text)
returns jsonb language plpgsql immutable as $$
declare
  v_days int; v_count int; v_interest numeric; v_total numeric; v_base numeric; v_ibase numeric;
begin
  if p_principal is null or p_principal <= 0 or p_principal <> trunc(p_principal) then
    raise exception 'Amount must be a whole number of shillings above 0'; end if;
  if p_term_weeks is null or p_term_weeks < 1 or p_term_weeks > 104 then
    raise exception 'Loan length must be 1 to 104 weeks'; end if;
  v_days := case p_frequency when 'weekly' then 7 when 'biweekly' then 14 when 'monthly' then 28 end;
  if v_days is null then raise exception 'Unknown repayment frequency'; end if;
  if p_term_weeks % (v_days/7) <> 0 then
    raise exception 'Loan length must be a whole number of repayment periods'; end if;
  v_count    := p_term_weeks / (v_days/7);
  v_interest := round(p_principal * p_term_weeks * 5 / 100);
  v_total    := p_principal + v_interest;
  v_base     := floor(v_total / v_count);
  v_ibase    := floor(v_interest / v_count);
  if v_base < 1 then raise exception 'Installment would be below 1 shilling'; end if;
  return jsonb_build_object('interval_days',v_days,'count',v_count,'total_interest',v_interest,
    'total',v_total,'base',v_base,'int_base',v_ibase,
    'last',v_total - v_base*(v_count-1),'int_last',v_interest - v_ibase*(v_count-1));
end $$;

-- 4. Edit a loan (amount, start date, borrower) -------------------------------
create or replace function edit_loan(
  p_loan_id uuid, p_principal numeric, p_start_date date, p_borrower_id uuid,
  p_actor uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l loans%rowtype; v_plan jsonb; v_new_principal numeric; v_new_start date; v_new_borrower uuid;
  v_days int; v_rows int; v_money boolean; v_before jsonb; v_after jsonb; v_has_pay boolean;
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Please give a reason for the correction'; end if;
  select * into l from loans where id = p_loan_id for update;
  if not found then raise exception 'Loan not found'; end if;
  if l.rate_period is distinct from 'week' then
    raise exception 'This is an older monthly-rate loan and cannot be edited here'; end if;

  v_new_principal := coalesce(p_principal, l.principal);
  v_new_start     := coalesce(p_start_date, l.start_date);
  v_new_borrower  := coalesce(p_borrower_id, l.borrower_id);
  if v_new_principal = l.principal and v_new_start = l.start_date and v_new_borrower = l.borrower_id then
    raise exception 'Nothing was changed'; end if;
  if v_new_borrower <> l.borrower_id and not exists (select 1 from borrowers where id = v_new_borrower) then
    raise exception 'Borrower not found'; end if;

  v_money := v_new_principal <> l.principal or v_new_borrower <> l.borrower_id;
  select exists (select 1 from payments where loan_id = l.id and voided_at is null) into v_has_pay;
  if v_money then
    if v_has_pay or exists (select 1 from repayment_schedule where loan_id = l.id and (amount_paid > 0 or penalty_applied > 0)) then
      raise exception 'This loan has payments or penalties, so the amount and borrower are locked. Void the payments first (nothing is deleted), or correct the start date only.';
    end if;
  end if;
  if v_new_start <> l.start_date and exists (select 1 from repayment_schedule where loan_id = l.id and penalty_applied > 0) then
    raise exception 'A penalty has already been applied, so the dates are locked'; end if;

  v_before := jsonb_build_object('principal',l.principal,'start_date',l.start_date,'borrower_id',l.borrower_id,
    'total_payable',l.total_payable,'installment',l.monthly_installment,
    'schedule',(select coalesce(jsonb_agg(jsonb_build_object('no',installment_no,'due',due_date,'amount',amount_due,'interest',interest_due) order by installment_no),'[]') from repayment_schedule where loan_id=l.id));

  v_plan := loan_plan(v_new_principal, l.term_weeks, l.repayment_frequency);  -- same length & frequency
  v_days := (v_plan->>'interval_days')::int;
  select count(*) into v_rows from repayment_schedule where loan_id = l.id;
  if v_rows <> (v_plan->>'count')::int then
    raise exception 'Schedule has % installments but the plan needs %; not changed', v_rows, v_plan->>'count'; end if;

  if v_new_principal <> l.principal then
    update repayment_schedule s set
      amount_due   = case when s.installment_no = v_rows then (v_plan->>'last')::numeric else (v_plan->>'base')::numeric end,
      interest_due = case when s.installment_no = v_rows then (v_plan->>'int_last')::numeric else (v_plan->>'int_base')::numeric end,
      principal_due = (case when s.installment_no = v_rows then (v_plan->>'last')::numeric else (v_plan->>'base')::numeric end)
                    - (case when s.installment_no = v_rows then (v_plan->>'int_last')::numeric else (v_plan->>'int_base')::numeric end),
      status = 'pending'
    where s.loan_id = l.id;
    update loans set principal = v_new_principal, total_payable = (v_plan->>'total')::numeric,
      monthly_installment = (v_plan->>'base')::numeric, outstanding_balance = (v_plan->>'total')::numeric,
      status = 'active' where id = l.id;
  end if;
  if v_new_start <> l.start_date then
    update repayment_schedule set due_date = v_new_start + (installment_no * v_days) where loan_id = l.id;
    update loans set start_date = v_new_start where id = l.id;
  end if;
  if v_new_borrower <> l.borrower_id then
    update loans set borrower_id = v_new_borrower where id = l.id;
    update payments set borrower_id = v_new_borrower where loan_id = l.id;   -- voided ones only (checked above)
  end if;

  select jsonb_build_object('principal',principal,'start_date',start_date,'borrower_id',borrower_id,
    'total_payable',total_payable,'installment',monthly_installment,
    'schedule',(select coalesce(jsonb_agg(jsonb_build_object('no',installment_no,'due',due_date,'amount',amount_due,'interest',interest_due) order by installment_no),'[]') from repayment_schedule where loan_id=l.id))
    into v_after from loans where id = l.id;
  insert into record_edits(entity,entity_id,action,actor,reason,before,after)
    values ('loan',l.id,'loan_edited',p_actor,trim(p_reason),v_before,v_after);
  return jsonb_build_object('ok',true,'loan_id',l.id,'before',v_before,'after',v_after);
end $$;

-- 5. Edit a borrower (name, phone, email, ID number) --------------------------
create or replace function edit_borrower(
  p_borrower_id uuid, p_full_name text, p_phone text, p_email text, p_national_id text,
  p_actor uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b borrowers%rowtype; n_name text; n_phone text; n_email text; n_id text; v_before jsonb; v_after jsonb;
begin
  if p_reason is null or length(trim(p_reason)) < 3 then
    raise exception 'Please give a reason for the correction'; end if;
  select * into b from borrowers where id = p_borrower_id for update;
  if not found then raise exception 'Borrower not found'; end if;
  n_name  := coalesce(nullif(trim(p_full_name),''), b.full_name);
  n_phone := b.phone;
  if nullif(trim(p_phone),'') is not null then
    n_phone := normalize_ke_phone(p_phone);
    if n_phone is null then raise exception 'Phone number is not a valid Kenyan number'; end if;
  end if;
  n_email := case when p_email is null then b.email else nullif(lower(trim(p_email)),'') end;
  n_id    := case when p_national_id is null then b.national_id else nullif(trim(p_national_id),'') end;
  if n_email is null and b.auth_user_id is not null then
    raise exception 'This borrower has a login, so the email cannot be blank'; end if;
  if n_name = b.full_name and n_phone = b.phone and n_email is not distinct from b.email and n_id is not distinct from b.national_id then
    raise exception 'Nothing was changed'; end if;
  if n_phone <> b.phone and exists (select 1 from borrowers where phone = n_phone and id <> b.id) then
    raise exception 'Another borrower already has that phone number'; end if;
  if n_email is not null and n_email is distinct from b.email and exists (select 1 from borrowers where lower(email) = n_email and id <> b.id) then
    raise exception 'Another borrower already has that email'; end if;
  if n_id is not null and n_id is distinct from b.national_id and exists (select 1 from borrowers where lower(national_id) = lower(n_id) and id <> b.id) then
    raise exception 'Another borrower already has that ID number'; end if;
  v_before := jsonb_build_object('full_name',b.full_name,'phone',b.phone,'email',b.email,'national_id',b.national_id);
  update borrowers set full_name = n_name, phone = n_phone, email = n_email, national_id = n_id where id = b.id;
  v_after := jsonb_build_object('full_name',n_name,'phone',n_phone,'email',n_email,'national_id',n_id);
  insert into record_edits(entity,entity_id,action,actor,reason,before,after)
    values ('borrower',b.id,'borrower_edited',p_actor,trim(p_reason),v_before,v_after);
  return jsonb_build_object('ok',true,'borrower_id',b.id,'before',v_before,'after',v_after);
end $$;

-- 6. Only the server functions may call these ---------------------------------
revoke all on function loan_plan(numeric,int,text), edit_loan(uuid,numeric,date,uuid,uuid,text),
  edit_borrower(uuid,text,text,text,text,uuid,text), normalize_ke_phone(text) from public, anon, authenticated;
grant execute on function loan_plan(numeric,int,text), edit_loan(uuid,numeric,date,uuid,uuid,text),
  edit_borrower(uuid,text,text,text,text,uuid,text), normalize_ke_phone(text) to service_role;
