import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/session";
import { parsePayment } from "@/lib/admin-billing";

export const dynamic = "force-dynamic";

/**
 * POST { method, amount, currency, reference, note? }  -> "I have paid" request. The admin verifies it
 * in the bank / PayPal / Payoneer account and then activates Pro. Only ONE open request per user (enforced by the database).
 */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const s = await getSessionUser();
  if (!s.ok) return NextResponse.json({ error: s.error }, { status: s.status });

  const body = await req.json().catch(() => ({}));
  const pay = parsePayment(body);
  if (!pay.ok) return NextResponse.json({ error: pay.error }, { status: 400 });
  const reference = String(body?.reference ?? "").replace(/\s+/g, " ").trim();
  if (reference.length < 3 || reference.length > 120) {
    return NextResponse.json({ error: "Enter the transaction ID or reference number (3 to 120 characters)." }, { status: 400 });
  }

  const { error } = await s.supabase.from("payment_requests").insert({
    period: "monthly",
    method: pay.value.method,
    amount: pay.value.amount,
    currency: pay.value.currency,
    reference,
    note: pay.value.note,
  });
  if (error) {
    console.error("[billing] request insert:", error.code, error.message);
    if (error.code === "23505") {
      return NextResponse.json({ error: "You already have a payment waiting for review. We will activate it soon." }, { status: 409 });
    }
    if (error.code === "42P01" || /schema cache|does not exist/i.test(error.message)) {
      return NextResponse.json({ error: "Payment requests are not set up yet. Please contact us." }, { status: 503 });
    }
    return NextResponse.json({ error: "Could not send your request. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true }, { status: 201 });
}
