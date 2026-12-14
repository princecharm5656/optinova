"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Mail, Copy, Check, Building2, MessageCircle, Zap, Globe, Tag, Loader2 } from "lucide-react";
import Container from "@/components/shared/container";
import Section from "@/components/wrapper/section";
import { Button } from "@/components/ui/button";
import PlanBanner from "@/components/magic/plan-banner";
import { useSubscription } from "@/lib/use-subscription";
import { formatDate } from "@/lib/subscription";
import { PAYMENT, bankConfigured, paypalConfigured, payoneerConfigured } from "@/lib/payment";
import { CURRENCIES, METHODS, METHOD_LABEL, formatMoney, priceAfterDiscount, type Currency, type PayMethod } from "@/lib/pricing";
import { toast } from "@/lib/toast";

export const dynamic = "force-dynamic";

type Billing = {
  promo: { code: string; percentOff: number } | null;
  requests: { id: string; method: string; amount: number; currency: string; reference: string; status: string; created_at: string }[];
  setupNeeded: boolean;
};

const box = "bg-elevated border border-base-color rounded-2xl p-6 space-y-4";
const field = "w-full rounded-lg border border-base-color bg-base px-3 py-2.5 text-text-base placeholder:text-text-muted/60 focus:border-cyan-accent focus:outline-none";
const cta = "bg-cyan-400 text-black font-semibold hover:bg-cyan-300";

function CopyRow({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg bg-base px-4 py-2.5">
      <div className="min-w-0">
        <p className="text-xs text-text-muted">{label}</p>
        <p className="font-mono text-sm truncate">{value}</p>
      </div>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1800);
          } catch {
            toast.error("Could not copy. Select the text and copy it by hand.");
          }
        }}
        aria-label={`Copy ${label}`}
        className="shrink-0 text-text-muted hover:text-cyan-accent"
      >
        {done ? <Check className="w-4 h-4 text-green-400" /> : <Copy className="w-4 h-4" />}
      </button>
    </div>
  );
}

