import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { setReadOnlyMode, supabase } from "./supabaseClient";

export type Role = "super_admin" | "officer" | "borrower" | null;

export interface StaffProfile {
  full_name: string | null;
  email: string | null;
}

interface AuthState {
  session: Session | null;
  role: Role;
  staff: StaffProfile | null;
  loading: boolean;
}

/** The employee whose dashboard the super admin is looking at (read only). */
export interface ViewingAs {
  id: string;
  name: string;
}

interface AuthContextValue extends AuthState {
  /** The signed-in person's own role, even while viewing as an employee. */
  realRole: Role;
  viewingAs: ViewingAs | null;
  /** True while viewing as an employee: nothing may be changed. */
  readOnly: boolean;
  startViewingAs: (employee: ViewingAs) => void;
  stopViewingAs: () => void;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  role: null,
  staff: null,
  loading: true,
  realRole: null,
  viewingAs: null,
  readOnly: false,
  startViewingAs: () => {},
  stopViewingAs: () => {},
});

const VIEW_AS_KEY = "4us.viewingAs";

function loadViewingAs(): ViewingAs | null {
  try {
    const raw = sessionStorage.getItem(VIEW_AS_KEY);
    return raw ? (JSON.parse(raw) as ViewingAs) : null;
  } catch {
    return null;
  }
}

function saveViewingAs(value: ViewingAs | null) {
  try {
    if (value) sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(value));
    else sessionStorage.removeItem(VIEW_AS_KEY);
  } catch {
    // Storage can be unavailable; viewing-as then simply lasts until the page reloads.
  }
}

export function isStaffRole(role: Role) {
  return role === "super_admin" || role === "officer";
}

/**
 * One shared auth state for the whole app: the Supabase session plus whether
 * the user is the super admin, an employee (officer) or a borrower. RLS is
 * what actually enforces access — this just drives routing and what the UI
 * shows.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<AuthState>({
    session: null,
    role: null,
    staff: null,
    loading: true,
  });
  const resolvedUserId = useRef<string | null>(null);
  const [viewingAsState, setViewingAsState] = useState<ViewingAs | null>(loadViewingAs);

  useEffect(() => {
    let active = true;

    async function resolve(session: Session | null) {
      if (!session) {
        resolvedUserId.current = null;
        if (active) setState({ session: null, role: null, staff: null, loading: false });
        return;
      }
      const { data: row } = await supabase
        .from("admins")
        .select("role, active, full_name, email")
        .eq("id", session.user.id)
        .maybeSingle();
      if (!active) return;
      resolvedUserId.current = session.user.id;
      const isActiveStaff = !!row && row.active;
      setState({
        session,
        role: isActiveStaff ? (row.role as "super_admin" | "officer") : "borrower",
        staff: isActiveStaff ? { full_name: row.full_name, email: row.email } : null,
        loading: false,
      });
    }

    supabase.auth.getSession().then(({ data }) => resolve(data.session));

    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      const newId = newSession?.user.id ?? null;

      // Never let one person's cached data show up for the next person.
      if (event === "SIGNED_OUT" || (resolvedUserId.current && newId !== resolvedUserId.current)) {
        queryClient.clear();
      }

      // Token refreshes and tab-focus checks for the same user shouldn't
      // flash the loading screen or re-run the role lookup.
      if (event !== "SIGNED_OUT" && newId && newId === resolvedUserId.current) {
        setState((s) => ({ ...s, session: newSession }));
        return;
      }

      setState((s) => ({ ...s, loading: true }));
      // Deferred so we never call Supabase from inside its own auth callback.
      setTimeout(() => {
        if (active) void resolve(newSession);
      }, 0);
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [queryClient]);

  // Only the super admin can view as an employee; anyone else just sees their own app.
  const viewingAs = state.role === "super_admin" ? viewingAsState : null;
  const readOnly = !!viewingAs;

  // Set during render as well as in the effect, so no write can slip out on the first frame.
  setReadOnlyMode(readOnly);
  useEffect(() => {
    setReadOnlyMode(readOnly);
  }, [readOnly]);

  useEffect(() => {
    if (!state.loading && state.role !== "super_admin" && viewingAsState) {
      saveViewingAs(null);
      setViewingAsState(null);
    }
  }, [state.loading, state.role, viewingAsState]);

  const value: AuthContextValue = {
    ...state,
    // While viewing, the app behaves exactly as it does for that employee.
    role: viewingAs ? "officer" : state.role,
    realRole: state.role,
    viewingAs,
    readOnly,
    startViewingAs: (employee) => {
      saveViewingAs(employee);
      setViewingAsState(employee);
    },
    stopViewingAs: () => {
      saveViewingAs(null);
      setViewingAsState(null);
    },
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export async function signOut() {
  await supabase.auth.signOut();
}
