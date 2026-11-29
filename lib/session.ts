import { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
export type SessionResult =
  | { ok: true; supabase: Client; user: { id: string; email: string | null } }
  | { ok: false; status: 401 | 503; error: string };

/** The logged-in user plus a Supabase client that acts AS that user (row-level security applies). */
export async function getSessionUser(): Promise<SessionResult> {
  try {
    const supabase = await createClient();
    const res = await Promise.race([
      supabase.auth.getUser(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 6000)),
    ]);
    if (!res) return { ok: false, status: 503, error: "Login service is not responding. Please try again." };
    const user = res.data.user;
    if (!user) {
      if (res.error && (res.error.status === 0 || /fetch/i.test(res.error.message))) {
        return { ok: false, status: 503, error: "Login service is not reachable right now." };
      }
      return { ok: false, status: 401, error: "Please log in to continue." };
    }
    return { ok: true, supabase, user: { id: user.id, email: user.email ?? null } };
  } catch (e: any) {
    console.error("[session] failed:", e?.message || e);
    return { ok: false, status: 503, error: "Something went wrong checking your account." };
  }
}
