import { describe, expect, it } from "vitest";
import { ACCOUNT_PROVIDERS } from "../catalog/accountProviders";
import {
  createSelectedCatalogAccounts,
  ONBOARDING_CATALOG_CURRENCY,
  providerSelectionStatuses,
  type OnboardingAccountRow,
} from "./providerAccountSelection";

const providers = (keys: readonly string[]) => ACCOUNT_PROVIDERS.filter((provider) => keys.includes(provider.key));
const sixKeys = ["m-pesa", "paypal", "equity", "ziidi", "cash", "fuliza"];

describe("catalog first-account selection", () => {
  it("creates the representative six normal KES accounts and retries without duplicates", async () => {
    let accounts: OnboardingAccountRow[] = [];
    const writes: Array<{ name: string; currency: string; providerKey?: string | null; isCredit: boolean }> = [];
    const createAccount = async (input: { name: string; currency: string; providerKey?: string | null; isCredit: boolean }) => {
      writes.push(input);
      accounts = [...accounts, { name: input.name, providerKey: input.providerKey }];
    };
    const selected = providers(sixKeys);

    const first = await createSelectedCatalogAccounts({ providers: selected, selectedKeys: sixKeys, accounts, createAccount, readAccounts: async () => accounts });
    const retry = await createSelectedCatalogAccounts({ providers: selected, selectedKeys: sixKeys, accounts, createAccount, readAccounts: async () => accounts });

    expect(first.createdKeys).toEqual(sixKeys);
    expect(retry.createdKeys).toEqual([]);
    expect(retry.skippedKeys).toEqual(sixKeys);
    expect(writes).toHaveLength(6);
    expect(writes).toEqual(expect.arrayContaining(sixKeys.map((providerKey) => expect.objectContaining({ providerKey, currency: ONBOARDING_CATALOG_CURRENCY, isCredit: false }))));
  });

  it("flags an unkeyed matching name for review without writing it", async () => {
    const equity = providers(["equity"]);
    const statuses = providerSelectionStatuses(equity, [{ name: "  EQUITY  " }]);
    const createAccount = async () => { throw new Error("must_not_write"); };
    const result = await createSelectedCatalogAccounts({ providers: equity, selectedKeys: ["equity"], accounts: [{ name: "Equity" }], createAccount, readAccounts: async () => [{ name: "Equity" }] });

    expect(statuses[0].state).toBe("review");
    expect(result.reviewKeys).toEqual(["equity"]);
  });

  it("preserves completed rows when a later selection fails and resumes only the missing account", async () => {
    const selected = providers(["m-pesa", "paypal"]);
    let accounts: OnboardingAccountRow[] = [];
    let attempts = 0;
    const createAccount = async (input: { name: string; providerKey?: string | null }) => {
      attempts += 1;
      if (input.providerKey === "paypal" && attempts === 2) throw new Error("interrupted");
      accounts = [...accounts, { name: input.name, providerKey: input.providerKey }];
    };

    await expect(createSelectedCatalogAccounts({ providers: selected, selectedKeys: ["m-pesa", "paypal"], accounts, createAccount, readAccounts: async () => accounts })).rejects.toThrow("interrupted");
    const resumed = await createSelectedCatalogAccounts({ providers: selected, selectedKeys: ["m-pesa", "paypal"], accounts, createAccount, readAccounts: async () => accounts });

    expect(accounts.map((account) => account.providerKey)).toEqual(["m-pesa", "paypal"]);
    expect(resumed.createdKeys).toEqual(["paypal"]);
  });
});
