import { useQuery } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";
import { channelLabel, paymentDate, paymentRef, type Loan, type Payment, type Penalty } from "./data";

/**
 * A borrower's account statement across ALL their loans, in date order.
 * Charges (loan issued, penalties) raise what is owed; payments reduce it.
 * Reversed (voided) payments stay on the list but never change the balance.
 */

export type StatementKind = "loan" | "penalty" | "payment" | "reversed";

export interface StatementLine {
  kind: StatementKind;
  /** Local calendar date, YYYY-MM-DD. */
  date: string;
  /** Tie-breaker inside a day. */
  order: number;
  description: string;
  detail: string;
  charge: number;
  credit: number;
  /** Amount owed after this line. */
  balance: number;
}

export interface Statement {
  from: string | null;
  to: string | null;
  opening: number;
  lines: StatementLine[];
  totalCharges: number;
  totalPayments: number;
  totalReversed: number;
  closing: number;
  /** Balance after every entry ever, to compare with what the loans say today. */
  allTimeClosing: number;
}

const localDate = (iso: string) =>
  iso.length <= 10 ? iso : new Date(iso).toLocaleDateString("en-CA");
const KIND_ORDER: Record<StatementKind, number> = { loan: 0, penalty: 1, payment: 2, reversed: 3 };

export function buildStatement(
  loans: Loan[],
  payments: Payment[],
  penalties: Penalty[],
  from: string | null,
  to: string | null,
): Statement {
  const refOf = new Map(loans.map((l) => [l.id, l.ref]));
  const raw: Omit<StatementLine, "balance">[] = [];

  for (const l of loans) {
    raw.push({
      kind: "loan",
      date: localDate(l.start_date),
      order: 0,
      description: `Loan ${l.ref} issued`,
      detail: `Principal ${Math.round(l.principal).toLocaleString("en-KE")} plus interest`,
      charge: l.total_payable,
      credit: 0,
    });
  }
  for (const p of penalties) {
    raw.push({
      kind: "penalty",
      date: localDate(p.charged_at),
      order: 0,
      description: `Penalty · ${refOf.get(p.loan_id) ?? "loan"} installment ${String(p.installment_number).padStart(2, "0")}`,
      detail: p.reason,
      charge: p.amount,
      credit: 0,
    });
  }
  for (const p of payments) {
    if (!p.voided_at && p.match_status !== "matched") continue; // unfinished STK pushes
    const ref = paymentRef(p);
    const loanRef = p.loan_id ? (refOf.get(p.loan_id) ?? "") : "";
    const base = `${channelLabel(p.channel)}${ref ? ` · ${ref}` : ""}`;
    if (p.voided_at) {
      raw.push({
        kind: "reversed",
        date: localDate(paymentDate(p)),
        order: 0,
        description: `Reversed payment · ${base}`,
        detail: [loanRef, p.void_reason ? `Reason: ${p.void_reason}` : ""].filter(Boolean).join(" · "),
        charge: 0,
        credit: p.amount, // shown struck through, never counted
      });
    } else {
      raw.push({
        kind: "payment",
        date: localDate(paymentDate(p)),
        order: 0,
        description: `Payment · ${base}`,
        detail: [loanRef, p.installment_number ? `installment ${String(p.installment_number).padStart(2, "0")}` : ""]
          .filter(Boolean)
          .join(" · "),
        charge: 0,
        credit: p.amount,
      });
    }
  }

  const stamp = (r: Omit<StatementLine, "balance">, i: number) => `${r.date}${KIND_ORDER[r.kind]}${String(i).padStart(6, "0")}`;
  const sorted = raw
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (stamp(a.r, a.i) < stamp(b.r, b.i) ? -1 : 1))
    .map((x) => x.r);

  let balance = 0;
  const all: StatementLine[] = sorted.map((r) => {
    if (r.kind !== "reversed") balance += r.charge - r.credit;
    return { ...r, balance };
  });

  const before = from ? all.filter((l) => l.date < from) : [];
  const opening = before.length ? before[before.length - 1]!.balance : 0;
  const inRange = all.filter((l) => (!from || l.date >= from) && (!to || l.date <= to));
  const closing = inRange.length ? inRange[inRange.length - 1]!.balance : opening;
  const lastBefore = to ? all.filter((l) => l.date <= to) : all;
  return {
    from,
    to,
    opening,
    lines: inRange,
    totalCharges: inRange.reduce((s, l) => s + l.charge, 0),
    totalPayments: inRange.filter((l) => l.kind === "payment").reduce((s, l) => s + l.credit, 0),
    totalReversed: inRange.filter((l) => l.kind === "reversed").reduce((s, l) => s + l.credit, 0),
    closing: inRange.length ? closing : lastBefore.length ? lastBefore[lastBefore.length - 1]!.balance : 0,
    allTimeClosing: all.length ? all[all.length - 1]!.balance : 0,
  };
}

