// Server-only helpers shared by the admin routes: give a plan, record a payment, sum revenue.
import type { AdminDb } from "@/lib/admin";
import { nextPeriod, type BillingPeriod } from "@/lib/subscription";
import { CURRENCIES, METHODS, type Currency, type PayMethod } from "@/lib/pricing";

/** Gives (or extends) Pro. Running plan -> the period is added to the current end. Not running -> starts now. */
export async function applyGrant(db: AdminDb, userId: string, period: BillingPeriod, now: Date = new Date()): Promise<{ endsAt: string }> {
  const { data: existing, error: readErr } = await db
    .from("user_subscriptions")
    .select("plan, status, started_at, current_period_end, billing_period")
    .eq("user_id", userId)
    .maybeSingle();
  if (readErr) throw new Error(readErr.message);

  const { startedAt, endsAt } = nextPeriod(existing, period, now);
  const values = {
    plan: "pro",
    status: "active",
    started_at: startedAt.toISOString(),
    current_period_end: endsAt.toISOString(),
    billing_period: period,
    updated_at: now.toISOString(),
  };
  if (existing) {
    const { error } = await db.from("user_subscriptions").update(values).eq("user_id", userId);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await db.from("user_subscriptions").insert({ user_id: userId, ...values });
    if (error) throw new Error(error.message);
  }
  return { endsAt: values.current_period_end };
}

export type PaymentInput = { amount: number; currency: Currency; method: PayMethod; note: string | null };

/** Checks money fields that come from a browser. Never trust them. */
export function parsePayment(raw: any): { ok: true; value: PaymentInput } | { ok: false; error: string } {
  const amount = Math.round(Number(raw?.amount) * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0 || amount > 10_000_000) return { ok: false, error: "Enter the amount that was paid." };
  if (!CURRENCIES.includes(raw?.currency)) return { ok: false, error: "Choose PKR or USD." };
  if (!METHODS.includes(raw?.method)) return { ok: false, error: "Choose how it was paid." };
  const note = typeof raw?.note === "string" ? raw.note.replace(/\s+/g, " ").trim().slice(0, 300) : "";
  return { ok: true, value: { amount, currency: raw.currency, method: raw.method, note: note || null } };
}

/** Adds one row to the payments ledger (this is what the revenue numbers are built from). */
export async function recordPayment(
  db: AdminDb,
  p: PaymentInput & { userId: string; period: BillingPeriod; requestId?: string | null }
): Promise<void> {
  let promoCode: string | null = null;
  try {
    const { data } = await db.from("promo_claims").select("code").eq("user_id", p.userId).maybeSingle();
    promoCode = (data as { code?: string } | null)?.code ?? null;
  } catch {
    /* promo tables not created yet: fine */
  }
  const { error } = await db.from("payments").insert({
    user_id: p.userId,
    amount: p.amount,
    currency: p.currency,
    method: p.method,
    period: p.period,
    promo_code: promoCode,
    note: p.note,
    request_id: p.requestId ?? null,
  });
  if (error) throw new Error(error.message);
}

export type RevenueSummary = {
  last30: Record<string, number>;
  total: Record<string, number>;
  count: number;
  countLast30: number;
};

export function summarizeRevenue(rows: { amount: number | string; currency: string; created_at: string }[], now: Date = new Date()): RevenueSummary {
  const cutoff = now.getTime() - 30 * 86_400_000;
  const out: RevenueSummary = { last30: {}, total: {}, count: rows.length, countLast30: 0 };
  for (const r of rows) {
    const amt = Number(r.amount);
    if (!Number.isFinite(amt)) continue;
    out.total[r.currency] = Math.round(((out.total[r.currency] ?? 0) + amt) * 100) / 100;
    if (new Date(r.created_at).getTime() >= cutoff) {
      out.last30[r.currency] = Math.round(((out.last30[r.currency] ?? 0) + amt) * 100) / 100;
      out.countLast30++;
    }
  }
  return out;
}

export const maskEmail = (e: string) => e.replace(/^(.{1,2}).*(@.*)$/, "$1***$2");
