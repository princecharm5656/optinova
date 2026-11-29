import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/** POST { code } -> applies a promo code to the logged-in user (e.g. LAUNCH50). Limits are enforced inside the database. */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const s = await getSessionUser();
  if (!s.ok) return NextResponse.json({ error: s.error }, { status: s.status });

  const body = await req.json().catch(() => ({}));
  const code = String(body?.code ?? "").trim().toUpperCase();
  if (code.length < 3 || code.length > 30 || !/^[A-Z0-9_-]+$/.test(code)) {
    return NextResponse.json({ error: "This code is not valid." }, { status: 400 });
  }

  const { data, error } = await s.supabase.rpc("claim_promo", { p_code: code });
  if (error) {
    console.error("[billing] claim_promo:", error.code, error.message);
    return NextResponse.json(
      { error: error.code === "PGRST202" ? "Offers are not set up yet. Please try again later." : "Could not apply the code. Please try again." },
      { status: 503 }
    );
  }
  const row = (Array.isArray(data) ? data[0] : data) as { ok?: boolean; claimed_code?: string; percent?: number; message?: string } | undefined;
  if (!row?.ok) return NextResponse.json({ error: row?.message || "This code is not valid." }, { status: 400 });
  return NextResponse.json({ ok: true, code: row.claimed_code, percentOff: Number(row.percent) || 0, message: row.message });
}
