import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, adminDb } from "@/lib/admin";
import { maskEmail } from "@/lib/admin-billing";
import { describeSubscription } from "@/lib/subscription";
import { buildReminder, reminderKind } from "@/lib/reminders";
import { getMailConfig, sendMail, MailError } from "@/lib/mailer";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECENT_HOURS = 12;

/**
 * POST { userId, channel?: "email" | "whatsapp" | "gmail", force? }
 *   email (default): emails "your Pro plan ends soon / has ended" to that user.
 *   whatsapp / gmail: the admin sends it from their own WhatsApp / Gmail; this only records that it was done.
 * Only for plans ending within 3 days, or already ended. Refuses a second reminder within 12 hours unless force.
 */
export async function POST(req: NextRequest) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const check = await requireAdmin();
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: check.status });

  const body = await req.json().catch(() => ({}));
  const userId = String(body?.userId ?? "");
  if (!UUID.test(userId)) return NextResponse.json({ error: "Invalid user." }, { status: 400 });

  const channel = body?.channel === "whatsapp" || body?.channel === "gmail" ? (body.channel as "whatsapp" | "gmail") : "email";
  const mail = channel === "email" ? getMailConfig() : null;
  if (channel === "email" && !mail) {
    return NextResponse.json(
      { error: "Email is not set up yet. Add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel (see the guide), or use the WhatsApp / Gmail buttons.", code: "mail_not_configured" },
      { status: 503 }
    );
  }

  try {
    const db = adminDb();
    const { data: found, error: userErr } = await db.auth.admin.getUserById(userId);
    const user = found?.user;
    if (userErr || !user?.email) return NextResponse.json({ error: "This user has no email address." }, { status: 404 });

    const { data: sub } = await db
      .from("user_subscriptions")
      .select("plan, status, started_at, current_period_end, billing_period")
      .eq("user_id", userId)
      .maybeSingle();
    const info = describeSubscription(sub);
    const kind = reminderKind(info);
    if (!kind) {
      return NextResponse.json({ error: "Reminders are only for plans that end within 3 days or have already ended." }, { status: 400 });
    }

    if (!body?.force) {
      try {
        const since = new Date(Date.now() - RECENT_HOURS * 3_600_000).toISOString();
        const { data: recent } = await db.from("reminder_log").select("created_at").eq("user_id", userId).gte("created_at", since).limit(1);
        if (recent && recent.length > 0) {
          return NextResponse.json({ error: `A reminder was already sent in the last ${RECENT_HOURS} hours.`, code: "recent" }, { status: 409 });
        }
      } catch {
        /* log table missing: skip the duplicate check */
      }
    }

    if (channel !== "email") {
      try {
        await db.from("reminder_log").insert({ user_id: userId, channel, kind });
      } catch (e: any) {
        console.error("[admin/remind] log failed:", e?.message || e);
      }
      return NextResponse.json({ ok: true, kind });
    }

    let name: string | null = (user.user_metadata as { full_name?: string } | undefined)?.full_name ?? null;
    let percent: number | null = null;
    try {
      const { data: profile } = await db.from("profiles").select("full_name").eq("user_id", userId).maybeSingle();
      if (profile?.full_name) name = profile.full_name as string;
      const { data: claim } = await db.from("promo_claims").select("code").eq("user_id", userId).maybeSingle();
      if (claim?.code) {
        const { data: pc } = await db.from("promo_codes").select("percent_off").eq("code", claim.code).maybeSingle();
        percent = pc ? Number(pc.percent_off) : null;
      }
    } catch {
      /* optional details */
    }

    const msg = buildReminder({ kind, name, endsAt: info.endsAt, daysLeft: info.daysLeft, promoPercent: percent });
    try {
      await sendMail(mail!, { to: user.email, subject: msg.subject, text: msg.text });
    } catch (e: any) {
      console.error("[admin/remind] send failed:", e?.message || e);
      return NextResponse.json({ error: e instanceof MailError ? e.message : "The email could not be sent." }, { status: 502 });
    }

    try {
      await db.from("reminder_log").insert({ user_id: userId, channel: "email", kind });
    } catch (e: any) {
      console.error("[admin/remind] log failed:", e?.message || e);
    }
    return NextResponse.json({ ok: true, to: maskEmail(user.email), kind });
  } catch (e: any) {
    console.error("[admin/remind] failed:", e?.message || e);
    const missingKey = /SERVICE_ROLE_KEY/.test(e?.message || "");
    return NextResponse.json({ error: missingKey ? "SUPABASE_SERVICE_ROLE_KEY is not set on the server." : "Could not send the reminder." }, { status: 500 });
  }
}
