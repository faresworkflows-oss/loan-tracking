-- Run AFTER 0002. Compares every weekly-rate loan with what loan_plan() would produce.
-- Expected result: "Success. No rows returned". Any row = that loan's stored schedule differs from the
-- formula, so editing its amount would change how it is calculated. Send me those rows.
select l.id, l.principal, l.term_weeks, l.repayment_frequency, l.total_payable, p->>'total' as plan_total,
       (select count(*) from repayment_schedule s where s.loan_id=l.id) as rows, p->>'count' as plan_rows
from loans l, lateral loan_plan(l.principal, l.term_weeks, l.repayment_frequency) p
where l.rate_period='week' and (
  l.total_payable <> (p->>'total')::numeric
  or (select count(*) from repayment_schedule s where s.loan_id=l.id) <> (p->>'count')::int
  or exists (select 1 from repayment_schedule s where s.loan_id=l.id
       and (s.due_date <> l.start_date + (s.installment_no*(p->>'interval_days')::int)
         or s.amount_due <> case when s.installment_no=(p->>'count')::int then (p->>'last')::numeric else (p->>'base')::numeric end
         or s.interest_due <> case when s.installment_no=(p->>'count')::int then (p->>'int_last')::numeric else (p->>'int_base')::numeric end)));
