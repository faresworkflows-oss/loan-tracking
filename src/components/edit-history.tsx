import { Panel } from "@/components/admin-layout";
import { formatKES } from "@/lib/format";
import { useRecordEdits } from "@/lib/corrections";

const LABELS: Record<string, string> = {
  principal: "Amount",
  total_payable: "Total payable",
  installment: "Installment",
  start_date: "Start date",
  borrower_id: "Borrower",
  full_name: "Name",
  phone: "Phone",
  email: "Email",
  national_id: "National ID",
};
const MONEY = new Set(["principal", "total_payable", "installment"]);

function show(key: string, v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (MONEY.has(key)) return formatKES(Number(v));
  if (key === "borrower_id") return "another borrower";
  return String(v);
}

/** Who corrected what, when and why. Super admin only (the database enforces it too). */
export function EditHistory({ entity, entityId }: { entity: "loan" | "borrower"; entityId: string }) {
  const { data } = useRecordEdits(entity, entityId);
  const rows = data ?? [];
  return (
    <Panel title="Edit history" meta={`${rows.length} correction${rows.length === 1 ? "" : "s"}`}>
      {rows.length === 0 ? (
        <p className="text-muted-foreground px-5 py-4 text-sm">No corrections have been made.</p>
      ) : (
        <ul className="divide-y divide-white/5">
          {rows.map((r) => {
            const keys = Object.keys(LABELS).filter(
              (k) => k in r.after && JSON.stringify(r.before[k]) !== JSON.stringify(r.after[k]),
            );
            return (
              <li key={r.id} className="space-y-1 px-5 py-3 text-sm">
                <p className="text-muted-foreground text-xs">
                  {new Date(r.created_at).toLocaleString("en-KE")} · {r.actor_name}
                </p>
                {keys.map((k) => (
                  <p key={k}>
                    <span className="text-muted-foreground">{LABELS[k]}:</span>{" "}
                    <span className="font-mono">{show(k, r.before[k])}</span> →{" "}
                    <span className="font-mono font-semibold">{show(k, r.after[k])}</span>
                  </p>
                ))}
                <p className="text-muted-foreground italic">Reason: {r.reason}</p>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
