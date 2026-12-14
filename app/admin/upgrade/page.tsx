"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Container from "@/components/shared/container";
import Section from "@/components/wrapper/section";
import { Button } from "@/components/ui/button";
import AccountChip from "@/components/magic/account-chip";
import { toast } from "@/lib/toast";
import { formatDate, nextPeriod, type BillingPeriod, type SubInfo } from "@/lib/subscription";
import { CURRENCIES, METHODS, METHOD_LABEL, formatMoney, priceAfterDiscount, type Currency, type PayMethod } from "@/lib/pricing";
import { buildReminder, gmailComposeLink, normalizePhone, reminderKind, whatsappLink } from "@/lib/reminders";

export const dynamic = "force-dynamic";

type AdminUser = SubInfo & {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  created_at: string;
  canceled: boolean;
  promo: { code: string; percentOff: number } | null;
  lastReminder: { at: string; channel: string } | null;
  pendingRequest: boolean;
};
type Pending = { id: string; userId: string; email: string; period: BillingPeriod; method: string; amount: number; currency: string; reference: string; note: string | null; createdAt: string; promoCode: string | null; expectedAmount: number | null };
type Recent = { id: string; email: string; amount: number; currency: string; method: string; promoCode: string | null; createdAt: string };
type Revenue = { last30: Record<string, number>; total: Record<string, number>; count: number; countLast30: number };
type Payments = { pending: Pending[]; recent: Recent[]; revenue: Revenue; setupNeeded: boolean };

const ORDER: Record<string, number> = { expiring: 0, expired: 1, active: 2, free: 3 };
const money = (r: Record<string, number> | undefined) => {
  const parts = Object.entries(r ?? {}).map(([c, v]) => formatMoney(v, c));
  return parts.length ? parts.join(" + ") : "none yet";
};
const inputCls = "w-full rounded-lg border border-base-color bg-base px-3 py-2 text-text-base focus:border-cyan-accent focus:outline-none";
const card = "bg-elevated border border-base-color rounded-xl";

