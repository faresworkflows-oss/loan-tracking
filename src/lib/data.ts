/**
 * ─────────────────────────────────────────────────────────────────────────
 * LIVE SUPABASE DATA LAYER
 * ─────────────────────────────────────────────────────────────────────────
 * Replaces lib/mock-data.ts. Every hook here is a React Query wrapper around
 * a real Supabase query/mutation against the `loans` project schema.
 * ─────────────────────────────────────────────────────────────────────────
 */
import {
  useQuery,
  useMutation,
  useQueryClient,
  type QueryClient,
  type UseQueryResult,
} from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "./supabaseClient";
import { useAuth } from "./auth";
import { collectDues, loanArrears, summarizeDues, todayLocal } from "./dues";
import { frequencyInfo, type RepaymentFrequency } from "./loan-math";

export type InstallmentStatus = "pending" | "paid" | "late" | "penalized";
export type LoanStatus = "active" | "completed" | "defaulted";
export type MatchStatus = "matched" | "unmatched";
export type SmsType =
  | "reminder"
  | "overdue"
  | "payment_received"
  | "account_created"
  | "loan_cleared"
  | "staff_alert"
  | "password_reset";

export interface Borrower {
  id: string;
  full_name: string;
  phone: string;
  email: string | null;
  national_id: string | null;
  officer_id: string | null;
  /** Fixed once set; null means Unassigned. */
  branch_id: string | null;
}

export interface Installment {
  id: string;
  number: number;
  due_date: string;
  amount_due: number;
  amount_paid: number;
  /** Penalty already added to amount_due (zero until the daily job applies one). */
  penalty: number;
  status: InstallmentStatus;
}

export interface Loan {
  id: string;
  ref: string;
  borrower_id: string;
  principal: number;
  /** Older loans are measured in months; newer ones in weeks. */
  term_months: number | null;
  term_weeks: number | null;
  repayment_frequency: RepaymentFrequency;
  /** Percent of principal per rate_period (per year for older loans, per week for newer). */
  interest_rate: number;
  rate_period: "year" | "week";
  total_payable: number;
  /** The regular installment (the last one can differ by a few shillings). */
  installment_amount: number;
  start_date: string;
  status: LoanStatus;
  outstanding_balance: number;
  /** The branch the loan counts for; null means Unassigned. */
  branch_id: string | null;
  created_at: string | null;
  schedule: Installment[];
}

export type PaymentChannel =
  | "stk_push"
  | "c2b"
  | "cash"
  | "bank_transfer"
  | "cheque"
  | "mpesa_manual"
  | "other";

export interface Payment {
  id: string;
  /** The M-Pesa transaction code, when there is one. */
  receipt: string | null;
  /** Our own receipt number (RCT-00001) for payments recorded by hand. */
  receipt_no: string | null;
  /** Bank reference, cheque number, etc. */
  reference: string | null;
  borrower_id: string | null;
  loan_id: string | null;
  installment_number: number | null;
  matched_installment_id: string | null;
  amount: number;
  channel: PaymentChannel;
  phone: string | null;
  account_number_entered: string | null;
  /** When the system recorded it. */
  paid_at: string;
  /** The date the money was actually received (manual entries). */
  received_on: string | null;
  recorded_by: string | null;
  recorded_by_name: string | null;
  note: string | null;
  overpayment: number;
  voided_at: string | null;
  void_reason: string | null;
  match_status: MatchStatus;
}

export interface Penalty {
  id: string;
  loan_id: string;
  installment_number: number;
  amount: number;
  reason: string;
  charged_at: string;
}

export interface SmsLogEntry {
  id: string;
  borrower_id: string | null;
  type: SmsType;
  message: string;
  status: "sent" | "failed";
  sent_at: string;
}

function makeRef(id: string) {
  return `LN-${id.slice(0, 8).toUpperCase()}`;
}

export const CHANNEL_LABELS: Record<PaymentChannel, string> = {
  stk_push: "M-Pesa STK",
  c2b: "M-Pesa till",
  mpesa_manual: "M-Pesa (manual)",
  cash: "Cash",
  bank_transfer: "Bank transfer",
  cheque: "Cheque",
  other: "Other",
};

export function channelLabel(channel: PaymentChannel) {
  return CHANNEL_LABELS[channel] ?? channel;
}

/** Recorded by hand rather than received automatically from M-Pesa. */
export function isManualChannel(channel: PaymentChannel) {
  return channel !== "stk_push" && channel !== "c2b";
}

