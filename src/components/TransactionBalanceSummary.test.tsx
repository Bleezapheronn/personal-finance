import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TransactionBalanceSummary } from "./TransactionBalanceSummary";

afterEach(cleanup);

describe("TransactionBalanceSummary", () => {
  it("displays the supplied totals and preserves account selection and clearing", () => {
    const onSelectAccount = vi.fn();
    const accounts = [
      { accountId: 1, accountName: "Everyday account", total: 123456.78 },
      { accountId: 2, accountName: "Credit account", total: -234567.89 },
      { accountId: 3, accountName: "Cash", total: 0 },
    ];
    const { rerender } = render(
      <TransactionBalanceSummary
        accounts={accounts}
        overallTotal={-111111.11}
        selectedAccountId={undefined}
        hasActiveFilters={false}
        onSelectAccount={onSelectAccount}
      />,
    );
    const formatted = (amount: number) => amount.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    for (const amount of [123456.78, -234567.89, 0, -111111.11]) {
      expect(screen.getByText(formatted(amount))).toBeTruthy();
    }
    fireEvent.click(screen.getByRole("button", { name: /Everyday account/ }));
    expect(onSelectAccount).toHaveBeenCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: /^Net Total / }));
    expect(onSelectAccount).toHaveBeenCalledTimes(1);

    rerender(
      <TransactionBalanceSummary
        accounts={accounts}
        overallTotal={-111111.11}
        selectedAccountId={1}
        hasActiveFilters
        onSelectAccount={onSelectAccount}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Net Total \(Filtered\)/ }));
    expect(onSelectAccount).toHaveBeenLastCalledWith(undefined);
  });
});
