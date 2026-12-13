import { useState } from "react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  branchName,
  useBranches,
  useCorrectBorrowerBranch,
  useCorrectLoanBranch,
} from "@/lib/branches";
import { staffLabel, useStaff, type Borrower, type Loan } from "@/lib/data";

function BranchSelect({
  value,
  onChange,
  exclude,
}: {
  value: string;
  onChange: (v: string) => void;
  exclude: string | null;
}) {
  const { data: branches } = useBranches();
  const options = (branches ?? []).filter((b) => b.id !== exclude);
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger>
        <SelectValue placeholder="Choose the right branch" />
      </SelectTrigger>
      <SelectContent>
        {options.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
            {b.active ? "" : " (closed)"}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Super admin: put one loan in the right branch, with a reason. Kept in the edit history. */
export function CorrectLoanBranchDialog({
  loan,
  open,
  onClose,
}: {
  loan: Loan;
  open: boolean;
  onClose: () => void;
}) {
  const { data: branches } = useBranches();
  const correct = useCorrectLoanBranch();
  const [branchId, setBranchId] = useState("");
  const [reason, setReason] = useState("");

  function close() {
    setBranchId("");
    setReason("");
    onClose();
  }

  async function confirm() {
    try {
      await correct.mutateAsync({ loanId: loan.id, branchId, reason });
      toast.success(`${loan.ref} now counts for ${branchName(branches, branchId)}`);
      close();
    } catch (err) {
      toast.error("Could not change the branch", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !correct.isPending && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">Correct {loan.ref}'s branch</DialogTitle>
          <DialogDescription>
            It counts for {branchName(branches, loan.branch_id)} now. Its payments will count for
            the branch you choose. Nothing else about the loan changes.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Right branch</Label>
            <BranchSelect value={branchId} onChange={setBranchId} exclude={loan.branch_id} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="loan_branch_reason">Reason</Label>
            <Input
              id="loan_branch_reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Loan was issued at the Thika branch"
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            onClick={confirm}
            disabled={!branchId || reason.trim().length < 3 || correct.isPending}
          >
            {correct.isPending ? "Saving…" : "Correct branch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const NO_ONE = "__none__";

/**
 * Super admin: put a borrower in the right branch, with a reason. Either all their loans move
 * too, or only the borrower (then correct loans one by one on each loan's page).
 */
export function CorrectBorrowerBranchDialog({
  borrower,
  loans,
  open,
  onClose,
}: {
  borrower: Borrower;
  loans: Loan[];
  open: boolean;
  onClose: () => void;
}) {
  const { data: branches } = useBranches();
  const { data: staff } = useStaff();
  const correct = useCorrectBorrowerBranch();
  const [branchId, setBranchId] = useState("");
  const [moveLoans, setMoveLoans] = useState<"all" | "none">("all");
  const [officer, setOfficer] = useState("");
  const [reason, setReason] = useState("");

  const currentOfficer = (staff ?? []).find((m) => m.id === borrower.officer_id);
  // Their employee must work in the borrower's branch; if not, someone there takes over.
  const needsNewOfficer =
    !!branchId && !!borrower.officer_id && currentOfficer?.branch_id !== branchId;
  const candidates = (staff ?? []).filter((m) => m.active && m.branch_id === branchId);
  const loansElsewhere = loans.filter((l) => l.branch_id !== branchId).length;

  function close() {
    setBranchId("");
    setMoveLoans("all");
    setOfficer("");
    setReason("");
    onClose();
  }

  async function confirm() {
    try {
      const result = await correct.mutateAsync({
        borrowerId: borrower.id,
        branchId,
        moveLoans: moveLoans === "all",
        officerId: needsNewOfficer && officer !== NO_ONE ? officer : borrower.officer_id,
        reason,
      });
      const moved = Number(result["loans_moved"] ?? 0);
      toast.success(
        `${borrower.full_name} is now in ${branchName(branches, branchId)}` +
          (moveLoans === "all" ? ` · ${moved} loan(s) moved` : ""),
      );
      close();
    } catch (err) {
      toast.error("Could not change the branch", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !correct.isPending && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">Correct {borrower.full_name}'s branch</DialogTitle>
          <DialogDescription>
            For fixing a mistake: borrowers don't otherwise change branch. Now in{" "}
            {branchName(branches, borrower.branch_id)}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Right branch</Label>
            <BranchSelect value={branchId} onChange={setBranchId} exclude={borrower.branch_id} />
          </div>

          {loans.length > 0 ? (
            <RadioGroup
              value={moveLoans}
              onValueChange={(v) => setMoveLoans(v as "all" | "none")}
              className="space-y-2"
            >
              <label className="flex items-start gap-3 text-sm">
                <RadioGroupItem value="all" className="mt-0.5" />
                <span>
                  <span className="font-medium">Move all their loans too</span>
                  <span className="text-muted-foreground block text-xs">
                    {branchId
                      ? `${loansElsewhere} of ${loans.length} loan(s) will move to ${branchName(branches, branchId)}.`
                      : `All ${loans.length} loan(s) move with them.`}
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <RadioGroupItem value="none" className="mt-0.5" />
                <span>
                  <span className="font-medium">Only the borrower</span>
                  <span className="text-muted-foreground block text-xs">
                    Their loans stay where they are. Correct them one by one from each loan's page.
                  </span>
                </span>
              </label>
            </RadioGroup>
          ) : null}

          {needsNewOfficer ? (
            <div className="space-y-2">
              <Label>
                {staffLabel(currentOfficer)} works in another branch. Who looks after them now?
              </Label>
              <Select value={officer} onValueChange={setOfficer}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose someone in the new branch" />
                </SelectTrigger>
                <SelectContent>
                  {candidates.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {staffLabel(m)}
                    </SelectItem>
                  ))}
                  <SelectItem value={NO_ONE}>No one for now</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="borrower_branch_reason">Reason</Label>
            <Input
              id="borrower_branch_reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Registered under the wrong branch"
            />
          </div>
        </div>
        <DialogFooter>
          <Button
            onClick={confirm}
            disabled={
              !branchId ||
              reason.trim().length < 3 ||
              (needsNewOfficer && !officer) ||
              correct.isPending
            }
          >
            {correct.isPending ? "Saving…" : "Correct branch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
