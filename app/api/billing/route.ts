import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** The logged-in user's own billing info: applied promo code and their recent "I have paid" requests. */
export async function GET() {
  const s = await getSessionUser();
  if (!s.ok) return NextResponse.json({ error: s.error }, { status: s.status });

  let setupNeeded = false;
  let promo: { code: string; percentOff: number } | null = null;
  const { data: promoRows, error: promoErr } = await s.supabase.rpc("my_promo");
  if (promoErr) {
    console.error("[billing] my_promo:", promoErr.code, promoErr.message);
    setupNeeded = true;
  } else {
    const row = (Array.isArray(promoRows) ? promoRows[0] : promoRows) as { claimed_code?: string; percent?: number } | undefined;
    if (row?.claimed_code) promo = { code: row.claimed_code, percentOff: Number(row.percent) || 0 };
  }

  const { data: requests, error: reqErr } = await s.supabase
    .from("payment_requests")
    .select("id, method, amount, currency, reference, status, created_at")
    .order("created_at", { ascending: false })
    .limit(3);
  if (reqErr) {
    console.error("[billing] requests:", reqErr.code, reqErr.message);
    setupNeeded = true;
  }

  return NextResponse.json({ promo, requests: requests ?? [], setupNeeded }, { headers: { "Cache-Control": "no-store" } });
}
