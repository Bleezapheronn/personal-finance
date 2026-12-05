import type { NormalizedSmsTemplateInput } from "./smsTemplateDryRun.js";

export interface ProviderSmsTemplate extends Omit<NormalizedSmsTemplateInput, "id" | "accountId"> {
  providerKey: string;
  variantKey: string;
  name: string;
}

export const PROVIDER_SMS_TEMPLATES: readonly ProviderSmsTemplate[] = [
  {
    "providerKey": "m-pesa",
    "variantKey": "person-sent",
    "name": "M-Pesa person-to-person payment",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Ksh([\\d,]+\\.?\\d*)\\s+(?:sent|paid)",
    "recipientNamePattern": "(?:sent|paid)\\s+to\\s+([A-Z\\s]+?)\\s*\\.?\\s+(?:(\\d{10})\\s+)?on",
    "recipientPhonePattern": "(?:sent|paid)\\s+to\\s+[A-Z\\s]+?\\s*\\.?\\s+(\\d{10})(?=\\s+on)",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s+(AM|PM)?",
    "costPattern": "Transaction cost,?\\s*Ksh([\\d,]+\\.?\\d*)",
    "expensePattern": "(?:sent|paid) to"
  },
  {
    "providerKey": "m-pesa",
    "variantKey": "person-received",
    "name": "M-Pesa money received",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "received\\s+Ksh([\\d,]+\\.?\\d*)",
    "recipientNamePattern": "from\\s+([A-Z][A-Z'.-]*(?:\\s+[A-Z][A-Z'.-]*)*)(?=\\s+(?:\\d{4}\\*{3}\\d{3}|\\d{10})\\s+on\\s+)",
    "recipientPhonePattern": "from\\s+[A-Z0-9'.-]+(?:\\s+[A-Z0-9'.-]+)*\\s+(\\d{4}\\*{3}\\d{3}|\\d{10})(?=\\s+on\\s+)",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s+(AM|PM)?",
    "incomePattern": "You have received"
  },
  {
    "providerKey": "m-pesa",
    "variantKey": "paybill",
    "name": "M-Pesa PayBill payment",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Ksh([\\d,]+\\.?\\d*)\\s+sent to",
    "recipientNamePattern": "sent to\\s+(.+?)\\s+for account",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s+(AM|PM)?",
    "costPattern": "Transaction cost,?\\s*Ksh([\\d,]+\\.?\\d*)",
    "expensePattern": "sent to"
  },
  {
    "providerKey": "m-pesa",
    "variantKey": "merchant",
    "name": "M-Pesa merchant payment",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Ksh([\\d,]+\\.?\\d*)(?=\\s+paid to)",
    "recipientNamePattern": "paid to\\s+(.+?)\\s+on\\s+\\d",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s+(AM|PM)?",
    "costPattern": "Transaction cost,\\s*Ksh([\\d,]+\\.?\\d*)",
    "expensePattern": "paid to"
  },
  {
    "providerKey": "m-pesa",
    "variantKey": "withdrawal",
    "name": "M-Pesa agent withdrawal",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Withdraw\\s+Ksh([\\d,]+\\.?\\d*)",
    "recipientNamePattern": "from\\s+\\d+\\s+-\\s+(.+?)\\s+(?:New M-PESA|$)",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+(?:at\\s+)?(\\d{1,2}):(\\d{2})\\s+(AM|PM)?",
    "costPattern": "Transaction cost,\\s*Ksh([\\d,]+\\.?\\d*)",
    "incomePattern": "Withdraw"
  },
  {
    "providerKey": "equity",
    "variantKey": "card",
    "name": "Equity card payment",
    "referencePattern": "Ref:(\\d+)",
    "amountPattern": "KES\\s+([\\d\\s,]+\\.\\d+)(?=,)",
    "recipientNamePattern": "at\\s+([A-Z0-9*\\s]+?)\\s+on\\s+\\d{4}",
    "dateTimePattern": "on\\s+(\\d{4})-(\\d{2})-(\\d{2})\\s+(\\d{2}):(\\d{2}):(\\d{2})",
    "expensePattern": "Auth for card"
  },
  {
    "providerKey": "fuliza",
    "variantKey": "advance",
    "name": "Fuliza advance",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Fuliza M-Pesa amount is Ksh ([\\d,]+\\.?\\d*)",
    "costPattern": "Access Fee charged Ksh ([\\d,]+\\.?\\d*)",
    "expensePattern": "Fuliza M-Pesa amount is"
  },
  {
    "providerKey": "fuliza",
    "variantKey": "repayment",
    "name": "Fuliza repayment",
    "referencePattern": "^([A-Z0-9]{10})",
    "amountPattern": "Ksh ([\\d,]+\\.?\\d*) from your M-PESA has been used to fully pay",
    "expensePattern": "used to fully pay your outstanding Fuliza"
  },
  {
    "providerKey": "m-pesa",
    "variantKey": "international",
    "name": "M-Pesa international transfer",
    "referencePattern": "^([A-Z0-9]{10})\\s+Confirmed",
    "amountPattern": "Ksh([0-9,]+\\.\\d{2})\\s+sent",
    "recipientNamePattern": "account\\s+([A-Z0-9\\s]+?)\\s+(?:\\+|[A-Za-z])",
    "recipientPhonePattern": "account\\s+[A-Z0-9\\s]+?\\s+(\\+[0-9]+|[A-Za-z0-9.]+/[A-Za-z0-9]+)\\s+(?:US|on)",
    "dateTimePattern": "on\\s+(\\d{1,2})/(\\d{1,2})/(\\d{2})\\s+at\\s+(\\d{1,2}):(\\d{2})\\s+([AP]M)",
    "costPattern": "Transaction cost,\\s+Ksh([0-9,]+\\.\\d{2})",
    "expensePattern": "sent"
  }
];
