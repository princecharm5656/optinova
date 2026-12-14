// Self-check for the admin: are the keys, contact details and payment details really set, and set correctly?
// Pure functions (no secrets are ever returned: emails are masked, keys are only "set / not set").
import { maskEmail } from "@/lib/admin-billing";
import { normalizePhone } from "@/lib/reminders";
import { getMailConfig, mailLabel } from "@/lib/mailer";

export type CheckStatus = "ok" | "warn" | "bad";
export type Check = { id: string; group: string; label: string; status: CheckStatus; detail: string; fix?: string };

export type PaymentPreview = {
  bankName: string; accountTitle: string; accountNumber: string; iban: string; swift: string;
  paypalEmail: string; paypalMe: string; payoneerEmail: string; payoneerRequests: boolean;
  supportEmail: string; whatsapp: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** ISO 13616 IBAN checksum (mod 97). Catches almost every typo. Pakistani IBANs must be 24 characters. */
export function isValidIban(raw: string): boolean {
  const iban = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  if (iban.startsWith("PK") && iban.length !== 24) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

/** A missing table / column / function (as opposed to "not allowed"). */
export const isMissingError = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (["PGRST202", "PGRST205", "42P01", "42883", "42703"].includes(e.code ?? "") || /could not find|does not exist|schema cache/i.test(e.message ?? ""));

export function envChecks(env: Record<string, string | undefined>): { checks: Check[]; preview: PaymentPreview } {
  const v = (k: string) => (env[k] ?? "").trim();
  const checks: Check[] = [];
  const add = (group: string, id: string, label: string, status: CheckStatus, detail: string, fix?: string) =>
    checks.push({ id, group, label, status, detail, fix });

  // ---------- secret keys ----------
  const G1 = "Keys and logins (only the server sees these)";
  add(G1, "service-key", "Supabase service key (SUPABASE_SERVICE_ROLE_KEY)", v("SUPABASE_SERVICE_ROLE_KEY") ? "ok" : "bad",
    v("SUPABASE_SERVICE_ROLE_KEY") ? "Set." : "Missing. The admin pages cannot read users or payments.",
    "Supabase > Project Settings > API Keys > Secret key. Add it in Vercel as SUPABASE_SERVICE_ROLE_KEY, then Redeploy.");
  add(G1, "supabase-public", "Supabase address and public key", v("NEXT_PUBLIC_SUPABASE_URL") && v("NEXT_PUBLIC_SUPABASE_ANON_KEY") ? "ok" : "bad",
    v("NEXT_PUBLIC_SUPABASE_URL") && v("NEXT_PUBLIC_SUPABASE_ANON_KEY") ? "Both set." : "NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY is missing.",
    "Supabase > Project Settings > API. Add both in Vercel, then Redeploy.");
  const admin = v("ADMIN_EMAIL").replace(/^["']+|["']+$/g, "");
  add(G1, "admin-email", "Admin email (ADMIN_EMAIL)", EMAIL_RE.test(admin) ? "ok" : "bad",
    EMAIL_RE.test(admin) ? `Admin is ${maskEmail(admin)}. Only this account can open the admin pages.` : "Not set. Nobody can open the admin pages.",
    "Add ADMIN_EMAIL in Vercel with the Gmail you log in with as admin, then Redeploy.");
  add(G1, "groq", "AI key (GROQ_API_KEY)", v("GROQ_API_KEY") ? "ok" : "bad", v("GROQ_API_KEY") ? "Set." : "Missing. The AI tools cannot work.", "Create a key at console.groq.com and add it in Vercel.");
  add(G1, "pollinations", "Image key (POLLINATIONS_API_KEY)", v("POLLINATIONS_API_KEY") ? "ok" : "warn",
    v("POLLINATIONS_API_KEY") ? "Set." : "Not set. Images use the free service, which is often full.", "Get a key at enter.pollinations.ai and add it in Vercel.");

  const mail = getMailConfig(env);
  add(G1, "mail", "Email sending (for reminder emails)", mail ? "ok" : "warn",
    mail ? `Connected through ${mailLabel(mail)}.` : "Not connected. The one-click Email button is off. The WhatsApp and Open in Gmail buttons still work.",
    "Add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel (a Gmail App Password, not the normal password), then Redeploy.");

  // ---------- public contact ----------
  const G2 = "Public contact details (everyone can see these)";
  const support = v("NEXT_PUBLIC_SUPPORT_EMAIL");
  if (!support) add(G2, "support-email", "Support email", "warn", "Not set. The Contact, Privacy and Terms pages show no email.", "Add NEXT_PUBLIC_SUPPORT_EMAIL in Vercel (your new public Gmail), then Redeploy.");
  else if (!EMAIL_RE.test(support)) add(G2, "support-email", "Support email", "bad", `"${support}" does not look like an email address.`, "Fix NEXT_PUBLIC_SUPPORT_EMAIL in Vercel.");
  else if (support.toLowerCase() === admin.toLowerCase()) add(G2, "support-email", "Support email", "warn", `${maskEmail(support)} is also your admin login. Use a separate public email, so your login email stays private.`, "Change NEXT_PUBLIC_SUPPORT_EMAIL.");
  else if (/@optinova\.com$/i.test(support)) add(G2, "support-email", "Support email", "warn", `${support} uses the domain optinova.com. Keep it only if you really own that domain and receive its mail.`);
  else add(G2, "support-email", "Support email", "ok", `${support} is shown on the Contact, Privacy and Terms pages.`);

  const wa = v("NEXT_PUBLIC_WHATSAPP");
  if (!wa) add(G2, "whatsapp", "WhatsApp number", "ok", "Not set (optional). The WhatsApp button is hidden.");
  else if (/1234567|3001234567/.test(wa) || !normalizePhone(wa)) add(G2, "whatsapp", "WhatsApp number", "bad", `"${wa}" is not a real number.`, "Set NEXT_PUBLIC_WHATSAPP to digits with country code, for example 923001234567.");
  else add(G2, "whatsapp", "WhatsApp number", "ok", `Chat link: wa.me/${normalizePhone(wa)}`);

  // ---------- payments ----------
  const G3 = "Payment details (customers see these on the Upgrade page)";
  const bank = { bankName: v("NEXT_PUBLIC_PAY_BANK_NAME"), accountTitle: v("NEXT_PUBLIC_PAY_ACCOUNT_TITLE"), accountNumber: v("NEXT_PUBLIC_PAY_ACCOUNT_NUMBER"), iban: v("NEXT_PUBLIC_PAY_IBAN"), swift: v("NEXT_PUBLIC_PAY_SWIFT") };
  const anyBank = Object.values(bank).some(Boolean);
  const missing = [!bank.bankName && "bank name", !bank.accountTitle && "account title", !bank.accountNumber && !bank.iban && "account number or IBAN"].filter(Boolean) as string[];
  if (!anyBank) add(G3, "bank", "Bank transfer", "warn", "Not set. The Upgrade page shows 'Payment details are being set up'.", "Add NEXT_PUBLIC_PAY_BANK_NAME, _ACCOUNT_TITLE, _ACCOUNT_NUMBER and _IBAN in Vercel.");
  else if (missing.length) add(G3, "bank", "Bank transfer", "bad", `Incomplete. Missing: ${missing.join(", ")}. Customers will NOT see the bank block.`, "Add the missing variables in Vercel, then Redeploy.");
  else add(G3, "bank", "Bank transfer", "ok", "Complete. Compare the preview below with your bank app, digit by digit.");

  if (/^1234567890$|0000001234567890$|PK00MEZN/i.test(`${bank.accountNumber}|${bank.iban}`)) {
    add(G3, "bank-sample", "Sample bank numbers", "bad", "These numbers are the SAMPLE from the old code, not a real account.", "Replace them with your real account number and IBAN.");
  }
  if (bank.iban) {
    const ok = isValidIban(bank.iban);
    add(G3, "iban", "IBAN checksum", ok ? "ok" : "bad",
      ok ? "The IBAN passes the standard checksum, so it has no typo." : "The IBAN is NOT valid. A Pakistani IBAN has 24 characters (PK + 2 digits + 4 letters + 16 digits). Check for a typo.",
      ok ? undefined : "Copy the IBAN from your bank app or cheque book and update NEXT_PUBLIC_PAY_IBAN.");
  }
  const ppMe = v("NEXT_PUBLIC_PAYPAL_ME"), ppMail = v("NEXT_PUBLIC_PAYPAL_EMAIL");
  add(G3, "paypal", "PayPal", ppMail && !EMAIL_RE.test(ppMail) ? "bad" : "ok",
    ppMail && !EMAIL_RE.test(ppMail) ? "NEXT_PUBLIC_PAYPAL_EMAIL is not a valid email."
      : ppMe || ppMail ? `Shown on the Upgrade page${ppMail ? " (email is public)" : " (paypal.me link only)"}. Make sure this account can really RECEIVE money.` : "Not set (optional).");
  const pyMail = v("NEXT_PUBLIC_PAYONEER_EMAIL"), pyReq = v("NEXT_PUBLIC_PAYONEER_REQUESTS") === "1";
  add(G3, "payoneer", "Payoneer", pyMail && !EMAIL_RE.test(pyMail) ? "bad" : "ok",
    pyMail && !EMAIL_RE.test(pyMail) ? "NEXT_PUBLIC_PAYONEER_EMAIL is not a valid email."
      : pyReq || pyMail ? (pyMail ? "Shown with your Payoneer email (public)." : "Offered through payment requests. No email is shown.") : "Not set (optional).");

  return {
    checks,
    preview: { ...bank, paypalEmail: ppMail, paypalMe: ppMe, payoneerEmail: pyMail, payoneerRequests: pyReq, supportEmail: support, whatsapp: wa },
  };
}
