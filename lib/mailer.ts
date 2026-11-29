// Sends the reminder emails. No extra npm package needed.
//
// Option A (no domain needed): your own Gmail.
//   GMAIL_USER=yourname@gmail.com
//   GMAIL_APP_PASSWORD=16-letter app password (Google Account > Security > 2-Step Verification > App passwords)
//   EMAIL_FROM_NAME=OptiNova            (optional)
// Option B (needs a verified domain at resend.com):
//   RESEND_API_KEY=re_...   EMAIL_FROM="OptiNova <hello@yourdomain.com>"
// Option C: any SMTP over TLS (port 465):  SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS
//
// Server-only: never use a NEXT_PUBLIC_ prefix for these.
import tls from "node:tls";
import { randomUUID } from "node:crypto";

export class MailError extends Error {}

export type MailConfig =
  | { provider: "resend"; apiKey: string; from: string }
  | { provider: "smtp"; host: string; port: number; user: string; pass: string; from: string; fromName: string; label: string };

export type Mail = { to: string; subject: string; text: string; replyTo?: string };

type Env = Record<string, string | undefined>;
const clean = (v: string | undefined) => (v ?? "").trim();

export function getMailConfig(env: Env = process.env): MailConfig | null {
  if (clean(env.RESEND_API_KEY) && clean(env.EMAIL_FROM)) {
    return { provider: "resend", apiKey: clean(env.RESEND_API_KEY), from: clean(env.EMAIL_FROM) };
  }
  const fromName = clean(env.EMAIL_FROM_NAME) || "OptiNova";
  if (clean(env.SMTP_HOST) && clean(env.SMTP_USER) && clean(env.SMTP_PASS)) {
    return { provider: "smtp", host: clean(env.SMTP_HOST), port: Number(env.SMTP_PORT) || 465, user: clean(env.SMTP_USER), pass: clean(env.SMTP_PASS), from: clean(env.SMTP_USER), fromName, label: clean(env.SMTP_HOST) };
  }
  if (clean(env.GMAIL_USER) && clean(env.GMAIL_APP_PASSWORD)) {
    return { provider: "smtp", host: "smtp.gmail.com", port: 465, user: clean(env.GMAIL_USER), pass: clean(env.GMAIL_APP_PASSWORD).replace(/\s/g, ""), from: clean(env.GMAIL_USER), fromName, label: "Gmail" };
  }
  return null;
}

/** Short name for the admin screen. Never contains a secret. */
export const mailLabel = (c: MailConfig | null) => (c ? (c.provider === "resend" ? "Resend" : c.label) : null);