/** Penalties across several loans at once. */
export function useBorrowerPenalties(loanIds: string[]) {
  const key = [...loanIds].sort().join(",");
  return useQuery({
    queryKey: ["penalties", "loans", key],
    enabled: loanIds.length > 0,
    queryFn: async (): Promise<Penalty[]> => {
      const { data, error } = await supabase
        .from("penalties")
        .select("*, repayment_schedule(loan_id, installment_no)")
        .in("repayment_schedule.loan_id", loanIds);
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

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const kes = (n: number) => `KES ${Math.round(n).toLocaleString("en-KE")}`;
const day = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/** A self-contained, black-on-white page for printing or "Save as PDF". */
export function statementPrintHtml(
  borrower: { full_name: string; phone: string; national_id: string | null; email: string | null },
  s: Statement,
  generatedOn: string,
): string {
  const period =
    s.from || s.to ? `${s.from ? day(s.from) : "Start"} to ${s.to ? day(s.to) : "today"}` : "All dates";
  const rows = s.lines
    .map(
      (l) => `<tr class="${l.kind === "reversed" ? "rev" : ""}">
        <td>${day(l.date)}</td>
        <td>${esc(l.description)}${l.detail ? `<div class="sub">${esc(l.detail)}</div>` : ""}</td>
        <td class="n">${l.charge ? kes(l.charge) : ""}</td>
        <td class="n">${l.credit ? kes(l.credit) : ""}</td>
        <td class="n">${l.kind === "reversed" ? "" : kes(l.balance)}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><title>Statement - ${esc(borrower.full_name)}</title>
<style>
 body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:32px;font-size:12px}
 h1{font-size:20px;margin:0}.muted{color:#555}
 .head{display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px}
 .box{border:1px solid #ccc;border-radius:6px;padding:10px 12px;margin-bottom:14px;display:flex;gap:28px;flex-wrap:wrap}
 .box b{display:block;font-size:14px;margin-top:2px}
 table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border-bottom:1px solid #ddd;text-align:left;vertical-align:top}
 th{font-size:10px;text-transform:uppercase;letter-spacing:.06em;color:#555;border-bottom:2px solid #999}
 .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
 .sub{color:#666;font-size:10px;margin-top:2px}.rev td{color:#888;text-decoration:line-through}.rev .sub{text-decoration:none}
 tfoot td{font-weight:bold;border-top:2px solid #999;border-bottom:none}
 .foot{margin-top:18px;color:#666;font-size:10px}
</style></head><body>
<div class="head"><div><h1>Account statement</h1><div class="muted">4us · ${esc(period)}</div></div>
<div class="muted" style="text-align:right">Generated ${esc(generatedOn)}</div></div>
<div class="box"><div>Borrower<b>${esc(borrower.full_name)}</b></div><div>Phone<b>${esc(borrower.phone)}</b></div>
<div>National ID<b>${esc(borrower.national_id ?? "-")}</b></div></div>
<div class="box"><div>Opening balance<b>${kes(s.opening)}</b></div><div>Charges<b>${kes(s.totalCharges)}</b></div>
<div>Payments received<b>${kes(s.totalPayments)}</b></div><div>Closing balance<b>${kes(s.closing)}</b></div></div>
<table><thead><tr><th>Date</th><th>Details</th><th class="n">Charges</th><th class="n">Payments</th><th class="n">Balance</th></tr></thead>
<tbody><tr><td></td><td><i>Opening balance</i></td><td></td><td></td><td class="n">${kes(s.opening)}</td></tr>${rows}</tbody>
<tfoot><tr><td></td><td>Closing balance</td><td class="n">${kes(s.totalCharges)}</td><td class="n">${kes(s.totalPayments)}</td><td class="n">${kes(s.closing)}</td></tr></tfoot></table>
<div class="foot">Balance is the amount owed. Reversed payments are shown struck through and are not counted.</div>
<script>window.onload=function(){setTimeout(function(){window.print()},200)}</script></body></html>`;
}
