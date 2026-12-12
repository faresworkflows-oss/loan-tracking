/**
 * Branches: the list, the super admin actions (all run as database functions that check the
 * caller and keep a history in record_edits), and the branch dashboard figures.
 *
 * Rules: one branch per staff member (transferable); a borrower takes their employee's branch the
 * first time and never moves; a loan takes its borrower's branch when created; payments count for
 * their loan's branch. No branch = "Unassigned".
 */
import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { useAuth } from "./auth";
import { GRACE_DAYS, collectDues, daysBetween, isLate, todayLocal } from "./dues";
import {
  paymentDate,
  useAllPayments,
  useBorrowers,
  useLoans,
  useStaff,
  type Borrower,
  type Loan,
  type Payment,
  type StaffMember,
} from "./data";

export interface Branch {
  id: string;
  name: string;
  location: string | null;
  active: boolean;
  created_at: string;
}

/** Key used for loans, borrowers and staff with no branch. */
export const UNASSIGNED = "unassigned";

export function useBranches() {
  const { session, role } = useAuth();
  return useQuery({
    queryKey: ["branches"],
    enabled: !!session && (role === "super_admin" || role === "officer"),
    queryFn: async (): Promise<Branch[]> => {
      const { data, error } = await supabase.from("branches").select("*").order("name");
      // Before the branches SQL is run the table doesn't exist: treat that as "no branches yet".
      if (error) {
        if (
          /branches/i.test(error.message) &&
          /(does not exist|not find|schema cache)/i.test(error.message)
        ) {
          return [];
        }
        throw error;
      }
      return data as Branch[];
    },
  });
}

export function branchName(branches: Branch[] | undefined, id: string | null | undefined) {
  if (!id) return "Unassigned";
  return branches?.find((b) => b.id === id)?.name ?? "Unknown branch";
}

/* ── Super admin actions ─────────────────────────────────────────────── */

async function callRpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

