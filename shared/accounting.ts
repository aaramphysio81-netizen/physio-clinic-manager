// Shared double-entry accounting rules — used by the server (posting, balances)
// and the client (labels, signs, formatting). One place decides what a debit
// means, so the dashboard and the trial balance can never disagree.

export type StandardLedgerType = "asset" | "liability" | "equity" | "income" | "expense";
// Allows any custom/other type string while keeping autocomplete for standard types.
export type LedgerType = StandardLedgerType | (string & {});

export const STANDARD_LEDGER_TYPES: readonly StandardLedgerType[] = [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
] as const;

export const LEDGER_TYPE_LABEL: Record<StandardLedgerType, string> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Income",
  expense: "Expense",
};

export function formatLedgerTypeLabel(type: string): string {
  const normalized = type.trim().toLowerCase() as StandardLedgerType;
  if (normalized in LEDGER_TYPE_LABEL) {
    return LEDGER_TYPE_LABEL[normalized];
  }
  const cleaned = type.trim().replace(/[_-]+/g, " ");
  return cleaned ? cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase()) : "Other";
}

/** Assets and expenses grow on the debit side; the rest grow on the credit side. */
export function isDebitNormal(type: string): boolean {
  const normalized = type.trim().toLowerCase();
  return normalized === "asset" || normalized === "expense";
}

/** Positive = the account's natural balance. */
export function signedBalance(type: string, debit: number, credit: number): number {
  const d = Number(debit) || 0;
  const c = Number(credit) || 0;
  return isDebitNormal(type) ? d - c : c - d;
}

/** The chart of accounts every clinic starts with. Codes are stable. */
export const DEFAULT_CHART: {
  code: string;
  name: string;
  type: StandardLedgerType;
  group: string;
  isCashBank: boolean;
  isSystem: boolean;
}[] = [
  { code: "1000", name: "Cash in Hand", type: "asset", group: "cash", isCashBank: true, isSystem: true },
  { code: "1010", name: "Bank Account", type: "asset", group: "bank", isCashBank: true, isSystem: true },
  { code: "2000", name: "Accounts Payable", type: "liability", group: "payable", isCashBank: false, isSystem: true },
  { code: "3000", name: "Owner's Equity", type: "equity", group: "equity", isCashBank: false, isSystem: true },
  { code: "4000", name: "Patient Revenue", type: "income", group: "revenue", isCashBank: false, isSystem: true },
  { code: "5000", name: "Clinic Expenses", type: "expense", group: "expense", isCashBank: false, isSystem: true },
];

export const CASH_CODE = "1000";
export const BANK_CODE = "1010";
export const PAYABLE_CODE = "2000";
export const EQUITY_CODE = "3000";
export const REVENUE_CODE = "4000";
export const EXPENSE_CODE = "5000";

const BANK_METHODS = new Set([
  "card",
  "upi",
  "bank",
  "bank_transfer",
  "transfer",
  "fonepay",
  "connectips",
  "qr",
]);

/** Which cash/bank account a payment method lands in. */
export function accountForMethod(method: string): string {
  const normalized = (method ?? "").trim().toLowerCase();
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
}

export function accountForPaidFrom(paidFrom: string | null | undefined): string {
  return (paidFrom ?? "").trim().toLowerCase() === "bank" ? BANK_CODE : CASH_CODE;
}

export const LIABILITY_KINDS = [
  "Loan",
  "Supplier payable",
  "Rent payable",
  "Salary payable",
  "Equipment finance",
  "Other",
] as const;

export type TrialRow = {
  ledgerId: string;
  code: string;
  name: string;
  type: LedgerType;
  debit: number;
  credit: number;
  balance: number;
};

/** A trial balance is only meaningful when both columns agree. */
export function trialTotals(rows: TrialRow[]): { debit: number; credit: number; balanced: boolean } {
  const debit = Math.round(rows.reduce((s, r) => s + r.debit, 0) * 100) / 100;
  const credit = Math.round(rows.reduce((s, r) => s + r.credit, 0) * 100) / 100;
  return { debit, credit, balanced: Math.abs(debit - credit) < 0.005 };
}