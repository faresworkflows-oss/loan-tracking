import { createClient } from "@supabase/supabase-js";

const env = import.meta.env;
const supabaseUrl = env["VITE_SUPABASE_URL"] as string | undefined;
const supabaseAnonKey = env["VITE_SUPABASE_ANON_KEY"] as string | undefined;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    "Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env and fill in your project's values.",
  );
}

/**
 * While the super admin is "viewing as" an employee the app is read only. Hidden buttons are the
 * first layer; this is the safety net: every request that could change data (anything but a read)
 * is refused before it leaves the browser. Sign-in and token refresh (/auth/) still go through.
 */
let readOnly = false;
export function setReadOnlyMode(on: boolean) {
  readOnly = on;
}
export const READ_ONLY_MESSAGE = "Read only: you are viewing an employee's dashboard. Exit to make changes.";

const guardedFetch: typeof fetch = (input, init) => {
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (readOnly && method !== "GET" && method !== "HEAD" && !url.includes("/auth/v1/")) {
    return Promise.reject(new Error(READ_ONLY_MESSAGE));
  }
  return fetch(input, init);
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  global: { fetch: guardedFetch },
});
