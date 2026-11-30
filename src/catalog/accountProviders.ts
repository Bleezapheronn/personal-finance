export type AccountProviderGroup =
  | "Banks"
  | "Mobile Money"
  | "Mobile Financial Services"
  | "Digital Payments & Wallets"
  | "Cash";

export interface AccountProvider {
  readonly key: string;
  readonly name: string;
  readonly group: AccountProviderGroup;
  readonly assetPath: string;
}

const provider = (key: string, name: string, group: AccountProviderGroup): AccountProvider => ({
  key,
  name,
  group,
  assetPath: `/provider-assets/${key}.svg`,
});

export const ACCOUNT_PROVIDERS: readonly AccountProvider[] = [
  provider("equity", "Equity", "Banks"),
  provider("kcb", "KCB", "Banks"),
  provider("co-operative", "Co-operative", "Banks"),
  provider("absa", "Absa", "Banks"),
  provider("ncba", "NCBA", "Banks"),
  provider("im", "I&M", "Banks"),
  provider("dtb", "DTB", "Banks"),
  provider("stanbic", "Stanbic", "Banks"),
  provider("standard-chartered", "Standard Chartered", "Banks"),
  provider("family", "Family", "Banks"),
  provider("hfcb", "HFCB", "Banks"),
  provider("national-bank", "National Bank", "Banks"),
  provider("m-pesa", "M-Pesa", "Mobile Money"),
  provider("airtel-money", "Airtel Money", "Mobile Money"),
  provider("t-kash", "T-Kash", "Mobile Money"),
  provider("ziidi", "ZiiDi", "Mobile Financial Services"),
  provider("fuliza", "Fuliza", "Mobile Financial Services"),
  provider("m-shwari", "M-Shwari", "Mobile Financial Services"),
  provider("kcb-m-pesa", "KCB M-Pesa", "Mobile Financial Services"),
  provider("paypal", "PayPal", "Digital Payments & Wallets"),
  provider("payoneer", "Payoneer", "Digital Payments & Wallets"),
  provider("skrill", "Skrill", "Digital Payments & Wallets"),
  provider("pesapal", "Pesapal", "Digital Payments & Wallets"),
  provider("cash", "Cash", "Cash"),
];

export const ACCOUNT_PROVIDER_GROUPS: readonly AccountProviderGroup[] = [
  "Banks",
  "Mobile Money",
  "Mobile Financial Services",
  "Digital Payments & Wallets",
  "Cash",
];

export const accountProviderByKey = (key: string | null | undefined): AccountProvider | undefined =>
  ACCOUNT_PROVIDERS.find((provider) => provider.key === key);