/** An STK push that was sent but never completed: no money was received. */
export function isIncompleteStk(p: Payment) {
  return p.channel === "stk_push" && !p.receipt && p.match_status === "unmatched" && !p.voided_at;
}

/** The reference to show for a payment: M-Pesa code, else our receipt number. */
export function paymentRef(p: Payment) {
  return p.receipt ?? p.receipt_no ?? p.reference ?? null;
}

/** The date the money arrived, falling back to when it was recorded. */
export function paymentDate(p: Payment) {
  return p.received_on ?? p.paid_at;
}

function mapLoan(row: any): Loan {
  const schedule: Installment[] = (row.repayment_schedule ?? [])
    .slice()
    .sort((a: any, b: any) => a.installment_no - b.installment_no)
    .map((i: any) => ({
      id: i.id,
      number: i.installment_no,
      due_date: i.due_date,
      amount_due: Number(i.amount_due),
      amount_paid: Number(i.amount_paid),
      penalty: Number(i.penalty_applied ?? 0),
      status: i.status,
    }));
  return {
    id: row.id,
    ref: makeRef(row.id),
    borrower_id: row.borrower_id,
    principal: Number(row.principal),
    term_months: row.term_months ?? null,
    term_weeks: row.term_weeks ?? null,
    repayment_frequency: (row.repayment_frequency ?? "monthly") as RepaymentFrequency,
    interest_rate: Number(row.interest_rate),
    rate_period: (row.rate_period ?? "year") as "year" | "week",
    total_payable: Number(row.total_payable),
    installment_amount: Number(row.monthly_installment),
    start_date: row.start_date,
    status: row.status,
    outstanding_balance: Number(row.outstanding_balance),
    branch_id: row.branch_id ?? null,
    created_at: row.created_at ?? null,
    schedule,
  };
}

function mapPayment(row: any): Payment {
  return {
    id: row.id,
    receipt: row.mpesa_receipt_number,
    borrower_id: row.borrower_id,
    loan_id: row.loan_id,
    installment_number: row.matched_installment?.installment_no ?? null,
    matched_installment_id: row.matched_installment_id,
    amount: Number(row.amount),
    channel: row.channel,
    phone: row.phone_number,
    account_number_entered: row.account_number_entered,
    paid_at: row.created_at,
    match_status: row.status,
    receipt_no: row.receipt_no ?? null,
    reference: row.reference ?? null,
    received_on: row.received_on ?? null,
    recorded_by: row.recorded_by ?? null,
    recorded_by_name: row.recorder ? staffLabel(row.recorder) : null,
    note: row.note ?? null,
    overpayment: Number(row.overpayment ?? 0),
    voided_at: row.voided_at ?? null,
    void_reason: row.void_reason ?? null,
  };
}

/* ── Borrowers ────────────────────────────────────────────────────────── */

// "*" (not a column list) so the app keeps working whether or not the branches SQL has been run.
const BORROWER_SELECT = "*";

function mapBorrower(row: any): Borrower {
  return {
    id: row.id,
    full_name: row.full_name,
    phone: row.phone,
    email: row.email ?? null,
    national_id: row.national_id ?? null,
    officer_id: row.officer_id ?? null,
    branch_id: row.branch_id ?? null,
  };
}

/* ── Viewing as an employee (super admin, read only) ─────────────────── */

/**
 * While the super admin views an employee's dashboard, every list below is cut down to exactly
 * what that employee can see: their own clients, those clients' loans, payments and SMS, and
 * their own activity. Returns null when not viewing.
 */
function useViewScope(): { officerId: string; borrowerIds: Set<string> } | null {
  const { viewingAs } = useAuth();
  const all = useQuery({
    queryKey: ["borrowers"],
    enabled: !!viewingAs,
    queryFn: fetchAllBorrowers,
  });
  if (!viewingAs) return null;
  const borrowerIds = new Set(
    (all.data ?? []).filter((b) => b.officer_id === viewingAs.id).map((b) => b.id),
  );
  return { officerId: viewingAs.id, borrowerIds };
}

function scoped<T>(query: UseQueryResult<T>, filter: ((data: T) => T) | null): UseQueryResult<T> {
  if (!filter || query.data === undefined) return query;
  return { ...query, data: filter(query.data) } as UseQueryResult<T>;
}

async function fetchAllBorrowers(): Promise<Borrower[]> {
  const { data, error } = await supabase.from("borrowers").select(BORROWER_SELECT).order("full_name");
  if (error) throw error;
  return (data as any[]).map(mapBorrower);
}

