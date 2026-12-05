import { expect, it } from "vitest";
import { PROVIDER_SMS_TEMPLATES } from "../../server/src/lib/providerSmsTemplates";
import { parseSmsWithTemplate } from "../utils/smsTemplateParser";

const examples = [
  ["person-sent", "SYNTH00001 Confirmed. Ksh25.00 sent to SAMPLE PERSON 0000000000 on 1/12/26 at 2:03 PM. Transaction cost, Ksh1.00", false],
  ["person-received", "SYNTH00002 Confirmed. You have received Ksh25.00 from SAMPLE PERSON 0000***000 on 1/12/26 at 2:03 PM.", true],
  ["paybill", "SYNTH00003 Confirmed. Ksh25.00 sent to SAMPLE POWER for account DEMO on 1/12/26 at 2:03 PM. Transaction cost, Ksh1.00", false],
  ["merchant", "SYNTH00004 Confirmed. Ksh25.00 paid to SAMPLE SHOP on 1/12/26 at 2:03 PM. Transaction cost, Ksh1.00", false],
  ["withdrawal", "SYNTH00005 Confirmed. Withdraw Ksh25.00 on 1/12/26 at 2:03 PM from 0 - SAMPLE AGENT New M-PESA Balance. Transaction cost, Ksh1.00", true],
  ["card", "Auth for card KES 25.00, at SAMPLE SHOP on 2026-12-01 14:03:04. Ref:0", false],
  ["advance", "SYNTH00007 Fuliza M-Pesa amount is Ksh 25.00. Access Fee charged Ksh 1.00.", false],
  ["repayment", "SYNTH00008 Ksh 25.00 from your M-PESA has been used to fully pay your outstanding Fuliza", false],
  ["international", "SYNTH00009 Confirmed. Ksh25.00 sent to account SAMPLE +12025550100 US on 1/12/26 at 2:03 PM. Transaction cost, Ksh1.00", false],
] as const;

it.each(examples)("parses the fictional %s message", (variantKey, sample, isIncome) => {
  const template = PROVIDER_SMS_TEMPLATES.find((candidate) => candidate.variantKey === variantKey);
  expect(template).toBeDefined();
  const parsed = parseSmsWithTemplate(sample, {
    ...template!,
    name: template!.name,
    referencePattern: template!.referencePattern ?? undefined,
    amountPattern: template!.amountPattern ?? undefined,
    recipientNamePattern: template!.recipientNamePattern ?? undefined,
    recipientPhonePattern: template!.recipientPhonePattern ?? undefined,
    dateTimePattern: template!.dateTimePattern ?? undefined,
    costPattern: template!.costPattern ?? undefined,
    incomePattern: template!.incomePattern ?? undefined,
    expensePattern: template!.expensePattern ?? undefined,
    description: undefined,
    isActive: true,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
  expect(parsed).toMatchObject({ amount: "25.00", isIncome });
  if (variantKey === "international") {
    expect(parsed).toMatchObject({ reference: "SYNTH00009", date: "12-01-2026", time: "14:03", cost: "1.00" });
  }
});
