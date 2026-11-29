import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, adminDb } from "@/lib/admin";
import { applyGrant, parsePayment, recordPayment } from "@/lib/admin-billing";
import type { BillingPeriod } from "@/lib/subscription";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// "teams" is NOT sold yet (the features are not built), so the server refuses to grant it by mistake.
const GRANTABLE_PLANS = ["pro"];
const PERIODS: BillingPeriod[] = ["monthly", "yearly"];

/**
 * POST { userId, action: "grant", plan: "pro", period, payment?: { amount, currency, method, note } }
 *   New customer or expired plan -> starts now.  Running plan -> the period is ADDED to the current end date.
 *   If `payment` is sent, it is written to the payments ledger (this is what revenue is built from).
 * POST { userId, action: "cancel" }  -> ends the plan immediately.
 */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const body = await req.json().catch(() => ({}));
  const userId = String(body?.userId ?? "");
  const action = body?.action;
  const period = body?.period as BillingPeriod;
  if (!UUID.test(userId)) return NextResponse.json({ error: "Invalid user." }, { status: 400 });
  if (action !== "grant" && action !== "cancel") return NextResponse.json({ error: "Invalid action." }, { status: 400 });

  let payment: ReturnType<typeof parsePayment> | null = null;
  if (action === "grant") {
    if (!GRANTABLE_PLANS.includes(body?.plan)) return NextResponse.json({ error: "Invalid plan." }, { status: 400 });
    if (!PERIODS.includes(period)) return NextResponse.json({ error: "Choose monthly or yearly." }, { status: 400 });
    if (body?.payment) {
      payment = parsePayment(body.payment);
      if (!payment.ok) return NextResponse.json({ error: payment.error }, { status: 400 });
    }
  }

  try {
    const db = adminDb();

    if (action === "cancel") {
      const { error } = await db.from("user_subscriptions").update({ status: "canceled", updated_at: new Date().toISOString() }).eq("user_id", userId);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true });
    }

    const { endsAt } = await applyGrant(db, userId, period);

    let warning: string | undefined;
    if (payment?.ok) {
      try {
        await recordPayment(db, { ...payment.value, userId, period });
      } catch (e: any) {
        console.error("[admin/subscription] payment not recorded:", e?.message || e);
        warning = /payments|relation|schema cache/i.test(e?.message || "")
          ? "Pro was given, but the payment was NOT recorded: run supabase/billing.sql in Supabase."
          : "Pro was given, but the payment could not be recorded.";
      }
    }
    return NextResponse.json({ ok: true, endsAt, ...(warning ? { warning } : {}) });
  } catch (e: any) {
    console.error("[admin/subscription] failed:", e?.message || e);
    const missingKey = /SERVICE_ROLE_KEY/.test(e?.message || "");
    const needsSql = /current_period_end|started_at|billing_period|schema cache/i.test(e?.message || "");
    return NextResponse.json(
      {
        error: missingKey
          ? "SUPABASE_SERVICE_ROLE_KEY is not set on the server."
          : needsSql
          ? "Plan dates are not set up yet. Run supabase/limits.sql in the Supabase SQL Editor."
          : "Could not update the subscription.",
      },
      { status: 500 }
    );
  }
}
