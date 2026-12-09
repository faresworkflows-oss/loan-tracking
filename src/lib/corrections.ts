import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "./supabaseClient";

/** Edge functions explain 4xx errors in a JSON body; supabase-js only exposes a generic message. */
async function explainFunctionError(error: unknown): Promise<Error> {
  const context = (error as { context?: unknown }).context;
  if (context instanceof Response) {
    try {
      const body = await context.clone().json();
      if (body?.error) return new Error(String(body.error));
    } catch {
      /* fall through to the generic message */
    }
  }
  return error instanceof Error ? error : new Error("Request failed");
}

/* ── Corrections (super admin only; nothing is deleted, every edit is logged) ── */

export interface RecordEdit {
  id: string;
  entity: "loan" | "borrower";
  entity_id: string;
  action: string;
  actor: string | null;
  actor_name: string;
  reason: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  created_at: string;
}

/** The history of corrections for one loan or borrower, newest first. Super admin only. */
export function useRecordEdits(entity: "loan" | "borrower", entityId: string | undefined, enabled = true) {
  return useQuery({
    queryKey: ["record_edits", entity, entityId],
    enabled: enabled && !!entityId,
    queryFn: async (): Promise<RecordEdit[]> => {
      const { data, error } = await supabase
        .from("record_edits")
        .select("*")
        .eq("entity", entity)
        .eq("entity_id", entityId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      const ids = [...new Set((data ?? []).map((r) => r.actor).filter(Boolean))] as string[];
      const names = new Map<string, string>();
      if (ids.length) {
        const { data: admins } = await supabase.from("admins").select("id, full_name, email").in("id", ids);
        for (const a of admins ?? []) names.set(a.id, a.full_name ?? a.email ?? "Admin");
      }
      return (data ?? []).map((r) => ({ ...r, actor_name: (r.actor && names.get(r.actor)) || "Admin" }));
    },
  });
}

export function useEditLoan() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      loanId: string;
      principal?: number;
      startDate?: string;
      borrowerId?: string;
      reason: string;
    }) => {
      const { data, error } = await supabase.functions.invoke("edit-loan", {
        body: {
          loan_id: input.loanId,
          principal: input.principal,
          start_date: input.startDate,
          borrower_id: input.borrowerId,
          reason: input.reason,
        },
      });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["borrowers"] });
      queryClient.invalidateQueries({ queryKey: ["payments"] });
      queryClient.invalidateQueries({ queryKey: ["record_edits"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}

export function useEditBorrower() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      borrowerId: string;
      fullName?: string;
      phone?: string;
      email?: string;
      nationalId?: string;
      reason: string;
    }) => {
      const { data, error } = await supabase.functions.invoke("edit-borrower", {
        body: {
          borrower_id: input.borrowerId,
          full_name: input.fullName,
          phone: input.phone,
          email: input.email,
          national_id: input.nationalId,
          reason: input.reason,
        },
      });
      if (error) throw await explainFunctionError(error);
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["borrowers"] });
      queryClient.invalidateQueries({ queryKey: ["loans"] });
      queryClient.invalidateQueries({ queryKey: ["record_edits"] });
      queryClient.invalidateQueries({ queryKey: ["activity"] });
    },
  });
}
