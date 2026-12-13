import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { staffLabel, type StaffMember } from "@/lib/data";

/** Opens an employee's dashboard, read only, exactly as they see it. Super admin only. */
export function useOpenStaffDashboard() {
  const { startViewingAs } = useAuth();
  const navigate = useNavigate();
  return (member: Pick<StaffMember, "id" | "full_name" | "email">) => {
    startViewingAs({ id: member.id, name: staffLabel(member) });
    navigate("/");
  };
}

/** A staff member's name that opens their dashboard when clicked. */
export function StaffDashboardLink({
  member,
  className,
}: {
  member: Pick<StaffMember, "id" | "full_name" | "email" | "role">;
  className?: string;
}) {
  const open = useOpenStaffDashboard();
  const { session } = useAuth();
  if (member.id === session?.user.id) {
    return <span className={className}>{staffLabel(member)}</span>;
  }
  return (
    <button
      type="button"
      onClick={() => open(member)}
      title={`Open ${staffLabel(member)}'s dashboard (read only)`}
      className={`hover:text-coral text-left underline-offset-2 hover:underline ${className ?? ""}`}
    >
      {staffLabel(member)}
    </button>
  );
}

/** Shown on every page while viewing an employee's dashboard. */
export function ViewingAsBanner() {
  const { viewingAs, stopViewingAs } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  if (!viewingAs) return null;

  function exit() {
    stopViewingAs();
    // The staff list is only loaded for the super admin; fetch it again now we're back.
    queryClient.invalidateQueries({ queryKey: ["staff"] });
    navigate("/staff");
  }

  return (
    <div
      role="status"
      className="bg-coral text-ink sticky top-0 z-40 flex flex-wrap items-center justify-between gap-3 px-6 py-2.5 text-sm md:px-8"
    >
      <p>
        Viewing <span className="font-semibold">{viewingAs.name}</span>'s dashboard ·{" "}
        <span className="font-semibold">read only</span>. You see exactly what they see.
      </p>
      <Button size="sm" variant="secondary" onClick={exit}>
        Exit
      </Button>
    </div>
  );
}
