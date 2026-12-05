import { IonButton, IonCard, IonCardContent, IonCardHeader } from "@ionic/react";
import { useState, type FormEvent } from "react";
import { saveStartingBalance, saveStartingBalanceBatch, type StartingBalanceAccount } from "../api/onboardingApi";
import "./StartingBalanceStep.css";

const preferredCurrencies = ["KES", "USD"];
const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));
const otherCurrencies = [...supportedCurrencies].filter((code) => !preferredCurrencies.includes(code)).sort();
const currencyOptions = [...preferredCurrencies, ...otherCurrencies];

const localDate = (value: Date) =>
  [value.getFullYear(), value.getMonth() + 1, value.getDate()]
    .map((part) => String(part).padStart(2, "0")).join("-");

const preferenceKey = (account: StartingBalanceAccount) =>
  `personal-finance.starting-date.${account.id}.${account.createdAt}`;

const rememberedDate = (account: StartingBalanceAccount) => {
  const value = localStorage.getItem(preferenceKey(account));
  return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
};

function OpeningEditor({ account, onSave, onContinue }: {
  account: StartingBalanceAccount;
  onSave: () => Promise<void>;
  onContinue: () => void;
}) {
  const [amount, setAmount] = useState(String(account.amount ?? ""));
  const [date, setDate] = useState(localDate(account.date ? new Date(account.date) : new Date()));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  return <IonCard>
    <IonCardHeader>Edit starting balance</IonCardHeader>
    <IonCardContent>
      <form className="starting-balances" onSubmit={async (event) => {
        event.preventDefault();
        if (busy || amount.trim() === "" || !date || account.transactionId === null) return;
        setBusy(true);
        setFailed(false);
        try {
          await saveStartingBalance({ accountId: account.id, amount: Number(amount), date, transactionId: account.transactionId });
          await onSave();
          onContinue();
        } catch {
          setFailed(true);
        } finally {
          setBusy(false);
        }
      }}>
        <label className="starting-balances__date">Starting date
          <input type="date" required max={localDate(new Date())} disabled={busy} value={date}
            onChange={(event) => setDate(event.currentTarget.value)} />
        </label>
        <label className="starting-balances__amount">{account.name} ({account.currency})
          <input type="number" step="0.01" required disabled={busy} value={amount}
            onChange={(event) => setAmount(event.currentTarget.value)} />
        </label>
        {failed && <p role="alert">Could not confirm the edit. Your changes are still here. Try saving again.</p>}
        <IonButton type="submit" disabled={busy}>Save changes</IonButton>
        <IonButton type="button" fill="clear" disabled={busy} onClick={onContinue}>Cancel</IonButton>
      </form>
    </IonCardContent>
  </IonCard>;
}

export function StartingBalanceStep({ accounts, editAccountId, onSave, onContinue }: {
  accounts: StartingBalanceAccount[];
  editAccountId?: number;
  onSave: () => Promise<void>;
  onContinue: () => void;
}) {
  const pending = accounts.filter((account) => account.transactionId === null);
  const target = accounts.find((account) => account.id === editAccountId && account.transactionId !== null);
  if (target) return <OpeningEditor key={target.id} account={target} onSave={onSave} onContinue={onContinue} />;

  const today = localDate(new Date());
  const suggestedDate = pending.length ? rememberedDate(pending[0]) ?? today : today;
  const group = pending.filter((account) => (rememberedDate(account) ?? today) === suggestedDate);
  return <StartingBalanceBatch
    accounts={group}
    initialDate={suggestedDate > today ? today : suggestedDate}
    otherPending={pending.length - group.length}
    onSave={onSave}
    onContinue={onContinue}
  />;
}

function StartingBalanceBatch({ accounts, initialDate, otherPending, onSave, onContinue }: {
  accounts: StartingBalanceAccount[];
  initialDate: string;
  otherPending: number;
  onSave: () => Promise<void>;
  onContinue: () => void;
}) {
  const [date, setDate] = useState(initialDate);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [currencies, setCurrencies] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const entries = accounts.flatMap((account) => {
    const { id } = account;
    const amount = drafts[id]?.trim() ? Number(drafts[id]) : null;
    const currency = currencies[id] && currencies[id] !== account.currency ? currencies[id] : undefined;
    return amount !== null || currency
      ? [{ accountId: id, amount, ...(currency && { currency }) }]
      : [];
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !date) return;
    if (accounts.length === 0) {
      onContinue();
      return;
    }
    setBusy(true);
    setError("");
    try {
      for (const account of accounts) localStorage.setItem(preferenceKey(account), date);
      if (entries.length > 0) {
        await saveStartingBalanceBatch({ date, entries });
        await onSave();
      }
      onContinue();
    } catch (cause) {
      const code = cause instanceof Error && "code" in cause ? cause.code : undefined;
      if (code === "starting_balance_conflict") {
        setError("A starting balance already exists with a different amount or date. Your entries are still here. Review the saved transaction before trying again.");
      } else if (code === "starting_balance_currency_locked") {
        setError("An account now has activity and its currency is locked. Your entries are still here. Restore that account's saved currency and try again.");
      } else {
        setError("Could not confirm the save. Your entries are still here. Try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return <IonCard>
    <IonCardHeader>Set your starting balances</IonCardHeader>
    <IonCardContent>
      {accounts.length === 0 ? <>
        <p>There are no starting balances to finish.</p>
        <IonButton type="button" onClick={onContinue}>Continue</IonButton>
      </> : <>
        <p>Choose each account’s currency and enter what it held at the start of the selected day. Use a negative amount for money you owe. Enter 0 to record a zero balance, or leave an amount blank to start without an opening entry. You can add one later from Getting Started.</p>
        <p>Older transactions you record later also count toward your balance.</p>
        <form className="starting-balances" onSubmit={submit}>
          <label className="starting-balances__date">Starting date
            <input type="date" required max={localDate(new Date())} disabled={busy} value={date}
              onChange={(event) => setDate(event.currentTarget.value)} />
          </label>
          {accounts.map((account) => {
            const currency = currencies[account.id] ?? account.currency;
            const options = currencyOptions.includes(account.currency)
              ? currencyOptions
              : [...preferredCurrencies, ...[...otherCurrencies, account.currency].sort()];
            return <div className="starting-balances__row" key={account.id}>
              <strong>{account.name}</strong>
              <select aria-label={`${account.name} currency`} value={currency}
                disabled={busy || Boolean(account.currencyLocked)}
                title={account.currencyLocked ? "Currency is fixed because this account has activity." : undefined}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setCurrencies((current) => ({ ...current, [account.id]: value }));
                }}>
                {options.map((code) => <option key={code} value={code}>{code}</option>)}
              </select>
              <input type="number" step="0.01" inputMode="decimal" disabled={busy} value={drafts[account.id] ?? ""}
                aria-label={`${account.name} opening amount (${currency})`}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDrafts((current) => ({ ...current, [account.id]: value }));
                }} />
            </div>;
          })}
          {otherPending > 0 && <p>Accounts with a different remembered date will stay available under Finish starting balances.</p>}
          {error && <p role="alert">{error}</p>}
          <IonButton type="submit" disabled={busy}>
            {busy ? "Saving…" : entries.length > 0 ? "Save and continue" : "Skip starting balances"}
          </IonButton>
        </form>
      </>}
    </IonCardContent>
  </IonCard>;
}
