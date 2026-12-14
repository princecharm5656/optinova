"use client";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CheckCircle2, AlertTriangle, XCircle, Loader2, RefreshCw, Mail } from "lucide-react";
import Container from "@/components/shared/container";
import Section from "@/components/wrapper/section";
import { Button } from "@/components/ui/button";
import AccountChip from "@/components/magic/account-chip";
import { toast } from "@/lib/toast";
import type { Check, CheckStatus, PaymentPreview } from "@/lib/setup-check";

export const dynamic = "force-dynamic";

type Report = { checks: Check[]; preview: PaymentPreview; mail: { configured: boolean; label?: string | null } };

const GROUP_ORDER = [
  "Keys and logins (only the server sees these)",
  "Public contact details (everyone can see these)",
  "Payment details (customers see these on the Upgrade page)",
  "Database (Supabase)",
  "Security: can visitors who are NOT logged in read private data?",
];
const ICON: Record<CheckStatus, { Icon: typeof CheckCircle2; cls: string }> = {
  ok: { Icon: CheckCircle2, cls: "text-emerald-400" },
  warn: { Icon: AlertTriangle, cls: "text-amber-400" },
  bad: { Icon: XCircle, cls: "text-red-400" },
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1 rounded-lg bg-base px-4 py-2.5">
      <span className="text-sm text-text-muted">{label}</span>
      <span className="font-mono text-base break-all">{value || <span className="text-text-muted">not set</span>}</span>
    </div>
  );
}

export default function AdminSetupPage() {
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/setup", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 403 ? "This account is not the admin." : json.error || `Request failed (${res.status})`);
      setReport(json as Report);
    } catch (e: any) {
      toast.error(e?.message || "Could not run the checks.");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const sendTest = async () => {
    setTesting(true);
    try {
      const res = await fetch("/api/admin/setup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "test-email" }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return toast.error(json.error || `Failed (${res.status})`);
      toast.success(`Test email sent to ${json.to}. Check your inbox (and spam).`);
    } finally {
      setTesting(false);
    }
  };

  const bad = report?.checks.filter((c) => c.status === "bad").length ?? 0;
  const warn = report?.checks.filter((c) => c.status === "warn").length ?? 0;
  const groups = report ? [...new Set(report.checks.map((c) => c.group))].sort((a, b) => (GROUP_ORDER.indexOf(a) + 99) % 99 - (GROUP_ORDER.indexOf(b) + 99) % 99) : [];
  const p = report?.preview;

  return (
    <Section background="base" className="py-12 min-h-screen text-text-base">
      <AccountChip />
      <Container>
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="text-3xl font-bold">Setup check</h1>
              <p className="text-text-muted">Is everything connected and set correctly? Fix the red items first.</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" onClick={load} disabled={loading}>
                {loading ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-2" />} Check again
              </Button>
              <Button onClick={sendTest} disabled={testing || !report?.mail.configured} title={report?.mail.configured ? "" : "Email is not connected yet"} className="bg-cyan-400 hover:bg-cyan-300 text-black font-semibold">
                {testing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Mail className="w-4 h-4 mr-2" />} Send me a test email
              </Button>
            </div>
          </div>

          {loading && !report && <p className="text-center text-cyan-accent py-16">Checking...</p>}

          {report && (
            <>
              <div className={`rounded-xl border p-4 ${bad ? "border-red-500/40 bg-red-500/10" : warn ? "border-amber-500/40 bg-amber-500/10" : "border-emerald-500/40 bg-emerald-500/10"}`}>
                <p className="font-semibold">
                  {bad ? `${bad} thing${bad === 1 ? "" : "s"} must be fixed` : warn ? "No serious problem" : "Everything looks good"}
                  {warn > 0 && <span className="font-normal text-text-muted"> · {warn} warning{warn === 1 ? "" : "s"}</span>}
                </p>
              </div>

              {groups.map((g) => (
                <div key={g} className="bg-elevated border border-base-color rounded-xl p-5 space-y-3">
                  <h2 className="font-semibold">{g}</h2>
                  <ul className="divide-y divide-base-color">
                    {report.checks.filter((c) => c.group === g).map((c) => {
                      const { Icon, cls } = ICON[c.status];
                      return (
                        <li key={c.id} className="flex gap-3 py-3">
                          <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${cls}`} />
                          <div className="min-w-0 text-sm">
                            <p className="font-medium">{c.label}</p>
                            <p className="text-text-muted">{c.detail}</p>
                            {c.fix && c.status !== "ok" && <p className="mt-1 text-cyan-accent">What to do: {c.fix}</p>}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}

              {p && (
                <div className="bg-elevated border border-base-color rounded-xl p-5 space-y-3">
                  <h2 className="font-semibold">What customers see (compare with your bank app)</h2>
                  <p className="text-sm text-text-muted">Check every digit. One wrong digit means a customer sends money to the wrong place.</p>
                  <Row label="Bank" value={p.bankName} />
                  <Row label="Account title" value={p.accountTitle} />
                  <Row label="Account number" value={p.accountNumber} />
                  <Row label="IBAN" value={p.iban} />
                  <Row label="SWIFT" value={p.swift} />
                  <Row label="PayPal email" value={p.paypalEmail} />
                  <Row label="PayPal.me link" value={p.paypalMe} />
                  <Row label="Payoneer email" value={p.payoneerEmail || (p.payoneerRequests ? "(hidden: payment requests only)" : "")} />
                  <Row label="Support email" value={p.supportEmail} />
                  <Row label="WhatsApp" value={p.whatsapp} />
                  <p className="text-sm">
                    See the real page: <Link href="/upgrade" className="text-cyan-accent underline">/upgrade</Link> · <Link href="/contact" className="text-cyan-accent underline">/contact</Link>
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </Container>
    </Section>
  );
}
