import { localApiGet, localApiPost } from "./localApiClient";

const path = "/prototype/repositories/onboarding";
const finishedSetupKey = "personal-finance.finished-desktop-setup";
const backupReminderKey = "personal-finance.backup-reminder-after";
const sevenDays = 7 * 24 * 60 * 60 * 1000;

export interface StartingBalanceAccount {
  id: number;
  name: string;
  currency: string;
  isCredit: number;
  createdAt: string;
  transactionId: number | null;
  amount: number | null;
  date: string | null;
  currencyLocked?: number;
}

export const readFirstUse = () => localApiGet<{
  supported: boolean;
  hasActivity: boolean;
  hasStartingBalance: boolean;
  accounts: StartingBalanceAccount[];
}>(path);

export const saveStartingBalance = async (input: {
  accountId: number;
  amount: number;
  date: string;
  transactionId?: number;
}) => {
  await localApiPost<{ ok: true }>(`${path}/starting-balance/review`, input);
  return localApiPost<{ ok: true; targetId: number }>(`${path}/starting-balance/save`, {
    ...input,
    dryRunReviewed: true,
    confirmation: "save starting balance",
  });
};

export const saveStartingBalanceBatch = async (input: {
  date: string;
  entries: Array<{ accountId: number; amount: number | null; currency?: string }>;
}) => {
  await localApiPost<{ ok: true }>(`${path}/starting-balance/review`, input);
  return localApiPost<{ ok: true; targetIds: number[] }>(`${path}/starting-balance/save`, {
    ...input,
    dryRunReviewed: true,
    confirmation: "save starting balance",
  });
};

export const markFirstUseSetupFinished = () => localStorage.setItem(finishedSetupKey, "true");
export const firstUseSetupFinished = () => localStorage.getItem(finishedSetupKey) === "true";

export const deferBackupReminder = () => {
  localStorage.setItem(backupReminderKey, String(Date.now() + sevenDays));
};

export const backupReminderDue = () => {
  const due = localStorage.getItem(backupReminderKey);
  return due !== null && Number(due) <= Date.now();
};