// ---------- message building ----------
const noBreaks = (label: string, v: string) => {
  if (/[\r\n]/.test(v)) throw new MailError(`Invalid ${label}`);
  return v;
};
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, "utf8").toString("base64")}?=`);
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;

export function buildMime(p: { from: string; fromName?: string; to: string; subject: string; text: string; replyTo?: string; date?: Date }): string {
  noBreaks("sender", p.from); noBreaks("recipient", p.to); noBreaks("subject", p.subject);
  if (!EMAIL_RE.test(p.to)) throw new MailError("Invalid recipient address");
  const name = p.fromName ? `"${noBreaks("sender name", p.fromName).replace(/["\\]/g, "")}"` : "";
  const headers = [
    `From: ${name ? `${/^[\x20-\x7e]*$/.test(name) ? name : encodeWord(name.slice(1, -1))} <${p.from}>` : p.from}`,
    `To: ${p.to}`,
    ...(p.replyTo ? [`Reply-To: ${noBreaks("reply-to", p.replyTo)}`] : []),
    `Subject: ${encodeWord(p.subject)}`,
    `Date: ${(p.date ?? new Date()).toUTCString()}`,
    `Message-ID: <${randomUUID()}@${(p.from.split("@")[1] || "optinova.local").trim()}>`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  const body = (Buffer.from(p.text.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n");
  return headers.join("\r\n") + "\r\n\r\n" + body;
}

// ---------- SMTP over TLS (port 465) ----------
type Reply = { code: number; text: string };
export type SmtpOptions = { host: string; port: number; user: string; pass: string; from: string; fromName?: string; rejectUnauthorized?: boolean; timeoutMs?: number };

export async function smtpSend(o: SmtpOptions, mail: Mail): Promise<void> {
  const mime = buildMime({ from: o.from, fromName: o.fromName, to: mail.to, subject: mail.subject, text: mail.text, replyTo: mail.replyTo });
  const socket = tls.connect({ host: o.host, port: o.port, servername: o.host, rejectUnauthorized: o.rejectUnauthorized ?? true });

  const queue: Reply[] = [];
  let failure: Error | null = null;
  let wake: (() => void) | null = null;
  let buf = "";
  let cur: string[] = [];
  const fail = (e: Error) => { if (!failure) failure = e; wake?.(); };

  socket.on("error", (e) => fail(new MailError(`Cannot reach the mail server (${e.message})`)));
  socket.on("close", () => fail(new MailError("The mail server closed the connection")));
  socket.setTimeout(o.timeoutMs ?? 15_000, () => fail(new MailError("The mail server did not answer in time")));
  socket.on("data", (chunk) => {
    buf += chunk.toString("utf8");
    let i: number;
    while ((i = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 2);
      cur.push(line);
      const m = /^(\d{3})([ -])/.exec(line);
      if (m && m[2] === " ") { queue.push({ code: Number(m[1]), text: cur.join("\n") }); cur = []; wake?.(); }
    }
  });

  const read = async (): Promise<Reply> => {
    while (!queue.length) {
      if (failure) throw failure;
      await new Promise<void>((r) => { wake = r; });
      wake = null;
    }
    return queue.shift()!;
  };
  const send = async (line: string, ok: number[], hide = false): Promise<Reply> => {
    socket.write(line + "\r\n");
    const r = await read();
    if (!ok.includes(r.code)) throw new MailError(`Mail server said ${r.code}${hide ? "" : `: ${r.text.split("\n").pop()}`}`);
    return r;
  };

  try {
    const hello = await read();
    if (hello.code !== 220) throw new MailError(`Mail server said ${hello.code}`);
    await send("EHLO optinova", [250]);
    await send(`AUTH PLAIN ${Buffer.from(`\0${o.user}\0${o.pass}`).toString("base64")}`, [235], true);
    await send(`MAIL FROM:<${o.from}>`, [250]);
    await send(`RCPT TO:<${mail.to}>`, [250, 251]);
    await send("DATA", [354]);
    socket.write(mime + "\r\n.\r\n");
    const done = await read();
    if (done.code !== 250) throw new MailError(`Mail server said ${done.code}`);
    socket.write("QUIT\r\n");
  } catch (e) {
    if (e instanceof MailError && /^Mail server said 535/.test(e.message)) {
      throw new MailError("Gmail refused the login. Use an App Password (not your normal password) and make sure 2-Step Verification is on.");
    }
    throw e;
  } finally {
    socket.destroy();
  }
}

// ---------- Resend (HTTP) ----------
async function resendSend(c: Extract<MailConfig, { provider: "resend" }>, mail: Mail): Promise<void> {
  if (!EMAIL_RE.test(mail.to)) throw new MailError("Invalid recipient address");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${c.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: c.from, to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.replyTo ? { reply_to: mail.replyTo } : {}) }),
  });
  if (!res.ok) {
    const j = (await res.json().catch(() => ({}))) as { message?: string };
    throw new MailError(
      res.status === 403 || res.status === 422
        ? `Resend refused this message (${j.message || res.status}). Resend only sends to other people after you verify a domain.`
        : `Resend error ${res.status}`
    );
  }
}

export async function sendMail(c: MailConfig, mail: Mail): Promise<void> {
  if (c.provider === "resend") return resendSend(c, mail);
  return smtpSend({ host: c.host, port: c.port, user: c.user, pass: c.pass, from: c.from, fromName: c.fromName }, mail);
}
