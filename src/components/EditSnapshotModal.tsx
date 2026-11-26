import React, { useEffect, useState } from "react";
import {
  IonModal,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonItem,
  IonLabel,
  IonInput,
  IonCheckbox,
  IonText,
  IonNote,
} from "@ionic/react";
import { Budget, BudgetSnapshot, db } from "../db";
import { localDayKey, parseLocalCalendarDay } from "../../server/shared/budgetSnapshotGeneration.js";

interface Props {
  snapshot: BudgetSnapshot | null;
  definition?: Pick<Budget, "dueDate" | "frequency">;
  budgetDueDate?: Date;
  allowDateCorrection?: boolean;
  isOpen: boolean;
  onDismiss: () => void;
  onSaved: () => void;
  onSaveInSqlite?: (input: {
    snapshotId: number;
    amount: number;
    transactionCost: number | null;
    isFlexible: boolean;
    dueDate?: string;
    alignOneTimeDefinition?: boolean;
  }) => Promise<boolean | void>;
}

const saveErrors: Record<string, string> = {
  occurrence_due_date_invalid: "Enter a valid due date.",
  occurrence_due_date_occupied: "This budget already has a stored occurrence on that date. Choose another date.",
  occurrence_due_date_recurring_cycle: "That date belongs to another cycle of this budget. Choose another date.",
  occurrence_definition_date_occupied: "A stored occurrence already uses the definition's scheduled date. You can still save this correction with the definition option cleared.",
  occurrence_scheduled_day_not_frozen: "The original scheduled day must have passed before its due date can be corrected here.",
  budget_snapshot_occurrence_plan_stale: "The occurrence or its definition changed during review. Save again to review the latest state.",
};

