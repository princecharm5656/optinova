// Prices and money formatting. One place, so the upgrade page, the admin page and the emails agree.

export type Currency = "PKR" | "USD";
export const CURRENCIES: Currency[] = ["PKR", "USD"];
export const METHODS = ["bank", "paypal", "payoneer", "other"] as const;
export type PayMethod = (typeof METHODS)[number];

export const METHOD_LABEL: Record<PayMethod, string> = {
  bank: "Bank transfer",
  paypal: "PayPal",
  payoneer: "Payoneer",
  other: "Other",
};

/** Pro, per month (30 days). */
export const PRO_PRICE: Record<Currency, number> = { PKR: 2500, USD: 9 };

/** Price after a percentage discount (PKR in whole rupees, USD in cents). */
export function priceAfterDiscount(currency: Currency, percentOff = 0): number {
  const pct = Math.min(100, Math.max(0, Number.isFinite(percentOff) ? percentOff : 0));
  const raw = (PRO_PRICE[currency] * (100 - pct)) / 100;
  return currency === "PKR" ? Math.round(raw) : Math.round(raw * 100) / 100;
}

export function formatMoney(amount: number, currency: Currency | string): string {
  if (currency === "USD") return `$${amount.toFixed(2).replace(/\.00$/, "")}`;
  return `${currency} ${Math.round(amount).toLocaleString("en-US")}`;
}
