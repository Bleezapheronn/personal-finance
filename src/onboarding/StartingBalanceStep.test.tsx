import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { saveStartingBalanceBatch, type StartingBalanceAccount } from "../api/onboardingApi";
import { StartingBalanceStep } from "./StartingBalanceStep";

vi.mock("@ionic/react", () => ({
  IonButton: (props: React.ComponentProps<"button">) => <button {...props} />,
  IonCard: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
  IonCardContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  IonCardHeader: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
}));
vi.mock("../api/onboardingApi", () => ({ saveStartingBalanceBatch: vi.fn(), saveStartingBalance: vi.fn() }));

const pendingAccounts: StartingBalanceAccount[] = [
  { id: 1, name: "Sample checking", currency: "KES", isCredit: 0, createdAt: "2025-12-01", transactionId: null, amount: null, date: null },
  { id: 2, name: "Sample credit", currency: "KES", isCredit: 1, createdAt: "2025-12-01", transactionId: null, amount: null, date: null },
];

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});

it("submits the final edited values together and keeps the draft on failure", async () => {
  vi.mocked(saveStartingBalanceBatch).mockRejectedValueOnce(new Error("synthetic outage"));
  vi.mocked(saveStartingBalanceBatch).mockResolvedValueOnce({ ok: true, targetIds: [11, 12] });
  const onContinue = vi.fn();
  render(<StartingBalanceStep accounts={pendingAccounts} onSave={vi.fn()} onContinue={onContinue} />);
  const date = screen.getByLabelText("Starting date");
  const first = screen.getByRole("spinbutton", { name: /Sample checking/ });
  const second = screen.getByRole("spinbutton", { name: /Sample credit/ });
  fireEvent.change(date, { target: { value: "2025-12-01" } });
  fireEvent.change(first, { target: { value: "5" } });
  fireEvent.change(second, { target: { value: "-12" } });
  fireEvent.change(first, { target: { value: "0" } });
  fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
  await screen.findByRole("alert");
  expect(first).toHaveValue(0);
  expect(second).toHaveValue(-12);
  expect(onContinue).not.toHaveBeenCalled();
  fireEvent.change(second, { target: { value: "-15" } });
  fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
  await waitFor(() => expect(onContinue).toHaveBeenCalledOnce());
  expect(saveStartingBalanceBatch).toHaveBeenLastCalledWith({
    date: "2025-12-01",
    entries: [{ accountId: 1, amount: 0 }, { accountId: 2, amount: -15 }],
  });
});

it("recalls the selected date after an all-blank skip without writing a balance", () => {
  const onContinue = vi.fn();
  const screenA = render(<StartingBalanceStep accounts={pendingAccounts} onSave={vi.fn()} onContinue={onContinue} />);
  fireEvent.change(screen.getByLabelText("Starting date"), { target: { value: "2025-06-15" } });
  fireEvent.click(screen.getByRole("button", { name: "Skip starting balances" }));
  expect(onContinue).toHaveBeenCalledOnce();
  expect(saveStartingBalanceBatch).not.toHaveBeenCalled();
  screenA.unmount();
  render(<StartingBalanceStep accounts={[pendingAccounts[1]]} onSave={vi.fn()} onContinue={vi.fn()} />);
  expect(screen.getByLabelText("Starting date")).toHaveValue("2025-06-15");
});

it("persists currency on a blank row and leaves the opening amount blank on return", async () => {
  vi.mocked(saveStartingBalanceBatch).mockResolvedValue({ ok: true, targetIds: [] });
  const onContinue = vi.fn();
  const props = { onSave: vi.fn(), onContinue };
  const view = render(<StartingBalanceStep accounts={pendingAccounts} {...props} />);
  const currency = screen.getByRole<HTMLSelectElement>("combobox", { name: "Sample checking currency" });
  const codes = Array.from(currency.options, (option) => option.value);
  expect(codes.slice(0, 2)).toEqual(["KES", "USD"]);
  expect(codes.slice(2)).toEqual(codes.slice(2).sort());
  expect(new Set(codes).size).toBe(codes.length);
  expect(currency).toHaveValue("KES");
  fireEvent.change(currency, { target: { value: "USD" } });
  fireEvent.click(screen.getByRole("button", { name: "Save and continue" }));
  await waitFor(() => expect(onContinue).toHaveBeenCalledOnce());
  expect(saveStartingBalanceBatch).toHaveBeenCalledWith({
    date: expect.any(String),
    entries: [{ accountId: 1, amount: null, currency: "USD" }],
  });
  view.unmount();
  render(<StartingBalanceStep accounts={[{ ...pendingAccounts[0], currency: "USD", currencyLocked: 1 }]} {...props} />);
  expect(screen.getByRole("combobox", { name: "Sample checking currency" })).toHaveValue("USD");
  expect(screen.getByRole("combobox", { name: "Sample checking currency" })).toBeDisabled();
  expect(screen.getByRole("spinbutton", { name: "Sample checking opening amount (USD)" })).toHaveValue(null);
});

it("retains a saved currency outside the supported list in alphabetical order", () => {
  render(<StartingBalanceStep
    accounts={[{ ...pendingAccounts[0], currency: "AAA" }]}
    onSave={vi.fn()}
    onContinue={vi.fn()}
  />);
  const currency = screen.getByRole<HTMLSelectElement>("combobox", { name: "Sample checking currency" });
  expect(currency).toHaveValue("AAA");
  expect(Array.from(currency.options, (option) => option.value).slice(0, 3)).toEqual(["KES", "USD", "AAA"]);
});
