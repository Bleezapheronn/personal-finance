import type { AccountProvider } from "../catalog/accountProviders";

export const ONBOARDING_CATALOG_CURRENCY = "KES";

interface CatalogAccountInput {
  readonly name: string;
  readonly currency: typeof ONBOARDING_CATALOG_CURRENCY;
  readonly isCredit: false;
  readonly providerKey: AccountProvider["key"];
}

export interface OnboardingAccountRow {
  readonly name: string;
  readonly providerKey?: string | null;
}

export type ProviderSelectionState = "available" | "created" | "review";

export interface ProviderSelectionStatus {
  readonly provider: AccountProvider;
  readonly state: ProviderSelectionState;
}

const normalized = (value: string | null | undefined): string =>
  String(value ?? "").trim().toLocaleLowerCase();

export const providerSelectionStatuses = (
  providers: readonly AccountProvider[],
  accounts: readonly OnboardingAccountRow[],
): ProviderSelectionStatus[] => providers.map((provider) => {
  if (accounts.some((account) => account.providerKey === provider.key)) {
    return { provider, state: "created" };
  }
  if (accounts.some((account) => !account.providerKey && normalized(account.name) === normalized(provider.name))) {
    return { provider, state: "review" };
  }
  return { provider, state: "available" };
});

export interface CreateCatalogAccountsResult {
  readonly accounts: readonly OnboardingAccountRow[];
  readonly createdKeys: readonly string[];
  readonly skippedKeys: readonly string[];
  readonly reviewKeys: readonly string[];
}

export const createSelectedCatalogAccounts = async ({
  providers,
  selectedKeys,
  accounts,
  createAccount,
  readAccounts,
}: {
  readonly providers: readonly AccountProvider[];
  readonly selectedKeys: readonly string[];
  readonly accounts: readonly OnboardingAccountRow[];
  readonly createAccount: (input: CatalogAccountInput) => Promise<unknown>;
  readonly readAccounts: () => Promise<readonly OnboardingAccountRow[]>;
}): Promise<CreateCatalogAccountsResult> => {
  let currentAccounts = accounts;
  const createdKeys: string[] = [];
  const skippedKeys: string[] = [];
  const reviewKeys: string[] = [];

  for (const key of selectedKeys) {
    const provider = providers.find((candidate) => candidate.key === key);
    if (!provider) continue;
    const status = providerSelectionStatuses([provider], currentAccounts)[0];
    if (status.state === "created") {
      skippedKeys.push(key);
      continue;
    }
    if (status.state === "review") {
      reviewKeys.push(key);
      continue;
    }
    await createAccount({
      name: provider.name,
      currency: ONBOARDING_CATALOG_CURRENCY,
      isCredit: false,
      providerKey: provider.key,
    });
    createdKeys.push(key);
    // Re-read after every committed write. An interrupted sequence therefore
    // resumes from the authoritative rows instead of assuming an all-or-nothing batch.
    currentAccounts = await readAccounts();
  }

  return { accounts: currentAccounts, createdKeys, skippedKeys, reviewKeys };
};
