import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { AdminLayout, PageHeader, Panel, TableWrap, Th } from "@/components/admin-layout";
import { BorrowerStatement } from "@/components/borrower-statement";
import { EditBorrowerDialog } from "@/components/edit-borrower-dialog";
import { EditHistory } from "@/components/edit-history";
import { PaymentStatusBadge, RecordedBy } from "@/components/payment-status";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { formatDate, formatKES } from "@/lib/format";
import {
  channelLabel,
  paymentDate,
  paymentRef,
  useBorrower,
  useLoansForBorrower,
  usePaymentsForBorrower,
  loanOutstanding,
  loanTermLabel,
} from "@/lib/data";
import { CorrectBorrowerBranchDialog } from "@/components/branch-correction-dialog";
import { branchName, useBranches } from "@/lib/branches";

export default function BorrowerDetailPage() {
  const { borrowerId } = useParams<{ borrowerId: string }>();
  const { data: borrower, isLoading: borrowerLoading } = useBorrower(borrowerId);
  const { data: theirLoans } = useLoansForBorrower(borrowerId);
  const { data: theirPayments } = usePaymentsForBorrower(borrowerId);
  const [editOpen, setEditOpen] = useState(false);
  const [branchOpen, setBranchOpen] = useState(false);
  const { data: branches } = useBranches();
  const hasBranches = (branches ?? []).length > 0;
  const isSuperAdmin = useAuth().role === "super_admin";

  if (borrowerLoading) {
    return (
      <AdminLayout>
        <PageHeader eyebrow="Book" title="Loading…" />
      </AdminLayout>
    );
  }

  if (!borrower) {
    return (
      <AdminLayout>
        <PageHeader eyebrow="Book" title="Borrower not found" />
      </AdminLayout>
    );
  }

  const loans = theirLoans ?? [];
  const payments = theirPayments ?? [];
  const owed = loans.reduce((s, l) => s + loanOutstanding(l), 0);

  return (
    <AdminLayout>
      <PageHeader
        eyebrow={
          hasBranches
            ? `Borrower detail · ${branchName(branches, borrower.branch_id)}`
            : "Borrower detail"
        }
        title={borrower.full_name}
        action={
          <div className="flex items-center gap-5">
            {isSuperAdmin ? (
              <Button variant="outline" onClick={() => setEditOpen(true)}>
                Edit details
              </Button>
            ) : null}
            {isSuperAdmin && hasBranches ? (
              <Button variant="outline" onClick={() => setBranchOpen(true)}>
                Change branch
              </Button>
            ) : null}
            <div className="text-right">
              <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">
                Total owed
              </p>
              <p className="font-mono text-2xl font-bold tracking-tight tabular-nums">
                {formatKES(owed)}
              </p>
            </div>
          </div>
        }
      />

      <div className="space-y-6 p-6 md:p-8">
        <div className="bg-card grid gap-4 rounded-xl p-5 ring-1 ring-white/10 sm:grid-cols-3">
          <div>
            <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">Phone</p>
            <p className="mt-1 font-mono">{borrower.phone}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">Email</p>
            <p className="mt-1 font-mono text-sm break-all">{borrower.email ?? "—"}</p>
          </div>
          <div>
            <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">
              National ID
            </p>
            <p className="mt-1 font-mono">{borrower.national_id ?? "—"}</p>
          </div>
        </div>

        <Panel title="Loans" meta={`${loans.length} total`}>
          <TableWrap>
            <thead>
              <tr className="border-b">
                <Th>Loan</Th>
                <Th right>Principal</Th>
                <Th right>Outstanding</Th>
                <Th>Term</Th>
                <Th right>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loans.map((l) => (
                <tr key={l.id} className="ledger-row">
                  <td className="px-5 py-3">
                    <Link
                      to={`/loans/${l.id}`}
                      className="text-muted-foreground hover:text-coral font-mono"
                    >
                      {l.ref}
                    </Link>
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums">
                    {formatKES(l.principal)}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums">
                    {formatKES(loanOutstanding(l))}
                  </td>
                  <td className="text-muted-foreground px-5 py-3">{loanTermLabel(l)}</td>
                  <td className="px-5 py-3 text-right">
                    <StatusBadge status={l.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Panel>

        <BorrowerStatement borrower={borrower} loans={loans} payments={payments} />

        <Panel title="Payment history" meta={`${payments.length} payments`}>
          <TableWrap>
            <thead>
              <tr className="border-b">
                <Th>Receipt</Th>
                <Th right>Amount</Th>
                <Th>Channel</Th>
                <Th>Date</Th>
                <Th>Recorded by</Th>
                <Th right>Status</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {payments.map((p) => (
                <tr key={p.id} className="ledger-row">
                  <td className="text-muted-foreground px-5 py-3 font-mono">
                    {paymentRef(p) ?? "—"}
                  </td>
                  <td className="px-5 py-3 text-right font-mono tabular-nums">
                    {formatKES(p.amount)}
                  </td>
                  <td className="text-muted-foreground px-5 py-3 font-mono text-xs">
                    {channelLabel(p.channel)}
                  </td>
                  <td className="text-muted-foreground px-5 py-3">{formatDate(paymentDate(p))}</td>
                  <td className="px-5 py-3">
                    <RecordedBy p={p} />
                  </td>
                  <td className="px-5 py-3 text-right">
                    <PaymentStatusBadge p={p} />
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        </Panel>
        {isSuperAdmin ? <EditHistory entity="borrower" entityId={borrower.id} /> : null}
      </div>
      {isSuperAdmin ? (
        <EditBorrowerDialog borrower={borrower} open={editOpen} onOpenChange={setEditOpen} />
      ) : null}
      {isSuperAdmin ? (
        <CorrectBorrowerBranchDialog
          borrower={borrower}
          loans={loans}
          open={branchOpen}
          onClose={() => setBranchOpen(false)}
        />
      ) : null}
    </AdminLayout>
  );
}
