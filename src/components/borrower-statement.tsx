import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/admin-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatKES } from "@/lib/format";
import { loanOutstanding, type Borrower, type Loan, type Payment } from "@/lib/data";
import { buildStatement, statementPrintHtml, useBorrowerPenalties } from "@/lib/statement";

/** One statement per borrower, across all their loans, filtered by date. Print / Save as PDF. */
export function BorrowerStatement({
  borrower,
  loans,
  payments,
}: {
  borrower: Borrower;
  loans: Loan[];
  payments: Payment[];
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { data: penalties, isLoading } = useBorrowerPenalties(loans.map((l) => l.id));

  const statement = useMemo(
    () => buildStatement(loans, payments, penalties ?? [], from || null, to || null),
    [loans, payments, penalties, from, to],
  );
  const systemOutstanding = loans.reduce((s, l) => s + loanOutstanding(l), 0);
  const mismatch = Math.round(statement.allTimeClosing - systemOutstanding);

  function print() {
    const win = window.open("", "_blank");
    if (!win) {
      toast.error("Allow pop-ups for this site to print the statement");
      return;
    }
    win.document.write(
      statementPrintHtml(borrower, statement, new Date().toLocaleString("en-GB")),
    );
    win.document.close();
  }

  const stat = (label: string, value: number) => (
    <div>
      <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">{label}</p>
      <p className="mt-1 font-mono text-lg font-semibold tabular-nums">{formatKES(value)}</p>
    </div>
  );

  return (
    <Panel title="Statement" meta={`${statement.lines.length} entries · all loans`}>
      <div className="space-y-5 p-5">
        <div className="flex flex-wrap items-end gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="st-from">From</Label>
            <Input id="st-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="st-to">To</Label>
            <Input id="st-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
          </div>
          {from || to ? (
            <Button
              variant="ghost"
              onClick={() => {
                setFrom("");
                setTo("");
              }}
            >
              Clear dates
            </Button>
          ) : null}
          <Button className="ml-auto" onClick={print} disabled={isLoading || loans.length === 0}>
            Print / Save as PDF
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {stat("Opening balance", statement.opening)}
          {stat("Charges", statement.totalCharges)}
          {stat("Payments received", statement.totalPayments)}
          {stat("Closing balance", statement.closing)}
        </div>

        {mismatch !== 0 && !isLoading ? (
          <p className="rounded-lg bg-amber-500/10 p-3 text-sm ring-1 ring-amber-500/30">
            Heads up: this statement adds up to {formatKES(statement.allTimeClosing)} owed, but the loans show{" "}
            {formatKES(systemOutstanding)} outstanding. The difference is {formatKES(Math.abs(mismatch))}. Check
            penalties and overpayments on the loans before sharing it.
          </p>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-muted-foreground border-b text-left text-[11px] tracking-[0.12em] uppercase">
                <th className="px-3 py-2 font-medium">Date</th>
                <th className="px-3 py-2 font-medium">Details</th>
                <th className="px-3 py-2 text-right font-medium">Charges</th>
                <th className="px-3 py-2 text-right font-medium">Payments</th>
                <th className="px-3 py-2 text-right font-medium">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              <tr className="text-muted-foreground italic">
                <td className="px-3 py-2" />
                <td className="px-3 py-2">Opening balance</td>
                <td />
                <td />
                <td className="px-3 py-2 text-right font-mono tabular-nums">{formatKES(statement.opening)}</td>
              </tr>
              {statement.lines.map((l, i) => (
                <tr key={i} className={l.kind === "reversed" ? "opacity-50" : ""}>
                  <td className="px-3 py-2 whitespace-nowrap">{formatDate(l.date)}</td>
                  <td className="px-3 py-2">
                    <span className={l.kind === "reversed" ? "line-through" : ""}>{l.description}</span>
                    {l.detail ? <p className="text-muted-foreground text-[11px]">{l.detail}</p> : null}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">{l.charge ? formatKES(l.charge) : ""}</td>
                  <td className={`px-3 py-2 text-right font-mono tabular-nums ${l.kind === "reversed" ? "line-through" : ""}`}>
                    {l.credit ? formatKES(l.credit) : ""}
                  </td>
                  <td className="px-3 py-2 text-right font-mono tabular-nums">
                    {l.kind === "reversed" ? "" : formatKES(l.balance)}
                  </td>
                </tr>
              ))}
              {statement.lines.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-muted-foreground px-3 py-8 text-center">
                    {isLoading ? "Loading…" : "Nothing in this period."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="text-muted-foreground text-xs">
          Balance is the amount owed. Reversed payments stay on the list, struck through, and are never counted.
        </p>
      </div>
    </Panel>
  );
}
