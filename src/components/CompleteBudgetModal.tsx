import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonGrid,
  IonRow,
  IonCol,
  IonText,
  IonInput,
  IonItem,
  IonIcon,
  IonToast,
  IonList,
  IonCard,
  IonCardContent,
} from "@ionic/react";
import { close, trash } from "ionicons/icons";
import {
  db,
  Budget,
  Category,
  Bucket,
  Account,
  Transaction,
  ensureBudgetSnapshotForOccurrence,
} from "../db";
import {
  shouldInitializeOccurrencePaymentForm,
  unpaidOccurrenceTargetAmount,
} from "../utils/budgetPaymentPrefill";
import { budgetOccurrenceErrorMessage } from "../utils/budgetOccurrenceMessages";

interface BudgetOccurrence {
  budgetId: number;
  budget: Budget;
  dueDate: Date;
  amountPaid: number;
  isCompleted: boolean;
  timeGroup: string;
  linkedTransactions: Transaction[];
}

interface CompleteBudgetModalProps {
  isOpen: boolean;
  onClose: () => void;
  budgetOccurrence: BudgetOccurrence;
  onComplete: () => void;
  lookupData?: {
    categories: Category[];
    buckets: Bucket[];
    accounts: Account[];
    transactions: Transaction[];
  };
  onCompleteInSqlite?: (input: {
    date: Date;
    amount: number;
    transactionCost?: number;
    transactionReference?: string;
  }) => Promise<void>;
  onUnlinkInSqlite?: (transaction: Transaction) => Promise<boolean>;
}

