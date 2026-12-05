import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useHistory, useLocation } from "react-router-dom";
import {
  IonPage,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonMenuButton,
  IonContent,
  IonIcon,
  useIonViewWillEnter,
  IonCard,
  IonCardContent,
  IonGrid,
  IonRow,
  IonCol,
  IonText,
  IonSpinner,
  IonProgressBar,
  IonAlert,
  IonToast,
  IonList,
  IonItem,
  IonChip,
  IonLabel,
  IonFab,
  IonFabButton,
  IonButton,
  IonAvatar,
  IonImg,
} from "@ionic/react";
import {
  addOutline,
  checkmarkCircle,
  createOutline,
  trashOutline,
  arrowUpCircle,
  arrowDownCircle,
  linkOutline,
  bag,
  chevronBack,
  chevronForward,
  downloadOutline,
  cloudUploadOutline,
  timeOutline,
  bookOutline,
} from "ionicons/icons";
import {
  db,
  Budget,
  BudgetSnapshot,
  Category,
  Bucket,
  Recipient,
  Transaction,
  Account,
  ensureBudgetSnapshotForOccurrence,
} from "../db";
import { CompleteBudgetModal } from "../components/CompleteBudgetModal";
import { LinkPastTransactionsModal } from "../components/LinkPastTransactionsModal";
import { findMatchingTransactions } from "../utils/transactionMatching";
import {
  exportBudgetsToCSV,
  downloadBudgetsCSV,
} from "../utils/budgetCsvExport";
import { ImportModal } from "../components/ImportModal";
import {
  getRepositoryBackend,
  isLocalSqliteBackend,
  type RepositoryBackend,
} from "../repositories/adapterSelection";
import { useLocalSqliteRuntime } from "../contexts/LocalSqliteRuntimeContext";
import { getSelectedReadRepositories } from "../repositories/selectedReadRepositories";
import {
  appendMissingRowsById,
  loadAllPages,
} from "../repositories/paginatedRead";
import { isBudgetsWriteExperimentEnabled } from "../repositories/http/budgetDefinitionWriteExperiment";
import {
  budgetDeleteWriteErrorCode,
  dryRunBudgetDelete,
  type BudgetDeleteWriteResponse,
  writeBudgetDelete,
} from "../repositories/http/budgetDeleteWriteExperiment";
import {
  budgetDeleteBlockedMessage,
  budgetDeleteConfirmationMessage,
  budgetDeleteRefreshFailureMessage,
} from "../repositories/http/budgetDeleteControl";
import { createBasicTransactionInDisposableSqlite } from "../repositories/http/transactionBasicWriteExperiment";
import {
  dryRunBudgetSnapshotOccurrence,
  reviewAndUnlinkBudgetTransaction,
  writeBudgetSnapshotOccurrence,
} from "../repositories/http/budgetSnapshotOccurrenceWrite";
import {
  dryRunBudgetLifecycle,
  writeBudgetLifecycle,
} from "../repositories/http/budgetLifecycleWriteExperiment";
import { useAccountImageUrls } from "../hooks/useAccountImageUrls";
import { occurrenceDisplayTarget } from "../utils/budgetDisplayTarget";
import { selectBudgetOccurrences } from "../utils/budgetOccurrenceSelector";
import "./Budget.css";

interface BudgetOccurrence {
  budgetSnapshotId?: number;
  occurrenceSource?: "snapshot" | "projected";
  budgetId: number;
  budget: Budget;
  dueDate: Date;
  amountPaid: number;
  isCompleted: boolean;
  isActive: boolean;
  timeGroup: string;
  linkedTransactions: Transaction[];
}

const BUDGET_BATCH_DAYS = 30;
const GOAL_CAROUSEL_EXTENDED_HORIZON_DAYS = 3650;
const BUDGET_READ_EXPERIMENT_FLAG =
  "VITE_PERSONAL_FINANCE_BUDGET_READ_EXPERIMENT";
const SELECTED_READ_BUDGET_LIMIT = 500;
const SELECTED_READ_BUDGET_SNAPSHOT_LIMIT = 5000;
const SELECTED_READ_TRANSACTION_LIMIT = 5000;
const SELECTED_READ_LOOKUP_LIMIT = 500;
const SELECTED_READ_PAGE_SIZE = 200;

type ListResult<Row> =
  | Row[]
  | {
      count?: number;
      rows?: Row[];
    };

interface SelectedReadLoadMeta {
  backend: RepositoryBackend;
  source: string;
  budgetLoadedCount: number;
  budgetReportedCount?: number;
  budgetTruncated: boolean;
  budgetSnapshotLoadedCount: number;
  budgetSnapshotReportedCount?: number;
  budgetSnapshotTruncated: boolean;
  transactionLoadedCount: number;
  transactionReportedCount?: number;
  transactionTruncated: boolean;
  recipientLoadedCount: number;
  recipientReportedCount?: number;
  recipientTruncated: boolean;
}

const getEnvValue = (key: string): string | undefined => {
  const env = import.meta.env as Record<string, string | undefined>;
  const value = env[key]?.trim();
  return value ? value : undefined;
};

const isBudgetReadExperimentEnabled = (): boolean =>
  getEnvValue(BUDGET_READ_EXPERIMENT_FLAG) === "true";

const rowsFromListResult = <Row,>(
  result: ListResult<Row>,
): Row[] | undefined => {
  if (Array.isArray(result)) {
    return result;
  }

  return Array.isArray(result.rows) ? result.rows : undefined;
};

const countFromListResult = <Row,>(
  result: ListResult<Row>,
): number | undefined =>
  Array.isArray(result) || typeof result.count !== "number"
    ? undefined
    : result.count;

const loadPagedRows = async <Row,>(
  list: (options: { limit: number; offset: number }) => Promise<unknown>,
  maxRows: number,
): Promise<{
  rows: Row[];
  reportedCount?: number;
  truncated: boolean;
}> => {
  const rows: Row[] = [];
  let reportedCount: number | undefined;
  let lastPageFilled = false;

  while (rows.length < maxRows) {
    const limit = Math.min(SELECTED_READ_PAGE_SIZE, maxRows - rows.length);
    const result = (await list({
      limit,
      offset: rows.length,
    })) as ListResult<Row>;
    const pageRows = rowsFromListResult(result);

    if (!pageRows) {
      throw new Error("invalid_budget_read_experiment_page_response");
    }

    reportedCount ??= countFromListResult(result);
    rows.push(...pageRows);
    lastPageFilled = pageRows.length === limit;

    if (pageRows.length === 0) {
      lastPageFilled = false;
      break;
    }

    if (reportedCount !== undefined && rows.length >= reportedCount) {
      break;
    }

    if (pageRows.length < limit) {
      break;
    }
  }

  return {
    rows,
    reportedCount,
    truncated:
      reportedCount !== undefined
        ? rows.length < reportedCount
        : rows.length >= maxRows && lastPageFilled,
  };
};

const numberValue = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

const stringValue = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

const booleanValue = (value: unknown): boolean | undefined => {
  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "number") {
    return value !== 0;
  }

  return undefined;
};

const dateValue = (value: unknown): Date | undefined => {
  if (value instanceof Date) {
    return value;
  }

  if (typeof value !== "string") {
    return undefined;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
};

const nullableNumberValue = (value: unknown): number | undefined => {
  const number = numberValue(value);
  return number === undefined ? undefined : number;
};

const normalizeFrequencyDetails = (
  value: unknown,
): Budget["frequencyDetails"] => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Budget["frequencyDetails"];
  }

  if (typeof value !== "string") {
    return undefined;
  }

  try {
    const parsed = JSON.parse(value) as Budget["frequencyDetails"];
    return parsed && typeof parsed === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const normalizeBudgetRow = (row: unknown): Budget | undefined => {
  const source = row as Record<string, unknown>;
  const categoryId = numberValue(source.categoryId);
  const amount = numberValue(source.amount);
  const frequency = stringValue(source.frequency) as
    | Budget["frequency"]
    | undefined;
  const dueDate = dateValue(source.dueDate);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);
  const isGoal = booleanValue(source.isGoal);
  const isActive = booleanValue(source.isActive);

  if (
    categoryId === undefined ||
    amount === undefined ||
    frequency === undefined ||
    dueDate === undefined ||
    createdAt === undefined ||
    updatedAt === undefined ||
    isGoal === undefined ||
    isActive === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    description: stringValue(source.description) ?? "",
    categoryId,
    paymentChannelId: nullableNumberValue(source.paymentChannelId),
    accountId: nullableNumberValue(source.accountId),
    recipientId: nullableNumberValue(source.recipientId),
    amount,
    transactionCost: nullableNumberValue(source.transactionCost),
    frequency,
    frequencyDetails: normalizeFrequencyDetails(source.frequencyDetails),
    isGoal,
    isFlexible: booleanValue(source.isFlexible) ?? false,
    goalPercentage: nullableNumberValue(source.goalPercentage),
    goalDirection: stringValue(source.goalDirection) as
      | Budget["goalDirection"]
      | undefined,
    isActive,
    remainingCyclesTotal:
      source.remainingCyclesTotal === null
        ? null
        : nullableNumberValue(source.remainingCyclesTotal),
    projectionStartsOn: dateValue(source.projectionStartsOn),
    dueDate,
    createdAt,
    updatedAt,
  };
};

const normalizeBudgetSnapshotRow = (
  row: unknown,
): BudgetSnapshot | undefined => {
  const source = row as Record<string, unknown>;
  const budgetId = numberValue(source.budgetId);
  const occurrenceDate = dateValue(source.occurrenceDate);
  const dueDate = dateValue(source.dueDate);
  const cycleIndex = numberValue(source.cycleIndex);
  const categoryId = numberValue(source.categoryId);
  const amount = numberValue(source.amount);
  const frequency = stringValue(source.frequency) as
    | Budget["frequency"]
    | undefined;
  const isGoal = booleanValue(source.isGoal);
  const isHistorical = booleanValue(source.isHistorical);
  const sourceBudgetUpdatedAt = dateValue(source.sourceBudgetUpdatedAt);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);

  if (
    budgetId === undefined ||
    occurrenceDate === undefined ||
    dueDate === undefined ||
    cycleIndex === undefined ||
    categoryId === undefined ||
    amount === undefined ||
    frequency === undefined ||
    isGoal === undefined ||
    isHistorical === undefined ||
    sourceBudgetUpdatedAt === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    budgetId,
    occurrenceDate,
    dueDate,
    cycleIndex,
    description: stringValue(source.description) ?? "",
    categoryId,
    accountId: nullableNumberValue(source.accountId),
    recipientId: nullableNumberValue(source.recipientId),
    amount,
    transactionCost: nullableNumberValue(source.transactionCost),
    frequency,
    frequencyDetails: normalizeFrequencyDetails(source.frequencyDetails),
    isGoal,
    isFlexible: booleanValue(source.isFlexible) ?? false,
    goalPercentage: nullableNumberValue(source.goalPercentage),
    goalDirection: stringValue(source.goalDirection) as
      | Budget["goalDirection"]
      | undefined,
    resolvedTarget: nullableNumberValue(source.resolvedTarget),
    remainingCyclesTotal:
      source.remainingCyclesTotal === null
        ? null
        : nullableNumberValue(source.remainingCyclesTotal),
    isHistorical,
    isActive: booleanValue(source.isActive),
    sourceBudgetUpdatedAt,
    createdAt,
    updatedAt,
  };
};

const normalizeTransactionRow = (row: unknown): Transaction | undefined => {
  const source = row as Record<string, unknown>;
  const categoryId = numberValue(source.categoryId);
  const recipientId = numberValue(source.recipientId);
  const date = dateValue(source.date);
  const amount = numberValue(source.amount);

  if (
    categoryId === undefined ||
    recipientId === undefined ||
    date === undefined ||
    amount === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    categoryId,
    paymentChannelId: nullableNumberValue(source.paymentChannelId),
    accountId: nullableNumberValue(source.accountId),
    recipientId,
    date,
    amount,
    originalAmount: nullableNumberValue(source.originalAmount),
    originalCurrency: stringValue(source.originalCurrency),
    exchangeRate: nullableNumberValue(source.exchangeRate),
    transactionReference: stringValue(source.transactionReference),
    transactionCost: nullableNumberValue(source.transactionCost),
    description: stringValue(source.description),
    transferPairId: nullableNumberValue(source.transferPairId),
    isTransfer: booleanValue(source.isTransfer),
    budgetId: nullableNumberValue(source.budgetId),
    occurrenceDate: dateValue(source.occurrenceDate),
    budgetSnapshotId: nullableNumberValue(source.budgetSnapshotId),
  };
};

const normalizeCategoryRow = (row: unknown): Category | undefined => {
  const source = row as Record<string, unknown>;
  const bucketId = numberValue(source.bucketId);
  const isActive = booleanValue(source.isActive);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);

  if (
    bucketId === undefined ||
    isActive === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    name: stringValue(source.name),
    bucketId,
    description: stringValue(source.description),
    isActive,
    createdAt,
    updatedAt,
  };
};

