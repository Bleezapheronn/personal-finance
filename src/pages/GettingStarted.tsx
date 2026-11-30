import React, { useEffect, useRef, useState } from "react";
import { IonButton, IonCard, IonCardContent, IonCardHeader, IonCheckbox, IonContent, IonHeader, IonMenuButton, IonPage, IonText, IonTitle, IonToolbar, IonButtons, IonSpinner, IonItem, IonLabel, IonList } from "@ionic/react";
import { useHistory } from "react-router-dom";
import { AddAccountModal, type AccountFormValues } from "../components/AddAccountModal";
import { getRepositoryBackend } from "../repositories/adapterSelection";
import { getSelectedReadRepositories } from "../repositories/selectedReadRepositories";
import { previewRows, type DevPreviewListResult } from "../utils/devPreview";
import { createAccountInDisposableSqlite } from "../repositories/http/accountWriteExperiment";
import { createBucketInDisposableSqlite, createCategoryInDisposableSqlite } from "../repositories/http/bucketCategoryWriteExperiment";
import { readAutomaticBackupsState } from "../api/automaticBackupsApi";
import { ACCOUNT_PROVIDER_GROUPS, ACCOUNT_PROVIDERS } from "../catalog/accountProviders";
import { createSelectedCatalogAccounts, providerSelectionStatuses, type OnboardingAccountRow } from "../onboarding/providerAccountSelection";

interface GettingStartedProps { readonly redirectWhenReady?: boolean; }
interface BucketRow { id: number; name: string; minPercentage: number; maxPercentage: number; excludeFromReports: boolean; }
interface CategoryRow { id: number; bucketId: number; name: string; }
interface Progress { accounts: OnboardingAccountRow[]; accountCount: number; buckets: BucketRow[]; categories: CategoryRow[]; backupsEnabled: boolean; }
type PlanKey = "50-30-20" | "65-20-15" | "aggressive";
interface PlanBucket { key: "income" | "goals" | "essentials" | "discretionary" | "guilt-free"; name: string; percentage: number; excludeFromReports: boolean; }
interface CategorySuggestion { key: string; name: string; bucket: PlanBucket["key"]; }
interface StarterPlan { key: PlanKey; title: string; description: string; buckets: PlanBucket[]; }

