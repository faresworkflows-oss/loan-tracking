import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { AdminLayout, PageHeader, Panel, TableWrap, Th } from "@/components/admin-layout";
import { PeriodPicker, usePeriod } from "@/components/period-picker";
import { StatusBadge } from "@/components/status-badge";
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
import {
  UNASSIGNED,
  formatPercent,
  useBranchStats,
  useCreateBranch,
  useUpdateBranch,
  type Branch,
  type BranchStats,
} from "@/lib/branches";
import { formatKES } from "@/lib/format";

/** Add a branch, or edit one when `branch` is given. */
function BranchDialog({
  open,
  branch,
  onClose,
}: {
  open: boolean;
  branch: Branch | null;
  onClose: () => void;
}) {
  const createBranch = useCreateBranch();
  const updateBranch = useUpdateBranch();
  const working = createBranch.isPending || updateBranch.isPending;

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const location = String(form.get("location") ?? "").trim();
    try {
      if (branch) {
        await updateBranch.mutateAsync({ id: branch.id, name, location });
        toast.success("Branch updated");
      } else {
        await createBranch.mutateAsync({ name, location });
        toast.success(`${name} added`);
      }
      onClose();
    } catch (err) {
      toast.error("Could not save the branch", { description: (err as Error).message });
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !working && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="font-display">
            {branch ? "Edit branch" : "Add branch"}
          </DialogTitle>
          <DialogDescription>
            {branch
              ? "Renaming a branch keeps all its staff, borrowers and loans."
              : "Then give each employee a branch on the Staff page. Their current clients and loans join it automatically."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4" key={branch?.id ?? "new"}>
          <div className="space-y-2">
            <Label htmlFor="branch_name">Name</Label>
            <Input
              id="branch_name"
              name="name"
              required
              minLength={2}
              defaultValue={branch?.name ?? ""}
              placeholder="Nairobi CBD"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="branch_location">Location (optional)</Label>
            <Input
              id="branch_location"
              name="location"
              defaultValue={branch?.location ?? ""}
              placeholder="Moi Avenue"
            />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={working}>
              {working ? "Saving…" : branch ? "Save" : "Add branch"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Num({
  children,
  tone,
}: {
  children: React.ReactNode;
  tone?: "coral" | "muted" | undefined;
}) {
  return (
    <td
      className={`px-5 py-3 text-right font-mono whitespace-nowrap tabular-nums ${
        tone === "coral" ? "text-coral" : tone === "muted" ? "text-muted-foreground" : ""
      }`}
    >
      {children}
    </td>
  );
}

export function branchHref(row: Pick<BranchStats, "key">) {
  return `/branches/${row.key === UNASSIGNED ? UNASSIGNED : row.key}`;
}

function StatsRow({ row, isTotal }: { row: BranchStats; isTotal?: boolean }) {
  return (
    <tr className={isTotal ? "bg-muted/30 font-semibold" : "ledger-row"}>
      <td className="px-5 py-3 whitespace-nowrap">
        {isTotal ? (
          row.name
        ) : (
          <Link to={branchHref(row)} className="hover:text-coral font-medium">
            {row.name}
          </Link>
        )}
        {!isTotal && !row.active ? (
          <span className="text-muted-foreground ml-2 text-xs">(closed)</span>
        ) : null}
      </td>
      <Num>{row.staff}</Num>
      <Num>{row.borrowers}</Num>
      <Num>{row.activeLoans}</Num>
      <Num>
        {row.issuedCount} · {formatKES(row.issuedAmount)}
      </Num>
      <Num>{formatKES(row.outstanding)}</Num>
      <Num>{formatKES(row.collected)}</Num>
      <Num tone="muted">{formatKES(row.expected)}</Num>
      <Num>{formatPercent(row.collectionRate)}</Num>
      <Num tone={row.inGraceCount > 0 ? "coral" : undefined}>
        {row.inGraceCount} · {formatKES(row.inGraceAmount)}
      </Num>
      <Num tone={row.pastDueCount > 0 ? "coral" : undefined}>
        {row.pastDueCount} · {formatKES(row.pastDueAmount)}
      </Num>
      <Num tone={(row.par30 ?? 0) > 0 ? "coral" : undefined}>{formatPercent(row.par30)}</Num>
      <Num>{formatKES(row.penaltiesCharged)}</Num>
      <Num>{row.completed}</Num>
    </tr>
  );
}

export function BranchStatsHead() {
  return (
    <thead>
      <tr className="border-b">
        <Th>Branch</Th>
        <Th right>Staff</Th>
        <Th right>Borrowers</Th>
        <Th right>Active loans</Th>
        <Th right>Lent in period</Th>
        <Th right>Outstanding</Th>
        <Th right>Collected</Th>
        <Th right>Due in period</Th>
        <Th right>Collection rate</Th>
        <Th right>In grace</Th>
        <Th right>Past due</Th>
        <Th right>PAR 30</Th>
        <Th right>Penalties</Th>
        <Th right>Repaid</Th>
      </tr>
    </thead>
  );
}

export default function BranchesPage() {
  const periodState = usePeriod();
  const { isLoading, branches, rows, total } = useBranchStats(periodState.period);
  const updateBranch = useUpdateBranch();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Branch | null>(null);
  const staffIn = (id: string) => rows.find((r) => r.key === id)?.staff ?? 0;

  async function toggleOpen(branch: Branch) {
    try {
      await updateBranch.mutateAsync({ id: branch.id, active: !branch.active });
      toast.success(`${branch.name} ${branch.active ? "closed" : "reopened"}`);
    } catch (err) {
      toast.error("Could not change the branch", { description: (err as Error).message });
    }
  }

  return (
    <AdminLayout>
      <PageHeader
        eyebrow="Branches"
        title="How each branch is doing"
        action={<Button onClick={() => setAdding(true)}>Add branch</Button>}
      />
      <div className="space-y-6 p-6 md:p-8">
        {!isLoading && branches.length === 0 ? (
          <div className="bg-card rounded-xl p-6 text-sm ring-1 ring-white/10">
            <p className="font-display text-lg font-semibold">No branches yet</p>
            <ol className="text-muted-foreground mt-3 list-decimal space-y-1 pl-5">
              <li>Add your branches here.</li>
              <li>
                On the{" "}
                <Link to="/staff" className="text-coral hover:underline">
                  Staff page
                </Link>
                , give each employee their branch.
              </li>
              <li>
                Their current clients and those clients' loans join that branch automatically.
                Borrowers with no employee stay Unassigned.
              </li>
            </ol>
          </div>
        ) : (
          <>
            <PeriodPicker state={periodState} />
            <Panel
              title="Branch performance"
              meta={`${branches.filter((b) => b.active).length} open`}
            >
              <TableWrap>
                <BranchStatsHead />
                <tbody className="divide-y divide-white/5">
                  {isLoading ? (
                    <tr>
                      <td colSpan={14} className="text-muted-foreground px-5 py-8 text-center">
                        Loading…
                      </td>
                    </tr>
                  ) : (
                    <>
                      {rows.map((r) => (
                        <StatsRow key={r.key} row={r} />
                      ))}
                      {rows.length > 1 ? <StatsRow row={total} isTotal /> : null}
                    </>
                  )}
                </tbody>
              </TableWrap>
            </Panel>
            <p className="text-muted-foreground text-xs leading-relaxed">
              <strong>Lent</strong>, <strong>collected</strong>, <strong>due</strong>,{" "}
              <strong>penalties</strong> and <strong>repaid</strong> (loans paid off) cover the
              period chosen. <strong>Collection rate</strong> is how much of what fell due in the
              period has been paid. <strong>In grace</strong>, <strong>past due</strong> and{" "}
              <strong>PAR 30</strong> (share of the outstanding balance on loans more than 30 days
              late) are as of today. Payments count for their loan's branch.
            </p>
          </>
        )}

        {branches.length > 0 ? (
          <Panel title="Manage branches" meta={`${branches.length} total`}>
            <TableWrap>
              <thead>
                <tr className="border-b">
                  <Th>Branch</Th>
                  <Th>Location</Th>
                  <Th right>Staff</Th>
                  <Th right>Status</Th>
                  <Th right>Actions</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {branches.map((b) => (
                  <tr key={b.id} className="ledger-row">
                    <td className="px-5 py-3 font-medium">{b.name}</td>
                    <td className="text-muted-foreground px-5 py-3">{b.location ?? "—"}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">{staffIn(b.id)}</td>
                    <td className="px-5 py-3 text-right">
                      <StatusBadge status={b.active ? "active" : "inactive"} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="secondary" onClick={() => setEditing(b)}>
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={updateBranch.isPending}
                          onClick={() => toggleOpen(b)}
                        >
                          {b.active ? "Close" : "Reopen"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          </Panel>
        ) : null}
      </div>

      <BranchDialog open={adding} branch={null} onClose={() => setAdding(false)} />
      <BranchDialog open={!!editing} branch={editing} onClose={() => setEditing(null)} />
    </AdminLayout>
  );
}
