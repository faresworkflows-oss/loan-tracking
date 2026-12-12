import { useSearchParams } from "react-router-dom";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/auth";
import { UNASSIGNED, useBranches } from "@/lib/branches";

const ALL = "all";

/**
 * The branch chosen in the page's ?branch= filter (super admin only). `matches` tells whether a
 * row's branch passes the filter; with no filter everything passes.
 */
export function useBranchFilter() {
  const { role } = useAuth();
  const [params, setParams] = useSearchParams();
  const raw = role === "super_admin" ? params.get("branch") : null;
  const value = raw ?? ALL;

  function setValue(next: string) {
    const updated = new URLSearchParams(params);
    if (next === ALL) updated.delete("branch");
    else updated.set("branch", next);
    setParams(updated, { replace: true });
  }

  function matches(branchId: string | null | undefined) {
    if (value === ALL) return true;
    if (value === UNASSIGNED) return !branchId;
    return branchId === value;
  }

  return { value, setValue, matches, active: value !== ALL };
}

/** A small branch dropdown for list pages. Only the super admin sees it. */
export function BranchFilter({ filter }: { filter: ReturnType<typeof useBranchFilter> }) {
  const { role } = useAuth();
  const { data: branches } = useBranches();
  if (role !== "super_admin" || !branches || branches.length === 0) return null;

  return (
    <Select value={filter.value} onValueChange={filter.setValue}>
      <SelectTrigger className="w-[190px]" aria-label="Branch">
        <SelectValue placeholder="All branches" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>All branches</SelectItem>
        {branches.map((b) => (
          <SelectItem key={b.id} value={b.id}>
            {b.name}
            {b.active ? "" : " (closed)"}
          </SelectItem>
        ))}
        <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
      </SelectContent>
    </Select>
  );
}
