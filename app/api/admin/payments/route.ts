import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, adminDb, listAllUsers, fetchAll } from "@/lib/admin";
import { applyGrant, parsePayment, recordPayment, summarizeRevenue } from "@/lib/admin-billing";
import { priceAfterDiscount } from "@/lib/pricing";
import type { BillingPeriod } from "@/lib/subscription";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function tolerant<T>(fn: () => Promise<T>, fallback: T, warnings: string[], what: string): Promise<T> {
  try {
    return await fn();
  } catch (e: any) {
    console.error(`[admin/payments] ${what}:`, e?.message || e);
    warnings.push(what);
    return fallback;
  }
}

/** Pending "I have paid" requests, recent payments and REAL revenue (from the payments ledger). */
export async function GET() {
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  try {
    const db = adminDb();
    const warnings: string[] = [];
    const users = await listAllUsers(db);
    const emailOf = new Map<string, string>(users.map((u) => [u.id as string, (u.email as string) || ""]));

    const requests = await tolerant(() => fetchAll(db, "payment_requests", "id, user_id, period, method, amount, currency, reference, note, status, created_at"), [] as any[], warnings, "payment_requests");
    const claims = await tolerant(() => fetchAll(db, "promo_claims", "user_id, code"), [] as any[], warnings, "promo_claims");
    const codes = await tolerant(() => fetchAll(db, "promo_codes", "code, percent_off"), [] as any[], warnings, "promo_codes");
    const payments = await tolerant(() => fetchAll(db, "payments", "id, user_id, amount, currency, method, period, promo_code, note, created_at"), [] as any[], warnings, "payments");

    const pctByCode = new Map<string, number>(codes.map((c) => [c.code as string, Number(c.percent_off)]));
    const claimOf = new Map<string, string>(claims.map((c) => [c.user_id as string, c.code as string]));

    const pending = requests
      .filter((r) => r.status === "pending")
      .sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))
      .map((r) => {
        const code = claimOf.get(r.user_id) ?? null;
        const pct = code ? pctByCode.get(code) ?? 0 : 0;
        return {
          id: r.id as string,
          userId: r.user_id as string,
          email: emailOf.get(r.user_id) || "",
          period: r.period as BillingPeriod,
          method: r.method as string,
          amount: Number(r.amount),
          currency: r.currency as string,
          reference: r.reference as string,
          note: (r.note as string | null) ?? null,
          createdAt: r.created_at as string,
          promoCode: code,
          expectedAmount: r.currency === "PKR" || r.currency === "USD" ? priceAfterDiscount(r.currency, pct) : null,
        };
      });

    const recent = [...payments]
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
      .slice(0, 12)
      .map((p) => ({
        id: p.id as string,
        email: emailOf.get(p.user_id) || "(deleted user)",
        amount: Number(p.amount),
        currency: p.currency as string,
        method: p.method as string,
        promoCode: (p.promo_code as string | null) ?? null,
        createdAt: p.created_at as string,
      }));

    return NextResponse.json({
      pending,
      recent,
      revenue: summarizeRevenue(payments),
      setupNeeded: warnings.includes("payments") || warnings.includes("payment_requests"),
    });
  } catch (e: any) {
    console.error("[admin/payments] GET failed:", e?.message || e);
    const missingKey = /SERVICE_ROLE_KEY/.test(e?.message || "");
    return NextResponse.json({ error: missingKey ? "SUPABASE_SERVICE_ROLE_KEY is not set on the server." : "Could not load payments." }, { status: 500 });
  }
}

/**
 * POST { action: "approve", requestId, payment? }  -> gives Pro for the requested period AND records the payment
 * POST { action: "reject",  requestId }
 */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const body = await req.json().catch(() => ({}));
  const requestId = String(body?.requestId ?? "");
  const action = body?.action;
  if (!UUID.test(requestId)) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  if (action !== "approve" && action !== "reject") return NextResponse.json({ error: "Invalid action." }, { status: 400 });

  try {
    const db = adminDb();
    const nowIso = new Date().toISOString();

    const { data: request, error: readErr } = await db.from("payment_requests").select("*").eq("id", requestId).maybeSingle();
    if (readErr) throw new Error(readErr.message);
    if (!request) return NextResponse.json({ error: "Request not found." }, { status: 404 });
    if (request.status !== "pending") return NextResponse.json({ error: "This request was already handled." }, { status: 409 });

    // Compare-and-set: only ONE admin click can move a request out of "pending".
    const { data: claimed, error: claimErr } = await db
      .from("payment_requests")
      .update({ status: action === "approve" ? "approved" : "rejected", reviewed_at: nowIso })
      .eq("id", requestId)
      .eq("status", "pending")
      .select("id");
    if (claimErr) throw new Error(claimErr.message);
    if (!claimed || claimed.length === 0) return NextResponse.json({ error: "This request was already handled." }, { status: 409 });

    if (action === "reject") return NextResponse.json({ ok: true });

    // Approve: use what the admin confirms (if sent), otherwise what the customer reported.
    const parsed = parsePayment(body?.payment ?? { amount: request.amount, currency: request.currency, method: request.method, note: request.note });
    if (!parsed.ok) {
      await db.from("payment_requests").update({ status: "pending", reviewed_at: null }).eq("id", requestId);
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    let endsAt: string;
    try {
      ({ endsAt } = await applyGrant(db, request.user_id, request.period as BillingPeriod));
    } catch (e) {
      await db.from("payment_requests").update({ status: "pending", reviewed_at: null }).eq("id", requestId); // let the admin retry
      throw e;
    }

    let warning: string | undefined;
    try {
      await recordPayment(db, { ...parsed.value, userId: request.user_id, period: request.period as BillingPeriod, requestId });
    } catch (e: any) {
      console.error("[admin/payments] ledger failed:", e?.message || e);
      warning = "Pro was given, but the payment could not be recorded in the ledger.";
    }
    return NextResponse.json({ ok: true, endsAt, ...(warning ? { warning } : {}) });
  } catch (e: any) {
    console.error("[admin/payments] POST failed:", e?.message || e);
    const missingKey = /SERVICE_ROLE_KEY/.test(e?.message || "");
    const needsSql = /payment_requests|schema cache|does not exist/i.test(e?.message || "");
    return NextResponse.json(
      { error: missingKey ? "SUPABASE_SERVICE_ROLE_KEY is not set on the server." : needsSql ? "Run supabase/billing.sql in the Supabase SQL Editor first." : "Could not process this request." },
      { status: 500 }
    );
  }
}
