// "Your plan ends soon" messages and the links the admin uses to send them. Pure functions: easy to test.
import { formatDate, type SubInfo } from "@/lib/subscription";

export type ReminderKind = "expiring" | "expired";

/** Only plans that are about to end, or already ended, get a reminder. */
export function reminderKind(info: Pick<SubInfo, "state">): ReminderKind | null {
  return info.state === "expiring" ? "expiring" : info.state === "expired" ? "expired" : null;
}

export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://optinova-black.vercel.app").replace(/\/$/, "");
}

export function buildReminder(p: {
  kind: ReminderKind;
  name?: string | null;
  endsAt: string | null;
  daysLeft: number | null;
  promoPercent?: number | null;
  site?: string;
  now?: Date;
}): { subject: string; text: string } {
  const site = (p.site ?? siteUrl()).replace(/\/$/, "");
  const first = (p.name || "").trim().split(/\s+/)[0] || "there";
  const date = formatDate(p.endsAt);
  const now = p.now ?? new Date();
  const hoursLeft = p.endsAt ? (new Date(p.endsAt).getTime() - now.getTime()) / 36e5 : null;
  const when = hoursLeft !== null && hoursLeft <= 24 ? "within 24 hours" : `in ${p.daysLeft} days`;
  const promoLine = p.promoPercent ? `\nYour ${p.promoPercent}% launch discount stays on your account for every renewal.\n` : "";

  if (p.kind === "expiring") {
    return {
      subject: `Your OptiNova Pro plan ends ${when}`,
      text:
        `Hi ${first},\n\n` +
        `Your OptiNova Pro plan ends ${when} (${date}).\n\n` +
        `After that your account goes back to the Free plan, with lower daily limits. Your saved work stays safe.\n\n` +
        `To keep your higher limits, renew here:\n${site}/upgrade\n\n` +
        `If you renew before ${date}, the new month is added after your current end date, so you lose no days.\n` +
        promoLine +
        `\nNothing renews automatically, so you stay in control.\n\n` +
        `Thanks for using OptiNova!\n`,
    };
  }
  return {
    subject: "Your OptiNova Pro plan has ended",
    text:
      `Hi ${first},\n\n` +
      `Your OptiNova Pro plan ended on ${date}, so your account is on the Free plan now. Your saved work is safe.\n\n` +
      `If you would like Pro back, you can renew here:\n${site}/upgrade\n` +
      promoLine +
      `\nThanks for using OptiNova!\n`,
  };
}

/** Phone numbers people type: "0300 1234567", "+92 300 1234567", "0092-300-1234567" -> digits with country code. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let d = raw.replace(/[^\d+]/g, "");
  const hadPlus = d.startsWith("+");
  d = d.replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  else if (!hadPlus && d.startsWith("0") && d.length === 11) d = "92" + d.slice(1); // Pakistani local format
  return d.length >= 8 && d.length <= 15 ? d : null;
}

export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const n = normalizePhone(phone);
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : null;
}

/** Opens a ready-to-send message in the admin's own Gmail (no setup needed). */
export function gmailComposeLink(to: string, subject: string, body: string): string {
  return `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
