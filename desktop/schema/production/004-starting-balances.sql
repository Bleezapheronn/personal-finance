ALTER TABLE accounts ADD COLUMN startingBalanceOffered INTEGER NOT NULL DEFAULT 0
  CHECK (startingBalanceOffered IN (0, 1));

CREATE TABLE transactions_v4 (
  id INTEGER PRIMARY KEY,
  categoryId INTEGER,
  paymentChannelId INTEGER,
  accountId INTEGER,
  recipientId INTEGER,
  date TEXT NOT NULL,
  amount REAL NOT NULL,
  originalAmount REAL,
  originalCurrency TEXT,
  exchangeRate REAL,
  transactionReference TEXT,
  transactionCost REAL,
  description TEXT,
  transferPairId INTEGER,
  isTransfer INTEGER,
  budgetId INTEGER,
  occurrenceDate TEXT,
  budgetSnapshotId INTEGER,
  isStartingBalance INTEGER NOT NULL DEFAULT 0 CHECK (isStartingBalance IN (0, 1)),
  CHECK (
    (isStartingBalance = 0 AND categoryId IS NOT NULL AND recipientId IS NOT NULL)
    OR (isStartingBalance = 1 AND accountId IS NOT NULL
        AND categoryId IS NULL AND recipientId IS NULL
        AND transactionCost IS NULL AND transferPairId IS NULL AND COALESCE(isTransfer, 0) = 0
        AND budgetId IS NULL AND occurrenceDate IS NULL AND budgetSnapshotId IS NULL)
  )
);

INSERT INTO transactions_v4 (id, categoryId, paymentChannelId, accountId, recipientId, date, amount, originalAmount, originalCurrency, exchangeRate, transactionReference, transactionCost, description, transferPairId, isTransfer, budgetId, occurrenceDate, budgetSnapshotId)
SELECT id, categoryId, paymentChannelId, accountId, recipientId, date, amount, originalAmount, originalCurrency, exchangeRate, transactionReference, transactionCost, description, transferPairId, isTransfer, budgetId, occurrenceDate, budgetSnapshotId
FROM transactions;
DROP TABLE transactions;
ALTER TABLE transactions_v4 RENAME TO transactions;

CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_accountId ON transactions(accountId);
CREATE INDEX idx_transactions_categoryId ON transactions(categoryId);
CREATE INDEX idx_transactions_recipientId ON transactions(recipientId);
CREATE INDEX idx_transactions_budgetSnapshotId ON transactions(budgetSnapshotId);
CREATE INDEX idx_transactions_transferPairId ON transactions(transferPairId);
CREATE UNIQUE INDEX idx_starting_balance_account
  ON transactions(accountId) WHERE isStartingBalance = 1;
