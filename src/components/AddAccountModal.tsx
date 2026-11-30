import React, { useState, useEffect, useCallback, useRef } from "react";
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
  IonIcon,
  IonText,
  IonItem,
  IonLabel,
  IonSelect,
  IonSelectOption,
} from "@ionic/react";
import { close, trash } from "ionicons/icons";
import { Account } from "../db";
import type { AccountImageChange } from "../types/accountImage";
import { ACCOUNT_PROVIDER_GROUPS, ACCOUNT_PROVIDERS } from "../catalog/accountProviders";
import { accountProviderByKey } from "../catalog/accountProviders";

interface AddAccountModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAccountAdded: (account: Account) => void;
  editingAccount?: Account | null;
  onSave?: (
    values: AccountFormValues,
    editingAccount?: Account | null,
  ) => Promise<{ accountId: number }>;
  onImageSave?: (
    accountId: number,
    change: AccountImageChange,
  ) => Promise<void>;
  imageEditingEnabled?: boolean;
  providerSelectionEnabled?: boolean;
  initialProviderKey?: string | null;
}

export interface AccountFormValues {
  name: string;
  currency: string;
  isCredit: boolean;
  creditLimit?: number;
  providerKey?: string | null;
}

export const AddAccountModal: React.FC<AddAccountModalProps> = ({
  isOpen,
  onClose,
  onAccountAdded,
  editingAccount,
  onSave,
  onImageSave,
  imageEditingEnabled = true,
  providerSelectionEnabled = false,
  initialProviderKey,
}) => {
  const [accountName, setAccountName] = useState("");
  const [currency, setCurrency] = useState("");
  const [isCredit, setIsCredit] = useState(false);
  const [creditLimit, setCreditLimit] = useState<string>("");
  const [providerKey, setProviderKey] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageRemovalIntent, setImageRemovalIntent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [savedAccountId, setSavedAccountId] = useState<number | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const resetForm = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setAccountName("");
    setCurrency("");
    setIsCredit(false);
    setCreditLimit("");
    setProviderKey(null);
    setImageFile(null);
    setPreviewUrl(null);
    setImageRemovalIntent(false);
    setErrorMsg("");
    setSavedAccountId(null);
  }, []);

  useEffect(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (isOpen && editingAccount) {
      setAccountName(editingAccount.name);
      setCurrency(editingAccount.currency || "");
      setIsCredit(editingAccount.isCredit || false);
      setCreditLimit(editingAccount.creditLimit?.toString() || "");
      setProviderKey(editingAccount.providerKey ?? null);
      if (editingAccount.imageBlob) {
        const url = URL.createObjectURL(editingAccount.imageBlob);
        setPreviewUrl(url);
        previewUrlRef.current = url;
      } else {
        setPreviewUrl(null);
        previewUrlRef.current = null;
      }
      setImageFile(null);
      setImageRemovalIntent(false);
      setErrorMsg("");
      setSavedAccountId(null);
    } else if (isOpen) {
      resetForm();
      const provider = accountProviderByKey(initialProviderKey);
      if (provider) {
        setProviderKey(provider.key);
        setAccountName(provider.name);
      }
    }
  }, [isOpen, editingAccount, initialProviderKey, resetForm]);

  useEffect(() => () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    setImageFile(file);
    setImageRemovalIntent(false);
    if (file) {
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      previewUrlRef.current = url;
    } else {
      setPreviewUrl(null);
      previewUrlRef.current = null;
    }
  };

  const handleRemoveImage = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreviewUrl(null);
    setImageFile(null);
    setImageRemovalIntent(true);
  };

  const handleSave = async () => {
    setErrorMsg("");

    if (!accountName.trim()) {
      setErrorMsg("Account name is required");
      return;
    }

    if (!currency || !currency.trim()) {
      setErrorMsg("Currency is required");
      return;
    }

    if (isCredit && creditLimit) {
      const limit = parseFloat(creditLimit);
      if (isNaN(limit) || limit < 0) {
        setErrorMsg("Credit limit must be a positive number");
        return;
      }
    }

    let accountFieldsSaved = savedAccountId !== null;

    try {
      setLoading(true);
      if (!onSave) {
        throw new Error("Couldn't save this account. Try again.");
      }

      let accountId = savedAccountId;
      if (accountId === null) {
        const result = await onSave(
          {
            name: accountName.trim(),
            currency: currency.trim(),
            isCredit,
            creditLimit:
              isCredit && creditLimit ? parseFloat(creditLimit) : undefined,
            providerKey,
          },
          editingAccount,
        );
        accountId = result.accountId;
        accountFieldsSaved = true;
        setSavedAccountId(accountId);
      }

      const imageChange = imageFile
        ? ({ action: "set", file: imageFile } as const)
        : imageRemovalIntent
          ? ({ action: "remove" } as const)
          : undefined;
      if (imageChange) {
        if (!onImageSave) {
          throw new Error("Account saved, but image editing is unavailable.");
        }
        await onImageSave(accountId, imageChange);
      }

      resetForm();
      onClose();
    } catch (error) {
      console.error("Error saving account:", error);
      setErrorMsg(
        accountFieldsSaved
          ? "Account saved, but the image change was not applied. Retry the image or cancel it."
          : onSave && error instanceof Error
            ? error.message
            : "Failed to save account",
      );
    } finally {
      setLoading(false);
    }
  };

  const selectProvider = (nextKey: string | null) => {
    setProviderKey(nextKey);
    const provider = ACCOUNT_PROVIDERS.find((candidate) => candidate.key === nextKey);
    if (provider && !accountName.trim()) setAccountName(provider.name);
  };

  const handleClose = () => {
    resetForm();
    onClose();
  };

  const accountFieldsLocked = loading || savedAccountId !== null;

  return (
    <IonModal isOpen={isOpen} onDidDismiss={handleClose}>
      <IonHeader>
        <IonToolbar>
          <IonTitle>{editingAccount ? "Edit Account" : "Add Account"}</IonTitle>
          <IonButtons slot="end">
            <IonButton onClick={handleClose}>
              <IonIcon icon={close} />
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="ion-padding">
        {errorMsg && (
          <IonText
            color="danger"
            style={{ display: "block", marginBottom: "16px" }}
          >
            {errorMsg}
          </IonText>
        )}

        <IonGrid>
          {providerSelectionEnabled && (
            <IonRow>
              <IonCol>
                <IonItem lines="none">
                  <IonSelect
                    label="Account provider"
                    labelPlacement="stacked"
                    interface="alert"
                    placeholder="Choose a provider or Custom / Other"
                    value={providerKey ?? "custom"}
                    disabled={accountFieldsLocked}
                    onIonChange={(event) => selectProvider(event.detail.value === "custom" ? null : String(event.detail.value))}
                  >
                    {ACCOUNT_PROVIDER_GROUPS.map((group) => (
                      <IonSelectOption key={`group-${group}`} disabled value={`group-${group}`}>
                        {group}
                      </IonSelectOption>
                    ))}
                    {ACCOUNT_PROVIDERS.map((provider) => (
                      <IonSelectOption key={provider.key} value={provider.key}>
                        {provider.group}: {provider.name}
                      </IonSelectOption>
                    ))}
                    <IonSelectOption value="custom">Custom / Other</IonSelectOption>
                  </IonSelect>
                </IonItem>
                <IonText color="medium"><p>Selecting a provider only chooses its account icon. You can still edit the account name.</p></IonText>
                {providerKey && <img src={accountProviderByKey(providerKey)?.assetPath ?? "/provider-assets/fallback.svg"} alt="Selected provider" style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 4 }} onError={(event) => { event.currentTarget.src = "/provider-assets/fallback.svg"; }} />}
              </IonCol>
            </IonRow>
          )}
          {/* Account Name */}
          <IonRow>
            <IonCol>
              <div className="form-input-wrapper">
                <label className="form-label">Account Name</label>
                <input
                  type="text"
                  placeholder="e.g., M-Pesa, PayPal, Fuliza"
                  value={accountName}
                  onChange={(e) => setAccountName(e.target.value)}
                  disabled={accountFieldsLocked}
                  style={{
                    padding: "12px",
                    border: "1px solid var(--ion-color-medium)",
                    borderRadius: "4px",
                    backgroundColor: "var(--ion-background-color)",
                    color: "inherit",
                    fontSize: "0.95rem",
                  }}
                />
              </div>
            </IonCol>
          </IonRow>

          {/* Currency */}
          <IonRow>
            <IonCol>
              <div className="form-input-wrapper">
                <label className="form-label">Currency</label>
                <input
                  type="text"
                  placeholder="Enter a currency, e.g. USD"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  disabled={accountFieldsLocked}
                  style={{
                    padding: "12px",
                    border: "1px solid var(--ion-color-medium)",
                    borderRadius: "4px",
                    backgroundColor: "var(--ion-background-color)",
                    color: "inherit",
                    fontSize: "0.95rem",
                  }}
                />
              </div>
            </IonCol>
          </IonRow>

          {/* Is Credit Account Checkbox */}
          <IonRow>
            <IonCol>
              <div
                style={{ display: "flex", alignItems: "center", gap: "8px" }}
              >
                <input
                  type="checkbox"
                  id="isCredit"
                  checked={isCredit}
                  onChange={(e) => setIsCredit(e.target.checked)}
                  disabled={accountFieldsLocked}
                  style={{ width: "18px", height: "18px", cursor: "pointer" }}
                />
                <label
                  htmlFor="isCredit"
                  style={{ cursor: "pointer", marginBottom: 0 }}
                >
                  Credit/Overdraft Account (e.g., Fuliza)
                </label>
              </div>
            </IonCol>
          </IonRow>

          {/* Credit Limit Input (only show if isCredit is checked) */}
          {isCredit && (
            <IonRow>
              <IonCol>
                <div className="form-input-wrapper">
                  <label className="form-label">Credit Limit (optional)</label>
                  <input
                    type="number"
                    placeholder="e.g., 50000"
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    disabled={accountFieldsLocked}
                    inputMode="decimal"
                    step="0.01"
                    style={{
                      padding: "12px",
                      border: "1px solid var(--ion-color-medium)",
                      borderRadius: "4px",
                      backgroundColor: "var(--ion-background-color)",
                      color: "inherit",
                      fontSize: "0.95rem",
                    }}
                  />
                </div>
              </IonCol>
            </IonRow>
          )}

          {/* Image Upload */}
          {imageEditingEnabled && (
            <IonRow>
              <IonCol>
                <div className="form-input-wrapper">
                  <label className="form-label">Account Image (optional)</label>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={onFileChange}
                    disabled={loading}
                    style={{
                      padding: "12px",
                      border: "1px solid var(--ion-color-medium)",
                      borderRadius: "4px",
                      backgroundColor: "var(--ion-background-color)",
                    }}
                  />
                </div>
              </IonCol>
            </IonRow>
          )}

          {!imageEditingEnabled && (
            <IonRow>
              <IonCol>
                <IonButton disabled fill="outline" size="small">
                  Change image unavailable
                </IonButton>
                <IonText color="medium">
                  <p>Account image editing is not available yet.</p>
                </IonText>
              </IonCol>
            </IonRow>
          )}

          {/* Image Preview with Remove Button */}
          {imageEditingEnabled && previewUrl && (
            <IonRow>
              <IonCol>
                <div
                  style={{
                    position: "relative",
                    width: 80,
                    height: 80,
                  }}
                >
                  <img
                    src={previewUrl}
                    alt="preview"
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                      borderRadius: 6,
                      border: "1px solid var(--ion-color-medium)",
                    }}
                  />
                  <button
                    onClick={handleRemoveImage}
                    disabled={loading}
                    style={{
                      position: "absolute",
                      top: -8,
                      right: -8,
                      width: 28,
                      height: 28,
                      borderRadius: "50%",
                      backgroundColor: "var(--ion-color-danger)",
                      border: "2px solid var(--ion-background-color)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      cursor: "pointer",
                      padding: 0,
                      color: "white",
                    }}
                  >
                    <IonIcon icon={trash} style={{ fontSize: "16px" }} />
                  </button>
                </div>
              </IonCol>
            </IonRow>
          )}

          {/* Buttons */}
          <IonRow>
            <IonCol>
              <IonButton expand="block" onClick={handleSave} disabled={loading}>
                {savedAccountId !== null
                  ? "Retry image"
                  : editingAccount
                    ? "Update Account"
                    : "Add Account"}
              </IonButton>
            </IonCol>
          </IonRow>
        </IonGrid>
      </IonContent>
    </IonModal>
  );
};
