// edit-borrower — super admin only. Edits name, phone, email and ID number. Nothing is deleted.
// If the borrower has a login, the login email is changed too (and put back if the save fails).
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
  const { data: cur } = await admin.from("borrowers").select("id, email, auth_user_id").eq("id", b.borrower_id).maybeSingle();
  if (!cur) return json({ error: "Borrower not found" }, 404);

  const newEmail = typeof b.email === "string" ? b.email.trim().toLowerCase() : null;
  const emailChanges = newEmail !== null && newEmail !== "" && newEmail !== (cur.email ?? "").toLowerCase();
  let authChanged = false;

  if (emailChanges && cur.auth_user_id) {
    const { error } = await admin.auth.admin.updateUserById(cur.auth_user_id, { email: newEmail!, email_confirm: true });
    if (error) return json({ error: "Could not change the login email: " + error.message }, 400);
    authChanged = true;
  }

  const { data, error } = await admin.rpc("edit_borrower", {
    p_borrower_id: b.borrower_id,
    p_full_name: b.full_name ?? null,
    p_phone: b.phone ?? null,
    p_email: b.email ?? null,
    p_national_id: b.national_id ?? null,
    p_actor: who.id,
    p_reason: b.reason ?? "",
  });
  if (error) {
    if (authChanged && cur.email) await admin.auth.admin.updateUserById(cur.auth_user_id!, { email: cur.email, email_confirm: true });
    return json({ error: error.message }, error.code === "P0001" ? 400 : 500);
  }
  return json(data);
});