const normalizeBucketRow = (row: unknown): Bucket | undefined => {
  const source = row as Record<string, unknown>;
  const minPercentage = numberValue(source.minPercentage);
  const maxPercentage = numberValue(source.maxPercentage);
  const displayOrder = numberValue(source.displayOrder);
  const isActive = booleanValue(source.isActive);
  const excludeFromReports = booleanValue(source.excludeFromReports);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);

  if (
    minPercentage === undefined ||
    maxPercentage === undefined ||
    displayOrder === undefined ||
    isActive === undefined ||
    excludeFromReports === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    name: stringValue(source.name),
    description: stringValue(source.description),
    minPercentage,
    maxPercentage,
    minFixedAmount: nullableNumberValue(source.minFixedAmount),
    isActive,
    displayOrder,
    excludeFromReports,
    createdAt,
    updatedAt,
  };
};

const normalizeRecipientRow = (row: unknown): Recipient | undefined => {
  const source = row as Record<string, unknown>;
  const name = stringValue(source.name);
  const isActive = booleanValue(source.isActive);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);

  if (
    name === undefined ||
    isActive === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    name,
    aliases: stringValue(source.aliases),
    email: stringValue(source.email),
    phone: stringValue(source.phone),
    tillNumber: stringValue(source.tillNumber),
    paybill: stringValue(source.paybill),
    accountNumber: stringValue(source.accountNumber),
    description: stringValue(source.description),
    isActive,
    createdAt,
    updatedAt,
  };
};

const normalizeAccountRow = (row: unknown): Account | undefined => {
  const source = row as Record<string, unknown>;
  const name = stringValue(source.name);
  const isActive = booleanValue(source.isActive);
  const createdAt = dateValue(source.createdAt);
  const updatedAt = dateValue(source.updatedAt);

  if (
    name === undefined ||
    isActive === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    return undefined;
  }

  return {
    id: numberValue(source.id),
    name,
    description: stringValue(source.description),
    currency: stringValue(source.currency),
    imageBlob: null,
    isActive,
    isCredit: booleanValue(source.isCredit) ?? false,
    creditLimit: nullableNumberValue(source.creditLimit),
    createdAt,
    updatedAt,
  };
};

const normalizeRows = <Row,>(
  rows: unknown[],
  normalize: (row: unknown) => Row | undefined,
  code: string,
): Row[] => {
  const normalized = rows
    .map(normalize)
    .filter((row): row is Row => row !== undefined);

  if (normalized.length !== rows.length) {
    throw new Error(code);
  }

  return normalized;
};

const normalizeToLocalDay = (value: Date | string): Date => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
};

const isSameLocalDay = (left: Date | string, right: Date | string): boolean => {
  return (
    normalizeToLocalDay(left).getTime() === normalizeToLocalDay(right).getTime()
  );
};

const isDebugModeEnabled = (): boolean => {
  return (
    typeof localStorage !== "undefined" &&
    localStorage.getItem("debugMode") === "true"
  );
};

const getLinkedTransactionCountForSnapshot = (
  transactions: Transaction[],
  snapshotId: number,
): number => {
  return transactions.filter(
    (txn) => Number(txn.budgetSnapshotId) === snapshotId,
  ).length;
};

const isExpenseBudget = (
  budget: Pick<Budget, "goalDirection" | "amount">,
): boolean => {
  if (budget.goalDirection === "expense") {
    return true;
  }

  if (budget.goalDirection === "income") {
    return false;
  }

  // Some older/restored records may contain null for optional fields.
  return budget.amount < 0;
};

const getNextOccurrence = (currentDate: Date, budget: Budget): Date => {
  const year = currentDate.getFullYear();
  const month = currentDate.getMonth();
  const day = currentDate.getDate();

  let nextYear = year;
  let nextMonth = month;
  let nextDay = day;

  switch (budget.frequency) {
    case "daily":
      nextDay += 1;
      break;
    case "weekly":
      nextDay += 7;
      break;
    case "monthly":
      if (budget.frequencyDetails?.dayOfMonth) {
        const requestedDay = budget.frequencyDetails.dayOfMonth;
        nextMonth += 1;
        if (nextMonth > 11) {
          nextMonth = 0;
          nextYear += 1;
        }
        const lastDayOfMonth = new Date(nextYear, nextMonth + 1, 0).getDate();
        nextDay = Math.min(requestedDay, lastDayOfMonth);
      }
      break;
    case "yearly":
      nextYear += 1;
      break;
    case "custom":
      if (budget.frequencyDetails?.intervalDays) {
        nextDay += budget.frequencyDetails.intervalDays;
      }
      break;
  }

  return new Date(nextYear, nextMonth, nextDay);
};

