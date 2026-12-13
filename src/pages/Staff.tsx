import { useState } from "react";
import { toast } from "sonner";
import { AdminLayout, PageHeader, Panel, TableWrap, Th } from "@/components/admin-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ResetPasswordDialog, type ResetTarget } from "@/components/reset-password-dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { StaffDashboardLink } from "@/components/view-as";
import { branchName, useBranches, useSetStaffBranch } from "@/lib/branches";
import { useAuth } from "@/lib/auth";
import { formatKES } from "@/lib/format";
import { staffLabel, useManageStaff, usePerformance, type OfficerPerformance } from "@/lib/data";

function AddEmployeeDialog() {
  const [open, setOpen] = useState(false);
  const [issued, setIssued] = useState<{ email: string; password: string } | null>(null);
  const manageStaff = useManageStaff();

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email"));
    try {
      const result = await manageStaff.mutateAsync({
        action: "create",
        full_name: String(form.get("full_name")),
        phone: String(form.get("phone")),
        email,
      });
      setIssued({ email, password: result.temp_password ?? "" });
    } catch (err) {
      toast.error("Could not add employee", { description: (err as Error).message });
    }
  }

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (!next) setIssued(null);
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button>Add employee</Button>
      </DialogTrigger>
      <DialogContent>
        {issued ? (
          <>
            <DialogHeader>
              <DialogTitle className="font-display">Employee added</DialogTitle>
              <DialogDescription>
                A text with these login details has been sent to their phone. The password is shown
                only once here and can't be retrieved later.
              </DialogDescription>
            </DialogHeader>
            <div className="bg-muted/40 space-y-2 rounded-lg p-4 text-sm ring-1 ring-white/10">
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Login email</span>
                <span className="font-mono">{issued.email}</span>
              </div>
              <div className="flex justify-between gap-4">
                <span className="text-muted-foreground">Temporary password</span>
                <span className="font-mono font-bold">{issued.password}</span>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={() => handleOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-display">Add employee</DialogTitle>
              <DialogDescription>
                They'll sign in at the same login page and see only the clients assigned to them.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="staff_full_name">Full name</Label>
                <Input id="staff_full_name" name="full_name" required placeholder="Jane Wanjiru" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="staff_phone">Phone</Label>
                <Input id="staff_phone" name="phone" required placeholder="+254712345678" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="staff_email">Email (used to log in)</Label>
                <Input
                  id="staff_email"
                  name="email"
                  type="email"
                  required
                  placeholder="name@example.co.ke"
                />
              </div>
              <DialogFooter>
                <Button type="submit" disabled={manageStaff.isPending}>
                  {manageStaff.isPending ? "Adding…" : "Add employee"}
                </Button>
              </DialogFooter>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OwnerPicker({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (id: string) => void;
  options: OfficerPerformance[];
}) {
  const { session } = useAuth();
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger>
        <SelectValue placeholder="Choose who takes over" />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.id} value={o.id}>
            {staffLabel(o)}
            {o.id === session?.user.id ? " (you)" : o.role === "super_admin" ? " (admin)" : ""}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function DeactivateDialog({
  member,
  others,
  onClose,
}: {
  member: OfficerPerformance | null;
  others: OfficerPerformance[];
  onClose: () => void;
}) {
  const [target, setTarget] = useState("");
  const manageStaff = useManageStaff();
  const needsOwner = (member?.clients ?? 0) > 0;

  async function confirm() {
    if (!member) return;
    try {
      await manageStaff.mutateAsync({
        action: "deactivate",
        staff_id: member.id,
        ...(needsOwner ? { reassign_to: target } : {}),
      });
      toast.success(`${staffLabel(member)} deactivated`);
      setTarget("");
      onClose();
    } catch (err) {
      toast.error("Could not deactivate", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={!!member} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">Deactivate {staffLabel(member)}?</DialogTitle>
          <DialogDescription>
            They will no longer be able to sign in. You can reactivate them later.
            {needsOwner
              ? ` They currently own ${member?.clients} client(s), who must be handed to someone else.`
              : ""}
          </DialogDescription>
        </DialogHeader>
        {needsOwner ? (
          <div className="space-y-2">
            <Label>New owner for their clients</Label>
            <OwnerPicker value={target} onChange={setTarget} options={others} />
          </div>
        ) : null}
        <DialogFooter>
          <Button
            variant="destructive"
            onClick={confirm}
            disabled={manageStaff.isPending || (needsOwner && !target)}
          >
            {manageStaff.isPending ? "Working…" : "Deactivate"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReassignDialog({
  member,
  others,
  onClose,
}: {
  member: OfficerPerformance | null;
  others: OfficerPerformance[];
  onClose: () => void;
}) {
  const [target, setTarget] = useState("");
  const manageStaff = useManageStaff();

  async function confirm() {
    if (!member || !target) return;
    try {
      const result = await manageStaff.mutateAsync({
        action: "reassign",
        from_officer_id: member.id,
        to_officer_id: target,
      });
      toast.success(`Moved ${result.moved ?? 0} client(s)`);
      setTarget("");
      onClose();
    } catch (err) {
      toast.error("Could not move clients", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={!!member} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">Move {staffLabel(member)}'s clients</DialogTitle>
          <DialogDescription>
            All {member?.clients} of their clients move to the person you choose. Loans keep a
            record of who originally created them.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label>Move to</Label>
          <OwnerPicker value={target} onChange={setTarget} options={others} />
        </div>
        <DialogFooter>
          <Button onClick={confirm} disabled={manageStaff.isPending || !target}>
            {manageStaff.isPending ? "Moving…" : "Move clients"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const NO_ONE = "__none__";

/**
 * Give an employee their first branch, transfer them, or correct a wrong branch.
 * Transfer: their clients stay in the old branch (borrowers never change branch) and go to
 * someone there, or to no one. Correction: clients and their loans move with them.
 */
function StaffBranchDialog({
  member,
  staff,
  onClose,
}: {
  member: OfficerPerformance | null;
  staff: OfficerPerformance[];
  onClose: () => void;
}) {
  const { data: branches } = useBranches();
  const setStaffBranch = useSetStaffBranch();
  const [branchId, setBranchId] = useState("");
  const [mode, setMode] = useState<"transfer" | "correction">("transfer");
  const [handover, setHandover] = useState("");
  const [reason, setReason] = useState("");

  const first = !member?.branch_id;
  const open = (branches ?? []).filter((b) => b.active && b.id !== member?.branch_id);
  const oldBranchStaff = staff.filter(
    (r) => r.active && r.id !== member?.id && r.branch_id === member?.branch_id,
  );
  const clients = member?.clients ?? 0;
  const needsHandover = !first && mode === "transfer" && clients > 0;

  function close() {
    setBranchId("");
    setMode("transfer");
    setHandover("");
    setReason("");
    onClose();
  }

  async function confirm() {
    if (!member || !branchId) return;
    try {
      await setStaffBranch.mutateAsync({
        staffId: member.id,
        branchId,
        ...(first
          ? {}
          : {
              mode,
              handoverTo: needsHandover && handover !== NO_ONE ? handover : null,
              reason,
            }),
      });
      const to = branchName(branches, branchId);
      toast.success(
        first
          ? `${staffLabel(member)} is now in ${to}`
          : mode === "transfer"
            ? `${staffLabel(member)} transferred to ${to}`
            : `${staffLabel(member)}'s branch corrected to ${to}`,
      );
      close();
    } catch (err) {
      toast.error("Could not change the branch", { description: (err as Error).message });
    }
  }

  const canConfirm =
    !!branchId &&
    (first || reason.trim().length >= 3) &&
    (!needsHandover || !!handover) &&
    !setStaffBranch.isPending;

  return (
    <Dialog open={!!member} onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">
            {first ? `Set ${staffLabel(member)}'s branch` : `Change ${staffLabel(member)}'s branch`}
          </DialogTitle>
          <DialogDescription>
            {first
              ? clients > 0
                ? `Their ${clients} current client(s) and those clients' loans will be in this branch too.`
                : "New clients they add will be in this branch."
              : `Currently in ${branchName(branches, member?.branch_id)}.`}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {first ? null : (
            <RadioGroup
              value={mode}
              onValueChange={(v) => setMode(v as "transfer" | "correction")}
              className="space-y-2"
            >
              <label className="flex items-start gap-3 text-sm">
                <RadioGroupItem value="transfer" className="mt-0.5" />
                <span>
                  <span className="font-medium">Transfer</span>
                  <span className="text-muted-foreground block text-xs">
                    They move to a new branch. Their clients and loans stay in{" "}
                    {branchName(branches, member?.branch_id)}.
                  </span>
                </span>
              </label>
              <label className="flex items-start gap-3 text-sm">
                <RadioGroupItem value="correction" className="mt-0.5" />
                <span>
                  <span className="font-medium">Correct a mistake</span>
                  <span className="text-muted-foreground block text-xs">
                    They were put in the wrong branch. Their clients and those clients' loans move
                    with them.
                  </span>
                </span>
              </label>
            </RadioGroup>
          )}

          <div className="space-y-2">
            <Label>{first ? "Branch" : "New branch"}</Label>
            <Select value={branchId} onValueChange={setBranchId}>
              <SelectTrigger>
                <SelectValue placeholder={open.length ? "Choose a branch" : "Add a branch first"} />
              </SelectTrigger>
              <SelectContent>
                {open.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {needsHandover ? (
            <div className="space-y-2">
              <Label>Who takes over their {clients} client(s)?</Label>
              <Select value={handover} onValueChange={setHandover}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose someone in the same branch" />
                </SelectTrigger>
                <SelectContent>
                  {oldBranchStaff.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {staffLabel(o)}
                    </SelectItem>
                  ))}
                  <SelectItem value={NO_ONE}>No one for now (clients become unassigned)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          ) : null}

          {first ? null : (
            <div className="space-y-2">
              <Label htmlFor="branch_reason">Reason</Label>
              <Input
                id="branch_reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  mode === "transfer"
                    ? "e.g. Moved to open the new branch"
                    : "e.g. Entered in the wrong branch"
                }
              />
            </div>
          )}
        </div>

        <DialogFooter>
          <Button onClick={confirm} disabled={!canConfirm}>
            {setStaffBranch.isPending
              ? "Saving…"
              : first
                ? "Set branch"
                : mode === "transfer"
                  ? "Transfer"
                  : "Correct branch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function StaffPage() {
  const { session } = useAuth();
  const { isLoading, rows } = usePerformance();
  const manageStaff = useManageStaff();
  const [deactivating, setDeactivating] = useState<OfficerPerformance | null>(null);
  const [reassigning, setReassigning] = useState<OfficerPerformance | null>(null);
  const [resetting, setResetting] = useState<ResetTarget | null>(null);
  const [changingBranch, setChangingBranch] = useState<OfficerPerformance | null>(null);
  const { data: branches } = useBranches();
  const hasBranches = (branches ?? []).length > 0;

  const activeStaff = rows.filter((r) => r.active);
  // Clients can only go to someone in the same branch (borrowers never change branch).
  const othersFor = (member: OfficerPerformance | null) =>
    activeStaff.filter(
      (r) =>
        r.id !== member?.id &&
        (!member?.branch_id || !r.branch_id || r.branch_id === member.branch_id),
    );

  async function reactivate(member: OfficerPerformance) {
    try {
      await manageStaff.mutateAsync({ action: "reactivate", staff_id: member.id });
      toast.success(`${staffLabel(member)} reactivated`);
    } catch (err) {
      toast.error("Could not reactivate", { description: (err as Error).message });
    }
  }

  return (
    <AdminLayout>
      <PageHeader eyebrow="Team" title="Staff" action={<AddEmployeeDialog />} />
      <div className="p-6 md:p-8">
        <p className="text-muted-foreground mb-4 text-sm">
          Click a name to open that person's dashboard, read only, exactly as they see it.
          {hasBranches ? null : " Add branches on the Branches page to put staff in branches."}
        </p>
        <Panel title="Employees" meta={`${activeStaff.length} active`}>
          <TableWrap>
            <thead>
              <tr className="border-b">
                <Th>Name</Th>
                <Th>Branch</Th>
                <Th>Phone</Th>
                <Th right>Clients</Th>
                <Th right>Active loans</Th>
                <Th right>Outstanding</Th>
                <Th right>Collected (month)</Th>
                <Th right>Overdue</Th>
                <Th right>Status</Th>
                <Th right>Actions</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {isLoading ? (
                <tr>
                  <td colSpan={10} className="text-muted-foreground px-5 py-8 text-center">
                    Loading…
                  </td>
                </tr>
              ) : (
                rows.map((m) => (
                  <tr key={m.id} className="ledger-row">
                    <td className="px-5 py-3">
                      <p className="font-medium">
                        <StaffDashboardLink member={m} />
                        {m.id === session?.user.id ? (
                          <span className="text-muted-foreground ml-2 text-xs">(you)</span>
                        ) : null}
                      </p>
                      <p className="text-muted-foreground text-xs">
                        {m.role === "super_admin" ? "Super admin" : "Employee"}
                        {m.email ? ` · ${m.email}` : ""}
                      </p>
                    </td>
                    <td className="px-5 py-3">
                      {m.branch_id ? (
                        branchName(branches, m.branch_id)
                      ) : (
                        <span className="text-muted-foreground">No branch</span>
                      )}
                    </td>
                    <td className="text-muted-foreground px-5 py-3 font-mono">{m.phone ?? "—"}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">{m.clients}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">{m.activeLoans}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">
                      {formatKES(m.outstanding)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">
                      {formatKES(m.collectedThisMonth)}
                    </td>
                    <td
                      className={`px-5 py-3 text-right font-mono tabular-nums ${
                        m.overdueLoans > 0 ? "text-coral" : ""
                      }`}
                    >
                      {m.overdueLoans}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <StatusBadge status={m.active ? "active" : "inactive"} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex flex-wrap justify-end gap-2">
                        {m.active && hasBranches ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => setChangingBranch(m)}
                          >
                            {m.branch_id ? "Change branch" : "Set branch"}
                          </Button>
                        ) : null}
                        {m.active && m.clients > 0 && othersFor(m).length > 0 ? (
                          <Button size="sm" variant="secondary" onClick={() => setReassigning(m)}>
                            Move clients
                          </Button>
                        ) : null}
                        {m.active && m.role !== "super_admin" ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() =>
                              setResetting({ kind: "staff", id: m.id, name: staffLabel(m) })
                            }
                          >
                            Reset password
                          </Button>
                        ) : null}
                        {m.active && m.role !== "super_admin" ? (
                          <Button size="sm" variant="secondary" onClick={() => setDeactivating(m)}>
                            Deactivate
                          </Button>
                        ) : null}
                        {!m.active ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={manageStaff.isPending}
                            onClick={() => reactivate(m)}
                          >
                            Reactivate
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </TableWrap>
        </Panel>
      </div>

      <DeactivateDialog
        member={deactivating}
        others={othersFor(deactivating)}
        onClose={() => setDeactivating(null)}
      />
      <ResetPasswordDialog target={resetting} onClose={() => setResetting(null)} />
      <StaffBranchDialog
        member={changingBranch}
        staff={rows}
        onClose={() => setChangingBranch(null)}
      />
      <ReassignDialog
        member={reassigning}
        others={othersFor(reassigning)}
        onClose={() => setReassigning(null)}
      />
    </AdminLayout>
  );
}
