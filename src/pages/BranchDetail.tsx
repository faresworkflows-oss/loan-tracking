import { Link, useParams } from "react-router-dom";
import { AdminLayout, PageHeader, Panel, TableWrap, Th } from "@/components/admin-layout";
import { PeriodPicker, usePeriod } from "@/components/period-picker";
import { StaffDashboardLink } from "@/components/view-as";
import { Button } from "@/components/ui/button";
import { UNASSIGNED, formatPercent, useBranchStats } from "@/lib/branches";
import { formatKES } from "@/lib/format";
import { usePerformance } from "@/lib/data";

function Stat({
  label,
  value,
  note,
  coral,
}: {
  label: string;
  value: string;
  note?: string;
  coral?: boolean;
}) {
  return (
    <div className="bg-card rounded-xl p-5 ring-1 ring-white/10">
      <p className="text-muted-foreground text-[11px] tracking-[0.15em] uppercase">{label}</p>
      <p
        className={`mt-3 font-mono text-2xl font-bold tracking-tight tabular-nums ${
          coral ? "text-coral" : ""
        }`}
      >
        {value}
      </p>
      {note ? <p className="text-muted-foreground mt-2 text-xs">{note}</p> : null}
    </div>
  );
}

export default function BranchDetailPage() {
  const { branchId = "" } = useParams();
  const periodState = usePeriod();
  const { isLoading, rows } = useBranchStats(periodState.period);
  const { rows: people } = usePerformance();
  const row = rows.find((r) => r.key === branchId);
  const staff = people.filter((m) =>
    branchId === UNASSIGNED ? !m.branch_id : m.branch_id === branchId,
  );
  const filterParam = `?branch=${encodeURIComponent(branchId)}`;

  if (isLoading) {
    return (
      <AdminLayout>
        <PageHeader eyebrow="Branch" title="Loading…" />
      </AdminLayout>
    );
  }

  if (!row) {
    return (
      <AdminLayout>
        <PageHeader eyebrow="Branch" title="Branch not found" />
        <div className="p-6 md:p-8">
          <Button asChild variant="secondary">
            <Link to="/branches">Back to branches</Link>
          </Button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <PageHeader
        eyebrow={row.location ? `Branch · ${row.location}` : "Branch"}
        title={`${row.name}${row.active ? "" : " (closed)"}`}
        action={
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="secondary">
              <Link to={`/loans${filterParam}`}>Loans</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link to={`/dues${filterParam}`}>Dues</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link to={`/payments${filterParam}`}>Payments</Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-6 p-6 md:p-8">
        <PeriodPicker state={periodState} />

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat
            label="Outstanding"
            value={formatKES(row.outstanding)}
            note={`Principal ${formatKES(row.outstandingPrincipal)} · interest ${formatKES(row.outstandingInterest)} · penalties ${formatKES(row.outstandingPenalties)}`}
          />
          <Stat label="Collected" value={formatKES(row.collected)} note="In the period" />
          <Stat
            label="Collection rate"
            value={formatPercent(row.collectionRate)}
            note={`Of ${formatKES(row.expected)} due in the period`}
          />
          <Stat
            label="Lent"
            value={formatKES(row.issuedAmount)}
            note={`${row.issuedCount} loan(s) in the period`}
          />
          <Stat
            label="Past due"
            value={formatKES(row.pastDueAmount)}
            coral={row.pastDueCount > 0}
            note={`${row.pastDueCount} installment(s) more than 3 days late`}
          />
          <Stat
            label="In grace"
            value={formatKES(row.inGraceAmount)}
            note={`${row.inGraceCount} installment(s) 1–3 days late`}
          />
          <Stat
            label="PAR 30"
            value={formatPercent(row.par30)}
            coral={(row.par30 ?? 0) > 0}
            note="Outstanding on loans over 30 days late"
          />
          <Stat
            label="Penalties charged"
            value={formatKES(row.penaltiesCharged)}
            note="In the period"
          />
          <Stat
            label="Active loans"
            value={String(row.activeLoans)}
            note={`${row.completed} repaid in the period`}
          />
          <Stat label="Borrowers" value={String(row.borrowers)} />
          <Stat label="Staff" value={String(row.staff)} />
        </div>

        <Panel title="Staff in this branch" meta={`${staff.filter((s) => s.active).length} active`}>
          <TableWrap>
            <thead>
              <tr className="border-b">
                <Th>Name</Th>
                <Th right>Clients</Th>
                <Th right>Active loans</Th>
                <Th right>Outstanding</Th>
                <Th right>Collected (month)</Th>
                <Th right>Overdue</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {staff.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-muted-foreground px-5 py-8 text-center">
                    No staff in this branch.
                  </td>
                </tr>
              ) : (
                staff.map((m) => (
                  <tr key={m.id} className="ledger-row">
                    <td className="px-5 py-3">
                      <StaffDashboardLink member={m} className="font-medium" />
                      {m.active ? null : (
                        <span className="text-muted-foreground ml-2 text-xs">(inactive)</span>
                      )}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">{m.clients}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">{m.activeLoans}</td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">
                      {formatKES(m.outstanding)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums">
                      {formatKES(m.collectedThisMonth)}
                    </td>
                    <td
                      className={`px-5 py-3 text-right font-mono tabular-nums ${m.overdueLoans > 0 ? "text-coral" : ""}`}
                    >
                      {m.overdueLoans}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </TableWrap>
        </Panel>
        <p className="text-muted-foreground text-xs">
          An employee's figures cover their clients today, whichever branch those loans count for.
        </p>
      </div>
    </AdminLayout>
  );
}
