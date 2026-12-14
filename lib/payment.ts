// Payment and contact details shown on the /upgrade page.
// They come from Vercel environment variables, so no fake placeholder can ever reach a customer.
// NEXT_PUBLIC_ variables are baked in at build time: after changing them, Redeploy.
//
//   NEXT_PUBLIC_PAY_BANK_NAME        e.g. Meezan Bank
//   NEXT_PUBLIC_PAY_ACCOUNT_TITLE    name on the account
//   NEXT_PUBLIC_PAY_ACCOUNT_NUMBER   account number
//   NEXT_PUBLIC_PAY_IBAN             IBAN
//   NEXT_PUBLIC_PAY_SWIFT            SWIFT code (optional, for international transfers)
//   NEXT_PUBLIC_PAYONEER_REQUESTS    (optional) 1 = offer Payoneer without showing any email (customer asks, you send a payment request)
//   NEXT_PUBLIC_PAYONEER_EMAIL       (optional) your Payoneer account email, for Payoneer-to-Payoneer transfers (it becomes PUBLIC)
//   NEXT_PUBLIC_PAYPAL_EMAIL         (optional) ONLY if your PayPal account can really receive money
//   NEXT_PUBLIC_PAYPAL_ME            (optional) your paypal.me link
//   NEXT_PUBLIC_SUPPORT_EMAIL        an inbox you really read
//   NEXT_PUBLIC_WHATSAPP             digits only with country code, e.g. 923001234567 (optional)

const clean = (v: string | undefined) => (v ?? "").trim();

export const PAYMENT = {
  bankName: clean(process.env.NEXT_PUBLIC_PAY_BANK_NAME),
  accountTitle: clean(process.env.NEXT_PUBLIC_PAY_ACCOUNT_TITLE),
  accountNumber: clean(process.env.NEXT_PUBLIC_PAY_ACCOUNT_NUMBER),
  iban: clean(process.env.NEXT_PUBLIC_PAY_IBAN),
  swift: clean(process.env.NEXT_PUBLIC_PAY_SWIFT),
  paypalEmail: clean(process.env.NEXT_PUBLIC_PAYPAL_EMAIL),
  paypalMe: clean(process.env.NEXT_PUBLIC_PAYPAL_ME),
  payoneerEmail: clean(process.env.NEXT_PUBLIC_PAYONEER_EMAIL),
  // "1" = offer Payoneer WITHOUT showing your Payoneer email: customers ask you for a payment request instead.
  payoneerRequests: clean(process.env.NEXT_PUBLIC_PAYONEER_REQUESTS) === "1",
  supportEmail: clean(process.env.NEXT_PUBLIC_SUPPORT_EMAIL),
  whatsapp: clean(process.env.NEXT_PUBLIC_WHATSAPP).replace(/\D/g, ""),
};

/** The bank block is shown only when the essentials are really set. */
export const bankConfigured = !!(PAYMENT.bankName && PAYMENT.accountTitle && (PAYMENT.accountNumber || PAYMENT.iban));

export const paypalConfigured = !!(PAYMENT.paypalEmail || PAYMENT.paypalMe);
export const payoneerConfigured = !!(PAYMENT.payoneerEmail || PAYMENT.payoneerRequests);