export const CompleteBudgetModal: React.FC<CompleteBudgetModalProps> = ({
  isOpen,
  onClose,
  budgetOccurrence,
  onComplete,
  lookupData,
  onCompleteInSqlite,
  onUnlinkInSqlite,
}) => {
  const [transactionReference, setTransactionReference] = useState("");
  const [transactionTime, setTransactionTime] = useState("");
  const [transactionAmount, setTransactionAmount] = useState("");
  const [transactionCost, setTransactionCost] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [showSuccessToast, setShowSuccessToast] = useState(false);
  const initializedOccurrenceRef = useRef<string | null>(null);
  const userEditedOccurrenceRef = useRef<string | null>(null);
  const [lookupDataOccurrenceKey, setLookupDataOccurrenceKey] = useState<
    string | null
  >(null);

  const [categories, setCategories] = useState<Category[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  const occurrenceKey = `${budgetOccurrence.budgetId}:${budgetOccurrence.dueDate.getTime()}`;

  const loadLookupData = useCallback(async (): Promise<boolean> => {
    try {
      if (lookupData) {
        setCategories(lookupData.categories);
        setBuckets(lookupData.buckets);
        setAccounts(lookupData.accounts);
        setTransactions(lookupData.transactions);
        return true;
      }
      const [cats, bkts, accts, txns] = await Promise.all([
        db.categories.toArray(),
        db.buckets.toArray(),
        db.accounts.toArray(),
        db.transactions.toArray(),
      ]);

      setCategories(cats);
      setBuckets(bkts);
      setAccounts(accts);
      setTransactions(txns);
      return true;
    } catch (err) {
      console.error("Failed to load lookup data:", err);
      return false;
    }
  }, [lookupData]);

  // Resolve the target inputs before initializing form state for this occurrence.
  useEffect(() => {
    if (!isOpen) {
      setLookupDataOccurrenceKey(null);
      return;
    }

    let cancelled = false;
    setLookupDataOccurrenceKey(null);
    void loadLookupData().then((loaded) => {
      if (!cancelled && loaded) {
        setLookupDataOccurrenceKey(occurrenceKey);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [isOpen, loadLookupData, occurrenceKey]);

  const isExpenseBudget = useCallback((): boolean => {
    return (
      budgetOccurrence.budget.goalDirection === "expense" ||
      (budgetOccurrence.budget.goalDirection === undefined &&
        budgetOccurrence.budget.amount < 0)
    );
  }, [budgetOccurrence.budget.goalDirection, budgetOccurrence.budget.amount]);

  const yearToDateIncome = useMemo(() => {
    const incomeBucket = buckets.find((b) => b.excludeFromReports);
    if (!incomeBucket?.id) return 0;

    const incomeCategoryIds = new Set(
      categories
        .filter((c) => c.bucketId === incomeBucket.id && c.id !== undefined)
        .map((c) => c.id as number),
    );

    const jan1 = new Date(new Date().getFullYear(), 0, 1);
    jan1.setHours(0, 0, 0, 0);

    const today = new Date();
    today.setHours(23, 59, 59, 999);

    return transactions
      .filter((txn) => {
        const txnDate = new Date(txn.date);
        return (
          incomeCategoryIds.has(txn.categoryId) &&
          txnDate >= jan1 &&
          txnDate <= today
        );
      })
      .reduce((sum, txn) => sum + txn.amount + (txn.transactionCost || 0), 0);
  }, [transactions, categories, buckets]);

  const getEffectiveBudgetTarget = useCallback((): number => {
    const budget = budgetOccurrence.budget;

    if (budget.goalPercentage && budget.goalPercentage > 0) {
      const percentageAmount = (budget.goalPercentage / 100) * yearToDateIncome;
      const floor = Math.abs(
        (budget.amount || 0) + (budget.transactionCost || 0),
      );
      return Math.max(percentageAmount, floor);
    }

    return Math.abs(budget.amount + (budget.transactionCost || 0));
  }, [budgetOccurrence.budget, yearToDateIncome]);

  const effectiveTarget = useMemo(
    () => getEffectiveBudgetTarget(),
    [getEffectiveBudgetTarget],
  );

  const getRemainingAmount = useCallback((): number => {
    const amountPaid = budgetOccurrence.amountPaid;

    // Work with absolute values for comparison
    const totalAbsAmount = Math.abs(effectiveTarget);
    const paidAbsAmount = Math.abs(amountPaid);

    // Calculate remaining as positive value
    const remainingAbs = totalAbsAmount - paidAbsAmount;

    // Return the remaining amount (positive means still need to pay)
    return remainingAbs;
  }, [effectiveTarget, budgetOccurrence.amountPaid]);

  const getRemainingTargetAmount = useCallback((): number => {
    return unpaidOccurrenceTargetAmount(
      effectiveTarget,
      budgetOccurrence.amountPaid,
    );
  }, [effectiveTarget, budgetOccurrence.amountPaid]);

  const getDefaultTransactionCostAbs = useCallback((): number => {
    return Math.abs(budgetOccurrence.budget.transactionCost || 0);
  }, [budgetOccurrence.budget.transactionCost]);

  const toCurrencyInputValue = useCallback((value: number): string => {
    return value.toFixed(2);
  }, []);

  // Reset form when modal opens
  useEffect(() => {
    if (!isOpen) {
      initializedOccurrenceRef.current = null;
      userEditedOccurrenceRef.current = null;
      return;
    }

    // Lookup data arrives asynchronously. Wait for this occurrence's target,
    // then initialize only once so lookup renders cannot overwrite user edits.
    if (
      !shouldInitializeOccurrencePaymentForm({
        occurrenceKey,
        lookupDataOccurrenceKey,
        initializedOccurrenceKey: initializedOccurrenceRef.current,
        userEditedOccurrenceKey: userEditedOccurrenceRef.current,
      })
    ) {
      return;
    }
    initializedOccurrenceRef.current = occurrenceKey;

    setTransactionReference("");
    setTransactionTime("");
    const remainingBudget = Math.abs(getRemainingTargetAmount());
    const defaultCost = getDefaultTransactionCostAbs();

    if (remainingBudget > 0 && defaultCost > 0 && remainingBudget > defaultCost) {
      setTransactionAmount(toCurrencyInputValue(remainingBudget - defaultCost));
      setTransactionCost(toCurrencyInputValue(defaultCost));
    } else if (remainingBudget > 0) {
      setTransactionAmount(toCurrencyInputValue(remainingBudget));
      setTransactionCost("");
    } else {
      setTransactionAmount("");
      setTransactionCost(defaultCost > 0 ? toCurrencyInputValue(defaultCost) : "");
    }
    setErrorMsg("");
    setSuccessMsg("");
  }, [
    isOpen,
    occurrenceKey,
    lookupDataOccurrenceKey,
    getRemainingTargetAmount,
    getDefaultTransactionCostAbs,
    toCurrencyInputValue,
  ]);

  const markOccurrenceFormEdited = useCallback(() => {
    userEditedOccurrenceRef.current = occurrenceKey;
  }, [occurrenceKey]);

  const getBucketName = (categoryId: number) => {
    const cat = categories.find((c) => c.id === categoryId);
    return buckets.find((b) => b.id === cat?.bucketId)?.name || "";
  };

  const getAccountName = (accountId: number | undefined) => {
    if (!accountId) return "—";
    return accounts.find((a) => a.id === accountId)?.name || "—";
  };

  const handleAddTransaction = async () => {
    setErrorMsg("");

    // Validate inputs
    if (!transactionTime) {
      setErrorMsg("Transaction time is required");
      return;
    }

    if (!transactionAmount || transactionAmount.trim() === "") {
      setErrorMsg("Transaction amount is required");
      return;
    }

    const amount = parseFloat(transactionAmount);
    if (isNaN(amount) || amount <= 0) {
      setErrorMsg("Transaction amount must be a positive number");
      return;
    }

    // Validate transaction cost if provided
    let cost: number | undefined = undefined;
    if (transactionCost && transactionCost.trim() !== "") {
      cost = parseFloat(transactionCost);
      if (isNaN(cost) || cost < 0) {
        setErrorMsg("Transaction cost must be a positive number or empty");
        return;
      }
      if (cost === 0) {
        cost = undefined; // Don't store zero costs
      }
    }

    try {
      setLoading(true);

      // Parse transaction time
      const transactionDate = new Date(transactionTime);
      if (isNaN(transactionDate.getTime())) {
        setErrorMsg("Invalid transaction time");
        return;
      }

      // Calculate signed amount based on budget type
      const signedAmount = isExpenseBudget()
        ? -Math.abs(amount)
        : Math.abs(amount);

      // Calculate signed transaction cost if it exists
      let signedCost: number | undefined = undefined;
      if (cost !== undefined) {
        signedCost = isExpenseBudget() ? -Math.abs(cost) : Math.abs(cost);
      }

      if (onCompleteInSqlite) {
        await onCompleteInSqlite({
          date: transactionDate,
          amount: signedAmount,
          transactionCost: signedCost,
          transactionReference: transactionReference.trim() || undefined,
        });
      } else {
        const snapshot = await ensureBudgetSnapshotForOccurrence(
          budgetOccurrence.budget,
          budgetOccurrence.dueDate,
        );
        // Create transaction with accountId from budget
        const newTransaction: Omit<Transaction, "id"> = {
        categoryId: budgetOccurrence.budget.categoryId,
        accountId: budgetOccurrence.budget.accountId,
        recipientId: budgetOccurrence.budget.recipientId || 0,
        date: transactionDate,
        amount: signedAmount,
        transactionCost: signedCost,
        transactionReference: transactionReference.trim() || undefined,
        description: budgetOccurrence.budget.description,
        budgetId: budgetOccurrence.budgetId,
        occurrenceDate: budgetOccurrence.dueDate,
        budgetSnapshotId: snapshot.id,
        };

        await db.transactions.add(newTransaction);
      }

      setSuccessMsg("Transaction added successfully!");
      setShowSuccessToast(true);

      // Reset form
      setTransactionReference("");
      setTransactionTime("");
      setTransactionAmount("");
      setTransactionCost("");

      // Notify parent to reload
      setTimeout(() => {
        onComplete();
      }, 500);
    } catch (error) {
      console.error("Error adding transaction:", error);
      setErrorMsg("Failed to add transaction. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteLinkedTransaction = async (txnId: number) => {
    try {
      const transaction = budgetOccurrence.linkedTransactions.find(
        (candidate) => candidate.id === txnId,
      );
      if (!transaction) return;
      if (onUnlinkInSqlite) {
        if (!(await onUnlinkInSqlite(transaction))) return;
      } else {
        await db.transactions.update(txnId, {
          budgetId: undefined,
          occurrenceDate: undefined,
          budgetSnapshotId: undefined,
        });
      }
      setSuccessMsg("Budget link removed successfully.");
      setShowSuccessToast(true);
      onComplete();
    } catch (error) {
      console.error("Error unlinking transaction:", error);
      setErrorMsg(budgetOccurrenceErrorMessage(error, "Failed to unlink transaction"));
    }
  };

  const remaining = getRemainingAmount();

  return (
    <IonModal isOpen={isOpen} onDidDismiss={onClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Add Payment</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={onClose}>
              <IonIcon icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="ion-padding">
        <IonGrid>
          {/* Budget Details Card */}
          <IonRow>
            <IonCol>
              <IonCard>
                <IonCardContent>
                  <h2 style={{ margin: "0 0 12px 0" }}>
                    {budgetOccurrence.budget.description}
                  </h2>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      marginBottom: "12px",
                      fontSize: "0.9rem",
                      color: "#666",
                    }}
                  >
                    <span>
                      {getBucketName(budgetOccurrence.budget.categoryId)} •{" "}
                      {getAccountName(budgetOccurrence.budget.accountId)}
                    </span>
                    <span>{budgetOccurrence.dueDate.toLocaleDateString()}</span>
                  </div>

                  {/* Progress section */}
                  <div
                    style={{
                      backgroundColor: "#f5f5f5",
                      padding: "12px",
                      borderRadius: "4px",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "8px",
                      }}
                    >
                      <span style={{ fontSize: "0.9rem", fontWeight: "bold" }}>
                        Progress
                      </span>
                      <span
                        style={{
                          fontSize: "1.1rem",
                          fontWeight: "bold",
                          color: isExpenseBudget() ? "#D44619" : "#009688",
                        }}
                      >
                        {Math.abs(budgetOccurrence.amountPaid).toLocaleString(
                          undefined,
                          {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          },
                        )}{" "}
                        /{" "}
                        {Math.abs(effectiveTarget).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>

                    {/* Remaining / Completed / Overpaid */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "0.85rem",
                      }}
                    >
                      <span
                        style={{
                          color:
                            remaining > 0
                              ? "#FF9800" // Orange for remaining
                              : remaining === 0
                                ? "#4CAF50" // Green for completed
                                : "#9C27B0", // Purple for overpaid
                        }}
                      >
                        {remaining > 0
                          ? "Remaining"
                          : remaining === 0
                            ? "Completed"
                            : "Overpaid"}
                      </span>
                      <span
                        style={{
                          fontWeight: "bold",
                          color:
                            remaining > 0
                              ? "#FF9800" // Orange for remaining
                              : remaining === 0
                                ? "#4CAF50" // Green for completed
                                : "#9C27B0", // Purple for overpaid
                        }}
                      >
                        {Math.abs(remaining).toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </span>
                    </div>
                  </div>
                </IonCardContent>
              </IonCard>
            </IonCol>
          </IonRow>

          {/* Error message */}
          <IonRow>
            <IonCol>
              {errorMsg && (
                <IonText color="danger" style={{ fontSize: "0.9rem" }}>
                  {errorMsg}
                </IonText>
              )}
            </IonCol>
          </IonRow>

          {/* Transaction Date/Time */}
          <IonRow>
            <IonCol>
              <div className="form-input-wrapper">
                <label className="form-label">Transaction Date/Time</label>
                <IonInput
                  className="form-input"
                  type="datetime-local"
                  value={transactionTime}
                  onIonChange={(e) => {
                    markOccurrenceFormEdited();
                    setTransactionTime(e.detail.value ?? "");
                  }}
                  disabled={loading}
                />
              </div>
            </IonCol>

            {/* Transaction Reference (optional) */}
            <IonCol>
              <div className="form-input-wrapper">
                <label className="form-label">
                  Transaction Reference (optional)
                </label>
                <IonInput
                  className="form-input"
                  type="text"
                  placeholder="e.g. M-Pesa Ref, Check #"
                  value={transactionReference}
                  onIonChange={(e) => {
                    markOccurrenceFormEdited();
                    setTransactionReference(e.detail.value ?? "");
                  }}
                  disabled={loading}
                />
              </div>
            </IonCol>
          </IonRow>

          {/* Transaction Amount */}
          <IonRow>
            <IonCol size="8">
              <div className="form-input-wrapper">
                <label className="form-label">Transaction Amount</label>
                <IonInput
                  className="form-input"
                  type="number"
                  placeholder="e.g. 1,000"
                  value={transactionAmount}
                  onIonChange={(e) => {
                    markOccurrenceFormEdited();
                    setTransactionAmount(e.detail.value ?? "");
                  }}
                  disabled={loading}
                  step="0.01"
                  inputMode="decimal"
                />
              </div>
            </IonCol>

            {/* Transaction Cost (optional) */}
            <IonCol>
              <div className="form-input-wrapper">
                <label className="form-label">
                  Transaction Cost (optional)
                </label>
                <IonInput
                  className="form-input"
                  type="number"
                  placeholder="e.g. 13.00"
                  value={transactionCost}
                  onIonChange={(e) => {
                    markOccurrenceFormEdited();
                    setTransactionCost(e.detail.value ?? "");
                  }}
                  disabled={loading}
                  step="0.01"
                  inputMode="decimal"
                />
              </div>
            </IonCol>
          </IonRow>

          {/* Add Transaction Button */}
          <IonRow>
            <IonCol>
              <IonButton
                expand="block"
                color="primary"
                onClick={handleAddTransaction}
                disabled={loading}
              >
                Add Payment
              </IonButton>
            </IonCol>
          </IonRow>

          {/* Linked Transactions Section */}
          {budgetOccurrence.linkedTransactions.length > 0 && (
            <>
              <IonRow>
                <IonCol>
                  <h3
                    style={{
                      marginTop: "24px",
                      marginBottom: "12px",
                      fontSize: "0.9rem",
                      fontWeight: "bold",
                      color: "#999",
                      textTransform: "uppercase",
                    }}
                  >
                    Linked Payments (
                    {budgetOccurrence.linkedTransactions.length})
                  </h3>
                </IonCol>
              </IonRow>

              <IonRow>
                <IonCol>
                  <IonList>
                    {budgetOccurrence.linkedTransactions.map((txn) => {
                      // Calculate total amount including transaction cost
                      const totalAmount =
                        txn.amount + (txn.transactionCost || 0);
                      return (
                        <IonItem key={txn.id}>
                          <IonGrid style={{ width: "100%", padding: 0 }}>
                            <IonRow>
                              <IonCol size="7">
                                <div style={{ fontSize: "0.9rem" }}>
                                  <div style={{ fontWeight: "bold" }}>
                                    {txn.date.toLocaleDateString()}{" "}
                                    {txn.date.toLocaleTimeString("en-US", {
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: "0.85rem",
                                      color: "#666",
                                    }}
                                  >
                                    {txn.transactionReference || "No reference"}
                                  </div>
                                </div>
                              </IonCol>
                              <IonCol size="4" style={{ textAlign: "right" }}>
                                <div
                                  style={{
                                    fontWeight: "bold",
                                    color:
                                      totalAmount < 0 ? "#D44619" : "#009688",
                                  }}
                                >
                                  {Math.abs(totalAmount).toLocaleString(
                                    undefined,
                                    {
                                      minimumFractionDigits: 2,
                                      maximumFractionDigits: 2,
                                    },
                                  )}
                                </div>
                              </IonCol>
                              <IonCol size="1" style={{ textAlign: "right" }}>
                                <IonButton
                                  fill="clear"
                                  size="small"
                                  color="danger"
                                  onClick={() =>
                                    handleDeleteLinkedTransaction(txn.id!)
                                  }
                                >
                                  <IonIcon icon={trash} />
                                </IonButton>
                              </IonCol>
                            </IonRow>
                          </IonGrid>
                        </IonItem>
                      );
                    })}
                  </IonList>
                </IonCol>
              </IonRow>
            </>
          )}
        </IonGrid>
      </IonContent>

      {/* Success Toast */}
      <IonToast
        isOpen={showSuccessToast}
        onDidDismiss={() => setShowSuccessToast(false)}
        message={successMsg}
        duration={2000}
        position="top"
        color="success"
      />
    </IonModal>
  );
};