function useBranchMutation<T>(run: (input: T) => Promise<Record<string, unknown>>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      for (const key of ["branches", "staff", "borrowers", "loans", "record_edits"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}

export function useCreateBranch() {
  return useBranchMutation((input: { name: string; location?: string }) =>
    callRpc("create_branch", { p_name: input.name, p_location: input.location ?? null }),
  );
}

export function useUpdateBranch() {
  return useBranchMutation(
    (input: { id: string; name?: string; location?: string; active?: boolean }) =>
      callRpc("update_branch", {
        p_branch: input.id,
        p_name: input.name ?? null,
        p_location: input.location ?? null,
        p_active: input.active ?? null,
      }),
  );
}

/**
 * First branch (no mode needed), a transfer (clients stay behind and go to `handoverTo`, or to
 * no one), or a correction (the employee was in the wrong branch: clients and loans move too).
 */
export function useSetStaffBranch() {
  return useBranchMutation(
    (input: {
      staffId: string;
      branchId: string;
      mode?: "transfer" | "correction";
      handoverTo?: string | null;
      reason?: string;
    }) =>
      callRpc("set_staff_branch", {
        p_staff: input.staffId,
        p_branch: input.branchId,
        p_mode: input.mode ?? null,
        p_handover_to: input.handoverTo ?? null,
        p_reason: input.reason ?? null,
      }),
  );
}

export function useCorrectLoanBranch() {
  return useBranchMutation((input: { loanId: string; branchId: string; reason: string }) =>
    callRpc("correct_loan_branch", {
      p_loan: input.loanId,
      p_branch: input.branchId,
      p_reason: input.reason,
    }),
  );
}

export function useCorrectBorrowerBranch() {
  return useBranchMutation(
    (input: {
      borrowerId: string;
      branchId: string;
      moveLoans: boolean;
      officerId: string | null;
      reason: string;
    }) =>
      callRpc("correct_borrower_branch", {
        p_borrower: input.borrowerId,
        p_branch: input.branchId,
        p_move_loans: input.moveLoans,
        p_officer: input.officerId,
        p_reason: input.reason,
      }),
  );
}

/**
 * Who can take over a borrower's clients: active staff in the same branch. Staff or borrowers
 * without a branch yet aren't restricted (the database applies the same rule).
 */
export function sameBranchStaff(staff: StaffMember[], branchId: string | null, excludeId?: string) {
  return staff.filter(
    (m) =>
      m.active && m.id !== excludeId && (!branchId || !m.branch_id || m.branch_id === branchId),
  );
}

/* ── Reporting period ─────────────────────────────────────────────────── */

export type PeriodPreset = "this_week" | "this_month" | "last_month" | "custom";

export interface Period {
  preset: PeriodPreset;
  /** Inclusive, YYYY-MM-DD. */
  from: string;
  to: string;
}

function iso(d: Date) {
  return d.toLocaleDateString("en-CA");
}

export function periodFor(preset: PeriodPreset, custom?: { from: string; to: string }): Period {
  const today = new Date(`${todayLocal()}T00:00:00`);
  if (preset === "this_week") {
    const monday = new Date(today);
    monday.setDate(today.getDate() - ((today.getDay() + 6) % 7));
    return { preset, from: iso(monday), to: iso(today) };
  }
  if (preset === "last_month") {
    const first = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    const last = new Date(today.getFullYear(), today.getMonth(), 0);
    return { preset, from: iso(first), to: iso(last) };
  }
  if (preset === "custom" && custom?.from && custom?.to) {
    return custom.from <= custom.to
      ? { preset, from: custom.from, to: custom.to }
      : { preset, from: custom.to, to: custom.from };
  }
  return {
    preset: "this_month",
    from: iso(new Date(today.getFullYear(), today.getMonth(), 1)),
    to: iso(today),
  };
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  this_week: "This week",
  this_month: "This month",
  last_month: "Last month",
  custom: "Date range",
};

function inPeriod(dateIso: string | null | undefined, period: Period) {
  if (!dateIso) return false;
  const d = dateIso.slice(0, 10);
  return d >= period.from && d <= period.to;
}

function localDate(isoString: string) {
  // Payment times are stored in UTC; count them on the Nairobi calendar day.
  return isoString.length > 10 ? new Date(isoString).toLocaleDateString("en-CA") : isoString;
}

/* ── Branch figures ───────────────────────────────────────────────────── */

export interface BranchStats {
  key: string;
  branchId: string | null;
  name: string;
  location: string | null;
  active: boolean;
  staff: number;
  borrowers: number;
  activeLoans: number;
  /** Loans that started in the period. */
  issuedCount: number;
  issuedAmount: number;
  outstanding: number;
  outstandingPrincipal: number;
  outstandingInterest: number;
  outstandingPenalties: number;
  collected: number;
  /** Installments falling due in the period. */
  expected: number;
  /** Of what fell due in the period, how much has been paid (0–100), or null if nothing was due. */
  collectionRate: number | null;
  inGraceCount: number;
  inGraceAmount: number;
  pastDueCount: number;
  pastDueAmount: number;
  /** Outstanding on loans with an installment more than 30 days late, as % of outstanding. */
  par30: number | null;
  penaltiesCharged: number;
  completed: number;
}

/** Unpaid penalty on a loan: penalties are added to amount_due, so take whatever is unpaid of them. */
function unpaidPenalty(loan: Loan) {
  return loan.schedule.reduce((sum, i) => {
    const unpaid = Math.max(i.amount_due - i.amount_paid, 0);
    return sum + Math.min(i.penalty, unpaid);
  }, 0);
}

export function computeBranchStats(input: {
  branches: Branch[];
  staff: StaffMember[];
  borrowers: Borrower[];
  loans: Loan[];
  payments: Payment[];
  period: Period;
  today?: string;
}): BranchStats[] {
  const { branches, staff, borrowers, loans, payments, period } = input;
  const today = input.today ?? todayLocal();
  const loanById = new Map(loans.map((l) => [l.id, l]));
  const keyOf = (branchId: string | null) => branchId ?? UNASSIGNED;

  const validPayments = payments.filter(
    (p) => p.match_status === "matched" && !p.voided_at && p.loan_id,
  );
  const lastPaymentByLoan = new Map<string, string>();
  for (const p of validPayments) {
    const d = localDate(paymentDate(p));
    const prev = lastPaymentByLoan.get(p.loan_id!);
    if (!prev || d > prev) lastPaymentByLoan.set(p.loan_id!, d);
  }

  const groups: { key: string; branch: Branch | null }[] = [
    ...branches.map((b) => ({ key: b.id, branch: b })),
    { key: UNASSIGNED, branch: null },
  ];

  const rows = groups.map(({ key, branch }): BranchStats => {
    const theirLoans = loans.filter((l) => keyOf(l.branch_id) === key);
    const dues = collectDues(theirLoans, today);
    const late = dues.filter((d) => isLate(d.bucket));
    const inGrace = late.filter((d) => d.bucket === "in_grace");
    const pastDue = late.filter((d) => d.bucket === "past_due");

    let outstanding = 0;
    let principal = 0;
    let interest = 0;
    let penalties = 0;
    for (const l of theirLoans) {
      outstanding += l.outstanding_balance;
      const pen = unpaidPenalty(l);
      penalties += pen;
      const base = Math.max(l.outstanding_balance - pen, 0);
      const share = l.total_payable > 0 ? l.principal / l.total_payable : 1;
      principal += base * share;
      interest += base * (1 - share);
    }

    const par30Outstanding = theirLoans
      .filter((l) => collectDues([l], today).some((d) => d.daysLate > 30))
      .reduce((s, l) => s + l.outstanding_balance, 0);

    let expected = 0;
    let paidOnDue = 0;
    let penaltiesCharged = 0;
    for (const l of theirLoans) {
      for (const i of l.schedule) {
        if (inPeriod(i.due_date, period)) {
          expected += i.amount_due;
          paidOnDue += Math.min(i.amount_paid, i.amount_due);
        }
        if (i.penalty > 0) {
          const applied = new Date(`${i.due_date}T00:00:00`);
          applied.setDate(applied.getDate() + GRACE_DAYS);
          if (inPeriod(iso(applied), period)) penaltiesCharged += i.penalty;
        }
      }
    }

    const collected = validPayments
      .filter((p) => {
        const loan = loanById.get(p.loan_id!);
        return loan && keyOf(loan.branch_id) === key && inPeriod(localDate(paymentDate(p)), period);
      })
      .reduce((s, p) => s + p.amount, 0);

    const issued = theirLoans.filter((l) => inPeriod(l.start_date, period));

    return {
      key,
      branchId: branch?.id ?? null,
      name: branch?.name ?? "Unassigned",
      location: branch?.location ?? null,
      active: branch?.active ?? true,
      staff: staff.filter((m) => m.active && keyOf(m.branch_id) === key).length,
      borrowers: borrowers.filter((b) => keyOf(b.branch_id) === key).length,
      activeLoans: theirLoans.filter((l) => l.status === "active").length,
      issuedCount: issued.length,
      issuedAmount: issued.reduce((s, l) => s + l.principal, 0),
      outstanding,
      outstandingPrincipal: principal,
      outstandingInterest: interest,
      outstandingPenalties: penalties,
      collected,
      expected,
      collectionRate: expected > 0 ? (paidOnDue / expected) * 100 : null,
      inGraceCount: inGrace.length,
      inGraceAmount: inGrace.reduce((s, d) => s + d.unpaid, 0),
      pastDueCount: pastDue.length,
      pastDueAmount: pastDue.reduce((s, d) => s + d.unpaid, 0),
      par30: outstanding > 0 ? (par30Outstanding / outstanding) * 100 : null,
      penaltiesCharged,
      completed: theirLoans.filter(
        (l) => l.status === "completed" && inPeriod(lastPaymentByLoan.get(l.id), period),
      ).length,
    };
  });

  // Show "Unassigned" only when something is in it.
  return rows.filter(
    (r) =>
      r.key !== UNASSIGNED ||
      r.borrowers > 0 ||
      r.activeLoans > 0 ||
      r.outstanding > 0 ||
      r.staff > 0,
  );
}

export function totalStats(rows: BranchStats[]): BranchStats {
  const sum = (f: (r: BranchStats) => number) => rows.reduce((s, r) => s + f(r), 0);
  const expected = sum((r) => r.expected);
  const paidOnDue = sum((r) => ((r.collectionRate ?? 0) / 100) * r.expected);
  const outstanding = sum((r) => r.outstanding);
  const par30Outstanding = sum((r) => ((r.par30 ?? 0) / 100) * r.outstanding);
  return {
    key: "total",
    branchId: null,
    name: "All branches",
    location: null,
    active: true,
    staff: sum((r) => r.staff),
    borrowers: sum((r) => r.borrowers),
    activeLoans: sum((r) => r.activeLoans),
    issuedCount: sum((r) => r.issuedCount),
    issuedAmount: sum((r) => r.issuedAmount),
    outstanding,
    outstandingPrincipal: sum((r) => r.outstandingPrincipal),
    outstandingInterest: sum((r) => r.outstandingInterest),
    outstandingPenalties: sum((r) => r.outstandingPenalties),
    collected: sum((r) => r.collected),
    expected,
    collectionRate: expected > 0 ? (paidOnDue / expected) * 100 : null,
    inGraceCount: sum((r) => r.inGraceCount),
    inGraceAmount: sum((r) => r.inGraceAmount),
    pastDueCount: sum((r) => r.pastDueCount),
    pastDueAmount: sum((r) => r.pastDueAmount),
    par30: outstanding > 0 ? (par30Outstanding / outstanding) * 100 : null,
    penaltiesCharged: sum((r) => r.penaltiesCharged),
    completed: sum((r) => r.completed),
  };
}

export function formatPercent(value: number | null) {
  return value === null ? "—" : `${value.toFixed(value >= 99.95 || value === 0 ? 0 : 1)}%`;
}

/** Days between two dates, exported for the period label. */
export function periodDays(period: Period) {
  return daysBetween(period.from, period.to) + 1;
}

/** Branch figures for the period, from what the super admin can see. */
export function useBranchStats(period: Period) {
  const branches = useBranches();
  const staff = useStaff();
  const borrowers = useBorrowers();
  const loans = useLoans();
  const payments = useAllPayments();
  const rows = useMemo(
    () =>
      computeBranchStats({
        branches: branches.data ?? [],
        staff: staff.data ?? [],
        borrowers: borrowers.data ?? [],
        loans: loans.data ?? [],
        payments: payments.data ?? [],
        period,
      }),
    [branches.data, staff.data, borrowers.data, loans.data, payments.data, period.from, period.to],
  );
  return {
    isLoading:
      branches.isLoading ||
      staff.isLoading ||
      borrowers.isLoading ||
      loans.isLoading ||
      payments.isLoading,
    branches: branches.data ?? [],
    rows,
    total: totalStats(rows),
  };
}