export function useBorrowers() {
  const scope = useViewScope();
  const query = useQuery({ queryKey: ["borrowers"], queryFn: fetchAllBorrowers });
  return scoped(query, scope ? (rows) => rows.filter((b) => b.officer_id === scope.officerId) : null);
}

export function useBorrower(id: string | undefined) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["borrowers", id],
    enabled: !!id,
    queryFn: async (): Promise<Borrower | null> => {
      const { data, error } = await supabase
        .from("borrowers")
        .select(BORROWER_SELECT)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data ? mapBorrower(data) : null;
    },
  });
  return scoped(query, scope ? (b) => (b && b.officer_id === scope.officerId ? b : null) : null);
}

/** The signed-in borrower's own record, resolved from their auth session. */
export function useCurrentBorrower() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["borrowers", "me", session?.user.id],
    enabled: !!session,
    queryFn: async (): Promise<Borrower | null> => {
      const { data, error } = await supabase
        .from("borrowers")
        .select(BORROWER_SELECT)
        .eq("auth_user_id", session!.user.id)
        .maybeSingle();
      if (error) throw error;
      return data ? mapBorrower(data) : null;
    },
  });
}

/**
 * Creates a borrower AND their Supabase Auth login in one step via the
 * `create-borrower` edge function (which uses the service-role key
 * server-side). Returns a generated temporary password the admin should
 * pass on to the borrower — there is no other way to retrieve it later.
 */
export function useCreateBorrower() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      full_name: string;
      phone: string;
      email: string;
      national_id?: string;
      officer_id?: string;
    }): Promise<{ temp_password: string }> => {
      const { data, error } = await supabase.functions.invoke("create-borrower", {
        body: input,
      });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["borrowers"] }),
  });
}

/* ── Loans ────────────────────────────────────────────────────────────── */

const LOAN_SELECT = "*, repayment_schedule(*)";

export function useLoans() {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["loans"],
    queryFn: async (): Promise<Loan[]> => {
      const { data, error } = await supabase
        .from("loans")
        .select(LOAN_SELECT)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map(mapLoan);
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((l) => scope.borrowerIds.has(l.borrower_id)) : null);
}

export function useLoan(id: string | undefined) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["loans", id],
    enabled: !!id,
    queryFn: async (): Promise<Loan | null> => {
      const { data, error } = await supabase
        .from("loans")
        .select(LOAN_SELECT)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      return data ? mapLoan(data) : null;
    },
  });
  return scoped(query, scope ? (l) => (l && scope.borrowerIds.has(l.borrower_id) ? l : null) : null);
}

export function useLoansForBorrower(borrowerId: string | undefined) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["loans", "borrower", borrowerId],
    enabled: !!borrowerId,
    queryFn: async (): Promise<Loan[]> => {
      const { data, error } = await supabase
        .from("loans")
        .select(LOAN_SELECT)
        .eq("borrower_id", borrowerId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map(mapLoan);
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((l) => scope.borrowerIds.has(l.borrower_id)) : null);
}

/**
 * Creates a loan through the create-loan function. The server works out the
 * interest and schedule (5% a week, flat), so the numbers can't be changed
 * from the browser.
 */
export function useCreateLoan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      borrowerId: string;
      principal: number;
      termWeeks: number;
      frequency: RepaymentFrequency;
      startDate: string;
    }): Promise<{
      loanId: string;
      totalInterest: number;
      totalPayable: number;
      installments: number;
      installmentAmount: number;
      lastInstallmentAmount: number;
    }> => {
      const { data, error } = await supabase.functions.invoke("create-loan", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}

/* ── Payments ─────────────────────────────────────────────────────────── */

const PAYMENT_SELECT =
  "*, matched_installment:repayment_schedule!matched_installment_id(installment_no), recorder:admins!recorded_by(full_name, email)";

export function useAllPayments() {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["payments"],
    queryFn: async (): Promise<Payment[]> => {
      const { data, error } = await supabase
        .from("payments")
        .select(PAYMENT_SELECT)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map(mapPayment);
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((p) => !!p.borrower_id && scope.borrowerIds.has(p.borrower_id)) : null);
}

export function usePaymentsForLoan(loanId: string | undefined) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["payments", "loan", loanId],
    enabled: !!loanId,
    queryFn: async (): Promise<Payment[]> => {
      const { data, error } = await supabase
        .from("payments")
        .select(PAYMENT_SELECT)
        .eq("loan_id", loanId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map(mapPayment);
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((p) => !!p.borrower_id && scope.borrowerIds.has(p.borrower_id)) : null);
}

export function usePaymentsForBorrower(borrowerId: string | undefined) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["payments", "borrower", borrowerId],
    enabled: !!borrowerId,
    queryFn: async (): Promise<Payment[]> => {
      const { data, error } = await supabase
        .from("payments")
        .select(PAYMENT_SELECT)
        .eq("borrower_id", borrowerId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data.map(mapPayment);
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((p) => !!p.borrower_id && scope.borrowerIds.has(p.borrower_id)) : null);
}

/**
 * Matches an unmatched C2B/STK payment to a borrower + installment via the
 * match-payment edge function — runs server-side (atomic from the client's
 * perspective) and sends the payment-received SMS as part of the same call.
 */
export function useMatchPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      paymentId: string;
      borrowerId: string;
      loanId: string;
      installmentId: string;
    }) => {
      const { data, error } = await supabase.functions.invoke("match-payment", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["loans"] });
    },
  });
}

