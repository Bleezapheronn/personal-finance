-- Personal Finance production SQLite baseline.
-- This is a reviewed fresh-profile baseline, not the historical prototype schema.

PRAGMA foreign_keys = OFF;

CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY,
  checksum TEXT NOT NULL,
  appliedAt TEXT NOT NULL
);

CREATE TABLE transactions (
  id INTEGER PRIMARY KEY,
  categoryId INTEGER NOT NULL,
  paymentChannelId INTEGER,
  accountId INTEGER,
  recipientId INTEGER NOT NULL,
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
  budgetSnapshotId INTEGER
);

CREATE TABLE budgets (
  id INTEGER PRIMARY KEY,
  description TEXT NOT NULL,
  categoryId INTEGER NOT NULL,
  paymentChannelId INTEGER,
  accountId INTEGER,
  recipientId INTEGER,
  amount REAL NOT NULL,
  transactionCost REAL,
  frequency TEXT NOT NULL,
  frequencyDetails TEXT,
  isGoal INTEGER NOT NULL,
  isFlexible INTEGER NOT NULL,
  goalPercentage REAL,
  goalDirection TEXT,
  isActive INTEGER NOT NULL,
  remainingCyclesTotal INTEGER,
  predecessorBudgetId INTEGER,
  projectionStartsOn TEXT,
  dueDate TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE budgetSnapshots (
  id INTEGER PRIMARY KEY,
  budgetId INTEGER NOT NULL,
  occurrenceDate TEXT NOT NULL,
  dueDate TEXT NOT NULL,
  cycleIndex INTEGER NOT NULL,
  description TEXT NOT NULL,
  categoryId INTEGER NOT NULL,
  accountId INTEGER,
  recipientId INTEGER,
  amount REAL NOT NULL,
  transactionCost REAL,
  frequency TEXT NOT NULL,
  frequencyDetails TEXT,
  isGoal INTEGER NOT NULL,
  isFlexible INTEGER NOT NULL,
  goalPercentage REAL,
  goalDirection TEXT,
  resolvedTarget REAL,
  remainingCyclesTotal INTEGER,
  isActive INTEGER NOT NULL DEFAULT 1,
  isHistorical INTEGER NOT NULL,
  sourceBudgetUpdatedAt TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE buckets (
  id INTEGER PRIMARY KEY,
  name TEXT,
  description TEXT,
  minPercentage REAL NOT NULL,
  maxPercentage REAL NOT NULL,
  minFixedAmount REAL,
  isActive INTEGER NOT NULL,
  displayOrder INTEGER NOT NULL,
  excludeFromReports INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT,
  bucketId INTEGER NOT NULL,
  description TEXT,
  isActive INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE accounts (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  currency TEXT,
  imageBlob BLOB,
  imageMimeType TEXT,
  isActive INTEGER NOT NULL,
  isCredit INTEGER NOT NULL,
  creditLimit REAL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE paymentMethods (
  id INTEGER PRIMARY KEY,
  accountId INTEGER NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  isActive INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE recipients (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  aliases TEXT,
  email TEXT,
  phone TEXT,
  tillNumber TEXT,
  paybill TEXT,
  accountNumber TEXT,
  description TEXT,
  isActive INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE TABLE smsImportTemplates (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  paymentMethodId INTEGER,
  accountId INTEGER,
  referencePattern TEXT,
  amountPattern TEXT,
  recipientNamePattern TEXT,
  recipientPhonePattern TEXT,
  dateTimePattern TEXT,
  costPattern TEXT,
  incomePattern TEXT,
  expensePattern TEXT,
  isActive INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);

CREATE INDEX idx_transactions_date ON transactions(date);
CREATE INDEX idx_transactions_accountId ON transactions(accountId);
CREATE INDEX idx_transactions_categoryId ON transactions(categoryId);
CREATE INDEX idx_transactions_recipientId ON transactions(recipientId);
CREATE INDEX idx_transactions_budgetSnapshotId ON transactions(budgetSnapshotId);
CREATE INDEX idx_transactions_transferPairId ON transactions(transferPairId);
CREATE INDEX idx_budgetSnapshots_budgetId ON budgetSnapshots(budgetId);
CREATE INDEX idx_budgetSnapshots_dueDate ON budgetSnapshots(dueDate);
CREATE INDEX idx_budgets_predecessorBudgetId ON budgets(predecessorBudgetId);
CREATE INDEX idx_categories_bucketId ON categories(bucketId);
CREATE INDEX idx_smsImportTemplates_accountId ON smsImportTemplates(accountId);
