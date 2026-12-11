import { useEffect, useState } from "react";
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
import { useEditBorrower } from "@/lib/corrections";
import type { Borrower } from "@/lib/data";

/** Super admin: correct a borrower's name, phone, email or ID number. Nothing is deleted; the change is logged. */
export function EditBorrowerDialog({
  borrower,
  open,
  onOpenChange,
}: {
  borrower: Borrower;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [fullName, setFullName] = useState(borrower.full_name);
  const [phone, setPhone] = useState(borrower.phone);
  const [email, setEmail] = useState(borrower.email ?? "");
  const [nationalId, setNationalId] = useState(borrower.national_id ?? "");
  const [reason, setReason] = useState("");
  const edit = useEditBorrower();

  useEffect(() => {
    if (open) {
      setFullName(borrower.full_name);
      setPhone(borrower.phone);
      setEmail(borrower.email ?? "");
      setNationalId(borrower.national_id ?? "");
      setReason("");
    }
  }, [open, borrower]);

  const changed =
    fullName.trim() !== borrower.full_name ||
    phone.trim() !== borrower.phone ||
    email.trim().toLowerCase() !== (borrower.email ?? "").toLowerCase() ||
    nationalId.trim() !== (borrower.national_id ?? "");
  const canSubmit = changed && reason.trim().length >= 3 && fullName.trim().length > 0 && !edit.isPending;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    try {
      await edit.mutateAsync({
        borrowerId: borrower.id,
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        nationalId: nationalId.trim(),
        reason: reason.trim(),
      });
      toast.success("Borrower updated", { description: "The change has been recorded in the edit history." });
      onOpenChange(false);
    } catch (err) {
      toast.error("Could not update the borrower", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="font-display">Edit borrower details</DialogTitle>
            <DialogDescription>
              Fix a misentry. Nothing is deleted: the old values stay in the edit history.
              {borrower.email ? " Changing the email also changes the borrower's login email." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="eb-name">Full name</Label>
            <Input id="eb-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="eb-phone">Phone</Label>
              <Input id="eb-phone" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="eb-id">National ID</Label>
              <Input id="eb-id" value={nationalId} onChange={(e) => setNationalId(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="eb-email">Email</Label>
            <Input id="eb-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="eb-reason">Reason for the correction</Label>
            <Input
              id="eb-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Name misspelt at sign-up"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {edit.isPending ? "Saving…" : "Save changes"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