/** Triggers an STK push to the borrower's phone for a specific installment. */
export function useRequestStkPush() {
  return useMutation({
    mutationFn: async (input: {
      loanId: string;
      installmentId: string;
      phone: string;
      amount: number;
    }) => {
      const { data, error } = await supabase.functions.invoke("mpesa-stk-push", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
  });
}

export interface RecordPaymentInput {
  loanId: string;
  method: Exclude<PaymentChannel, "stk_push" | "c2b">;
  amount: number;
  receivedOn: string;
  reference?: string;
  note?: string;
}

/** Records a payment made outside the automatic M-Pesa flow (cash, bank, cheque…). */
export function useRecordPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: RecordPaymentInput,
    ): Promise<{
      receiptNo: string;
      outstanding: number;
      overpayment: number;
      loanCleared: boolean;
    }> => {
      const { data, error } = await supabase.functions.invoke("record-payment", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

/** Reverses a manually recorded payment (super admin only). */
export function useVoidPayment() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { paymentId: string; reason: string }) => {
      const { data, error } = await supabase.functions.invoke("void-payment", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}

/**
 * Edge functions answer 4xx errors with a JSON body that explains what went
 * wrong, but supabase-js only exposes a generic message. Pull the real one out.
 */
async function explainFunctionError(error: unknown): Promise<Error> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try {
      const body = await context.clone().json();
      if (body?.error) return new Error(String(body.error));
    } catch {
      /* fall through to the generic message */
    }
  }
  return error instanceof Error ? error : new Error("Request failed");
}

/** Super admin only: gives a borrower or employee a new temporary password and texts it to them. */
export function useResetPassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      kind: "borrower" | "staff";
      id: string;
    }): Promise<{ temp_password: string; sms_sent: boolean }> => {
      const { data, error } = await supabase.functions.invoke("reset-password", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["activity"] });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });
}

/* ── Penalties ────────────────────────────────────────────────────────── */

export function usePenaltiesForLoan(loanId: string | undefined) {
  return useQuery({
    queryKey: ["penalties", "loan", loanId],
    enabled: !!loanId,
    queryFn: async (): Promise<Penalty[]> => {
      const { data, error } = await supabase
        .from("penalties")
        .select("*, repayment_schedule(loan_id, installment_no)")
        .eq("repayment_schedule.loan_id", loanId);
      if (error) throw error;
      return (data as any[])
        .filter((p) => p.repayment_schedule)
        .map((p) => ({
          id: p.id,
          loan_id: p.repayment_schedule.loan_id,
          installment_number: p.repayment_schedule.installment_no,
          amount: Number(p.amount),
          reason: p.reason ?? "Late payment",
          charged_at: p.applied_at,
        }));
    },
  });
}

/* ── Notifications ────────────────────────────────────────────────────── */

