import { NextResponse } from "next/server";
import { requireAdmin, adminDb, listAllUsers, fetchAll } from "@/lib/admin";
import { describeSubscription } from "@/lib/subscription";
import { getMailConfig, mailLabel } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Optional tables: if one is missing (SQL not run yet) the page still works without that detail.
async function optional(db: ReturnType<typeof adminDb>, table: string, cols: string): Promise<any[]> {
  try {
    return await fetchAll(db, table, cols);
  } catch (e: any) {
    console.error(`[admin/users] ${table}:`, e?.message || e);
    return [];
  }
}

export async function GET() {
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  try {
    const db = adminDb();
    const users = await listAllUsers(db);
    const subs = await optional(db, "user_subscriptions", "user_id, plan, status, started_at, current_period_end, billing_period");
    const profiles = await optional(db, "profiles", "user_id, full_name, phone");
    const claims = await optional(db, "promo_claims", "user_id, code");
    const codes = await optional(db, "promo_codes", "code, percent_off");
    const reminders = await optional(db, "reminder_log", "user_id, channel, created_at");
    const requests = await optional(db, "payment_requests", "user_id, status");

    const pct = new Map<string, number>(codes.map((c) => [c.code as string, Number(c.percent_off)]));
    const lastReminder = new Map<string, { at: string; channel: string }>();
    for (const r of reminders) {
      const prev = lastReminder.get(r.user_id);
      if (!prev || +new Date(r.created_at) > +new Date(prev.at)) lastReminder.set(r.user_id, { at: r.created_at, channel: r.channel });
    }
    const hasPending = new Set<string>(requests.filter((r) => r.status === "pending").map((r) => r.user_id as string));

    const list = users
      .map((u) => {
        const row = subs.find((s) => s.user_id === u.id);
        const profile = profiles.find((p) => p.user_id === u.id);
        const claim = claims.find((c) => c.user_id === u.id);
        return {
          id: u.id as string,
          email: (u.email as string) || "",
          name: (profile?.full_name as string) || (u.user_metadata?.full_name as string) || null,
          phone: (profile?.phone as string) || null,
          created_at: u.created_at as string,
          canceled: row?.status === "canceled",
          promo: claim ? { code: claim.code as string, percentOff: pct.get(claim.code) ?? 0 } : null,
          lastReminder: lastReminder.get(u.id) ?? null,
          pendingRequest: hasPending.has(u.id),
          ...describeSubscription(row),
        };
      })
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));

    const mail = getMailConfig();
    return NextResponse.json({ users: list, mail: { configured: !!mail, label: mailLabel(mail) } });
  } catch (e: any) {
    console.error("[admin/users] failed:", e?.message || e);
    const missingKey = /SERVICE_ROLE_KEY/.test(e?.message || "");
    return NextResponse.json(
      { error: missingKey ? "SUPABASE_SERVICE_ROLE_KEY is not set on the server." : "Could not load users." },
      { status: 500 }
    );
  }
}
