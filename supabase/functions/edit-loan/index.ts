// edit-loan — super admin only. Corrects a loan amount, start date or borrower. Nothing is deleted.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

// Returns the signed-in super admin, or a Response to send back.
async function requireSuperAdmin(req: Request, admin: ReturnType<typeof createClient>) {
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  if (!token) return json({ error: "Not signed in" }, 401);
  const { data: u, error } = await admin.auth.getUser(token);
  if (error || !u?.user) return json({ error: "Not signed in" }, 401);
  const { data: row } = await admin.from("admins").select("role, active").eq("id", u.user.id).maybeSingle();
  if (!row || row.role !== "super_admin" || row.active === false) return json({ error: "Only a super admin can do this" }, 403);
  return u.user;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const who = await requireSuperAdmin(req, admin);
  if (who instanceof Response) return who;

  let b: any;
  try { b = await req.json(); } catch { return json({ error: "Invalid request" }, 400); }
  const principal = b.principal === undefined || b.principal === null || b.principal === "" ? null : Number(b.principal);
  if (principal !== null && !Number.isFinite(principal)) return json({ error: "Amount is not a number" }, 400);

  const { data, error } = await admin.rpc("edit_loan", {
    p_loan_id: b.loan_id,
    p_principal: principal,
    p_start_date: b.start_date || null,
    p_borrower_id: b.borrower_id || null,
    p_actor: who.id,
    p_reason: b.reason ?? "",
  });
  if (error) return json({ error: error.message }, error.code === "P0001" ? 400 : 500);
  return json(data);
});