export function useNotifications() {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["notifications"],
    queryFn: async (): Promise<SmsLogEntry[]> => {
      const { data, error } = await supabase
        .from("notifications_log")
        .select("*")
        .order("sent_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });
  return scoped(
    query,
    scope ? (rows) => rows.filter((n) => !!n.borrower_id && scope.borrowerIds.has(n.borrower_id)) : null,
  );
}

/* ── Portfolio summary (overview KPIs) ───────────────────────────────── */

export function usePortfolioSummary() {
  const loansQuery = useLoans();
  const paymentsQuery = useAllPayments();

  const loans = loansQuery.data ?? [];
  const payments = paymentsQuery.data ?? [];

  const outstanding = loans.reduce((s, l) => s + l.outstanding_balance, 0);
  const disbursed = loans.reduce((s, l) => s + l.principal, 0);
  const matchedThisMonth = payments.filter(
    (p) => p.match_status === "matched" && !p.voided_at && isThisMonth(paymentDate(p)),
  );
  const collected = matchedThisMonth.reduce((s, p) => s + p.amount, 0);
  const dues = summarizeDues(collectDues(loans, todayLocal()));

  return {
    isLoading: loansQuery.isLoading || paymentsQuery.isLoading,
    summary: {
      outstanding,
      disbursed,
      collected,
      overdueLoans: dues.lateLoans,
      overdueAmount: dues.lateAmount,
      overdueInstallments: dues.lateInstallments,
      dueTodayAmount: dues.todayAmount,
      dueTodayCount: dues.todayCount,
      loanCount: loans.length,
    },
    recentPayments: [...payments].slice(0, 5),
    matchedCount: payments.filter((p) => p.match_status === "matched" && !p.voided_at).length,
    matchedThisMonthCount: matchedThisMonth.length,
    totalPaymentsCount: payments.length,
    loans,
  };
}

/* ── Staff, performance and activity (super admin / employees) ─────── */

export function isThisMonth(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
}

export interface StaffMember {
  id: string;
  role: "super_admin" | "officer";
  full_name: string | null;
  email: string | null;
  phone: string | null;
  active: boolean;
  created_at: string;
  branch_id: string | null;
}

export function staffLabel(member: Pick<StaffMember, "full_name" | "email"> | undefined | null) {
  return member?.full_name || member?.email || "Unknown";
}

export function staffNameById(staff: StaffMember[] | undefined, id: string | null) {
  if (!id) return "Unassigned";
  const member = staff?.find((m) => m.id === id);
  return member ? staffLabel(member) : "Unknown";
}

/** Only the super admin can read the full staff list (RLS enforces it too). */
export function useStaff() {
  const { role } = useAuth();
  return useQuery({
    queryKey: ["staff"],
    enabled: role === "super_admin",
    queryFn: async (): Promise<StaffMember[]> => {
      // "*" so the app keeps working whether or not the branches SQL has been run.
      const { data, error } = await supabase.from("admins").select("*").order("created_at");
      if (error) throw error;
      return (data as any[]).map((row) => ({
        id: row.id,
        role: row.role,
        full_name: row.full_name ?? null,
        email: row.email ?? null,
        phone: row.phone ?? null,
        active: !!row.active,
        created_at: row.created_at,
        branch_id: row.branch_id ?? null,
      }));
    },
  });
}

export type ManageStaffInput =
  | { action: "create"; full_name: string; phone: string; email: string }
  | { action: "deactivate"; staff_id: string; reassign_to?: string }
  | { action: "reactivate"; staff_id: string }
  | { action: "reassign"; to_officer_id: string; borrower_ids?: string[]; from_officer_id?: string };

/** Creates, deactivates, reactivates employees and moves clients between them. */
export function useManageStaff() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: ManageStaffInput,
    ): Promise<{ temp_password?: string; moved?: number }> => {
      const { data, error } = await supabase.functions.invoke("manage-staff", { body: input });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["staff"] });
      queryClient.invalidateQueries({ queryKey: ["borrowers"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}

export interface ActivityEntry {
  id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  details: Record<string, unknown> | null;
  created_at: string;
}

/** Super admin sees everyone's activity; employees see only their own (RLS). */
export function useActivity(limit = 200) {
  const scope = useViewScope();
  const query = useQuery({
    queryKey: ["activity", limit],
    queryFn: async (): Promise<ActivityEntry[]> => {
      const { data, error } = await supabase
        .from("activity_log")
        .select("*, actor:admins(full_name, email)")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data as any[]).map((row) => ({
        id: row.id,
        actor_id: row.actor_id,
        actor_name: row.actor ? staffLabel(row.actor) : null,
        action: row.action,
        entity_type: row.entity_type,
        entity_id: row.entity_id,
        details: row.details,
        created_at: row.created_at,
      }));
    },
  });
  return scoped(query, scope ? (rows) => rows.filter((a) => a.actor_id === scope.officerId) : null);
}

export interface OfficerPerformance extends StaffMember {
  clients: number;
  activeLoans: number;
  outstanding: number;
  collectedThisMonth: number;
  overdueLoans: number;
}

/** Per-employee portfolio numbers, computed from what the super admin can see. */
export function usePerformance() {
  const staffQuery = useStaff();
  const borrowersQuery = useBorrowers();
  const loansQuery = useLoans();
  const paymentsQuery = useAllPayments();

  const borrowers = borrowersQuery.data ?? [];
  const loans = loansQuery.data ?? [];
  const payments = paymentsQuery.data ?? [];

  const today = todayLocal();
  const officerOfBorrower = new Map(borrowers.map((b) => [b.id, b.officer_id]));

  const rows: OfficerPerformance[] = (staffQuery.data ?? []).map((member) => {
    const theirLoans = loans.filter((l) => officerOfBorrower.get(l.borrower_id) === member.id);
    return {
      ...member,
      clients: borrowers.filter((b) => b.officer_id === member.id).length,
      activeLoans: theirLoans.filter((l) => l.status === "active").length,
      outstanding: theirLoans.reduce((sum, l) => sum + l.outstanding_balance, 0),
      collectedThisMonth: payments
        .filter(
          (p) =>
            p.match_status === "matched" &&
            !p.voided_at &&
            isThisMonth(paymentDate(p)) &&
            p.borrower_id &&
            officerOfBorrower.get(p.borrower_id) === member.id,
        )
        .reduce((sum, p) => sum + p.amount, 0),
      overdueLoans: theirLoans.filter((l) => loanArrears(l, today).installments > 0).length,
    };
  });

  return {
    isLoading:
      staffQuery.isLoading ||
      borrowersQuery.isLoading ||
      loansQuery.isLoading ||
      paymentsQuery.isLoading,
    rows,
  };
}

/* ── Shared helpers ──────────────────────────────────────────────────── */

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "8 wk · weekly" for newer loans, "12 mo" for older monthly ones. */
export function loanTermLabel(loan: Loan) {
  if (loan.term_weeks) {
    return `${loan.term_weeks} wk · ${frequencyInfo(loan.repayment_frequency).short}`;
  }
  return `${loan.term_months ?? loan.schedule.length} mo`;
}

/** Plain English for borrowers: "8 weeks, paid weekly" or "12 months". */
export function loanTermLong(loan: Loan) {
  if (loan.term_weeks) {
    return `${plural(loan.term_weeks, "week")}, paid ${frequencyInfo(loan.repayment_frequency).short}`;
  }
  return plural(loan.term_months ?? loan.schedule.length, "month");
}

/** "5% per week × 8 weeks = 40%" for newer loans, "10% flat p.a." for older ones. */
export function loanRateSummary(loan: Loan) {
  if (loan.rate_period === "week" && loan.term_weeks) {
    return `${loan.interest_rate}% per week × ${plural(loan.term_weeks, "week")} = ${
      loan.interest_rate * loan.term_weeks
    }%`;
  }
  return `${loan.interest_rate}% flat p.a.`;
}

export function loanTotalInterest(loan: Loan) {
  return Math.max(loan.total_payable - loan.principal, 0);
}

export function installmentLabel(loan: Loan) {
  return `Installment (${frequencyInfo(loan.repayment_frequency).short})`;
}

export function loanOutstanding(loan: Loan) {
  return loan.outstanding_balance;
}

export function loanPaid(loan: Loan) {
  return loan.schedule.reduce((sum, i) => sum + i.amount_paid, 0);
}

export function nextInstallment(loan: Loan) {
  return loan.schedule.find((i) => i.amount_paid < i.amount_due);
}

export function borrowerName(borrowers: Borrower[] | undefined, id: string | null) {
  if (!id || !borrowers) return "Unassigned";
  return borrowers.find((b) => b.id === id)?.full_name ?? "Unknown";
}

/**
 * Subscribes to Realtime changes on the core tables and invalidates the
 * matching React Query caches so admin + borrower views update live.
 */
export function useRealtimeSync(queryClient: QueryClient) {
  useEffect(() => {
    const channel = supabase
      .channel("loan-tracking-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "loans" }, () => {
        queryClient.invalidateQueries({ queryKey: ["loans"] });
      })
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "repayment_schedule" },
        () => {
          queryClient.invalidateQueries({ queryKey: ["loans"] });
        },
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "payments" }, () => {
        queryClient.invalidateQueries({ queryKey: ["payments"] });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications_log" }, () => {
        queryClient.invalidateQueries({ queryKey: ["notifications"] });
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);
}
