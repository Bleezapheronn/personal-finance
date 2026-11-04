import { IonAvatar, IonImg } from "@ionic/react";

type AccountTotal = {
  accountId: number;
  accountName: string;
  total: number;
  imageUrl?: string;
};

type Props = {
  accounts: AccountTotal[];
  overallTotal: number;
  selectedAccountId: number | undefined;
  hasActiveFilters: boolean;
  onSelectAccount: (accountId: number | undefined) => void;
};

const formatTotal = (total: number) =>
  total.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export function TransactionBalanceSummary({
  accounts,
  overallTotal,
  selectedAccountId,
  hasActiveFilters,
  onSelectAccount,
}: Props) {
  return (
    <div className="transaction-balance-summary">
      <div className="transaction-balance-accounts">
        {accounts.map((account) => (
          <button
            className="transaction-balance-account"
            key={account.accountId}
            type="button"
            onClick={() => onSelectAccount(account.accountId)}
            style={{ opacity: selectedAccountId === account.accountId ? 1 : 0.6 }}
          >
            <span className="transaction-balance-name">
              {account.imageUrl && (
                <IonAvatar className="transaction-balance-avatar">
                  <IonImg src={account.imageUrl} alt="Account" />
                </IonAvatar>
              )}
              <span>{account.accountName}</span>
            </span>
            <span
              className="transaction-balance-amount"
              style={{ color: account.total < 0 ? "#eb445c" : "#009688" }}
            >
              {formatTotal(account.total)}
            </span>
          </button>
        ))}
      </div>
      <button
        className="transaction-balance-total"
        type="button"
        onClick={() => {
          if (selectedAccountId) onSelectAccount(undefined);
        }}
        style={{ cursor: selectedAccountId ? "pointer" : "default" }}
      >
        <span className="transaction-balance-total-label">
          {hasActiveFilters ? "Net Total (Filtered)" : "Net Total"}
        </span>
        <span
          className="transaction-balance-total-amount"
          style={{ color: overallTotal < 0 ? "#eb445c" : "#009688" }}
        >
          {formatTotal(overallTotal)}
        </span>
      </button>
    </div>
  );
}
