"use client";

import Section from "@/components/wrapper/section";
import Container from "@/components/shared/container";
import { Mail, MessageCircle } from "lucide-react";
import { PAYMENT } from "@/lib/payment";

// Contact details come from Vercel settings (NEXT_PUBLIC_SUPPORT_EMAIL, NEXT_PUBLIC_WHATSAPP),
// so the page never shows an address or number that is not really yours.
export default function ContactPage() {
  const { supportEmail, whatsapp } = PAYMENT;
  const hasAny = !!(supportEmail || whatsapp);

  return (
    <Section background="base" className="py-12 min-h-screen text-text-base">
      <Container>
        <div className="max-w-2xl mx-auto space-y-8">
          <div className="text-center space-y-3">
            <h1 className="text-4xl md:text-5xl font-bold">Get in Touch</h1>
            <p className="text-text-muted">Questions, feedback, or support? We&apos;re here to help.</p>
          </div>

          <div className="bg-elevated border border-base-color rounded-2xl p-6 space-y-4">
            {supportEmail && (
              <a
                href={`mailto:${supportEmail}`}
                className="flex items-center gap-4 p-4 rounded-xl bg-base hover:border-cyan-accent/50 border border-transparent transition-colors"
              >
                <div className="w-12 h-12 rounded-xl bg-cyan-accent/10 flex items-center justify-center">
                  <Mail className="w-6 h-6 text-cyan-accent" />
                </div>
                <div className="min-w-0">
                  <p className="font-semibold">Email Support</p>
                  <p className="text-sm text-text-muted truncate">{supportEmail}</p>
                </div>
              </a>
            )}

            {whatsapp && (
              <a
                href={`https://wa.me/${whatsapp}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-4 p-4 rounded-xl bg-base hover:border-green-400/50 border border-transparent transition-colors"
              >
                <div className="w-12 h-12 rounded-xl bg-green-500/10 flex items-center justify-center">
                  <MessageCircle className="w-6 h-6 text-green-400" />
                </div>
                <div>
                  <p className="font-semibold">WhatsApp</p>
                  <p className="text-sm text-text-muted">Quick replies during business hours</p>
                </div>
              </a>
            )}

            {!hasAny && (
              <p className="text-center text-text-muted py-6">Our contact details are being set up. Please check back soon.</p>
            )}
          </div>

          <div className="text-center text-sm text-text-muted space-y-1">
            <p>Response time: Usually within 24 hours</p>
            <p>Founded by Ram Dhingana</p>
          </div>
        </div>
      </Container>
    </Section>
  );
}
