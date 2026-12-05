import type Database from "better-sqlite3";

const supportedCurrencies = new Set(Intl.supportedValuesOf("currency"));

const currencyLocked = `EXISTS (SELECT 1 FROM transactions WHERE accountId = a.id)
  OR EXISTS (SELECT 1 FROM budgets WHERE accountId = a.id)
  OR EXISTS (SELECT 1 FROM budgetSnapshots WHERE accountId = a.id)`;

export const supportsStartingBalances = (db: Database.Database): boolean =>
  (db.pragma("table_info(transactions)") as Array<{ name: string }>).some(
    ({ name }) => name === "isStartingBalance",
  );

export const readFirstUse = (db: Database.Database) => {
  if (!supportsStartingBalances(db)) {
    return {
      supported: false,
      hasActivity: Boolean(db.prepare("SELECT 1 FROM transactions LIMIT 1").get()),
      hasStartingBalance: false,
      accounts: [],
    };
  }

  return {
    supported: true,
    hasActivity: Boolean(db.prepare("SELECT 1 FROM transactions WHERE isStartingBalance = 0 LIMIT 1").get()),
    hasStartingBalance: Boolean(db.prepare("SELECT 1 FROM transactions WHERE isStartingBalance = 1 LIMIT 1").get()),
    accounts: db.prepare(
      `SELECT a.id, a.name, a.currency, a.isCredit, a.createdAt,
              t.id AS transactionId, t.amount, t.date, (${currencyLocked}) AS currencyLocked
       FROM accounts a LEFT JOIN transactions t ON t.accountId = a.id AND t.isStartingBalance = 1
       WHERE a.startingBalanceOffered = 1 AND a.isActive = 1
       ORDER BY a.id`,
    ).all(),
  };
};

export const reviewStartingBalance = (
  db: Database.Database,
  payload: Record<string, unknown>,
) => {
  const { accountId, amount, date, transactionId } = payload;
  if (typeof accountId !== "number" || !Number.isSafeInteger(accountId) || accountId < 1 ||
      typeof amount !== "number" || !Number.isFinite(amount) || Math.abs(amount) > 999_999_999.99 ||
      typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      (transactionId !== undefined && (typeof transactionId !== "number" ||
        !Number.isSafeInteger(transactionId) || transactionId < 1))) {
    return { ok: false as const, code: "starting_balance_invalid" };
  }
  const [year, month, day] = date.split("-").map(Number);
  const start = new Date(year, month - 1, day);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== day) {
    return { ok: false as const, code: "starting_balance_date_invalid" };
  }
  if (!supportsStartingBalances(db)) {
    return { ok: false as const, code: "starting_balance_schema_unavailable" };
  }
  if (!db.prepare("SELECT 1 FROM accounts WHERE id = ? AND isActive = 1 AND startingBalanceOffered = 1").get(accountId)) {
    return { ok: false as const, code: "starting_balance_account_unavailable" };
  }
  const existing = db.prepare("SELECT id, amount, date FROM transactions WHERE accountId = ? AND isStartingBalance = 1")
    .get(accountId) as { id: number; amount: number; date: string } | undefined;
  if (transactionId !== undefined && existing?.id !== transactionId) {
    return { ok: false as const, code: "starting_balance_changed" };
  }
  return { ok: true as const, accountId, amount, date: start.toISOString(), existing };
};

const insertStartingBalance = (db: Database.Database, accountId: number, amount: number, date: string) =>
  Number(db.prepare(
    `INSERT INTO transactions (accountId, date, amount, description, isTransfer, isStartingBalance)
     VALUES (?, ?, ?, 'Starting Balance', 0, 1)`,
  ).run(accountId, date, amount).lastInsertRowid);

export const saveStartingBalance = (db: Database.Database, payload: Record<string, unknown>) =>
  db.transaction(() => {
    const review = reviewStartingBalance(db, payload);
    if (!review.ok) return review;
    const { accountId, amount, date, existing } = review;
    if (existing) {
      if (payload.transactionId !== undefined) {
        db.prepare("UPDATE transactions SET amount = ?, date = ? WHERE id = ? AND isStartingBalance = 1")
          .run(amount, date, existing.id);
      }
      return { ok: true, targetId: existing.id };
    }
    return { ok: true, targetId: insertStartingBalance(db, accountId, amount, date) };
  }).immediate();

export const reviewStartingBalanceBatch = (db: Database.Database, payload: Record<string, unknown>) => {
  if (!Array.isArray(payload.entries) || payload.entries.length === 0 || payload.entries.length > 500) {
    return { ok: false as const, code: "starting_balance_batch_invalid" };
  }

  if (!supportsStartingBalances(db)) {
    return { ok: false as const, code: "starting_balance_schema_unavailable" };
  }
  const entries: Array<{ accountId: number; amount: number | null; date: string; existingId?: number; currency?: string }> = [];
  const findAccount = db.prepare(
    `SELECT a.currency, (${currencyLocked}) AS locked
     FROM accounts a WHERE a.id = ? AND a.isActive = 1 AND a.startingBalanceOffered = 1`,
  );
  const seen = new Set<number>();
  for (const entry of payload.entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.hasOwn(entry, "transactionId")) {
      return { ok: false as const, code: "starting_balance_batch_invalid" };
    }
    if (entry.amount === null && entry.currency === undefined) {
      return { ok: false as const, code: "starting_balance_batch_invalid" };
    }
    const review = reviewStartingBalance(db, { accountId: entry.accountId, amount: entry.amount === null ? 0 : entry.amount, date: payload.date });
    if (!review.ok) return review;
    const { accountId, amount, date, existing } = review;
    if (seen.has(accountId)) return { ok: false as const, code: "starting_balance_duplicate_account" };
    if (new Date(date).getTime() > Date.now()) return { ok: false as const, code: "starting_balance_date_in_future" };
    if (existing && entry.amount !== null && (existing.amount !== amount || existing.date !== date)) {
      return { ok: false as const, code: "starting_balance_conflict" };
    }
    const account = findAccount.get(accountId) as { currency: string; locked: number } | undefined;
    if (!account) return { ok: false as const, code: "starting_balance_account_unavailable" };
    let currency: string | undefined;
    if (entry.currency !== undefined && entry.currency !== account.currency) {
      if (typeof entry.currency !== "string" || !supportedCurrencies.has(entry.currency)) {
        return { ok: false as const, code: "starting_balance_currency_invalid" };
      }
      if (account.locked) return { ok: false as const, code: "starting_balance_currency_locked" };
      currency = entry.currency;
    }
    seen.add(accountId);
    entries.push({ accountId, amount: entry.amount === null ? null : amount, date, existingId: existing?.id, currency });
  }
  return { ok: true as const, entries };
};

export const saveStartingBalanceBatch = (db: Database.Database, payload: Record<string, unknown>) =>
  db.transaction(() => {
    const review = reviewStartingBalanceBatch(db, payload);
    if (!review.ok) return review;
    const updateCurrency = db.prepare("UPDATE accounts SET currency = ?, updatedAt = ? WHERE id = ?");
    const targetIds = review.entries.flatMap(({ accountId, amount, date, existingId, currency }) => {
      if (currency !== undefined) updateCurrency.run(currency, new Date().toISOString(), accountId);
      return amount === null ? [] : [existingId ?? insertStartingBalance(db, accountId, amount, date)];
    });
    return { ok: true, targetIds };
  }).immediate();