const rows = (result: unknown): Array<Record<string, unknown>> => previewRows(result as DevPreviewListResult) ?? [];
const normalized = (value: unknown) => String(value ?? "").trim().toLocaleLowerCase();
const number = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : 0;
const INCOME_BUCKET: PlanBucket = { key: "income", name: "Income", percentage: 0, excludeFromReports: true };
const PLANS: readonly StarterPlan[] = [
  { key: "50-30-20", title: "50 / 30 / 20", description: "A balanced guide for needs, flexible spending, and deliberate financial goals.", buckets: [{ key: "goals", name: "Savings & Financial Goals", percentage: 20, excludeFromReports: false }, { key: "essentials", name: "Essentials", percentage: 50, excludeFromReports: false }, { key: "discretionary", name: "Discretionary", percentage: 20, excludeFromReports: false }, { key: "guilt-free", name: "Guilt-Free", percentage: 10, excludeFromReports: false }] },
  { key: "65-20-15", title: "65 / 20 / 15", description: "For a period when regular commitments such as housing or school fees take more of your income.", buckets: [{ key: "goals", name: "Savings & Financial Goals", percentage: 15, excludeFromReports: false }, { key: "essentials", name: "Essentials", percentage: 65, excludeFromReports: false }, { key: "discretionary", name: "Discretionary", percentage: 20, excludeFromReports: false }] },
  { key: "aggressive", title: "Aggressive Saving", description: "Puts a larger planned share toward savings, investing, and financial goals.", buckets: [{ key: "goals", name: "Savings & Financial Goals", percentage: 35, excludeFromReports: false }, { key: "essentials", name: "Essentials", percentage: 25, excludeFromReports: false }, { key: "discretionary", name: "Discretionary", percentage: 25, excludeFromReports: false }, { key: "guilt-free", name: "Guilt-Free", percentage: 15, excludeFromReports: false }] },
];
const SUGGESTIONS: readonly CategorySuggestion[] = [
  { key: "income", name: "Income", bucket: "income" }, { key: "housing", name: "Housing", bucket: "essentials" }, { key: "utilities", name: "Utilities", bucket: "essentials" }, { key: "household", name: "Household", bucket: "essentials" }, { key: "school-fees", name: "School Fees", bucket: "essentials" }, { key: "savings-investing", name: "Savings & Investing", bucket: "goals" }, { key: "debt-repayment", name: "Debt Repayment", bucket: "goals" }, { key: "health-personal-care", name: "Health & Personal Care", bucket: "discretionary" }, { key: "family-social", name: "Family & Social", bucket: "discretionary" }, { key: "holidays-recreation", name: "Holidays & Recreation", bucket: "guilt-free" }, { key: "gifts", name: "Gifts", bucket: "guilt-free" },
];
const defaultSelections = (): Record<string, boolean> => Object.fromEntries(SUGGESTIONS.map((item) => [item.key, true]));
const defaultCategoryNames = (): Record<string, string> => Object.fromEntries(SUGGESTIONS.map((item) => [item.key, item.name]));
const bucketKeyFor = (plan: StarterPlan, suggestion: CategorySuggestion): PlanBucket["key"] =>
  plan.key === "65-20-15" && suggestion.bucket === "guilt-free" ? "discretionary" : suggestion.bucket;