export default function AdminUpgradePage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [mail, setMail] = useState<{ configured: boolean; label?: string | null }>({ configured: false });
  const [pay, setPay] = useState<Payments | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ user: AdminUser; period: BillingPeriod } | null>(null);

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([
        fetch("/api/admin/users", { cache: "no-store" }),
        fetch("/api/admin/payments", { cache: "no-store" }).catch(() => null),
      ]);
      const uj = await u.json().catch(() => ({}));
      if (!u.ok) throw new Error(uj.error || `Request failed (${u.status})`);
      setUsers(uj.users as AdminUser[]);
      setMail(uj.mail ?? { configured: false });
      if (p && p.ok) setPay((await p.json()) as Payments);
    } catch (e: any) {
      console.error("Load error:", e);
      toast.error(e?.message || "Could not load users.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const sorted = useMemo(
    () => [...users].sort((a, b) => ORDER[a.state] - ORDER[b.state] || +new Date(b.created_at) - +new Date(a.created_at)),
    [users]
  );
  const count = (s: string) => users.filter((u) => u.state === s).length;

  const call = async (url: string, payload: Record<string, unknown>) => {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    const json = await res.json().catch(() => ({}));
    return { res, json };
  };
  const explain = (status: number, json: any) =>
    status === 403
      ? "The account you are logged in with right now is not the admin. Check the account shown at the top right."
      : status === 404 || status === 405
      ? "A server file is missing or in the wrong folder. Run: node scripts/check-routes.mjs"
      : json?.error || `Failed (${status})`;

  // ---------- give / extend Pro ----------
  const submitGrant = async (user: AdminUser, period: BillingPeriod, payment: Record<string, unknown> | null) => {
    setBusy(user.id);
    const { res, json } = await call("/api/admin/subscription", { userId: user.id, action: "grant", plan: "pro", period, ...(payment ? { payment } : {}) });
    setBusy(null);
    if (!res.ok) return toast.error(explain(res.status, json));
    toast.success(`${user.email}: Pro until ${formatDate(json.endsAt)}`);
    if (json.warning) toast.error(json.warning);
    setDialog(null);
    load();
  };

  const cancel = async (u: AdminUser) => {
    if (!confirm(`End ${u.email}'s Pro plan right now? They go back to Free immediately.`)) return;
    setBusy(u.id);
    const { res, json } = await call("/api/admin/subscription", { userId: u.id, action: "cancel" });
    setBusy(null);
    if (!res.ok) return toast.error(explain(res.status, json));
    toast.success("Plan ended");
    load();
  };

  // ---------- "I have paid" requests ----------
  const review = async (r: Pending, action: "approve" | "reject") => {
    const text =
      action === "approve"
        ? `Approve and give Pro to ${r.email}?\n\nThey say they paid ${formatMoney(r.amount, r.currency)} by ${METHOD_LABEL[r.method as PayMethod] ?? r.method}\nReference: ${r.reference}\n\nCheck your bank / PayPal / Payoneer first.`
        : `Reject this request from ${r.email}?`;
    if (!confirm(text)) return;
    setBusy(r.id);
    const { res, json } = await call("/api/admin/payments", { action, requestId: r.id });
    setBusy(null);
    if (!res.ok) return toast.error(explain(res.status, json));
    toast.success(action === "approve" ? `Pro given to ${r.email}` : "Request rejected");
    if (json.warning) toast.error(json.warning);
    load();
  };

  // ---------- reminders ----------
  const logReminder = (u: AdminUser, channel: "whatsapp" | "gmail") => {
    call("/api/admin/remind", { userId: u.id, channel, force: true }).then(load).catch(() => {});
  };
  const emailReminder = async (u: AdminUser, force = false) => {
    setBusy(u.id);
    const { res, json } = await call("/api/admin/remind", { userId: u.id, channel: "email", force });
    setBusy(null);
    if (res.status === 409 && json.code === "recent") {
      if (confirm(`${json.error}\n\nSend another one anyway?`)) return emailReminder(u, true);
      return;
    }
    if (!res.ok) return toast.error(explain(res.status, json));
    toast.success(`Reminder emailed to ${json.to}`);
    load();
  };

  if (loading) {
    return (
      <Section background="base" className="py-12 min-h-screen text-text-base">
        <AccountChip />
        <Container>
          <p className="text-center text-cyan-accent py-20">Loading...</p>
        </Container>
      </Section>
    );
  }

  return (
    <Section background="base" className="py-12 min-h-screen text-text-base">
      <AccountChip />
      <Container>
        <div className="max-w-4xl mx-auto space-y-6">
          <div>
            <h1 className="text-3xl font-bold">Admin: Manage Subscriptions</h1>
            <p className="text-text-muted">Verify the payment first, then give or extend Pro. <a href="/admin/setup" className="text-cyan-accent underline">Setup check</a></p>
          </div>

          {/* Revenue (real, from the payments you recorded) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {[
              ["Revenue, last 30 days", money(pay?.revenue.last30), `${pay?.revenue.countLast30 ?? 0} payments`],
              ["Revenue, all time", money(pay?.revenue.total), `${pay?.revenue.count ?? 0} payments`],
              ["Pending requests", String(pay?.pending.length ?? 0), "waiting for you"],
            ].map(([label, value, sub]) => (
              <div key={label} className={`${card} p-4`}>
                <p className="text-xs text-text-muted">{label}</p>
                <p className="text-xl font-bold mt-1">{value}</p>
                <p className="text-xs text-text-muted">{sub}</p>
              </div>
            ))}
          </div>
          {pay?.setupNeeded && (
            <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">
              Payments are not set up yet. Run <code>supabase/billing.sql</code> in the Supabase SQL Editor, then reload this page.
            </p>
          )}
          {!mail.configured && (
            <p className="rounded-lg border border-base-color bg-elevated p-3 text-xs text-text-muted">
              Email reminders are off (no email account connected). You can still use the WhatsApp and Gmail buttons. To turn on one-click email, add GMAIL_USER and GMAIL_APP_PASSWORD in Vercel.
            </p>
          )}

          {/* Pending "I have paid" requests */}
          {pay && pay.pending.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-xl font-bold">Payments waiting for you ({pay.pending.length})</h2>
              {pay.pending.map((r) => {
                const off = r.expectedAmount !== null && Math.abs(r.expectedAmount - r.amount) > Math.max(1, r.expectedAmount * 0.02);
                return (
                  <div key={r.id} className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0 text-sm">
                      <p className="font-semibold truncate">{r.email}</p>
                      <p>
                        <strong>{formatMoney(r.amount, r.currency)}</strong> by {METHOD_LABEL[r.method as PayMethod] ?? r.method} · ref <span className="font-mono">{r.reference}</span>
                      </p>
                      <p className="text-xs text-text-muted">
                        Sent {formatDate(r.createdAt)}
                        {r.promoCode ? ` · ${r.promoCode}` : ""}
                        {r.expectedAmount !== null && ` · expected ${formatMoney(r.expectedAmount, r.currency)}`}
                        {r.note ? ` · "${r.note}"` : ""}
                      </p>
                      {off && <p className="text-xs text-amber-300">The amount is different from the expected price. Check it carefully.</p>}
                    </div>
                    <div className="flex gap-2 shrink-0">
                      <Button size="sm" disabled={busy === r.id} onClick={() => review(r, "approve")} className="bg-cyan-400 hover:bg-cyan-300 text-black font-semibold">Approve</Button>
                      <Button size="sm" variant="outline" disabled={busy === r.id} onClick={() => review(r, "reject")} className="border-red-500/40 text-red-400 hover:bg-red-500/10">Reject</Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
            {[
              ["Running", count("active") + count("expiring"), "text-emerald-300"],
              ["Ending in 3 days", count("expiring"), "text-amber-300"],
              ["Expired", count("expired"), "text-red-300"],
              ["Free users", count("free"), "text-text-muted"],
            ].map(([label, n, tone]) => (
              <div key={label as string} className={`${card} p-3`}>
                <p className={`text-2xl font-bold ${tone}`}>{n}</p>
                <p className="text-xs text-text-muted">{label}</p>
              </div>
            ))}
          </div>

          {/* Users */}
          <div className="space-y-3">
            {sorted.map((u) => {
              const running = u.state === "active" || u.state === "expiring";
              const disabled = busy === u.id;
              const kind = reminderKind(u);
              const reminder = kind ? buildReminder({ kind, name: u.name, endsAt: u.endsAt, daysLeft: u.daysLeft, promoPercent: u.promo?.percentOff }) : null;
              const wa = reminder ? whatsappLink(u.phone, reminder.text) : null;
              const badge =
                u.state === "expiring" ? { text: `Pro · ends in ${u.daysLeft} day${u.daysLeft === 1 ? "" : "s"}`, cls: "bg-amber-500/15 text-amber-300" }
                : u.state === "active" ? { text: `Pro · ${u.daysLeft} days left`, cls: "bg-emerald-500/15 text-emerald-300" }
                : u.state === "expired" ? { text: "Pro · expired", cls: "bg-red-500/15 text-red-300" }
                : { text: u.canceled ? "Free (canceled)" : "Free", cls: "bg-white/5 text-text-muted" };
              return (
                <div key={u.id} className={`${card} p-5 space-y-3`}>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{u.email}{u.name ? <span className="font-normal text-text-muted"> · {u.name}</span> : null}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className={`rounded-full px-2.5 py-0.5 font-semibold ${badge.cls}`}>{badge.text}</span>
                        {u.promo && (
                          <span className="rounded-full bg-purple-500/15 px-2.5 py-0.5 font-semibold text-purple-200">
                            {u.promo.code} · {u.promo.percentOff}% off · pays {formatMoney(priceAfterDiscount("PKR", u.promo.percentOff), "PKR")}
                          </span>
                        )}
                        {u.pendingRequest && <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 font-semibold text-amber-300">payment request waiting</span>}
                        <span className="text-text-muted">Joined {formatDate(u.created_at)}</span>
                        {u.phone && <span className="text-text-muted">{u.phone}</span>}
                        {u.state !== "free" && (
                          <span className="text-text-muted">
                            Started {formatDate(u.startedAt)} · {running ? "Ends" : "Ended"} {formatDate(u.endsAt)}
                            {u.billingPeriod ? ` · ${u.billingPeriod}` : ""}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0">
                      <Button size="sm" disabled={disabled} onClick={() => setDialog({ user: u, period: "monthly" })} className="bg-cyan-400 hover:bg-cyan-300 text-black font-semibold">
                        {running ? "+1 month" : u.state === "expired" ? "Renew 1 month" : "Give Pro 1 month"}
                      </Button>
                      <Button size="sm" variant="outline" disabled={disabled} onClick={() => setDialog({ user: u, period: "yearly" })}>
                        {running ? "+1 year" : u.state === "expired" ? "Renew 1 year" : "Give Pro 1 year"}
                      </Button>
                      {running && (
                        <Button size="sm" variant="outline" disabled={disabled} onClick={() => cancel(u)} className="border-red-500/40 text-red-400 hover:bg-red-500/10">End plan</Button>
                      )}
                    </div>
                  </div>

                  {reminder && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-base-color pt-3 text-sm">
                      <span className="text-text-muted">Remind about renewal:</span>
                      <Button size="sm" variant="outline" disabled={disabled} onClick={() => emailReminder(u)} title={mail.configured ? "Sends an email to this user" : "Email is not connected yet"}>
                        Email
                      </Button>
                      {wa ? (
                        <a href={wa} target="_blank" rel="noopener noreferrer" onClick={() => logReminder(u, "whatsapp")}>
                          <Button size="sm" variant="outline" type="button">WhatsApp</Button>
                        </a>
                      ) : (
                        <Button size="sm" variant="outline" disabled title={u.phone && !normalizePhone(u.phone) ? "The phone number looks wrong" : "This user has not added a phone number"}>WhatsApp</Button>
                      )}
                      <a href={gmailComposeLink(u.email, reminder.subject, reminder.text)} target="_blank" rel="noopener noreferrer" onClick={() => logReminder(u, "gmail")}>
                        <Button size="sm" variant="outline" type="button">Open in Gmail</Button>
                      </a>
                      {u.lastReminder && <span className="text-xs text-text-muted">Last reminder: {formatDate(u.lastReminder.at)} ({u.lastReminder.channel})</span>}
                    </div>
                  )}
                </div>
              );
            })}
            {users.length === 0 && <p className="text-center text-text-muted py-10">No users yet.</p>}
          </div>

          {/* Recent payments */}
          {pay && pay.recent.length > 0 && (
            <div className={`${card} p-5`}>
              <h2 className="font-semibold mb-3">Recent payments</h2>
              <ul className="divide-y divide-base-color text-sm">
                {pay.recent.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate">{p.email}</span>
                    <span className="text-text-muted text-xs">{METHOD_LABEL[p.method as PayMethod] ?? p.method}{p.promoCode ? ` · ${p.promoCode}` : ""} · {formatDate(p.createdAt)}</span>
                    <strong>{formatMoney(p.amount, p.currency)}</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className={`${card} p-5 text-sm text-text-muted space-y-1`}>
            <p className="font-semibold text-text-base">How it works</p>
            <p>1. The customer pays and presses &quot;I have paid&quot; on the Upgrade page. 2. You check the payment in your bank / PayPal / Payoneer. 3. Press Approve.</p>
            <p>If you receive a payment another way (WhatsApp, cash), use &quot;Give Pro&quot; and enter the amount, so your revenue stays correct.</p>
            <p>A plan ends by itself on its end date and the user goes back to Free. Nothing renews automatically. A payment made before the end date adds a month after the current end, so no days are lost. 1 month = 30 days.</p>
          </div>
        </div>
      </Container>

      {dialog && (
        <GrantDialog
          user={dialog.user}
          period={dialog.period}
          busy={busy === dialog.user.id}
          onClose={() => setDialog(null)}
          onConfirm={(payment) => submitGrant(dialog.user, dialog.period, payment)}
        />
      )}
    </Section>
  );
}

/* ---------------------------------------------------------- give / extend dialog */

function GrantDialog({ user, period, busy, onClose, onConfirm }: { user: AdminUser; period: BillingPeriod; busy: boolean; onClose: () => void; onConfirm: (payment: Record<string, unknown> | null) => void }) {
  const running = user.state === "active" || user.state === "expiring";
  const row = user.state === "free" ? null : { plan: user.plan, status: "active", started_at: user.startedAt, current_period_end: user.endsAt, billing_period: user.billingPeriod };
  const { endsAt } = nextPeriod(row, period);
  const [free, setFree] = useState(false);
  const [currency, setCurrency] = useState<Currency>("PKR");
  const [method, setMethod] = useState<PayMethod>("bank");
  const [amount, setAmount] = useState(period === "monthly" ? String(priceAfterDiscount("PKR", user.promo?.percentOff ?? 0)) : "");
  const [note, setNote] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-base-color bg-elevated p-6 space-y-4">
        <div>
          <h3 className="text-lg font-bold">{running ? "Extend" : "Give"} Pro by {period === "yearly" ? "1 year" : "1 month"}</h3>
          <p className="text-sm text-text-muted">{user.email}</p>
          <p className="text-sm">New end date: <strong>{formatDate(endsAt)}</strong></p>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} /> No payment (gift or test)
        </label>

        {!free && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              <label className="col-span-1 text-sm">
                <span className="mb-1 block text-text-muted">Currency</span>
                <select className={inputCls} value={currency} onChange={(e) => { const c = e.target.value as Currency; setCurrency(c); if (period === "monthly") setAmount(String(priceAfterDiscount(c, user.promo?.percentOff ?? 0))); }}>
                  {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
                </select>
              </label>
              <label className="col-span-2 text-sm">
                <span className="mb-1 block text-text-muted">Amount received</span>
                <input className={inputCls} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </label>
            </div>
            <label className="block text-sm">
              <span className="mb-1 block text-text-muted">Paid with</span>
              <select className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                {METHODS.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-text-muted">Note (optional)</span>
              <input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
            </label>
            {user.promo && <p className="text-xs text-purple-200">{user.promo.code}: this customer should pay {formatMoney(priceAfterDiscount(currency, user.promo.percentOff), currency)} per month.</p>}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            disabled={busy || (!free && !(Number(amount) > 0))}
            onClick={() => onConfirm(free ? null : { amount, currency, method, note })}
            className="bg-cyan-400 hover:bg-cyan-300 text-black font-semibold"
          >
            {busy ? "Saving..." : "Confirm"}
          </Button>
        </div>
      </div>
    </div>
  );
}