export default function UpgradePage() {
  const sub = useSubscription();
  const running = sub?.state === "active" || sub?.state === "expiring";

  const [billing, setBilling] = useState<Billing | null>(null);
  const [loggedOut, setLoggedOut] = useState(false);
  const loadBilling = useCallback(async () => {
    try {
      const res = await fetch("/api/billing", { cache: "no-store" });
      if (res.status === 401) return setLoggedOut(true);
      if (res.ok) setBilling((await res.json()) as Billing);
    } catch {
      /* page still works without it */
    }
  }, []);
  useEffect(() => {
    loadBilling();
  }, [loadBilling]);

  // ---------- price (with promo) ----------
  const percentOff = billing?.promo?.percentOff ?? 0;
  const pkr = priceAfterDiscount("PKR", percentOff);
  const usd = priceAfterDiscount("USD", percentOff);

  const [code, setCode] = useState("");
  const [applying, setApplying] = useState(false);
  const applyCode = async () => {
    if (!code.trim()) return;
    setApplying(true);
    try {
      const res = await fetch("/api/billing/promo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(j.error || "Could not apply the code.");
      toast.success(`${j.code} applied: ${j.percentOff}% off`);
      setCode("");
      await loadBilling();
    } finally {
      setApplying(false);
    }
  };

  // ---------- "I have paid" form ----------
  const methods = useMemo<PayMethod[]>(
    () => METHODS.filter((m) => (m === "bank" ? bankConfigured : m === "paypal" ? paypalConfigured : m === "payoneer" ? payoneerConfigured : true)),
    []
  );
  const [method, setMethod] = useState<PayMethod>(methods[0]);
  const [currency, setCurrency] = useState<Currency>(methods[0] === "bank" || methods[0] === "other" ? "PKR" : "USD");
  const [amount, setAmount] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  // keep the amount in step with the currency / promo until the user types their own
  useEffect(() => {
    if (!amountTouched) setAmount(String(currency === "PKR" ? pkr : usd));
  }, [currency, pkr, usd, amountTouched]);

  const pending = billing?.requests.find((r) => r.status === "pending");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    try {
      const res = await fetch("/api/billing/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method, amount, currency, reference, note }),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(j.error || "Could not send. Please try again.");
      toast.success("Thank you! We will check your payment and activate Pro soon.");
      setReference("");
      setNote("");
      await loadBilling();
    } finally {
      setSending(false);
    }
  };

  // ---------- helpers for links ----------
  const askText = `Hi, I would like to pay for OptiNova Pro (${formatMoney(usd, "USD")}) with a Payoneer payment request. Please send it to my account email.`;
  const contactHref = PAYMENT.whatsapp
    ? `https://wa.me/${PAYMENT.whatsapp}?text=${encodeURIComponent(askText)}`
    : PAYMENT.supportEmail
    ? `mailto:${PAYMENT.supportEmail}?subject=${encodeURIComponent("OptiNova Pro: Payoneer payment request")}&body=${encodeURIComponent(askText)}`
    : "/contact";
  const paypalHref = PAYMENT.paypalMe
    ? `${/^https?:\/\//.test(PAYMENT.paypalMe) ? PAYMENT.paypalMe : `https://${PAYMENT.paypalMe}`}`.replace(/\/$/, "") + `/${usd}USD`
    : "";
  const anyInternational = paypalConfigured || payoneerConfigured;

  return (
    <Section background="base" className="py-12 min-h-screen text-text-base">
      <Container>
        <div className="max-w-2xl mx-auto space-y-8">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-accent/10 border border-cyan-accent/30 text-cyan-accent text-sm">
              <Zap className="w-4 h-4" />
              Upgrade to Pro
            </div>
            <h1 className="text-4xl md:text-5xl font-bold">Choose Your Plan</h1>
            <p className="text-text-muted">Pay for one month at a time. Nothing renews automatically.</p>
          </div>

          <PlanBanner />
          {running && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-100">
              You are on <strong>Pro until {formatDate(sub?.endsAt)}</strong> ({sub?.daysLeft} day{sub?.daysLeft === 1 ? "" : "s"} left). If you pay now, the new
              month is added after that date, so you lose no days.
            </div>
          )}

          {/* Plan + price */}
          <div className="rounded-2xl border border-cyan-accent/40 bg-elevated p-6 space-y-5">
            <div className="flex items-end justify-between gap-4">
              <div>
                <p className="text-sm text-text-muted">Pro, 30 days</p>
                <p className="text-4xl font-bold">
                  {formatMoney(pkr, "PKR")}
                  {percentOff > 0 && <span className="ml-3 text-lg font-normal text-text-muted line-through">{formatMoney(priceAfterDiscount("PKR", 0), "PKR")}</span>}
                </p>
                <p className="text-sm text-text-muted">
                  about {formatMoney(usd, "USD")} for international payments
                  {percentOff > 0 && <span className="text-emerald-300"> · {percentOff}% off with {billing?.promo?.code}</span>}
                </p>
              </div>
            </div>
            <ul className="grid gap-2 sm:grid-cols-2 text-sm">
              {["400 AI generations per day", "600 images and 100 business blueprints per day", "All tools included", "Save your history", "Priority email support", "Early access to new features"].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <Check className="w-4 h-4 text-green-400 shrink-0" /> {t}
                </li>
              ))}
            </ul>

            {/* Promo code */}
            {loggedOut ? null : billing?.promo ? (
              <p className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 p-3 text-sm text-emerald-100 flex items-center gap-2">
                <Tag className="w-4 h-4" /> <span><strong>{billing.promo.code}</strong> is on your account: {billing.promo.percentOff}% off every month you renew.</span>
              </p>
            ) : (
              <div className="flex gap-2">
                <input className={field} placeholder="Promo code (for example LAUNCH50)" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === "Enter" && applyCode()} maxLength={30} />
                <Button onClick={applyCode} disabled={applying || !code.trim()} className={cta}>
                  {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : "Apply"}
                </Button>
              </div>
            )}
          </div>

          {/* Pakistan: bank */}
          {bankConfigured ? (
            <div className={box}>
              <h3 className="text-xl font-bold flex items-center gap-2">
                <Building2 className="w-5 h-5" /> Bank transfer (PKR)
              </h3>
              <div className="space-y-2">
                <CopyRow label="Bank" value={PAYMENT.bankName} />
                <CopyRow label="Account title" value={PAYMENT.accountTitle} />
                {PAYMENT.accountNumber && <CopyRow label="Account number" value={PAYMENT.accountNumber} />}
                {PAYMENT.iban && <CopyRow label="IBAN" value={PAYMENT.iban} />}
                {PAYMENT.swift && <CopyRow label="SWIFT (international)" value={PAYMENT.swift} />}
                <CopyRow label="Amount to send" value={formatMoney(pkr, "PKR")} />
              </div>
            </div>
          ) : !anyInternational ? (
            <div className="bg-elevated border border-amber-500/30 rounded-2xl p-6 text-center space-y-3">
              <h3 className="text-xl font-bold">Payment details are being set up</h3>
              <p className="text-sm text-text-muted">To upgrade right now, please contact us and we will send you the payment details.</p>
              <Link href="/contact">
                <Button className={cta}>Contact us to upgrade</Button>
              </Link>
            </div>
          ) : null}

          {/* International */}
          {anyInternational && (
            <div className={box}>
              <h3 className="text-xl font-bold flex items-center gap-2">
                <Globe className="w-5 h-5" /> International payment (USD)
              </h3>
              {paypalConfigured && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">PayPal</p>
                  {PAYMENT.paypalEmail && <CopyRow label="Send to PayPal email" value={PAYMENT.paypalEmail} />}
                  <CopyRow label="Amount" value={formatMoney(usd, "USD")} />
                  {paypalHref && (
                    <a href={paypalHref} target="_blank" rel="noopener noreferrer">
                      <Button className={`${cta} w-full`}>Pay {formatMoney(usd, "USD")} with PayPal</Button>
                    </a>
                  )}
                </div>
              )}
              {payoneerConfigured && (
                <div className="space-y-2">
                  <p className="text-sm font-semibold">Payoneer</p>
                  {PAYMENT.payoneerEmail && <CopyRow label="Send to Payoneer email" value={PAYMENT.payoneerEmail} />}
                  <CopyRow label="Amount" value={formatMoney(usd, "USD")} />
                  <p className="text-xs text-text-muted">
                    {PAYMENT.payoneerEmail ? "No Payoneer account? Ask us for a payment request and you can pay by card or bank." : "Ask us for a payment request. We send you a secure link and you can pay by card or bank."}{" "}
                    <a href={contactHref} className="text-cyan-accent underline" target={contactHref.startsWith("http") ? "_blank" : undefined} rel="noopener noreferrer">Ask for a payment request</a>
                  </p>
                </div>
              )}
              <p className="text-xs text-text-muted">Add your OptiNova account email in the payment note, so we can find your payment.</p>
            </div>
          )}

          {/* I have paid */}
          <div className={box}>
            <h3 className="text-xl font-bold">I have paid</h3>
            {loggedOut ? (
              <p className="text-sm text-text-muted">
                Please <Link href="/login" className="text-cyan-accent underline">log in</Link> first, then tell us about your payment here.
              </p>
            ) : pending ? (
              <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
                We received your payment details ({formatMoney(pending.amount, pending.currency)}, reference <strong>{pending.reference}</strong>) on {formatDate(pending.created_at)}.
                We are checking it and will activate Pro within 24 hours.
              </div>
            ) : billing?.setupNeeded ? (
              <p className="text-sm text-text-muted">This form is not ready yet. Please contact us with your payment proof.</p>
            ) : (
              <form onSubmit={submit} className="space-y-3">
                <p className="text-sm text-text-muted">After you pay, fill this in. It lets us find your payment quickly and activate Pro within 24 hours.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <label className="block text-sm">
                    <span className="mb-1 block text-text-muted">Paid with</span>
                    <select className={field} value={method} onChange={(e) => setMethod(e.target.value as PayMethod)}>
                      {methods.map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block text-text-muted">Currency</span>
                    <select className={field} value={currency} onChange={(e) => { setCurrency(e.target.value as Currency); setAmountTouched(false); }}>
                      {CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm">
                    <span className="mb-1 block text-text-muted">Amount you sent</span>
                    <input className={field} inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); }} />
                  </label>
                </div>
                <label className="block text-sm">
                  <span className="mb-1 block text-text-muted">Transaction ID or reference number</span>
                  <input className={field} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} placeholder="From your bank / PayPal / Payoneer receipt" required />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-text-muted">Note (optional)</span>
                  <input className={field} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
                </label>
                <Button type="submit" disabled={sending} className={`${cta} w-full`} size="lg">
                  {sending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Send payment details
                </Button>
              </form>
            )}
            {billing?.requests.some((r) => r.status === "rejected") && !pending && (
              <p className="text-xs text-text-muted">Your last request could not be verified. Please check the reference number or contact us.</p>
            )}
          </div>

          {PAYMENT.supportEmail && (
            <a href={`mailto:${PAYMENT.supportEmail}?subject=OptiNova Pro Upgrade`}>
              <Button variant="outline" className="w-full" size="lg">
                <Mail className="w-4 h-4 mr-2" /> Email us about your payment
              </Button>
            </a>
          )}
          {PAYMENT.whatsapp && (
            <div className="bg-elevated border border-base-color rounded-2xl p-6 text-center space-y-3">
              <MessageCircle className="w-8 h-8 mx-auto text-green-400" />
              <h3 className="font-bold">Questions?</h3>
              <a href={`https://wa.me/${PAYMENT.whatsapp}`} target="_blank" rel="noopener noreferrer">
                <Button variant="outline">Message us on WhatsApp</Button>
              </a>
            </div>
          )}

          <p className="text-center text-xs text-text-muted">Manual verification · Activated within 24 hours · Nothing renews automatically</p>
        </div>
      </Container>
    </Section>
  );
}