export const EditSnapshotModal: React.FC<Props> = ({
  snapshot,
  definition,
  budgetDueDate,
  allowDateCorrection = false,
  isOpen,
  onDismiss,
  onSaved,
  onSaveInSqlite,
}) => {
  const [amount, setAmount] = useState("");
  const [transactionCost, setTransactionCost] = useState("");
  const [isFlexible, setIsFlexible] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [alignOneTimeDefinition, setAlignOneTimeDefinition] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const definitionDay = definition ? localDayKey(definition.dueDate) : undefined;
  const canCorrectDate = allowDateCorrection && Boolean(onSaveInSqlite);
  const showAlignment = canCorrectDate && definition?.frequency === "once" &&
    snapshot?.frequency === "once" && dueDate && dueDate !== definitionDay;

  // Pre-populate fields whenever the snapshot changes
  useEffect(() => {
    if (snapshot) {
      setAmount(String(Math.abs(snapshot.amount)));
      setTransactionCost(
        snapshot.transactionCost != null
          ? String(Math.abs(snapshot.transactionCost))
          : "",
      );
      setIsFlexible(snapshot.isFlexible ?? false);
      setDueDate(localDayKey(snapshot.dueDate));
      setAlignOneTimeDefinition(false);
      setErrorMsg("");
    }
  }, [snapshot]);

  const handleSave = async () => {
    if (!snapshot?.id || saving) return;
    setErrorMsg("");

    const parsedAmount = parseFloat(amount);
    if (isNaN(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg("Amount must be a positive number.");
      return;
    }

    const parsedCost =
      transactionCost.trim() === "" ? undefined : parseFloat(transactionCost);
    if (parsedCost !== undefined && (isNaN(parsedCost) || parsedCost < 0)) {
      setErrorMsg("Transaction cost must be a non-negative number.");
      return;
    }

    // Preserve the original sign (expenses are stored as negative)
    const signedAmount =
      snapshot.amount < 0 ? -Math.abs(parsedAmount) : Math.abs(parsedAmount);

    const signedCost =
      parsedCost !== undefined
        ? snapshot.amount < 0
          ? -Math.abs(parsedCost)
          : Math.abs(parsedCost)
        : undefined;

    if (canCorrectDate) {
      try {
        parseLocalCalendarDay(dueDate);
      } catch {
        setErrorMsg(saveErrors.occurrence_due_date_invalid);
        return;
      }
    }

    setSaving(true);
    try {
      if (onSaveInSqlite) {
        const align = Boolean(showAlignment && alignOneTimeDefinition);
        const saved = await onSaveInSqlite({
          snapshotId: snapshot.id,
          amount: signedAmount,
          transactionCost: signedCost ?? null,
          isFlexible,
          ...(canCorrectDate && (align || dueDate !== localDayKey(snapshot.dueDate)) ? { dueDate } : {}),
          ...(align ? { alignOneTimeDefinition: true } : {}),
        });
        if (saved === false) return;
      } else {
        await db.budgetSnapshots.update(snapshot.id, {
          amount: signedAmount,
          transactionCost: signedCost,
          isFlexible,
          updatedAt: new Date(),
        });
      }
      onSaved();
    } catch (error) {
      const message = error instanceof Error && "code" in error && typeof error.code === "string"
        ? saveErrors[error.code]
        : undefined;
      setErrorMsg(message ?? "Could not save this occurrence. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <IonModal isOpen={isOpen} canDismiss={!saving} onDidDismiss={onDismiss}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Edit Occurrence</IonTitle>
          <IonButtons slot="end">
            <IonButton disabled={saving} onClick={onDismiss}>Cancel</IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="ion-padding">
        {snapshot && (
          <>
            <IonItem lines="none" style={{ marginBottom: "8px" }}>
              <IonLabel>
                <h2>{snapshot.description}</h2>
              </IonLabel>
            </IonItem>

            {canCorrectDate ? (
              <IonItem>
                <IonInput
                  type="date"
                  label="Due Date"
                  labelPlacement="stacked"
                  value={dueDate}
                  disabled={saving}
                  onIonInput={(event) => {
                    setDueDate(event.detail.value ?? "");
                    setErrorMsg("");
                  }}
                />
              </IonItem>
            ) : budgetDueDate && (
              <IonItem lines="full">
                <IonLabel>Due Date</IonLabel>
                <IonNote slot="end">{budgetDueDate.toLocaleDateString(undefined, {
                  weekday: "short", year: "numeric", month: "short", day: "numeric",
                })}</IonNote>
              </IonItem>
            )}

            {showAlignment && (
              <IonItem>
                <IonCheckbox
                  checked={alignOneTimeDefinition}
                  disabled={saving}
                  onIonChange={(event) => {
                    setAlignOneTimeDefinition(event.detail.checked);
                    setErrorMsg("");
                  }}
                >
                  Also update the one-time budget definition
                </IonCheckbox>
                <IonNote slot="end">{definitionDay} → {dueDate}</IonNote>
              </IonItem>
            )}

            <IonItem>
              <IonLabel position="stacked">Amount</IonLabel>
              <IonInput
                type="number"
                inputmode="decimal"
                value={amount}
                onIonInput={(e) => setAmount(e.detail.value ?? "")}
                placeholder="0.00"
              />
            </IonItem>

            <IonItem>
              <IonLabel position="stacked">
                Transaction Cost (optional)
              </IonLabel>
              <IonInput
                type="number"
                inputmode="decimal"
                value={transactionCost}
                onIonInput={(e) => setTransactionCost(e.detail.value ?? "")}
                placeholder="0.00"
              />
            </IonItem>

            <IonItem>
              <IonLabel>Flexible</IonLabel>
              <IonCheckbox
                slot="end"
                checked={isFlexible}
                onIonChange={(e) => setIsFlexible(e.detail.checked)}
              />
            </IonItem>

            {errorMsg && (
              <IonText color="danger" role="alert">
                <p style={{ padding: "0 16px" }}>{errorMsg}</p>
              </IonText>
            )}

            <div style={{ padding: "16px" }}>
              <IonButton expand="block" disabled={saving} onClick={handleSave}>
                {saving ? "Saving…" : "Save Changes"}
              </IonButton>
            </div>

            <IonText color="medium">
              <p style={{ padding: "0 16px", fontSize: "0.8em" }}>
                {showAlignment && alignOneTimeDefinition
                  ? "The occurrence and the one-time definition will use the selected due date."
                  : "These changes apply only to this occurrence."}
              </p>
            </IonText>
          </>
        )}
      </IonContent>
    </IonModal>
  );
};