const BudgetPage: React.FC = () => {
  const history = useHistory();
  const location = useLocation<{ fromGettingStarted?: boolean }>();
  const budgetReadExperimentEnabled = isBudgetReadExperimentEnabled();
  const repositoryBackend = getRepositoryBackend();
  const rehearsal = useLocalSqliteRuntime();
  const rehearsalSelected = isLocalSqliteBackend(repositoryBackend);
  const budgetDefinitionWriteExperimentActive =
    (repositoryBackend === "http-readonly" &&
      isBudgetsWriteExperimentEnabled()) ||
    (rehearsalSelected && rehearsal.ready);
  const budgetHttpReadonlyExperimentActive =
    rehearsalSelected ||
    (repositoryBackend === "http-readonly" &&
      (budgetReadExperimentEnabled || budgetDefinitionWriteExperimentActive));
  const currentLocalDayKey = new Date().toDateString();
  const currentLocalDay = useMemo(
    () => new Date(currentLocalDayKey),
    [currentLocalDayKey],
  );
  const budgetDeleteWriteExperimentActive =
    rehearsalSelected &&
    rehearsal.ready &&
    rehearsal.budgetDeleteWritesAvailable;
  const budgetOccurrenceWritesActive =
    rehearsalSelected &&
    rehearsal.ready &&
    rehearsal.budgetSnapshotOccurrenceWritesAvailable;

  const [budgets, setBudgets] = useState<Budget[]>([]);
  const [budgetSnapshots, setBudgetSnapshots] = useState<BudgetSnapshot[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const { imageUrls: accountImages } = useAccountImageUrls(accounts);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");
  const [selectedReadLoadMeta, setSelectedReadLoadMeta] =
    useState<SelectedReadLoadMeta | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showSuccessToast, setShowSuccessToast] = useState(false);

  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [budgetToDelete, setBudgetToDelete] = useState<number | undefined>(
    undefined,
  );
  const [deleteAnalysis, setDeleteAnalysis] = useState<{
    totalSnapshots: number;
    linkedSnapshots: BudgetSnapshot[];
    unlinkedSnapshots: BudgetSnapshot[];
  } | null>(null);
  const [sqliteDeletePlan, setSqliteDeletePlan] =
    useState<BudgetDeleteWriteResponse | null>(null);
  const [budgetDeleteBusy, setBudgetDeleteBusy] = useState(false);

  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [selectedBudgetForCompletion, setSelectedBudgetForCompletion] =
    useState<BudgetOccurrence | null>(null);

  const [showLinkModal, setShowLinkModal] = useState(false);
  const [matchingTransactionsForLink, setMatchingTransactionsForLink] =
    useState<Transaction[]>([]);
  const [budgetIdForLinking, setBudgetIdForLinking] = useState<
    number | undefined
  >(undefined);
  const [budgetSnapshotIdForLinking, setBudgetSnapshotIdForLinking] = useState<
    number | undefined
  >(undefined);
  const [budgetOccurrenceDateForLinking, setBudgetOccurrenceDateForLinking] =
    useState<Date | undefined>(undefined);

  // New state variables for budget period
  const [budgetSummaryPeriod, setBudgetSummaryPeriod] = useState<
    "month" | "quarter" | "year"
  >("month");

  // Add this state near the top with other state variables
  const [currentGoalIndex, setCurrentGoalIndex] = useState(0);
  const [visibleBudgetHorizonDays, setVisibleBudgetHorizonDays] =
    useState(BUDGET_BATCH_DAYS);
  const [isLoadingMoreBudgetOccurrences, setIsLoadingMoreBudgetOccurrences] =
    useState(false);

  const definitionCanDelete = (budgetId: number): boolean => {
    const snapshotIds = new Set(
      budgetSnapshots
        .filter((snapshot) => snapshot.budgetId === budgetId)
        .map((snapshot) => snapshot.id),
    );
    return (
      snapshotIds.size === 0 &&
      !transactions.some(
        (transaction) =>
          transaction.budgetId === budgetId ||
          (transaction.budgetSnapshotId !== undefined &&
            snapshotIds.has(transaction.budgetSnapshotId)),
      )
    );
  };

  const handleCompleteOccurrenceInSqlite = async (
    occurrence: BudgetOccurrence,
    input: {
      date: Date;
      amount: number;
      transactionCost?: number;
      transactionReference?: string;
    },
  ) => {
    if (
      !rehearsal.ready ||
      !rehearsal.budgetSnapshotOccurrenceWritesAvailable
    ) {
      throw new Error("budget_snapshot_occurrence_writes_unavailable");
    }
    if (
      !occurrence.budget.accountId ||
      !occurrence.budget.categoryId ||
      !occurrence.budget.recipientId
    ) {
      throw new Error("budget_occurrence_transaction_fields_incomplete");
    }
    const occurrenceInput = {
      budgetId: occurrence.budgetId,
      occurrenceDate: occurrence.dueDate,
    };
    const review = await dryRunBudgetSnapshotOccurrence(
      "create",
      occurrenceInput,
    );
    const created = await writeBudgetSnapshotOccurrence(
      "create",
      occurrenceInput,
      review.planFingerprint!,
    );
    if (typeof created.target.snapshotId !== "number") {
      throw new Error("budget_snapshot_occurrence_missing_target");
    }
    await createBasicTransactionInDisposableSqlite({
      classification:
        occurrence.budget.goalDirection === "expense" ||
        (occurrence.budget.goalDirection === undefined &&
          occurrence.budget.amount < 0)
          ? "expense"
          : "income",
      date: input.date.toISOString(),
      amount: input.amount,
      transactionCost: input.transactionCost ?? null,
      transactionReference: input.transactionReference,
      categoryId: occurrence.budget.categoryId,
      accountId: occurrence.budget.accountId,
      recipientId: occurrence.budget.recipientId,
      description: occurrence.budget.description,
      budgetId: occurrence.budgetId,
      occurrenceDate: occurrence.dueDate.toISOString(),
      budgetSnapshotId: created.target.snapshotId,
    });
  };

  const handleOpenBudgetOccurrenceForPayment = (
    occurrence: BudgetOccurrence,
  ) => {
    if (
      budgetHttpReadonlyExperimentActive &&
      (!rehearsal.ready || !rehearsal.budgetSnapshotOccurrenceWritesAvailable)
    ) {
      setError(
        "Budget occurrence completion requires the SQLite occurrence capability.",
      );
      return;
    }

    setSelectedBudgetForCompletion(occurrence);
    setShowCompleteModal(true);
  };

  const handleUnlinkPaymentInSqlite = async (
    transaction: Transaction,
  ): Promise<boolean> => {
    if (
      !rehearsal.ready ||
      !rehearsal.budgetSnapshotOccurrenceWritesAvailable
    ) {
      throw new Error("budget_snapshot_occurrence_writes_unavailable");
    }
    return reviewAndUnlinkBudgetTransaction({
      transactionId: transaction.id!,
      snapshotId: transaction.budgetSnapshotId,
    });
  };

  // Load all data
  useIonViewWillEnter(() => {
    loadData();
  });

  const loadData = async () => {
    setLoading(true);
    setSelectedReadLoadMeta(null);
    try {
      if (budgetHttpReadonlyExperimentActive) {
        const repositories = getSelectedReadRepositories(repositoryBackend);
        const [
          budgetLoad,
          snapshotLoad,
          transactionLoad,
          categoryLoad,
          bucketLoad,
          recipientRows,
          accountLoad,
        ] = await Promise.all([
          loadPagedRows<unknown>(
            repositories.budgets.list,
            SELECTED_READ_BUDGET_LIMIT,
          ),
          loadPagedRows<unknown>(
            repositories.budgetSnapshots.list,
            SELECTED_READ_BUDGET_SNAPSHOT_LIMIT,
          ),
          loadPagedRows<unknown>(
            repositories.transactions.list,
            SELECTED_READ_TRANSACTION_LIMIT,
          ),
          loadPagedRows<unknown>(
            repositories.categories.list,
            SELECTED_READ_LOOKUP_LIMIT,
          ),
          loadPagedRows<unknown>(
            repositories.buckets.list,
            SELECTED_READ_LOOKUP_LIMIT,
          ),
          loadAllPages<unknown>(repositories.recipients.list),
          loadPagedRows<unknown>(
            repositories.accounts.list,
            SELECTED_READ_LOOKUP_LIMIT,
          ),
        ]);

        const normalizedBudgets = normalizeRows(
          budgetLoad.rows,
          normalizeBudgetRow,
          "budget_read_experiment_budget_normalization_failed",
        );
        const normalizedSnapshots = normalizeRows(
          snapshotLoad.rows,
          normalizeBudgetSnapshotRow,
          "budget_read_experiment_snapshot_normalization_failed",
        );
        const normalizedRecipients = normalizeRows(
          recipientRows,
          normalizeRecipientRow,
          "budget_read_experiment_recipient_normalization_failed",
        );
        const goalRecipientIds = [
          ...normalizedBudgets,
          ...normalizedSnapshots,
        ]
          .filter((row) => row.isGoal)
          .map((row) => row.recipientId)
          .filter((recipientId): recipientId is number => recipientId !== undefined);
        const recipientsWithGoalFallback = await appendMissingRowsById(
          normalizedRecipients,
          goalRecipientIds,
          async (recipientId) => {
            const recipient = await repositories.recipients.getById(recipientId);
            return recipient ? normalizeRecipientRow(recipient) : undefined;
          },
        );

        setBudgets(normalizedBudgets);
        setBudgetSnapshots(normalizedSnapshots);
        setTransactions(
          normalizeRows(
            transactionLoad.rows.filter((row) =>
              booleanValue((row as Record<string, unknown>).isStartingBalance) !== true,
            ),
            normalizeTransactionRow,
            "budget_read_experiment_transaction_normalization_failed",
          ),
        );
        setCategories(
          normalizeRows(
            categoryLoad.rows,
            normalizeCategoryRow,
            "budget_read_experiment_category_normalization_failed",
          ),
        );
        setBuckets(
          normalizeRows(
            bucketLoad.rows,
            normalizeBucketRow,
            "budget_read_experiment_bucket_normalization_failed",
          ),
        );
        setRecipients(recipientsWithGoalFallback);
        setAccounts(
          normalizeRows(
            accountLoad.rows,
            normalizeAccountRow,
            "budget_read_experiment_account_normalization_failed",
          ),
        );
        setVisibleBudgetHorizonDays(BUDGET_BATCH_DAYS);
        setSelectedReadLoadMeta({
          backend: repositoryBackend,
          source: repositories.source,
          budgetLoadedCount: budgetLoad.rows.length,
          budgetReportedCount: budgetLoad.reportedCount,
          budgetTruncated: budgetLoad.truncated,
          budgetSnapshotLoadedCount: snapshotLoad.rows.length,
          budgetSnapshotReportedCount: snapshotLoad.reportedCount,
          budgetSnapshotTruncated: snapshotLoad.truncated,
          transactionLoadedCount: transactionLoad.rows.length,
          transactionReportedCount: transactionLoad.reportedCount,
          transactionTruncated: transactionLoad.truncated,
          recipientLoadedCount: recipientsWithGoalFallback.length,
          recipientReportedCount: recipientsWithGoalFallback.length,
          recipientTruncated: false,
        });
        setError("");
        return true;
      }

      const [b, txns, cats, bkts, recs, accs] = await Promise.all([
        db.budgets.toArray(),
        db.transactions.toArray(),
        db.categories.toArray(),
        db.buckets.toArray(),
        db.recipients.toArray(),
        db.accounts.toArray(),
      ]);

      // DEBUG: Check for snapshot ID type mismatches
      if (isDebugModeEnabled()) {
        const snapshotIds = new Set<number>();
        const snapshots = await db.budgetSnapshots.toArray();
        snapshots.forEach((snap) => {
          if (snap.id !== undefined) {
            snapshotIds.add(snap.id);
          }
        });
        const typeMismatches = txns.filter(
          (txn) =>
            txn.budgetSnapshotId !== undefined &&
            typeof txn.budgetSnapshotId !== "number",
        );
        if (typeMismatches.length > 0) {
          console.warn(
            `⚠️ Found ${typeMismatches.length} transactions with non-numeric budgetSnapshotId. This may cause linkage failures. Consider re-saving linked transactions.`,
            typeMismatches.slice(0, 3),
          );
        }
      }

      const snapshots = await db.budgetSnapshots.toArray();

      setBudgets(b);
      setBudgetSnapshots(snapshots);
      setTransactions(txns);
      setCategories(cats);
      setBuckets(bkts);
      setRecipients(recs);
      setAccounts(accs);
      setVisibleBudgetHorizonDays(BUDGET_BATCH_DAYS);

      setError("");
      return true;
    } catch (err) {
      console.error("Failed to load budget data:", err);
      setError("Failed to load budgets");
      return false;
    } finally {
      setLoading(false);
    }
  };

  const transactionsBySnapshotId = useMemo(() => {
    const indexed = new Map<number, Transaction[]>();
    transactions.forEach((transaction) => {
      if (transaction.budgetSnapshotId == null) return;
      const snapshotId = Number(transaction.budgetSnapshotId);
      if (!Number.isFinite(snapshotId)) return;
      const linked = indexed.get(snapshotId) ?? [];
      linked.push(transaction);
      indexed.set(snapshotId, linked);
    });
    return indexed;
  }, [transactions]);

  const incomeByYear = useMemo(() => {
    const incomeBucketIds = new Set(
      buckets
        .filter((bucket) => bucket.excludeFromReports)
        .map((bucket) => bucket.id),
    );
    const incomeCategoryIds = new Set(
      categories
        .filter((category) => incomeBucketIds.has(category.bucketId))
        .map((category) => category.id),
    );
    const totals = new Map<number, number>();

    transactions.forEach((transaction) => {
      if (!incomeCategoryIds.has(transaction.categoryId)) return;
      const year = transaction.date.getFullYear();
      totals.set(
        year,
        (totals.get(year) ?? 0) +
          transaction.amount +
          (transaction.transactionCost || 0),
      );
    });

    return totals;
  }, [transactions, categories, buckets]);

  // Returns the absolute effective target for a budget. Frozen occurrences
  // remain governed by their resolved target inside occurrenceDisplayTarget.
  const getEffectiveBudgetTarget = useCallback(
    (budget: Budget & { resolvedTarget?: number | null }): number =>
      occurrenceDisplayTarget(
        budget,
        incomeByYear.get(budget.dueDate.getFullYear()) ?? 0,
      ) ?? 0,
    [incomeByYear],
  );

  const getTimeGroup = useMemo(() => {
    const today = new Date(currentLocalDay);

    const thisWeekStart = new Date(today);
    thisWeekStart.setDate(today.getDate() - today.getDay());

    const nextWeekStart = new Date(thisWeekStart);
    nextWeekStart.setDate(thisWeekStart.getDate() + 7);

    const weekAfterNext = new Date(nextWeekStart);
    weekAfterNext.setDate(nextWeekStart.getDate() + 7);

    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0);
    const monthFormatter = new Intl.DateTimeFormat("en-US", {
      month: "long",
      year: "numeric",
    });

    return (dateObj: Date): string => {
      if (dateObj < today) return "Overdue";
      if (dateObj >= thisWeekStart && dateObj < nextWeekStart) {
        return "This Week";
      }
      if (dateObj >= nextWeekStart && dateObj < weekAfterNext) {
        return "Next Week";
      }
      if (
        dateObj >= monthStart &&
        dateObj <= monthEnd &&
        dateObj.getMonth() === today.getMonth()
      ) {
        return "This Month";
      }
      return monthFormatter.format(dateObj);
    };
  }, [currentLocalDay]);

  // Calculate amount paid for a specific budget occurrence.
  const getAmountPaidForOccurrence = useCallback((
    budgetSnapshotId: number | undefined,
    _budgetId: number,
    occurrenceDate: Date,
  ): number => {
    if (budgetSnapshotId !== undefined) {
      const numericSnapshotId = Number(budgetSnapshotId);
      return (transactionsBySnapshotId.get(numericSnapshotId) ?? []).reduce(
        (sum, txn) => sum + txn.amount + (txn.transactionCost || 0),
        0,
      );
    }

    // Legacy fallback: rows without snapshot linkage, matched by occurrence date.
    const targetTime = occurrenceDate.getTime();
    return transactions
      .filter(
        (txn) =>
          txn.budgetSnapshotId === undefined &&
          txn.occurrenceDate &&
          new Date(txn.occurrenceDate).getTime() === targetTime,
      )
      .reduce((sum, txn) => sum + txn.amount + (txn.transactionCost || 0), 0);
  }, [transactions, transactionsBySnapshotId]);

  // Get linked transactions for a specific occurrence
  // Coerce snapshot IDs to numeric type to handle type drift from imports/restores
  const getLinkedTransactionsForOccurrence = useCallback((
    budgetSnapshotId: number | undefined,
    _budgetId: number,
    occurrenceDate: Date,
  ): Transaction[] => {
    if (budgetSnapshotId !== undefined) {
      const numericSnapshotId = Number(budgetSnapshotId);
      return transactionsBySnapshotId.get(numericSnapshotId) ?? [];
    }

    // Legacy fallback: rows without snapshot linkage, matched by occurrence date.
    const targetTime = occurrenceDate.getTime();
    return transactions.filter(
      (txn) =>
        txn.budgetSnapshotId === undefined &&
        txn.occurrenceDate &&
        new Date(txn.occurrenceDate).getTime() === targetTime,
    );
  }, [transactions, transactionsBySnapshotId]);

  // Generate occurrences from immutable snapshots, with legacy fallback.
  const generateLegacyBudgetOccurrences = useCallback((
    horizonDays: number,
  ): BudgetOccurrence[] => {
    const horizonDate = new Date();
    horizonDate.setHours(0, 0, 0, 0);
    horizonDate.setDate(horizonDate.getDate() + horizonDays);

    const occurrences: BudgetOccurrence[] = [];
    const budgetById = new Map<number, Budget>();

    budgets.forEach((budget) => {
      if (budget.id) {
        budgetById.set(budget.id, budget);
      }
    });

    const uniqueSnapshots = new Map<string, BudgetSnapshot>();
    budgetSnapshots.forEach((snapshot) => {
      const occurrenceDate = new Date(snapshot.occurrenceDate);
      occurrenceDate.setHours(0, 0, 0, 0);
      const key = `${snapshot.budgetId}:${occurrenceDate.getTime()}`;
      const existing = uniqueSnapshots.get(key);

      if (!existing) {
        uniqueSnapshots.set(key, snapshot);
        return;
      }

      // Choose the most recently updated snapshot for this occurrence
      // Prefer ones with linked transactions when available
      const existingHasLinks =
        (transactionsBySnapshotId.get(Number(existing.id)) ?? []).length > 0;
      const candidateHasLinks =
        (transactionsBySnapshotId.get(Number(snapshot.id)) ?? []).length > 0;

      if (candidateHasLinks && !existingHasLinks) {
        uniqueSnapshots.set(key, snapshot);
        return;
      }

      if (
        new Date(snapshot.updatedAt).getTime() >=
        new Date(existing.updatedAt).getTime()
      ) {
        uniqueSnapshots.set(key, snapshot);
      }
    });

    const snapshotOccurrences: BudgetOccurrence[] = Array.from(
      uniqueSnapshots.values(),
    )
      .filter((snapshot) => {
        const liveBudget = budgetById.get(snapshot.budgetId);
        if (!liveBudget) return false;

        const dueDate = new Date(snapshot.dueDate);
        dueDate.setHours(0, 0, 0, 0);
        return dueDate <= horizonDate;
      })
      .map((snapshot) => {
        const liveBudget = budgetById.get(snapshot.budgetId)!;

        const dueDate = new Date(snapshot.dueDate);
        dueDate.setHours(0, 0, 0, 0);

        const snapshotBudget: Budget & { resolvedTarget?: number | null } = {
          ...liveBudget,
          description: snapshot.description,
          categoryId: snapshot.categoryId,
          accountId: snapshot.accountId,
          recipientId: snapshot.recipientId,
          amount: snapshot.amount,
          transactionCost: snapshot.transactionCost,
          frequency: snapshot.frequency,
          frequencyDetails: snapshot.frequencyDetails,
          isGoal: snapshot.isGoal,
          isFlexible: snapshot.isFlexible,
          goalPercentage: snapshot.goalPercentage,
          goalDirection: snapshot.goalDirection,
          remainingCyclesTotal: snapshot.remainingCyclesTotal,
          resolvedTarget: snapshot.resolvedTarget,
          dueDate,
          updatedAt: snapshot.sourceBudgetUpdatedAt,
        };

        const amountPaid = getAmountPaidForOccurrence(
          snapshot.id,
          snapshot.budgetId,
          dueDate,
        );

        const effectiveTarget = getEffectiveBudgetTarget(snapshotBudget);
        const isExpense = isExpenseBudget(snapshotBudget);
        const isCompleted = isExpense
          ? amountPaid <= -effectiveTarget
          : amountPaid >= effectiveTarget;

        return {
          budgetSnapshotId: snapshot.id,
          budgetId: snapshot.budgetId,
          budget: snapshotBudget,
          dueDate,
          amountPaid,
          isCompleted,
          isActive: snapshot.isActive !== false,
          timeGroup: getTimeGroup(dueDate),
          linkedTransactions: getLinkedTransactionsForOccurrence(
            snapshot.id,
            snapshot.budgetId,
            dueDate,
          ),
        };
      });

    occurrences.push(...snapshotOccurrences);

    const persistedOccurrenceKeys = new Set(
      snapshotOccurrences.map(
        (occurrence) =>
          `${occurrence.budgetId}:${occurrence.dueDate.getTime()}`,
      ),
    );

    // SQLite persists historical occurrences and linked prospective ones. Other
    // active, prospective schedule dates are deliberately runtime projections.
    budgets
      .filter((budget) => budget.isActive)
      .forEach((budget) => {
        const budgetId = budget.id;
        if (!budgetId) return;

        if (budget.frequency === "once") {
          const dueDate = new Date(budget.dueDate);
          dueDate.setHours(0, 0, 0, 0);

          if (
            dueDate < new Date(new Date().setHours(0, 0, 0, 0)) ||
            dueDate > horizonDate
          ) {
            return;
          }

          if (persistedOccurrenceKeys.has(`${budgetId}:${dueDate.getTime()}`))
            return;

          const amountPaid = getAmountPaidForOccurrence(
            undefined,
            budgetId,
            dueDate,
          );
          const onceTarget = getEffectiveBudgetTarget(budget);
          const isOnceExpense = isExpenseBudget(budget);
          const isCompleted = isOnceExpense
            ? amountPaid <= -onceTarget
            : amountPaid >= onceTarget;

          occurrences.push({
            budgetId,
            budget,
            dueDate,
            amountPaid,
            isCompleted,
            isActive: true,
            timeGroup: getTimeGroup(dueDate),
            linkedTransactions: getLinkedTransactionsForOccurrence(
              undefined,
              budgetId,
              dueDate,
            ),
          });
        } else {
          let currentDueDate = new Date(budget.dueDate);
          currentDueDate.setHours(0, 0, 0, 0);

          let occurrenceCount = 0;
          const maxCycles =
            budget.remainingCyclesTotal ?? Number.MAX_SAFE_INTEGER;
          const today = new Date();
          today.setHours(0, 0, 0, 0);
          while (currentDueDate <= horizonDate && occurrenceCount < maxCycles) {
            occurrenceCount++;

            const alreadyPersisted = persistedOccurrenceKeys.has(
              `${budgetId}:${currentDueDate.getTime()}`,
            );
            const isProspective = currentDueDate >= today;

            if (isProspective && !alreadyPersisted) {
              const amountPaid = getAmountPaidForOccurrence(
                undefined,
                budgetId,
                currentDueDate,
              );
              const recurringTarget = getEffectiveBudgetTarget(budget);
              const isCompleted = isExpenseBudget(budget)
                ? amountPaid <= -recurringTarget
                : amountPaid >= recurringTarget;

              occurrences.push({
                budgetId,
                budget,
                dueDate: new Date(currentDueDate),
                amountPaid,
                isCompleted,
                isActive: true,
                timeGroup: getTimeGroup(currentDueDate),
                linkedTransactions: getLinkedTransactionsForOccurrence(
                  undefined,
                  budgetId,
                  currentDueDate,
                ),
              });
            }

            // Calculate next occurrence
            currentDueDate = getNextOccurrence(currentDueDate, budget);

            // Safety check to prevent infinite loops
            if (occurrenceCount > 5000) {
              break;
            }
          }
        }
      });

    return occurrences;
  }, [
    budgetSnapshots,
    budgets,
    getAmountPaidForOccurrence,
    getEffectiveBudgetTarget,
    getLinkedTransactionsForOccurrence,
    getTimeGroup,
    transactionsBySnapshotId,
  ]);

  const generateBudgetOccurrences = useCallback((
    horizonDays: number,
    goalOnly = false,
  ): BudgetOccurrence[] => {
    if (!budgetHttpReadonlyExperimentActive) {
      const occurrences = generateLegacyBudgetOccurrences(horizonDays);
      return goalOnly
        ? occurrences.filter((occurrence) => occurrence.budget.isGoal)
        : occurrences;
    }
    const horizonDate = new Date();
    horizonDate.setHours(0, 0, 0, 0);
    horizonDate.setDate(horizonDate.getDate() + horizonDays);

    return selectBudgetOccurrences({
      budgets,
      snapshots: budgetSnapshots,
      through: horizonDate,
      goalOnly,
    }).map((selection) => {
      const amountPaid = getAmountPaidForOccurrence(
        selection.budgetSnapshotId,
        selection.budgetId,
        selection.dueDate,
      );
      const target = getEffectiveBudgetTarget(selection.budget);
      const isCompleted = isExpenseBudget(selection.budget)
        ? amountPaid <= -target
        : amountPaid >= target;
      return {
        ...selection,
        occurrenceSource: selection.source,
        amountPaid,
        isCompleted,
        timeGroup: getTimeGroup(selection.dueDate),
        linkedTransactions: getLinkedTransactionsForOccurrence(
          selection.budgetSnapshotId,
          selection.budgetId,
          selection.dueDate,
        ),
      };
    });
  }, [
    budgetHttpReadonlyExperimentActive,
    budgetSnapshots,
    budgets,
    generateLegacyBudgetOccurrences,
    getAmountPaidForOccurrence,
    getEffectiveBudgetTarget,
    getLinkedTransactionsForOccurrence,
    getTimeGroup,
  ]);

  const hasBudgetOccurrencesBeyondHorizon = useCallback((horizonDays: number): boolean => {
    const horizonDate = new Date();
    horizonDate.setHours(0, 0, 0, 0);
    horizonDate.setDate(horizonDate.getDate() + horizonDays);

    const activeBudgetIds = new Set(
      budgets
        .filter((budget) => budget.isActive && budget.id)
        .map((b) => b.id!),
    );

    const hasSnapshotBeyond = budgetSnapshots.some((snapshot) => {
      if (!activeBudgetIds.has(snapshot.budgetId)) {
        return false;
      }
      const dueDate = new Date(snapshot.dueDate);
      dueDate.setHours(0, 0, 0, 0);
      return dueDate > horizonDate;
    });

    if (hasSnapshotBeyond) {
      return true;
    }

    const maxCyclesForBudget = (budget: Budget): number => {
      if (
        budget.remainingCyclesTotal === null ||
        budget.remainingCyclesTotal === undefined
      ) {
        return Number.MAX_SAFE_INTEGER;
      }
      return Math.max(0, budget.remainingCyclesTotal);
    };

    for (const budget of budgets.filter((b) => b.isActive)) {
      if (!budget.id) continue;

      const hasSnapshots = budgetSnapshots.some(
        (snapshot) => snapshot.budgetId === budget.id,
      );
      if (hasSnapshots) continue;

      let currentDueDate = new Date(budget.dueDate);
      currentDueDate.setHours(0, 0, 0, 0);
      const maxCycles = maxCyclesForBudget(budget);
      let cycleCount = 1;

      while (cycleCount <= maxCycles && currentDueDate <= horizonDate) {
        if (budget.frequency === "once") {
          break;
        }
        currentDueDate = getNextOccurrence(currentDueDate, budget);
        cycleCount += 1;

        if (cycleCount > 5000) {
          break;
        }
      }

      if (cycleCount <= maxCycles && currentDueDate > horizonDate) {
        return true;
      }
    }

    return false;
  }, [budgetSnapshots, budgets]);

  const loadMoreBudgetOccurrences = async () => {
    const nextHorizon = visibleBudgetHorizonDays + BUDGET_BATCH_DAYS;
    setVisibleBudgetHorizonDays(nextHorizon);
  };

  // Filter and group occurrences with proper sorting
  const groupedOccurrences = (
    occurrences: BudgetOccurrence[],
  ): Array<[string, BudgetOccurrence[]]> => {
    const groups = new Map<string, BudgetOccurrence[]>();
    const groupOrder = ["Overdue", "This Week", "Next Week", "This Month"];

    occurrences.forEach((occ) => {
      // Keep inactive budgets in totals, but hide them from the list display.
      if (!occ.budget.isActive || !occ.isActive) {
        return;
      }

      // Skip completed occurrences in the Overdue group
      if (occ.timeGroup === "Overdue" && occ.isCompleted) {
        return;
      }

      // Skip flexible budgets in the Overdue group
      if (occ.timeGroup === "Overdue" && occ.budget.isFlexible) {
        return;
      }

      if (!groups.has(occ.timeGroup)) {
        groups.set(occ.timeGroup, []);
      }
      groups.get(occ.timeGroup)!.push(occ);
    });

    // Sort occurrences within each group
    const sortOccurrences = (occs: BudgetOccurrence[]): BudgetOccurrence[] => {
      return occs.sort((a, b) => {
        // 1. Primary sort: Date ascending (earliest first)
        const dateCompare = a.dueDate.getTime() - b.dueDate.getTime();
        if (dateCompare !== 0) return dateCompare;

        // 2. Secondary sort: Budget amount
        // Income first (positive amounts, ascending by absolute value)
        // Then expenses (negative amounts, ascending by absolute value)
        const aIsIncome = a.budget.amount >= 0;
        const bIsIncome = b.budget.amount >= 0;

        // If one is income and one is expense, income comes first
        if (aIsIncome !== bIsIncome) {
          return aIsIncome ? -1 : 1;
        }

        // Both income or both expense - sort by absolute value ascending
        const aAbsAmount = Math.abs(a.budget.amount);
        const bAbsAmount = Math.abs(b.budget.amount);
        const amountCompare = aAbsAmount - bAbsAmount;
        if (amountCompare !== 0) return amountCompare;

        // 3. Tertiary sort: Description (A-Z)
        return a.budget.description.localeCompare(b.budget.description);
      });
    };

    const sortedGroups: Array<[string, BudgetOccurrence[]]> = [];

    // Add fixed groups in order
    groupOrder.forEach((group) => {
      if (groups.has(group)) {
        const sortedOccs = sortOccurrences(groups.get(group)!);
        sortedGroups.push([group, sortedOccs]);
      }
    });

    // Add future months in chronological order
    const futureGroups = Array.from(groups.entries())
      .filter(([group]) => !groupOrder.includes(group))
      .sort((a, b) => {
        const dateA = new Date(a[0] + " 1");
        const dateB = new Date(b[0] + " 1");
        return dateA.getTime() - dateB.getTime();
      })
      .map(
        ([group, occs]) =>
          [group, sortOccurrences(occs)] as [string, BudgetOccurrence[]],
      );

    sortedGroups.push(...futureGroups);

    return sortedGroups;
  };

  // Analyze delete options based on snapshots and their linked transactions
  // Use type-safe snapshot ID coercion for robust linkage resolution
  const analyzeBudgetDeleteOptions = (budgetId: number) => {
    const budgetSnapshotsForId = budgetSnapshots.filter(
      (s) => s.budgetId === budgetId,
    );
    const linkedSnapshots = budgetSnapshotsForId.filter((snapshot) => {
      return transactions.some(
        (txn) => Number(txn.budgetSnapshotId) === snapshot.id,
      );
    });
    const unlinkedSnapshots = budgetSnapshotsForId.filter((snapshot) => {
      return !transactions.some(
        (txn) => Number(txn.budgetSnapshotId) === snapshot.id,
      );
    });

    return {
      totalSnapshots: budgetSnapshotsForId.length,
      linkedSnapshots,
      unlinkedSnapshots,
    };
  };

  const handleSetBudgetActiveInSqlite = async (
    budget: Budget,
    isActive: boolean,
    deleteBlocker?: string,
  ) => {
    if (!budget.id || !budget.accountId) {
      setError("Budget lifecycle update requires a valid Budget and Account.");
      return;
    }

    const now = new Date();
    const asOf = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const input = {
      id: budget.id,
      description: budget.description,
      categoryId: budget.categoryId,
      accountId: budget.accountId,
      recipientId: budget.recipientId ?? null,
      amount: budget.amount,
      transactionCost: budget.transactionCost ?? null,
      frequency: budget.frequency,
      frequencyDetails: budget.frequencyDetails ?? null,
      isGoal: budget.isGoal,
      isFlexible: budget.isFlexible ?? false,
      goalPercentage: budget.goalPercentage ?? null,
      goalDirection: budget.goalDirection ?? null,
      remainingCyclesTotal: budget.remainingCyclesTotal ?? null,
      dueDate: budget.dueDate.toISOString(),
      isActive,
      asOf,
    };

    try {
      const dryRun = await dryRunBudgetLifecycle("update", input);
      const confirmed = window.confirm(
        (deleteBlocker ? `${deleteBlocker}\n\n` : "") +
        `${isActive ? "Reactivate" : "Deactivate"} this Budget?\n\n` +
          `Unlinked current/future occurrences to remove: ${dryRun.unlinkedFutureSnapshotsProposedForCleanup}\n` +
          `Linked occurrences retained: ${dryRun.linkedSnapshotsProtected}\n\n` +
          "Historical and linked occurrences will remain unchanged.",
      );
      if (!confirmed) return;
      await writeBudgetLifecycle("update", input, dryRun.planFingerprint!);
      setSuccessMsg(`Budget ${isActive ? "reactivated" : "deactivated"}.`);
      setShowSuccessToast(true);
      await loadData();
    } catch (err) {
      console.error("Error updating Budget active state:", err);
      setError("Failed to update Budget lifecycle.");
    }
  };

  // Handle delete click - run preflight analysis
  const handleDeleteClick = async (budgetId: number) => {
    if (budgetDeleteWriteExperimentActive) {
      setBudgetDeleteBusy(true);
      setError("");
      try {
        const plan = await dryRunBudgetDelete(budgetId);
        if (!plan.eligible || !plan.planFingerprint || plan.snapshotCount > 0) {
          const budget = budgets.find((candidate) => candidate.id === budgetId);
          const blocker = plan.eligible
            ? "This Budget has stored occurrences. Open Definition Occurrences to remove them before deleting the definition."
            : budgetDeleteBlockedMessage(plan);
          if (budget?.isActive) {
            await handleSetBudgetActiveInSqlite(budget, false, blocker);
          } else {
            setError(blocker);
          }
          return;
        }
        setSqliteDeletePlan(plan);
        setDeleteAnalysis(null);
        setBudgetToDelete(budgetId);
        setShowDeleteConfirm(true);
      } catch (err) {
        setError(budgetDeleteWriteErrorCode(err));
      } finally {
        setBudgetDeleteBusy(false);
      }
      return;
    }

    if (budgetHttpReadonlyExperimentActive) {
      setError("Budget read experiment is read-only. Delete is disabled.");
      return;
    }

    const analysis = analyzeBudgetDeleteOptions(budgetId);
    setDeleteAnalysis(analysis);
    setBudgetToDelete(budgetId);
    setShowDeleteConfirm(true);
  };

  // Handle delete confirmation - execute selected action
  const handleConfirmDelete = async (
    action: "delete" | "deleteUnlinked" | "deactivate" | "deleteSqlite",
  ) => {
    if (action === "deleteSqlite") {
      if (
        !budgetDeleteWriteExperimentActive ||
        budgetToDelete === undefined ||
        !sqliteDeletePlan?.planFingerprint
      ) {
        setError("budget_delete_write_not_ready");
        return;
      }
      setBudgetDeleteBusy(true);
      setError("");
      let sqliteMutated = false;
      try {
        await writeBudgetDelete(
          budgetToDelete,
          sqliteDeletePlan.planFingerprint,
        );
        sqliteMutated = true;
        const refreshed = await loadData();
        if (!refreshed) {
          setError(
            "Budget deletion completed, but refresh failed. SQLite may already have changed; verify it before retrying.",
          );
          return;
        }
        setSuccessMsg("Budget and its unlinked snapshots deleted from SQLite.");
        setShowSuccessToast(true);
        setShowDeleteConfirm(false);
        setBudgetToDelete(undefined);
        setSqliteDeletePlan(null);
      } catch (err) {
        setError(
          sqliteMutated
            ? budgetDeleteRefreshFailureMessage(true)
            : budgetDeleteWriteErrorCode(err),
        );
      } finally {
        setBudgetDeleteBusy(false);
      }
      return;
    }

    if (budgetHttpReadonlyExperimentActive) {
      setError("Budget read experiment is read-only. Delete is disabled.");
      return;
    }

    if (budgetToDelete === undefined || !deleteAnalysis) return;

    try {
      if (action === "delete") {
        // Delete budget only (no snapshots exist)
        await db.budgets.delete(budgetToDelete);
        setSuccessMsg("Budget deleted successfully");
      } else if (action === "deleteUnlinked") {
        // Delete unlinked snapshots
        for (const snapshot of deleteAnalysis.unlinkedSnapshots) {
          if (snapshot.id) {
            await db.budgetSnapshots.delete(snapshot.id);
          }
        }
        const count = deleteAnalysis.unlinkedSnapshots.length;
        setSuccessMsg(
          `${count} snapshot${count !== 1 ? "s" : ""} deleted successfully`,
        );
      } else if (action === "deactivate") {
        // Deactivate budget
        await db.budgets.update(budgetToDelete, { isActive: false });
        setSuccessMsg("Budget deactivated (has linked transactions)");
      }

      setShowSuccessToast(true);
      loadData();
      setShowDeleteConfirm(false);
      setBudgetToDelete(undefined);
      setDeleteAnalysis(null);
    } catch (err) {
      console.error("Error during delete action:", err);
      setError("Failed to complete delete action");
    }
  };

  // Handle link past transactions
  const handleOpenLinkModal = (budgetOccurrence: BudgetOccurrence) => {
    if (
      budgetHttpReadonlyExperimentActive &&
      (!rehearsal.ready || !rehearsal.budgetSnapshotOccurrenceWritesAvailable)
    ) {
      setError(
        "Budget occurrence transaction linking is currently unavailable.",
      );
      return;
    }

    const budget = budgetOccurrence.budget;

    const matching = findMatchingTransactions(
      transactions,
      budget.description,
      budget.categoryId,
      budget.recipientId,
    );

    if (matching.length === 0) {
      setError("No unlinked transactions found matching this budget");
      return;
    }

    setMatchingTransactionsForLink(matching);
    setBudgetIdForLinking(budgetOccurrence.budgetId);
    setBudgetSnapshotIdForLinking(budgetOccurrence.budgetSnapshotId);
    setBudgetOccurrenceDateForLinking(budgetOccurrence.dueDate);
    setShowLinkModal(true);
  };

  const handleLinkTransactions = async (
    transactionIds: number[],
    occurrenceDate: Date,
  ) => {
    if (budgetIdForLinking === undefined) return;

    try {
      const budget = budgets.find((b) => b.id === budgetIdForLinking);
      if (!budget) {
        setError("Budget was not found");
        return;
      }

      if (budgetHttpReadonlyExperimentActive) {
        let targetSnapshotId = budgetSnapshotIdForLinking;
        const reviewed: Array<{
          action: "link" | "createAndLink";
          input: {
            transactionId: number;
            snapshotId?: number;
            budgetId?: number;
            occurrenceDate?: Date;
          };
        }> = [];
        for (const transactionId of transactionIds) {
          const action = targetSnapshotId ? "link" : "createAndLink";
          const input = targetSnapshotId
            ? { transactionId, snapshotId: targetSnapshotId }
            : { transactionId, budgetId: budgetIdForLinking, occurrenceDate };
          const dryRun = await dryRunBudgetSnapshotOccurrence(action, input);
          reviewed.push({ action, input });
          if (!targetSnapshotId && dryRun.target.snapshotId) {
            targetSnapshotId = dryRun.target.snapshotId;
          }
        }
        const confirmed = window.confirm(
          `Link ${transactionIds.length} transaction${
            transactionIds.length === 1 ? "" : "s"
          } to this Budget occurrence?\n\nOnly the selected transaction linkage fields will change.`,
        );
        if (!confirmed) return;
        for (const item of reviewed) {
          const input =
            targetSnapshotId && item.action === "createAndLink"
              ? {
                  transactionId: item.input.transactionId,
                  snapshotId: targetSnapshotId,
                }
              : item.input;
          const action =
            targetSnapshotId && item.action === "createAndLink"
              ? "link"
              : item.action;
          const dryRun = await dryRunBudgetSnapshotOccurrence(action, input);
          const result = await writeBudgetSnapshotOccurrence(
            action,
            input,
            dryRun.planFingerprint!,
          );
          targetSnapshotId = result.target.snapshotId ?? targetSnapshotId;
        }
        setSuccessMsg(
          `Successfully linked ${transactionIds.length} transaction${
            transactionIds.length !== 1 ? "s" : ""
          } to budget`,
        );
        setShowSuccessToast(true);
        setShowLinkModal(false);
        setBudgetIdForLinking(undefined);
        setBudgetSnapshotIdForLinking(undefined);
        setBudgetOccurrenceDateForLinking(undefined);
        setMatchingTransactionsForLink([]);
        await loadData();
        return;
      }

      const snapshot = await ensureBudgetSnapshotForOccurrence(
        budget,
        occurrenceDate,
      );

      const targetSnapshotId =
        budgetSnapshotIdForLinking !== undefined
          ? budgetSnapshotIdForLinking
          : snapshot.id;

      // Update all selected transactions with the budgetId and occurrenceDate
      for (const txnId of transactionIds) {
        await db.transactions.update(txnId, {
          budgetId: budgetIdForLinking,
          occurrenceDate,
          budgetSnapshotId: targetSnapshotId,
        });
      }

      setSuccessMsg(
        `Successfully linked ${transactionIds.length} transaction${
          transactionIds.length !== 1 ? "s" : ""
        } to budget`,
      );
      setShowSuccessToast(true);
      loadData();
      setShowLinkModal(false);
      setBudgetIdForLinking(undefined);
      setBudgetSnapshotIdForLinking(undefined);
      setBudgetOccurrenceDateForLinking(undefined);
      setMatchingTransactionsForLink([]);
    } catch (err) {
      console.error("Error linking transactions:", err);
      if (budgetHttpReadonlyExperimentActive) throw err;
      setError("Failed to link transactions");
    }
  };

  // Helper functions
  const getCategoryName = (categoryId: number) =>
    categories.find((c) => c.id === categoryId)?.name || "—";

  const getBucketName = (categoryId: number) => {
    const cat = categories.find((c) => c.id === categoryId);
    return buckets.find((b) => b.id === cat?.bucketId)?.name || "";
  };

  // CHANGED: Simplified to get account directly from accountId
  const getAccountName = (accountId: number | undefined): string => {
    if (!accountId) return "—";
    return accounts.find((a) => a.id === accountId)?.name || "—";
  };

  // CHANGED: Simplified to get account image directly from accountId
  const getAccountImage = (
    accountId: number | undefined,
  ): string | undefined => {
    if (!accountId || !accountImages.has(accountId)) {
      return undefined;
    }
    return accountImages.get(accountId);
  };

  const getRecipientName = (recipientId?: number) =>
    recipientId
      ? recipients.find((r) => r.id === recipientId)?.name || "—"
      : "—";

  const getProgressPercentage = (occ: BudgetOccurrence): number => {
    const budget = occ.budget;
    const effectiveTarget = getEffectiveBudgetTarget(budget);

    if (effectiveTarget === 0) return 0;

    const isExpense = isExpenseBudget(budget);

    if (isExpense) {
      return Math.min(100, (Math.abs(occ.amountPaid) / effectiveTarget) * 100);
    } else {
      return Math.min(100, (occ.amountPaid / effectiveTarget) * 100);
    }
  };

  const getBudgetPeriodBoundaries = useCallback((
    period: "month" | "quarter" | "year",
  ): { start: Date; end: Date; label: string } => {
    const today = currentLocalDay;
    const year = today.getFullYear();
    const month = today.getMonth();

    switch (period) {
      case "month": {
        const start = new Date(year, month, 1);
        const end = new Date(year, month + 1, 0);
        const label = today.toLocaleString("en-US", {
          month: "long",
          year: "numeric",
        });
        return { start, end, label };
      }
      case "quarter": {
        const quarterMonth = Math.floor(month / 3) * 3;
        const start = new Date(year, quarterMonth, 1);
        const end = new Date(year, quarterMonth + 3, 0);
        const quarterNum = Math.floor(month / 3) + 1;
        const label = `Q${quarterNum} ${year}`;
        return { start, end, label };
      }
      case "year": {
        const start = new Date(year, 0, 1);
        const end = new Date(year, 11, 31);
        const label = year.toString();
        return { start, end, label };
      }
    }
  }, [currentLocalDay]);

  const calculateBudgetedAmounts = useCallback((
    period: "month" | "quarter" | "year",
    occurrences: BudgetOccurrence[],
  ): {
    totalExpense: number;
    totalIncome: number;
    expensePaid: number;
    incomePaid: number;
  } => {
    const { start, end } = getBudgetPeriodBoundaries(period);

    let totalExpense = 0;
    let totalIncome = 0;
    let expensePaid = 0;
    let incomePaid = 0;

    occurrences.forEach((occ) => {
      const occDate = new Date(occ.dueDate);
      occDate.setHours(0, 0, 0, 0);

      const effectiveAbs = getEffectiveBudgetTarget(occ.budget);
      const isExpense = isExpenseBudget(occ.budget);
      const budgetAmount = isExpense ? -effectiveAbs : effectiveAbs;

      // Planned amounts are based on budget due date and active budgets only.
      if (occ.budget.isActive && occDate >= start && occDate <= end) {
        if (budgetAmount < 0) {
          totalExpense += Math.abs(budgetAmount);
        } else {
          totalIncome += budgetAmount;
        }
      }

      // Paid amounts are based on actual linked transaction dates.
      occ.linkedTransactions.forEach((txn) => {
        const txnDate = new Date(txn.date);
        txnDate.setHours(0, 0, 0, 0);

        if (txnDate >= start && txnDate <= end) {
          const txnAmount = txn.amount + (txn.transactionCost || 0);
          if (budgetAmount < 0) {
            expensePaid += Math.abs(txnAmount);
          } else {
            incomePaid += txnAmount;
          }
        }
      });
    });

    return { totalExpense, totalIncome, expensePaid, incomePaid };
  }, [getBudgetPeriodBoundaries, getEffectiveBudgetTarget]);

  const handleBudgetPeriodPrevious = () => {
    if (budgetSummaryPeriod === "quarter") {
      setBudgetSummaryPeriod("month");
    } else if (budgetSummaryPeriod === "year") {
      setBudgetSummaryPeriod("quarter");
    }
  };

  const handleBudgetPeriodNext = () => {
    if (budgetSummaryPeriod === "month") {
      setBudgetSummaryPeriod("quarter");
    } else if (budgetSummaryPeriod === "quarter") {
      setBudgetSummaryPeriod("year");
    }
  };

  const BudgetSummaryCard = () => {
    const { label, totalExpense, totalIncome, expensePaid, incomePaid } =
      budgetSummary;

    const netBudgeted = totalIncome - totalExpense;
    const netPaid = incomePaid - expensePaid;

    const expensePercentage =
      totalExpense > 0 ? Math.min((expensePaid / totalExpense) * 100, 100) : 0;
    const incomePercentage =
      totalIncome > 0 ? Math.min((incomePaid / totalIncome) * 100, 100) : 0;

    const netColor =
      netBudgeted > 0 ? "positive" : netBudgeted < 0 ? "negative" : "neutral";

    const isAtStart = budgetSummaryPeriod === "month";
    const isAtEnd = budgetSummaryPeriod === "year";

    return (
      <IonCard className="budget-summary-card">
        <IonCardContent>
          {/* Period Selector - Three Option Progression */}
          <div className="period-selector">
            <IonButton
              fill="clear"
              size="small"
              onClick={handleBudgetPeriodPrevious}
              disabled={isAtStart}
            >
              <IonIcon icon={chevronBack} />
            </IonButton>

            <div className="period-label">{label}</div>

            <IonButton
              fill="clear"
              size="small"
              onClick={handleBudgetPeriodNext}
              disabled={isAtEnd}
            >
              <IonIcon icon={chevronForward} />
            </IonButton>
          </div>

          {/* Net Total Display + Labels and Amounts (Combined) */}
          <IonGrid style={{ marginBottom: "1.5rem" }}>
            <IonRow>
              {/* Expense Column */}
              <IonCol size="4">
                <div className="metric">
                  <IonText color="medium" className="metric-label">
                    Expenses
                  </IonText>
                  <IonText className="metric-value expense">
                    {expensePaid.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                  <IonText color="medium" className="metric-subtext">
                    of{" "}
                    {totalExpense.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                </div>
              </IonCol>

              {/* Net Total Column */}
              <IonCol size="4">
                <div className="metric" style={{ textAlign: "center" }}>
                  <IonText color="medium" className="metric-label">
                    Net Total
                  </IonText>
                  <IonText className={`metric-value ${netColor}`}>
                    {Math.abs(netPaid).toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                  <IonText color="medium" className="metric-subtext">
                    of{" "}
                    {Math.abs(netBudgeted).toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                </div>
              </IonCol>

              {/* Income Column */}
              <IonCol size="4">
                <div className="metric" style={{ textAlign: "right" }}>
                  <IonText color="medium" className="metric-label">
                    Income
                  </IonText>
                  <IonText className="metric-value income">
                    {incomePaid.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                  <IonText color="medium" className="metric-subtext">
                    of{" "}
                    {totalIncome.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })}
                  </IonText>
                </div>
              </IonCol>
            </IonRow>
          </IonGrid>

          {/* Bidirectional Progress Bar */}
          <div className="bidirectional-bar">
            {/* Expense Section */}
            <div className="expense-section">
              <div className="expense-bar">
                <div
                  className="expense-bar-fill"
                  style={{
                    width: `${expensePercentage}%`,
                  }}
                />
              </div>
            </div>

            {/* Divider */}
            <div className="divider" />

            {/* Income Section */}
            <div className="income-section">
              <div className="income-bar">
                <div
                  className="income-bar-fill"
                  style={{
                    width: `${incomePercentage}%`,
                  }}
                />
              </div>
            </div>
          </div>

          {/* Progress Labels (Below Bars) */}
          <div className="progress-labels">
            <span className="min-label">{Math.round(expensePercentage)}%</span>
            <span className="max-label">{Math.round(incomePercentage)}%</span>
          </div>
        </IonCardContent>
      </IonCard>
    );
  };

  const visibleBudgetOccurrences = useMemo(
    () => generateBudgetOccurrences(visibleBudgetHorizonDays),
    [generateBudgetOccurrences, visibleBudgetHorizonDays],
  );

  const extendedGoalOccurrences = useMemo(
    () =>
      generateBudgetOccurrences(
        GOAL_CAROUSEL_EXTENDED_HORIZON_DAYS,
        true,
      ),
    [generateBudgetOccurrences],
  );

  const budgetSummary = useMemo(() => {
    const { label } = getBudgetPeriodBoundaries(budgetSummaryPeriod);
    return {
      label,
      ...calculateBudgetedAmounts(
        budgetSummaryPeriod,
        visibleBudgetOccurrences,
      ),
    };
  }, [
    budgetSummaryPeriod,
    calculateBudgetedAmounts,
    getBudgetPeriodBoundaries,
    visibleBudgetOccurrences,
  ]);

  const allGoals = useMemo(() => {
    const visibleGoals = visibleBudgetOccurrences.filter(
      (occ) => occ.budget.isGoal,
    );

    const visibleGoalBudgetIds = new Set(
      visibleGoals.map((goal) => goal.budgetId),
    );

    // Only append one representative occurrence for goal budgets hidden by
    // the normal 30-day horizon; keep currently visible goal entries intact.
    const hiddenGoalsByBudget = new Map<number, BudgetOccurrence>();
    extendedGoalOccurrences.forEach((goalOcc) => {
      if (visibleGoalBudgetIds.has(goalOcc.budgetId)) {
        return;
      }

      const existing = hiddenGoalsByBudget.get(goalOcc.budgetId);
      if (!existing || goalOcc.dueDate.getTime() < existing.dueDate.getTime()) {
        hiddenGoalsByBudget.set(goalOcc.budgetId, goalOcc);
      }
    });

    const goals = [
      ...visibleGoals,
      ...Array.from(hiddenGoalsByBudget.values()),
    ];

    // Sort completed goals first, then incomplete; due date ascending within each group.
    return goals.sort((a, b) => {
      if (a.isCompleted !== b.isCompleted) {
        return a.isCompleted ? -1 : 1;
      }

      const dateCompare = a.dueDate.getTime() - b.dueDate.getTime();
      if (dateCompare !== 0) {
        return dateCompare;
      }

      // For same due date, lower target goals come first.
      const targetCompare =
        getEffectiveBudgetTarget(a.budget) - getEffectiveBudgetTarget(b.budget);
      if (targetCompare !== 0) {
        return targetCompare;
      }

      // If target also matches, show higher paid progress first.
      const paidCompare = Math.abs(b.amountPaid) - Math.abs(a.amountPaid);
      if (paidCompare !== 0) {
        return paidCompare;
      }

      // Keep deterministic order when due dates are equal.
      return (a.budgetId || 0) - (b.budgetId || 0);
    });
  }, [
    extendedGoalOccurrences,
    getEffectiveBudgetTarget,
    visibleBudgetOccurrences,
  ]);

  const activeGoals = useMemo(
    () => allGoals.filter((goal) => !goal.isCompleted).slice(0, 2),
    [allGoals],
  );

  const mostRecentCompletedGoal = useMemo(() => {
    const completedGoals = allGoals
      .filter((goal) => goal.isCompleted)
      .sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime());
    return completedGoals.length > 0 ? completedGoals[0] : null;
  }, [allGoals]);

  const groupedBudgets = useMemo(
    () => groupedOccurrences(visibleBudgetOccurrences),
    [visibleBudgetOccurrences],
  );

  const hasMoreBudgetOccurrences = useMemo(
    () => hasBudgetOccurrencesBeyondHorizon(visibleBudgetHorizonDays),
    [hasBudgetOccurrencesBeyondHorizon, visibleBudgetHorizonDays],
  );

  const getInitialGoalIndex = (): number => {
    const firstIncompleteIndex = allGoals.findIndex(
      (goal) => !goal.isCompleted,
    );

    if (firstIncompleteIndex >= 0) {
      return firstIncompleteIndex;
    }

    // If all goals are completed, default to the most recent completed goal.
    let mostRecentCompletedIndex = -1;
    let mostRecentCompletedDueDate = Number.NEGATIVE_INFINITY;

    allGoals.forEach((goal, index) => {
      if (!goal.isCompleted) {
        return;
      }

      const dueDate = goal.dueDate.getTime();
      if (dueDate > mostRecentCompletedDueDate) {
        mostRecentCompletedDueDate = dueDate;
        mostRecentCompletedIndex = index;
      }
    });

    return mostRecentCompletedIndex >= 0 ? mostRecentCompletedIndex : 0;
  };

  useEffect(() => {
    setCurrentGoalIndex(getInitialGoalIndex());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, allGoals.length]);

  useEffect(() => {
    if (budgetHttpReadonlyExperimentActive) {
      return;
    }

    if (!isDebugModeEnabled()) {
      return;
    }

    const selectedGoal = allGoals[currentGoalIndex];
    console.info("Goal carousel diagnostics", {
      currentGoalIndex,
      totalGoals: allGoals.length,
      selectedGoal: selectedGoal
        ? {
            budgetId: selectedGoal.budgetId,
            description: selectedGoal.budget.description,
            budgetSnapshotId: selectedGoal.budgetSnapshotId,
            dueDate: selectedGoal.dueDate.toISOString(),
            amountPaid: selectedGoal.amountPaid,
            linkedTransactions: selectedGoal.linkedTransactions.length,
            linkedTransactionSnapshotIds: Array.from(
              new Set(
                selectedGoal.linkedTransactions.map(
                  (txn) => txn.budgetSnapshotId,
                ),
              ),
            ),
            isCompleted: selectedGoal.isCompleted,
          }
        : null,
      goals: allGoals.map((goal) => ({
        budgetId: goal.budgetId,
        description: goal.budget.description,
        budgetSnapshotId: goal.budgetSnapshotId,
        dueDate: goal.dueDate.toISOString(),
        amountPaid: goal.amountPaid,
        linkedTransactions: goal.linkedTransactions.length,
        linkedTransactionSnapshotIds: Array.from(
          new Set(goal.linkedTransactions.map((txn) => txn.budgetSnapshotId)),
        ),
        isCompleted: goal.isCompleted,
      })),
    });
  }, [allGoals, budgetHttpReadonlyExperimentActive, currentGoalIndex]);

  const handleGoalPrevious = () => {
    if (allGoals.length <= 1) return;
    setCurrentGoalIndex((prev) =>
      prev === 0 ? allGoals.length - 1 : prev - 1,
    );
  };

  const handleGoalNext = () => {
    if (allGoals.length <= 1) return;
    setCurrentGoalIndex((prev) =>
      prev === allGoals.length - 1 ? 0 : prev + 1,
    );
  };

  const selectedReadInputsTruncated =
    selectedReadLoadMeta?.budgetTruncated === true ||
    selectedReadLoadMeta?.budgetSnapshotTruncated === true ||
    selectedReadLoadMeta?.transactionTruncated === true ||
    selectedReadLoadMeta?.recipientTruncated === true;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonMenuButton />
          </IonButtons>
          <IonTitle>Budget</IonTitle>
          <IonButtons slot="end">
            <IonButton
              onClick={() => history.push("/budget/definitions")}
              title="Budget Definitions"
              aria-label="Budget Definitions"
            >
              <IonIcon icon={bookOutline} />
            </IonButton>
            <IonButton
              onClick={() => history.push("/budget/history")}
              title="Budget History"
            >
              <IonIcon icon={timeOutline} />
            </IonButton>
            {!budgetHttpReadonlyExperimentActive && (
              <>
                <IonButton
                  onClick={async () => {
                    try {
                      const csv = await exportBudgetsToCSV();
                      const filename = `budgets-${
                        new Date().toISOString().split("T")[0]
                      }.csv`;
                      downloadBudgetsCSV(csv, filename);
                      setSuccessMsg("Budgets exported successfully!");
                      setShowSuccessToast(true);
                    } catch (err) {
                      console.error("Export failed:", err);
                      setError("Failed to export budgets");
                    }
                  }}
                  title="Export Budgets to CSV"
                >
                  <IonIcon icon={downloadOutline} />
                </IonButton>
                <IonButton
                  onClick={() => setShowImportModal(true)}
                  title="Import budgets from CSV"
                >
                  <IonIcon icon={cloudUploadOutline} />
                </IonButton>
              </>
            )}
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="ion-padding">
        {location.state?.fromGettingStarted && <IonButton fill="outline" routerLink="/getting-started">Back to Getting Started</IonButton>}
        {/* Delete Confirmation - Multi-Option */}
        <IonAlert
          isOpen={showDeleteConfirm}
          onDidDismiss={() => {
            setShowDeleteConfirm(false);
            setDeleteAnalysis(null);
            setSqliteDeletePlan(null);
          }}
          header="Delete Budget"
          message={
            sqliteDeletePlan
              ? budgetDeleteConfirmationMessage(sqliteDeletePlan)
              : deleteAnalysis
                ? deleteAnalysis.totalSnapshots === 0
                  ? "This budget has no snapshots. Delete it?"
                  : deleteAnalysis.linkedSnapshots.length > 0 &&
                      deleteAnalysis.unlinkedSnapshots.length > 0
                    ? `This budget has ${deleteAnalysis.unlinkedSnapshots.length} snapshot(s) with no transactions and ${deleteAnalysis.linkedSnapshots.length} snapshot(s) with linked transactions. Choose an action below.`
                    : deleteAnalysis.linkedSnapshots.length > 0
                      ? `This budget has ${deleteAnalysis.linkedSnapshots.length} snapshot(s) with linked transactions. Deactivate to keep history.`
                      : `This budget has ${deleteAnalysis.unlinkedSnapshots.length} snapshot(s) with no linked transactions. Delete them?`
                : "Loading..."
          }
          buttons={
            sqliteDeletePlan
              ? [
                  {
                    text: "Cancel",
                    role: "cancel",
                    handler: () => {
                      setShowDeleteConfirm(false);
                      setSqliteDeletePlan(null);
                    },
                  },
                  {
                    text: `Delete Budget + ${sqliteDeletePlan.snapshotCount} Snapshot(s)`,
                    role: "destructive" as const,
                    handler: () => handleConfirmDelete("deleteSqlite"),
                  },
                ]
              : deleteAnalysis
                ? [
                    {
                      text: "Cancel",
                      role: "cancel",
                      handler: () => {
                        setShowDeleteConfirm(false);
                        setDeleteAnalysis(null);
                      },
                    },
                    // Option 1: Delete Budget (only if no snapshots)
                    ...(deleteAnalysis.totalSnapshots === 0
                      ? [
                          {
                            text: "Delete Budget",
                            role: "destructive" as const,
                            handler: () => handleConfirmDelete("delete"),
                          },
                        ]
                      : []),
                    // Option 2: Delete Unlinked Snapshots (only if unlinked exist)
                    ...(deleteAnalysis.unlinkedSnapshots.length > 0
                      ? [
                          {
                            text: `Delete Unlinked Snapshots (${deleteAnalysis.unlinkedSnapshots.length})`,
                            role: "destructive" as const,
                            handler: () =>
                              handleConfirmDelete("deleteUnlinked"),
                          },
                        ]
                      : []),
                    // Option 3: Deactivate Budget (if linked snapshots exist)
                    ...(deleteAnalysis.linkedSnapshots.length > 0
                      ? [
                          {
                            text: "Deactivate Budget",
                            role: "destructive" as const,
                            handler: () => handleConfirmDelete("deactivate"),
                          },
                        ]
                      : []),
                  ]
                : [
                    {
                      text: "Cancel",
                      role: "cancel",
                      handler: () => setShowDeleteConfirm(false),
                    },
                  ]
          }
        />

        {/* Success Toast */}
        <IonToast
          isOpen={showSuccessToast}
          onDidDismiss={() => setShowSuccessToast(false)}
          message={successMsg}
          duration={2000}
          position="top"
          color="success"
        />

        {loading && <IonSpinner name="crescent" />}
        {error && <IonText color="danger">{error}</IonText>}

        {!loading && (
          <>
            {(budgetReadExperimentEnabled ||
              budgetDefinitionWriteExperimentActive) &&
              !(rehearsal.authoritativeMode && rehearsal.ready) && (
                <IonCard
                  color={
                    budgetHttpReadonlyExperimentActive ? "warning" : undefined
                  }
                >
                  <IonCardContent>
                    <IonText>
                      <h3>
                        {budgetDefinitionWriteExperimentActive
                          ? budgetDeleteWriteExperimentActive
                            ? "Budget lifecycle SQLite write experiments are active"
                            : "Budget Definitions SQLite write experiment is active"
                          : "Budget read experiment is active"}
                      </h3>
                      <p>
                        Backend: {repositoryBackend}.{" "}
                        {budgetDefinitionWriteExperimentActive
                          ? budgetDeleteWriteExperimentActive
                            ? rehearsal.authoritativeMode
                              ? "SQLite authoritative mode is active. Budget create/update remains available, and an eligible unused Budget plus all of its unlinked snapshots may be deleted only after a reviewed dry-run. Transaction dependencies block deletion; no unlinking or repair runs."
                              : "Writes go to disposable local SQLite only. Dexie remains authoritative. Budget create/update remains available, and eligible unused Budget deletion is dry-run-first. Transaction dependencies block deletion; no unlinking or repair runs."
                            : rehearsal.authoritativeMode
                              ? "SQLite authoritative mode is active. Supported Budget definition create/update writes use the verified local SQLite database. Delete and automatic snapshot lifecycle actions remain unavailable."
                              : "Writes go to disposable local SQLite only. Dexie remains authoritative. Create/update definitions only; existing snapshots, Budget History, and transaction links remain unchanged. Delete and snapshot lifecycle actions are unavailable."
                          : budgetHttpReadonlyExperimentActive
                            ? "Budget inputs are loaded through selected-read http-readonly; budget edits and snapshot lifecycle actions are disabled. Switch back to Dexie for normal Budget behavior."
                            : "The experiment flag is on, but the selected backend is Dexie, so Budget uses the existing Dexie read and lifecycle path."}
                      </p>
                      {budgetDefinitionWriteExperimentActive && (
                        <p>
                          Recurrence edits affect only the definition and may
                          influence future snapshot generation when a separate
                          lifecycle process later runs. Re-import SQLite before
                          clean parity checks.
                        </p>
                      )}
                    </IonText>
                  </IonCardContent>
                </IonCard>
              )}

            {budgetHttpReadonlyExperimentActive &&
              !(rehearsal.authoritativeMode && rehearsal.ready) &&
              selectedReadLoadMeta && (
                <IonCard
                  color={selectedReadInputsTruncated ? "danger" : "light"}
                >
                  <IonCardContent>
                    <IonText>
                      <p>
                        Selected-read inputs: budgets{" "}
                        {selectedReadLoadMeta.budgetLoadedCount}/
                        {selectedReadLoadMeta.budgetReportedCount ?? "-"},
                        snapshots{" "}
                        {selectedReadLoadMeta.budgetSnapshotLoadedCount}/
                        {selectedReadLoadMeta.budgetSnapshotReportedCount ??
                          "-"}
                        , transactions{" "}
                        {selectedReadLoadMeta.transactionLoadedCount}/
                        {selectedReadLoadMeta.transactionReportedCount ?? "-"},
                        recipients {selectedReadLoadMeta.recipientLoadedCount}/
                        {selectedReadLoadMeta.recipientReportedCount ?? "-"}.
                        {selectedReadInputsTruncated
                          ? " Inputs are capped, so Budget results should not be treated as full-confidence."
                          : " Inputs are not truncated."}
                      </p>
                    </IonText>
                  </IonCardContent>
                </IonCard>
              )}

            {/* Active Goals Section - Scrollable */}
            {allGoals.length > 0 && (
              <div style={{ marginBottom: "24px" }}>
                {(() => {
                  if (allGoals.length === 0) return null;

                  const currentGoal = allGoals[currentGoalIndex];

                  return (
                    <IonCard style={{ margin: "0" }}>
                      <IonCardContent>
                        {/* Goal Navigation Header */}
                        <div
                          className="period-selector"
                          style={{ marginBottom: "1rem" }}
                        >
                          <IonButton
                            fill="clear"
                            size="small"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleGoalPrevious();
                            }}
                            disabled={allGoals.length <= 1}
                          >
                            <IonIcon icon={chevronBack} />
                          </IonButton>

                          <div
                            className="period-label"
                            onClick={() => {
                              handleOpenBudgetOccurrenceForPayment(currentGoal);
                            }}
                            style={{
                              cursor: "pointer",
                              wordWrap: "break-word",
                              overflowWrap: "break-word",
                              whiteSpace: "normal",
                              lineHeight: "1.4",
                            }}
                          >
                            {currentGoal.budget.description}
                          </div>

                          <IonButton
                            fill="clear"
                            size="small"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleGoalNext();
                            }}
                            disabled={allGoals.length <= 1}
                          >
                            <IonIcon icon={chevronForward} />
                          </IonButton>
                        </div>

                        {/* Goal Details */}
                        <IonGrid>
                          <IonRow>
                            <IonCol size="4">
                              <p
                                style={{
                                  color: "var(--ion-color-medium)",
                                  fontSize: "0.85rem",
                                  fontWeight: "500",
                                  margin: "0",
                                }}
                              >
                                {getRecipientName(
                                  currentGoal.budget.recipientId,
                                )}
                              </p>
                              <p
                                style={{
                                  color: "var(--ion-color-medium)",
                                  fontSize: "0.85rem",
                                  fontWeight: "500",
                                  margin: "0",
                                }}
                              >
                                {getBucketName(currentGoal.budget.categoryId)} •{" "}
                                {getCategoryName(currentGoal.budget.categoryId)}
                              </p>
                            </IonCol>
                            {/* Goal Counter */}
                            <IonCol size="4" style={{ textAlign: "center" }}>
                              <p
                                style={{
                                  fontSize: "0.75rem",
                                  color: "#999",
                                }}
                              >
                                Goal {currentGoalIndex + 1} of {allGoals.length}
                              </p>
                              <p
                                style={{
                                  fontSize: "0.75rem",
                                  color: "#999",
                                }}
                              >
                                {currentGoal.dueDate.toLocaleDateString(
                                  "en-US",
                                  {
                                    day: "2-digit",
                                    month: "short",
                                    year: "numeric",
                                  },
                                )}
                              </p>
                            </IonCol>
                            <IonCol size="4" style={{ textAlign: "right" }}>
                              <div
                                style={{
                                  fontSize: "1.2rem",
                                  fontWeight: "bold",
                                  color: isExpenseBudget(currentGoal.budget)
                                    ? "#eb445c"
                                    : "#009688",
                                }}
                              >
                                {Math.abs(
                                  currentGoal.amountPaid,
                                ).toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                              </div>
                              <div
                                style={{ fontSize: "0.85rem", color: "#999" }}
                              >
                                of{" "}
                                {getEffectiveBudgetTarget(
                                  currentGoal.budget,
                                ).toLocaleString(undefined, {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}
                                {currentGoal.budget.goalPercentage ? (
                                  <span
                                    style={{
                                      marginLeft: "4px",
                                      fontSize: "0.75rem",
                                      color: "#aaa",
                                    }}
                                  >
                                    ({currentGoal.budget.goalPercentage}% of
                                    income)
                                  </span>
                                ) : null}
                              </div>
                            </IonCol>
                          </IonRow>

                          {/* Enhanced Progress Bar - Reports Style */}
                          <IonRow style={{ marginTop: "12px" }}>
                            <IonCol>
                              <div className="progress-bar">
                                <div className="progress-bar-wrapper">
                                  <div
                                    className="progress-bar-fill"
                                    style={{
                                      backgroundColor:
                                        getProgressPercentage(currentGoal) ===
                                        100
                                          ? "#2dd36f"
                                          : "rgb(68, 124, 224)",
                                      width: `${getProgressPercentage(
                                        currentGoal,
                                      )}%`,
                                    }}
                                  />
                                </div>
                                <div className="progress-percentage">
                                  {Math.round(
                                    getProgressPercentage(currentGoal),
                                  )}
                                  %
                                </div>
                              </div>
                            </IonCol>
                          </IonRow>

                          <IonRow style={{ marginTop: "12px", gap: "8px" }}>
                            {/* Status Badge */}
                            {currentGoal.isCompleted && (
                              <IonCol>
                                <div
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "4px",
                                    color: "#2dd36f",
                                    fontSize: "0.9rem",
                                    fontWeight: "600",
                                  }}
                                >
                                  <IonIcon icon={checkmarkCircle} />
                                  Completed
                                </div>
                              </IonCol>
                            )}
                            {(!budgetHttpReadonlyExperimentActive ||
                              budgetDefinitionWriteExperimentActive) && (
                              <IonCol
                                style={{ paddingRight: 0, textAlign: "right" }}
                              >
                                {(!budgetHttpReadonlyExperimentActive ||
                                  budgetOccurrenceWritesActive) && (
                                  <IonButton
                                    fill="clear"
                                    size="small"
                                    style={{ marginRight: "0" }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleOpenLinkModal(currentGoal);
                                    }}
                                    title="Link transactions to occurrence"
                                  >
                                    <IonIcon icon={linkOutline} slot="end" />
                                  </IonButton>
                                )}
                                <IonButton
                                  fill="clear"
                                  size="small"
                                  style={{ marginRight: "0" }}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    history.push(
                                      `/budget/edit/${currentGoal.budget.id}`,
                                    );
                                  }}
                                  title="Edit Budget definition"
                                >
                                  <IonIcon icon={createOutline} slot="end" />
                                </IonButton>
                                {(!budgetHttpReadonlyExperimentActive ||
                                  budgetDeleteWriteExperimentActive) && (
                                  <IonButton
                                    fill="clear"
                                    size="small"
                                    color={
                                      definitionCanDelete(
                                        currentGoal.budget.id!,
                                      )
                                        ? "danger"
                                        : "medium"
                                    }
                                    style={{ marginRight: "0" }}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteClick(currentGoal.budget.id!);
                                    }}
                                    title={
                                      definitionCanDelete(
                                        currentGoal.budget.id!,
                                      )
                                        ? "Delete Budget definition"
                                        : "Deactivate Budget definition"
                                    }
                                    aria-label={
                                      definitionCanDelete(
                                        currentGoal.budget.id!,
                                      )
                                        ? "Delete Budget definition"
                                        : "Deactivate Budget definition"
                                    }
                                    disabled={budgetDeleteBusy}
                                  >
                                    <IonIcon icon={trashOutline} slot="end" />
                                  </IonButton>
                                )}
                              </IonCol>
                            )}
                          </IonRow>
                        </IonGrid>
                      </IonCardContent>
                    </IonCard>
                  );
                })()}
              </div>
            )}

            {/* Budget Summary Card */}
            {activeGoals.length > 0 || mostRecentCompletedGoal ? (
              <BudgetSummaryCard />
            ) : null}

            {/* Budget Items by Time Group */}
            {groupedBudgets.length === 0 ? (
              <IonText>
                <p>No active budgets. Click the + button to add one.</p>
              </IonText>
            ) : (
              <>
                {groupedBudgets.map(([timeGroup, occurrences]) => (
                  <div key={timeGroup} style={{ marginBottom: "24px" }}>
                    <h3
                      className={`time-group-header ${
                        timeGroup === "Overdue" ? "overdue" : ""
                      }`}
                    >
                      {timeGroup}
                    </h3>

                    <IonList style={{ borderRadius: "4px" }}>
                      {occurrences.map((occ) => (
                        <IonItem
                          key={`${occ.budgetSnapshotId ?? "legacy"}-${occ.budgetId}-${occ.dueDate.getTime()}`}
                          onClick={() => {
                            handleOpenBudgetOccurrenceForPayment(occ);
                          }}
                          style={{
                            cursor: "pointer",
                          }}
                        >
                          <IonGrid style={{ width: "100%" }}>
                            <IonRow>
                              <IonCol size="1" className="date-column">
                                <h2>
                                  <div className="date-column-weekday">
                                    {occ.dueDate
                                      .toLocaleDateString("en-US", {
                                        weekday: "short",
                                      })
                                      .toUpperCase()}
                                  </div>
                                  <div className="date-column-day">
                                    {occ.dueDate.toLocaleDateString("en-US", {
                                      day: "2-digit",
                                    })}
                                  </div>
                                  <div className="date-column-month">
                                    {occ.dueDate
                                      .toLocaleDateString("en-US", {
                                        month: "short",
                                      })
                                      .toUpperCase()}
                                  </div>
                                </h2>
                              </IonCol>

                              <IonCol size="7">
                                <IonRow>
                                  <h3 className="item-description">
                                    {occ.budget.description}
                                    {!occ.budget.isFlexible && (
                                      <IonIcon
                                        icon={bag}
                                        style={{
                                          marginLeft: "8px",
                                          fontSize: "1rem",
                                          color: "var(--ion-color-warning)",
                                          verticalAlign: "middle",
                                        }}
                                        title="Strict Budget"
                                      />
                                    )}
                                  </h3>
                                </IonRow>
                                <IonRow>
                                  <IonCol size="1.5">
                                    <IonAvatar
                                      style={{
                                        width: "40px",
                                        height: "40px",
                                      }}
                                      title={getAccountName(
                                        occ.budget.accountId,
                                      )}
                                    >
                                      {getAccountImage(occ.budget.accountId) ? (
                                        <IonImg
                                          src={getAccountImage(
                                            occ.budget.accountId,
                                          )}
                                          alt={getAccountName(
                                            occ.budget.accountId,
                                          )}
                                        />
                                      ) : (
                                        <div
                                          style={{
                                            width: "100%",
                                            height: "100%",
                                            backgroundColor: "#ccc",
                                            display: "flex",
                                            alignItems: "center",
                                            justifyContent: "center",
                                            fontSize: "0.8rem",
                                          }}
                                        >
                                          {getAccountName(
                                            occ.budget.accountId,
                                          ).charAt(0)}
                                        </div>
                                      )}
                                    </IonAvatar>
                                  </IonCol>
                                  <IonCol>
                                    <div className="item-metadata">
                                      <IonIcon
                                        icon={
                                          isExpenseBudget(occ.budget)
                                            ? arrowUpCircle
                                            : arrowDownCircle
                                        }
                                        className={`item-metadata-icon ${
                                          isExpenseBudget(occ.budget)
                                            ? "expense"
                                            : "income"
                                        }`}
                                      />
                                      {getRecipientName(occ.budget.recipientId)}
                                    </div>
                                    <div style={{ marginTop: "4px" }}>
                                      {getBucketName(occ.budget.categoryId) && (
                                        <IonChip
                                          color="secondary"
                                          style={{
                                            fontSize: "0.75rem",
                                            height: "20px",
                                          }}
                                        >
                                          <IonLabel>
                                            {getBucketName(
                                              occ.budget.categoryId,
                                            )}
                                          </IonLabel>
                                        </IonChip>
                                      )}
                                      <IonChip
                                        color="primary"
                                        style={{
                                          fontSize: "0.75rem",
                                          height: "20px",
                                        }}
                                      >
                                        <IonLabel>
                                          {getCategoryName(
                                            occ.budget.categoryId,
                                          )}
                                        </IonLabel>
                                      </IonChip>
                                    </div>
                                  </IonCol>
                                </IonRow>
                              </IonCol>

                              <IonCol size="4" style={{ textAlign: "right" }}>
                                <div
                                  style={{
                                    fontSize: "1.2rem",
                                    fontWeight: "bold",
                                    color: isExpenseBudget(occ.budget)
                                      ? "#eb445c"
                                      : "#009688",
                                  }}
                                >
                                  {Math.abs(occ.amountPaid).toLocaleString(
                                    undefined,
                                    {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    },
                                  )}
                                </div>
                                <div
                                  style={{ fontSize: "0.85rem", color: "#999" }}
                                >
                                  of{" "}
                                  {getEffectiveBudgetTarget(
                                    occ.budget,
                                  ).toLocaleString(undefined, {
                                    minimumFractionDigits: 2,
                                    maximumFractionDigits: 2,
                                  })}
                                  {occ.budget.goalPercentage ? (
                                    <span
                                      style={{
                                        marginLeft: "4px",
                                        fontSize: "0.75rem",
                                        color: "#aaa",
                                      }}
                                    >
                                      ({occ.budget.goalPercentage}% of income)
                                    </span>
                                  ) : null}
                                </div>
                                <IonProgressBar
                                  value={getProgressPercentage(occ) / 100}
                                  color={
                                    occ.isCompleted ? "success" : "primary"
                                  }
                                  style={{ marginTop: "4px" }}
                                />

                                {(!budgetHttpReadonlyExperimentActive ||
                                  budgetDefinitionWriteExperimentActive) && (
                                  <IonRow className="item-actions">
                                    <IonCol className="item-actions-container">
                                      {(!budgetHttpReadonlyExperimentActive ||
                                        budgetOccurrenceWritesActive) && (
                                        <IonButton
                                          fill="clear"
                                          size="small"
                                          style={{ marginRight: "0" }}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleOpenLinkModal(occ);
                                          }}
                                          title="Link transactions to occurrence"
                                        >
                                          <IonIcon
                                            icon={linkOutline}
                                            slot="end"
                                          />
                                        </IonButton>
                                      )}
                                      <IonButton
                                        fill="clear"
                                        size="small"
                                        style={{ marginRight: "0" }}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          history.push(
                                            `/budget/edit/${occ.budget.id}`,
                                          );
                                        }}
                                        title="Edit Budget definition"
                                        aria-label="Edit Budget definition"
                                      >
                                        <IonIcon
                                          icon={createOutline}
                                          slot="end"
                                        />
                                      </IonButton>
                                      {(!budgetHttpReadonlyExperimentActive ||
                                        budgetDeleteWriteExperimentActive) && (
                                        <IonButton
                                          fill="clear"
                                          size="small"
                                          style={{ marginRight: "0" }}
                                          color={
                                            definitionCanDelete(occ.budget.id!)
                                              ? "danger"
                                              : "medium"
                                          }
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDeleteClick(occ.budget.id!);
                                          }}
                                          title={
                                            definitionCanDelete(occ.budget.id!)
                                              ? "Delete Budget definition"
                                              : "Deactivate Budget definition"
                                          }
                                          aria-label={
                                            definitionCanDelete(occ.budget.id!)
                                              ? "Delete Budget definition"
                                              : "Deactivate Budget definition"
                                          }
                                          disabled={budgetDeleteBusy}
                                        >
                                          <IonIcon
                                            icon={trashOutline}
                                            slot="end"
                                          />
                                        </IonButton>
                                      )}
                                    </IonCol>
                                  </IonRow>
                                )}
                              </IonCol>
                            </IonRow>
                          </IonGrid>
                        </IonItem>
                      ))}
                    </IonList>
                  </div>
                ))}

                <div style={{ padding: "16px 0 32px" }}>
                  {hasMoreBudgetOccurrences ? (
                    <IonButton
                      expand="block"
                      fill="outline"
                      onClick={loadMoreBudgetOccurrences}
                      disabled={isLoadingMoreBudgetOccurrences}
                    >
                      {isLoadingMoreBudgetOccurrences ? (
                        <IonSpinner slot="start" name="crescent" />
                      ) : (
                        <IonIcon slot="start" icon={arrowDownCircle} />
                      )}
                      Load 30 More Days
                    </IonButton>
                  ) : (
                    <IonText color="medium">
                      <p style={{ textAlign: "center", fontSize: "0.85rem" }}>
                        No more budget items to load
                      </p>
                    </IonText>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </IonContent>

      {(!budgetHttpReadonlyExperimentActive ||
        budgetDefinitionWriteExperimentActive) && (
        <IonFab vertical="bottom" horizontal="end" slot="fixed">
          <IonFabButton
            onClick={() => history.push("/budget/add")}
            title="Add Budget"
          >
            <IonIcon icon={addOutline} />
          </IonFabButton>
        </IonFab>
      )}

      {/* Complete Budget Modal */}
      {selectedBudgetForCompletion && (
        <CompleteBudgetModal
          isOpen={showCompleteModal}
          onClose={() => {
            setShowCompleteModal(false);
            setSelectedBudgetForCompletion(null);
          }}
          budgetOccurrence={selectedBudgetForCompletion}
          onComplete={() => {
            loadData();
            setShowCompleteModal(false);
            setSelectedBudgetForCompletion(null);
          }}
          lookupData={
            budgetHttpReadonlyExperimentActive
              ? { categories, buckets, accounts, transactions }
              : undefined
          }
          onCompleteInSqlite={
            budgetHttpReadonlyExperimentActive
              ? (input) =>
                  handleCompleteOccurrenceInSqlite(
                    selectedBudgetForCompletion,
                    input,
                  )
              : undefined
          }
          onUnlinkInSqlite={
            budgetHttpReadonlyExperimentActive
              ? handleUnlinkPaymentInSqlite
              : undefined
          }
        />
      )}

      {/* Link Past Transactions Modal */}
      {(!budgetHttpReadonlyExperimentActive ||
        budgetOccurrenceWritesActive) && (
        <LinkPastTransactionsModal
          isOpen={showLinkModal}
          onClose={() => {
            setShowLinkModal(false);
            setBudgetIdForLinking(undefined);
            setBudgetSnapshotIdForLinking(undefined);
            setBudgetOccurrenceDateForLinking(undefined);
            setMatchingTransactionsForLink([]);
          }}
          matchingTransactions={matchingTransactionsForLink}
          onLinkTransactions={handleLinkTransactions}
          categories={categories}
          recipients={recipients}
          occurrenceDate={budgetOccurrenceDateForLinking || new Date()}
        />
      )}

      {/* Import Modal */}
      {!budgetHttpReadonlyExperimentActive && (
        <ImportModal
          isOpen={showImportModal}
          onDidDismiss={() => setShowImportModal(false)}
          onImportComplete={() => {
            setShowImportModal(false);
            // Reload budgets
            window.location.reload();
          }}
        />
      )}
    </IonPage>
  );
};

export default BudgetPage;
