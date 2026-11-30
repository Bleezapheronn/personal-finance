export const ACCOUNT_PROVIDER_KEYS = [
  "equity", "kcb", "co-operative", "absa", "ncba", "im", "dtb", "stanbic",
  "standard-chartered", "family", "hfcb", "national-bank",
  "m-pesa", "airtel-money", "t-kash",
  "ziidi", "fuliza", "m-shwari", "kcb-m-pesa",
  "paypal", "payoneer", "skrill", "pesapal", "cash",
] as const;

export type AccountProviderKey = (typeof ACCOUNT_PROVIDER_KEYS)[number];

export const isAccountProviderKey = (value: unknown): value is AccountProviderKey =>
  typeof value === "string" && (ACCOUNT_PROVIDER_KEYS as readonly string[]).includes(value);