const GettingStarted: React.FC<GettingStartedProps> = ({ redirectWhenReady = false }) => {
  const history = useHistory();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [showAccount, setShowAccount] = useState(false);
  const [selectedProviderKeys, setSelectedProviderKeys] = useState<string[]>([]);
  const [selectedPlanKey, setSelectedPlanKey] = useState<PlanKey | null>(null);
  const [selectedCategories, setSelectedCategories] = useState<Record<string, boolean>>(defaultSelections);
  const [categoryNames, setCategoryNames] = useState<Record<string, string>>(defaultCategoryNames);
  const [busy, setBusy] = useState<"accounts" | "plan" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initialLoad = useRef(true);

  const refresh = async (): Promise<Progress> => {
    const repositories = getSelectedReadRepositories(getRepositoryBackend());
    const [accounts, buckets, categories] = await Promise.all([repositories.accounts.list({ limit: 500, offset: 0 }), repositories.buckets.list({ limit: 500, offset: 0 }), repositories.categories.list({ limit: 500, offset: 0 })]);
    let backupsEnabled = false;
    try { backupsEnabled = (await readAutomaticBackupsState()).configuration.enabled; } catch { /* Deferrable. */ }
    const next: Progress = {
      accounts: rows(accounts).flatMap((row) => typeof row.name === "string" ? [{ name: row.name, providerKey: typeof row.providerKey === "string" ? row.providerKey : null }] : []),
      accountCount: rows(accounts).length,
      buckets: rows(buckets).flatMap((row) => typeof row.id === "number" ? [{ id: row.id, name: normalized(row.name), minPercentage: number(row.minPercentage), maxPercentage: number(row.maxPercentage), excludeFromReports: row.excludeFromReports === true || row.excludeFromReports === 1 }] : []),
      categories: rows(categories).flatMap((row) => typeof row.id === "number" && typeof row.bucketId === "number" ? [{ id: row.id, bucketId: row.bucketId, name: normalized(row.name) }] : []),
      backupsEnabled,
    };
    setProgress(next);
    if (initialLoad.current && redirectWhenReady && next.accountCount > 0 && next.buckets.length > 0) history.replace("/transactions");
    initialLoad.current = false;
    return next;
  };
  useEffect(() => { void refresh().catch(() => setError("Getting Started could not read this local profile.")); }, []);
  const saveFirstAccount = async (values: AccountFormValues): Promise<{ accountId: number }> => {
    const result = await createAccountInDisposableSqlite(values);
    if (typeof result.targetId !== "number") throw new Error("account_create_missing_id");
    await refresh(); return { accountId: result.targetId };
  };
  const accountStatuses = providerSelectionStatuses(ACCOUNT_PROVIDERS, progress?.accounts ?? []);
  const accountStatusFor = (key: string) => accountStatuses.find((status) => status.provider.key === key)?.state ?? "available";
  const toggleProvider = (key: string) => {
    if (accountStatusFor(key) !== "available" || busy) return;
    setSelectedProviderKeys((current) => current.includes(key) ? current.filter((candidate) => candidate !== key) : [...current, key]);
  };
  const createSelectedAccounts = async () => {
    if (!progress || busy || selectedProviderKeys.length === 0) return;
    setBusy("accounts"); setError(null);
    try {
      const result = await createSelectedCatalogAccounts({
        providers: ACCOUNT_PROVIDERS,
        selectedKeys: selectedProviderKeys,
        accounts: progress.accounts,
        createAccount: createAccountInDisposableSqlite,
        readAccounts: async () => (await refresh()).accounts,
      });
      setSelectedProviderKeys([]);
      if (result.reviewKeys.length > 0) {
        setError("An existing account has the same name but no catalog identity. Nothing was changed for it; review it in Accounts before selecting that provider.");
      }
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "account_create_failed";
      setError(code === "account_write_failed" ? "The local account service could not be reached. Completed accounts were kept; retry only the remaining selection." : "Some selected accounts may already have been added. Completed accounts were kept; retry safely to continue with the remaining selection.");
      await refresh().catch(() => undefined);
    } finally { setBusy(null); }
  };
  const selectedPlan = PLANS.find((plan) => plan.key === selectedPlanKey);
  const suggestionsFor = (plan: StarterPlan) => SUGGESTIONS.filter((item) => item.bucket === "income" || plan.buckets.some((bucket) => bucket.key === item.bucket) || (item.bucket === "guilt-free" && plan.key === "65-20-15"));
  const createPlan = async () => {
    if (!progress || !selectedPlan || busy) return;
    setBusy("plan"); setError(null);
    try {
      const selectedSuggestions = suggestionsFor(selectedPlan)
        .filter((item) => selectedCategories[item.key])
        .map((item) => ({ ...item, name: categoryNames[item.key]?.trim() ?? "", bucketKey: bucketKeyFor(selectedPlan, item) }));
      if (selectedSuggestions.some((item) => !item.name)) throw new Error("starter_category_name_required");
      const selectedNames = new Set<string>();
      for (const suggestion of selectedSuggestions) {
        const duplicateKey = `${suggestion.bucketKey}:${normalized(suggestion.name)}`;
        if (selectedNames.has(duplicateKey)) throw new Error("starter_category_duplicate_selection");
        selectedNames.add(duplicateKey);
      }
      const ids = new Map<PlanBucket["key"], number>();
      for (const bucket of [INCOME_BUCKET, ...selectedPlan.buckets]) {
        const matches = progress.buckets.filter((row) => row.name === normalized(bucket.name));
        if (matches.length > 1) throw new Error("starter_bucket_duplicate_conflict");
        const expectedMin = bucket.excludeFromReports ? 0 : bucket.percentage;
        const expectedMax = bucket.excludeFromReports ? 100 : bucket.percentage;
        if (matches.length === 1) {
          const current = matches[0];
          if (current.minPercentage !== expectedMin || current.maxPercentage !== expectedMax || current.excludeFromReports !== bucket.excludeFromReports) throw new Error("starter_bucket_existing_conflict");
          ids.set(bucket.key, current.id);
        } else {
          const created = await createBucketInDisposableSqlite({ name: bucket.name, minPercentage: expectedMin, maxPercentage: expectedMax, excludeFromReports: bucket.excludeFromReports });
          if (typeof created.targetId !== "number") throw new Error("starter_bucket_missing_id");
          ids.set(bucket.key, created.targetId);
        }
      }
      for (const suggestion of selectedSuggestions) {
        const bucketId = ids.get(suggestion.bucketKey);
        if (!bucketId) throw new Error("starter_category_bucket_missing");
        const categoriesInBucket = progress.categories.filter((row) => row.bucketId === bucketId);
        const matches = categoriesInBucket.filter((row) => row.name === normalized(suggestion.name));
        if (matches.length > 1) throw new Error("starter_category_duplicate_conflict");
        if (matches.length === 0) {
          // A prior interrupted or user-edited setup is never guessed at. The
          // user can continue in Manage Categories without duplicate seeding.
          if (categoriesInBucket.length > 0) throw new Error("starter_category_existing_conflict");
          await createCategoryInDisposableSqlite({ name: suggestion.name, bucketId });
        }
      }
      await refresh();
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "starter_plan_failed";
      setError(code.includes("name_required") || code.includes("duplicate_selection") ? "Give each selected category a distinct name, or untick it." : code.includes("conflict") ? "A matching bucket or category already has different settings. Nothing was overwritten; review it in Manage Buckets or Manage Categories." : "Your plan was not completed. You can retry safely; completed rows will not be duplicated.");
    } finally { setBusy(null); }
  };
  const hasAccount = (progress?.accountCount ?? 0) > 0;
  return <IonPage><IonHeader><IonToolbar><IonButtons slot="start"><IonMenuButton /></IonButtons><IonTitle>Getting Started</IonTitle></IonToolbar></IonHeader><IonContent className="ion-padding">
    <IonCard><IonCardHeader>Your money stays on this device</IonCardHeader><IonCardContent>Your profile is local. Recording transactions shows what happened; this optional setup creates an editable guide for essentials, financial goals, flexible spending, and planned enjoyment.</IonCardContent></IonCard>
    {!progress ? <IonSpinner aria-label="Loading Getting Started" /> : <>
      <IonCard><IonCardHeader>1. Choose the accounts you use</IonCardHeader><IonCardContent>
        <p>Select every familiar provider you use, then continue once. Personal Finance will add them as ordinary KES accounts with their names and marks. You can change names, currencies, credit status, images, and other details later from Accounts.</p>
        {hasAccount && <IonText color="success"><p>Account setup has started. You can add or edit accounts later from Accounts.</p></IonText>}
        {ACCOUNT_PROVIDER_GROUPS.map((group) => <React.Fragment key={group}>
          <IonText color="medium"><p><strong>{group}</strong></p></IonText>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
            {ACCOUNT_PROVIDERS.filter((provider) => provider.group === group).map((provider) => {
              const state = accountStatusFor(provider.key);
              const selected = selectedProviderKeys.includes(provider.key);
              const disabled = state !== "available" || busy !== null;
              return <IonButton key={provider.key} fill={selected ? "solid" : "outline"} color={state === "created" ? "success" : state === "review" ? "warning" : undefined} disabled={disabled} aria-pressed={selected} onClick={() => toggleProvider(provider.key)} style={{ textTransform: "none", minHeight: 44 }}>
                <img src={provider.assetPath} alt="" style={{ width: 24, height: 24, objectFit: "cover", borderRadius: 4, marginRight: 6 }} onError={(event) => { event.currentTarget.src = "/provider-assets/fallback.svg"; }} />
                {provider.name}{state === "created" ? " · Added" : state === "review" ? " · Review" : ""}
              </IonButton>;
            })}
          </div>
        </React.Fragment>)}
        <IonButton fill="outline" onClick={() => setShowAccount(true)} disabled={busy !== null}>Custom / Other</IonButton>
        <IonButton onClick={() => void createSelectedAccounts()} disabled={busy !== null || selectedProviderKeys.length === 0}>{busy === "accounts" ? "Adding accounts…" : `Next (${selectedProviderKeys.length})`}</IonButton>
        <IonText color="medium"><p>Custom / Other asks only for the account details this catalog cannot know.</p></IonText>
      </IonCardContent></IonCard>
      {hasAccount && <IonCard><IonCardHeader>2. Choose a money plan — or start from scratch</IonCardHeader><IonCardContent><p>A plan is a guide, not a restriction. It creates editable buckets and categories; it does not create budgets or move money.</p>{PLANS.map((plan) => <IonItem key={plan.key} button detail={false} onClick={() => { setSelectedPlanKey(plan.key); setSelectedCategories(defaultSelections()); setCategoryNames(defaultCategoryNames()); }}><IonLabel><strong>{plan.title}</strong><p>{plan.description}</p><p>{plan.buckets.map((bucket) => `${bucket.name} ${bucket.percentage}%`).join(" · ")}</p></IonLabel></IonItem>)}<IonButton fill="outline" onClick={() => history.push("/transactions")}>Custom / Start from Scratch</IonButton></IonCardContent></IonCard>}
      {hasAccount && selectedPlan && <IonCard><IonCardHeader>3. Choose starter categories</IonCardHeader><IonCardContent><p>Keep only what is useful. Tick, untick, or rename any suggestion. You can continue later in Manage Categories.</p><IonList>{[INCOME_BUCKET, ...selectedPlan.buckets].map((bucket) => { const grouped = suggestionsFor(selectedPlan).filter((item) => bucketKeyFor(selectedPlan, item) === bucket.key); return grouped.length === 0 ? null : <React.Fragment key={bucket.key}><IonItem lines="full"><IonLabel color="medium"><strong>{bucket.name}</strong></IonLabel></IonItem>{grouped.map((item) => <IonItem key={item.key}><IonCheckbox slot="start" checked={selectedCategories[item.key] === true} onIonChange={(event) => setSelectedCategories((current) => ({ ...current, [item.key]: Boolean(event.detail.checked) }))} /><IonLabel><input aria-label={`${item.name} category`} value={categoryNames[item.key] ?? ""} disabled={selectedCategories[item.key] !== true} onChange={(event) => setCategoryNames((current) => ({ ...current, [item.key]: event.target.value }))} style={{ width: "100%", padding: 8, border: "1px solid var(--ion-color-medium)", borderRadius: 4, background: "var(--ion-background-color)", color: "inherit" }} /></IonLabel></IonItem>)}</React.Fragment>; })}</IonList><IonButton disabled={busy !== null} onClick={() => void createPlan()}>{busy === "plan" ? "Creating…" : `Use ${selectedPlan.title}`}</IonButton></IonCardContent></IonCard>}
      {hasAccount && <IonCard><IonCardHeader>4. Record, then back up</IonCardHeader><IonCardContent><p>Transactions record what happened. Set up a backup folder when ready so you can recover your local profile later.</p><IonButton fill="outline" onClick={() => history.push("/add")}>Add Transaction</IonButton><IonButton fill="outline" onClick={() => history.push("/settings")}>Backup Settings</IonButton><IonButton fill="clear" onClick={() => history.push("/transactions")}>{progress.backupsEnabled ? "Continue to Transactions" : "I’ll set up backups later"}</IonButton></IonCardContent></IonCard>}
    </>}
    {error && <IonText color="danger"><p>{error}</p></IonText>}
    <AddAccountModal isOpen={showAccount} onClose={() => setShowAccount(false)} onAccountAdded={() => undefined} onSave={saveFirstAccount} providerSelectionEnabled={false} imageEditingEnabled={false} />
  </IonContent></IonPage>;
};
export default GettingStarted;
