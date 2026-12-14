import Link from "next/link";
import { PAYMENT } from "@/lib/payment";

/**
 * Your public support email, taken from NEXT_PUBLIC_SUPPORT_EMAIL (set it in Vercel).
 * If it is not set yet, it links to the contact page instead of showing a fake address.
 */
export default function SupportEmail({ className }: { className?: string }) {
  return PAYMENT.supportEmail ? (
    <a href={`mailto:${PAYMENT.supportEmail}`} className={className}>
      {PAYMENT.supportEmail}
    </a>
  ) : (
    <Link href="/contact" className={className}>
      our contact page
    </Link>
  );
}
