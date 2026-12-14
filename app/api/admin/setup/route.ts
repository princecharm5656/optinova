import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin, adminDb, getCurrentUser } from "@/lib/admin";
import { maskEmail } from "@/lib/admin-billing";
import { envChecks, isMissingError, type Check } from "@/lib/setup-check";
import { getMailConfig, mailLabel, sendMail, MailError } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const TABLES: [string, string][] = [
  ["app_usage", "daily usage counter"],
  ["blueprints", "saved business blueprints"],
  ["profiles", "customer profiles"],
  ["user_subscriptions", "plans"],
  ["promo_codes", "promo codes"],
  ["promo_claims", "promo code claims"],
  ["payment_requests", "'I have paid' requests"],
  ["payments", "payments (revenue)"],
  ["reminder_log", "reminder log"],
  ["waitlist", "waitlist emails"],
];
const FUNCTIONS: [string, Record<string, unknown>][] = [
  ["usage_limit", { p_kind: "tool", p_paid: false }],
  ["claim_usage", { p_kind: "tool" }],
  ["usage_summary", {}],
  ["is_paid", {}],
  ["my_promo", {}],
  ["claim_promo", { p_code: "SETUP-CHECK" }],
];
const G_DB = "Database (Supabase)";
const G_SEC = "Security: can visitors who are NOT logged in read private data?";

/** Runs every check and returns a plain list. Never returns a secret. */
export async function GET() {
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const { checks, preview } = envChecks(process.env);
  const mail = getMailConfig();
  const add = (c: Check) => checks.push(c);

  let db: ReturnType<typeof adminDb> | null = null;
  try {
    db = adminDb();
  } catch {
    add({ id: "db-skip", group: G_DB, label: "Database checks", status: "bad", detail: "Skipped: the service key is missing.", fix: "Add SUPABASE_SERVICE_ROLE_KEY in Vercel first." });
  }

  if (db) {
    const counts = new Map<string, number>();
    await Promise.all(
      TABLES.map(async ([table, what]) => {
        const { count, error } = await db!.from(table).select("*", { count: "exact", head: true });
        if (isMissingError(error)) {
          add({ id: `t-${table}`, group: G_DB, label: `Table ${table}`, status: "bad", detail: `Missing (${what}).`, fix: table === "waitlist" ? "Run supabase/waitlist.sql in the Supabase SQL Editor." : table === "profiles" ? "Run supabase/account.sql." : "Run supabase/billing.sql (and limits.sql) in the Supabase SQL Editor." });
        } else if (error) {
          add({ id: `t-${table}`, group: G_DB, label: `Table ${table}`, status: "warn", detail: `Could not read it (${error.message}).` });
        } else {
          counts.set(table, count ?? 0);
          add({ id: `t-${table}`, group: G_DB, label: `Table ${table}`, status: "ok", detail: `${what}: ${count ?? 0} row${count === 1 ? "" : "s"}.` });
        }
      })
    );

    const cols = await db.from("user_subscriptions").select("current_period_end, started_at, billing_period").limit(1);
    if (counts.has("user_subscriptions")) {
      add({ id: "plan-dates", group: G_DB, label: "Plan start and end dates", status: cols.error ? "bad" : "ok",
        detail: cols.error ? "The plan date columns are missing. Plans would never end." : "Plans have start and end dates.",
        fix: cols.error ? "Run supabase/limits.sql in the Supabase SQL Editor." : undefined });
    }

    await Promise.all(
      FUNCTIONS.map(async ([fn, args]) => {
        const { error } = await db!.rpc(fn, args);
        add({ id: `f-${fn}`, group: G_DB, label: `Function ${fn}`, status: isMissingError(error) ? "bad" : "ok",
          detail: isMissingError(error) ? "Missing." : "Installed.",
          fix: isMissingError(error) ? "Run supabase/limits.sql (and billing.sql) in the Supabase SQL Editor." : undefined });
      })
    );

    const promo = await db.from("promo_codes").select("code, percent_off, max_uses, active").eq("code", "LAUNCH50").maybeSingle();
    if (counts.has("promo_codes")) {
      const row = promo.data as { percent_off: number; max_uses: number; active: boolean } | null;
      add({ id: "launch50", group: G_DB, label: "LAUNCH50 offer", status: row?.active ? "ok" : "warn",
        detail: row ? `${row.percent_off}% off for the first ${row.max_uses} users, ${counts.get("promo_claims") ?? 0} taken so far${row.active ? "" : " (switched off)"}.` : "The LAUNCH50 code does not exist.",
        fix: row ? undefined : "Run supabase/billing.sql." });
    }

    // ---- can a visitor with only the public key read private tables? ----
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (url && anonKey) {
      const anon = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      await Promise.all(
        [...counts.keys()].map(async (table) => {
          const { data, error } = await anon.from(table).select("*").limit(1);
          const exposed = !error && Array.isArray(data) && data.length > 0;
          add({ id: `s-${table}`, group: G_SEC, label: `${table}`, status: exposed ? "bad" : "ok",
            detail: exposed ? "EXPOSED: someone who is not logged in can read rows of this table." : (counts.get(table) ?? 0) === 0 ? "Protected (the table is empty, so this is a light test)." : "Protected.",
            fix: exposed ? `In Supabase > Authentication > Policies, remove any policy that lets everyone read "${table}", and make sure RLS is on.` : undefined });
        })
      );
    }
  }

  const order = { bad: 0, warn: 1, ok: 2 } as const;
  return NextResponse.json(
    {
      checks: checks.sort((a, b) => a.group.localeCompare(b.group) || order[a.status] - order[b.status] || a.label.localeCompare(b.label)),
      preview,
      mail: { configured: !!mail, label: mailLabel(mail) },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

/** POST { action: "test-email" } -> sends a test email to YOUR admin address. */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const body = await req.json().catch(() => ({}));
  if (body?.action !== "test-email") return NextResponse.json({ error: "Invalid action." }, { status: 400 });

  const mail = getMailConfig();
  if (!mail) return NextResponse.json({ error: "Email is not connected yet. Add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel first." }, { status: 503 });
  const me = await getCurrentUser();
  if (!me.loggedIn || !me.email) return NextResponse.json({ error: "Could not find your email address." }, { status: 400 });

  try {
    await sendMail(mail, {
      to: me.email,
      subject: "OptiNova test email",
      text: "This is a test email from your OptiNova admin page.\n\nIf you can read this, one-click reminder emails work.\n",
    });
    return NextResponse.json({ ok: true, to: maskEmail(me.email) });
  } catch (e: any) {
    console.error("[admin/setup] test email failed:", e?.message || e);
    return NextResponse.json({ error: e instanceof MailError ? e.message : "The test email could not be sent." }, { status: 502 });
  }
}
