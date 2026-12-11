import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatKES } from "@/lib/format";
import { quoteLoan } from "@/lib/loan-math";
import { useEditLoan } from "@/lib/corrections";
import { useBorrowers, type Loan } from "@/lib/data";

/**
 * Super admin: correct a loan's amount, start date or borrower.
 * The database refuses the amount/borrower once money has been paid or a penalty added,
 * and it never deletes anything; every change is logged with the reason.
 */
export function EditLoanDialog({
  loan,
  locked,
  open,
  onOpenChange,
}: {
  loan: Loan;
  /** True when payments or penalties exist, so the amount and borrower can't change. */
  locked: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [principal, setPrincipal] = useState(String(loan.principal));
  const [startDate, setStartDate] = useState(loan.start_date);
  const [borrowerId, setBorrowerId] = useState(loan.borrower_id);
  const [reason, setReason] = useState("");
  const edit = useEditLoan();
  const { data: borrowers } = useBorrowers();

  useEffect(() => {
    if (open) {
      setPrincipal(String(loan.principal));
      setStartDate(loan.start_date);
      setBorrowerId(loan.borrower_id);
      setReason("");
    }
  }, [open, loan]);

  const principalNumber = Number(principal);
  const principalChanged = principalNumber !== loan.principal;
  const startChanged = startDate !== loan.start_date;
  const borrowerChanged = borrowerId !== loan.borrower_id;
  const changed = principalChanged || startChanged || borrowerChanged;
  const quote = useMemo(
    () =>
      loan.term_weeks && principalChanged
        ? quoteLoan(principalNumber, loan.term_weeks, loan.repayment_frequency)
        : null,
    [loan, principalChanged, principalNumber],
  );
  const amountOk = !principalChanged || (quote?.valid ?? false);
  const canSubmit = changed && amountOk && !!startDate && reason.trim().length >= 3 && !edit.isPending;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    try {
      await edit.mutateAsync({
        loanId: loan.id,
        ...(principalChanged ? { principal: principalNumber } : {}),
        ...(startChanged ? { startDate } : {}),
        ...(borrowerChanged ? { borrowerId } : {}),
        reason: reason.trim(),
      });
      toast.success("Loan corrected", { description: "The change has been recorded in the edit history." });
      onOpenChange(false);
    } catch (err) {
      toast.error("Could not correct the loan", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="font-display">Correct loan {loan.ref}</DialogTitle>
            <DialogDescription>
              Fix a misentry. The length and repayment frequency stay the same, and nothing is deleted.
            </DialogDescription>
          </DialogHeader>

          {locked ? (
            <p className="bg-muted/40 rounded-lg p-3 text-sm ring-1 ring-white/10">
              This loan has payments or penalties, so the amount and borrower are locked. You can still correct
              the start date. To change the amount, void the payments first (voided payments stay on record).
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="el-principal">Amount lent (KES)</Label>
              <Input
                id="el-principal"
                inputMode="numeric"
                value={principal}
                disabled={locked}
                onChange={(e) => setPrincipal(e.target.value.replace(/[^\d]/g, ""))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="el-start">Start date</Label>
              <Input id="el-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="el-borrower">Borrower</Label>
            <select
              id="el-borrower"
              value={borrowerId}
              disabled={locked}
              onChange={(e) => setBorrowerId(e.target.value)}
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm disabled:opacity-50"
            >
              {(borrowers ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.full_name}
                  {b.national_id ? ` · ${b.national_id}` : ""}
                </option>
              ))}
            </select>
          </div>

          {principalChanged ? (
            <div className="bg-muted/40 space-y-1 rounded-lg p-4 text-sm ring-1 ring-white/10">
              {quote?.valid ? (
                <>
                  <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">After the correction</p>
                  <p>
                    Total payable <span className="font-mono">{formatKES(loan.total_payable)}</span> →{" "}
                    <span className="font-mono font-semibold">{formatKES(quote.totalPayable)}</span>
                  </p>
                  <p>
                    Installment <span className="font-mono">{formatKES(loan.installment_amount)}</span> →{" "}
                    <span className="font-mono font-semibold">{formatKES(quote.installmentAmount)}</span>{" "}
                    × {quote.installments}
                  </p>
                </>
              ) : (
                <p className="text-destructive">{quote?.error ?? "Enter a whole-shilling amount."}</p>
              )}
            </div>
          ) : null}

          <div className="space-y-1.5">
            <Label htmlFor="el-reason">Reason for the correction</Label>
            <Input
              id="el-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Typed 100,000 instead of 10,000"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {edit.isPending ? "Saving…" : "Save correction"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
