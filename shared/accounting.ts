// File: shared/accounting.ts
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

export function normalizeCustomerIdentity(name: string | null | undefined): string {
  return String(name ?? "")
    .trim()
    .replace(/^customer\s*-\s*/i, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function uniqueCustomerNames(names: readonly (string | null | undefined)[]): string[] {
  return [...new Set(names.map(normalizeCustomerIdentity).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function allocateOldestReceivables(
  amount: number,
  candidates: readonly {
    kind: "clinic" | "sales";
    id: string;
    date: Date | string;
    due: number;
  }[],
) {
  const timestamp = (value: Date | string) => {
    const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const ordered = [...candidates]
    .filter((candidate) => Number.isFinite(candidate.due) && candidate.due > 0.005)
    .sort(
      (a, b) => timestamp(a.date) - timestamp(b.date) || a.id.localeCompare(b.id),
    );
  const totalDue = round2(ordered.reduce((total, candidate) => total + candidate.due, 0));
  let remaining = round2(Math.max(0, amount));
  const allocations: {
    kind: "clinic" | "sales";
    id: string;
    amount: number;
  }[] = [];

  for (const candidate of ordered) {
    if (remaining <= 0.005) break;
    const applied = round2(Math.min(remaining, candidate.due));
    if (applied <= 0) continue;
    allocations.push({ kind: candidate.kind, id: candidate.id, amount: applied });
    remaining = round2(remaining - applied);
  }

  return { totalDue, allocations, remaining };
}

export function formatLedgerTypeLabel(type: string): string {
  const normalized = (type ?? "").trim().toLowerCase() as StandardLedgerType;
  if (normalized in LEDGER_TYPE_LABEL) {
    return LEDGER_TYPE_LABEL[normalized];
  }
  const cleaned = (type ?? "").trim().replace(/[_-]+/g, " ");
  return cleaned ? cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase()) : "Other";
}

/**
 * Assets and expenses grow on the debit side; liabilities, equity, and income grow on the credit side.
 * Handles both standard types and custom subtype aliases (e.g., "cash", "bank", "receivable", "cogs").
 */
export function isDebitNormal(type: string): boolean {
  const normalized = (type ?? "").trim().toLowerCase();
  if (!normalized) return true;

  if (
    normalized.includes("prepaid") ||
    normalized.includes("advance") ||
    normalized.includes("receivable") ||
    normalized.includes("debtor") ||
    normalized.includes("stock") ||
    normalized.includes("inventory") ||
    normalized.includes("cash") ||
    normalized.includes("bank")
  ) {
    return true;
  }

  if (
    normalized.includes("liab") ||
    normalized.includes("payable") ||
    normalized.includes("loan") ||
    normalized.includes("creditor") ||
    normalized.includes("equity") ||
    normalized.includes("capital") ||
    normalized.includes("reserve") ||
    normalized.includes("retained") ||
    normalized.includes("income") ||
    normalized.includes("revenue") ||
    normalized.includes("sales")
  ) {
    return false;
  }

  return (
    normalized === "asset" ||
    normalized === "expense" ||
    normalized.includes("asset") ||
    normalized.includes("expense") ||
    normalized.includes("cost") ||
    normalized.includes("purchase")
  );
}

export function isBankSubgroup(subgroup: string | null | undefined): boolean {
  const normalized = String(subgroup ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  return [
    "bank",
    "banks",
    "bank account",
    "bank accounts",
    "qr",
    "qr account",
    "qr accounts",
  ].includes(normalized);
}

export function isQrLedger(ledger: {
  name?: string | null;
  subgroup?: string | null;
}): boolean {
  const normalizedName = String(ledger.name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  const normalizedSubgroup = String(ledger.subgroup ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
  return (
    ["qr", "qr account", "qr accounts"].includes(normalizedSubgroup) ||
    ["qr", "qr account", "qr accounts"].includes(normalizedName)
  );
}

export function isCashBankLedger(ledger: {
  type?: string | null;
  subgroup?: string | null;
  isCashBank?: boolean | null;
}): boolean {
  return Boolean(
    ledger.isCashBank ||
      (String(ledger.type ?? "").trim().toLowerCase() === "asset" &&
        isBankSubgroup(ledger.subgroup)),
  );
}

/** Positive = the account's natural balance. */
export function signedBalance(type: string, debit: number, credit: number): number {
  const d = Number.isFinite(Number(debit)) ? Number(debit) : 0;
  const c = Number.isFinite(Number(credit)) ? Number(credit) : 0;
  return round2(isDebitNormal(type) ? d - c : c - d);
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
  { code: "5010", name: "Purchases", type: "expense", group: "purchase", isCashBank: false, isSystem: true },
];

export const CASH_CODE = "1000";
export const BANK_CODE = "1010";
export const PAYABLE_CODE = "2000";
export const EQUITY_CODE = "3000";
export const REVENUE_CODE = "4000";
export const EXPENSE_CODE = "5000";
export const PURCHASE_CODE = "5010";

const BANK_METHODS = new Set([
  "card",
  "pos",
  "upi",
  "bank",
  "bank_transfer",
  "mobile_banking",
  "transfer",
  "fonepay",
  "connectips",
  "esewa",
  "khalti",
  "imepay",
  "qr",
  "online",
  "cheque",
  "check",
  "neft",
  "rtgs",
]);

/** Which cash/bank account a payment method lands in. */
export function accountForMethod(method: string): string {
  const normalized = (method ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
}

export function accountForPaidFrom(paidFrom: string | null | undefined): string {
  const normalized = (paidFrom ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!normalized || normalized === "cash") return CASH_CODE;
  return BANK_METHODS.has(normalized) ? BANK_CODE : CASH_CODE;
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
  const debit = round2(
    rows.reduce((s, r) => s + (Number.isFinite(Number(r.debit)) ? Number(r.debit) : 0), 0),
  );
  const credit = round2(
    rows.reduce((s, r) => s + (Number.isFinite(Number(r.credit)) ? Number(r.credit) : 0), 0),
  );
  return { debit, credit, balanced: Math.abs(debit - credit) < 0.005 };
}

export type StockMovementInput = {
  itemId: string;
  name?: string;
  unit?: string;
  openingQty?: number;
  openingUnitCost?: number;
  fallbackUnitCost?: number;
  purchasedQty: number;
  purchasedCost: number;
  soldQty: number;
};

export type ComputedClosingStockItem = {
  itemId: string;
  name: string;
  unit: string;
  openingQty: number;
  purchasedQty: number;
  soldQty: number;
  closingQty: number;
  avgUnitCost: number;
  closingValue: number;
};

export type ActualClosingStockSummary = {
  totalClosingQty: number;
  totalClosingValue: number;
  items: ComputedClosingStockItem[];
};

function nonNegNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Calculates actual closing stock quantity and weighted-average cost valuation
 * from opening stock, purchase movements, and sales movements.
 */
export function calculateActualClosingStock(
  inputs: StockMovementInput[],
): ActualClosingStockSummary {
  let totalClosingQty = 0;
  let totalClosingValue = 0;

  const items = inputs.map((row) => {
    const openingQty = nonNegNum(row.openingQty, 0);
    const fallbackRate = nonNegNum(row.fallbackUnitCost, 0);
    const openingRate =
      row.openingUnitCost !== undefined && row.openingUnitCost !== null
        ? nonNegNum(row.openingUnitCost, fallbackRate)
        : fallbackRate;
    const openingCost = round2(openingQty * openingRate);

    const purchasedQty = nonNegNum(row.purchasedQty, 0);
    const purchasedCost = round2(nonNegNum(row.purchasedCost, 0));
    const soldQty = nonNegNum(row.soldQty, 0);

    const totalInQty = openingQty + purchasedQty;
    const totalInCost = round2(openingCost + purchasedCost);

    const rawUnitCost =
      totalInQty > 0 && totalInCost > 0
        ? totalInCost / totalInQty
        : fallbackRate;
    const avgUnitCost = round2(rawUnitCost);

    const closingQty = Math.max(0, round2(totalInQty - soldQty));
    const closingValue = round2(closingQty * rawUnitCost);

    totalClosingQty = round2(totalClosingQty + closingQty);
    totalClosingValue = round2(totalClosingValue + closingValue);

    return {
      itemId: row.itemId,
      name: row.name ?? row.itemId,
      unit: row.unit ?? "pcs",
      openingQty,
      purchasedQty,
      soldQty,
      closingQty,
      avgUnitCost,
      closingValue,
    };
  });

  return {
    totalClosingQty,
    totalClosingValue,
    items,
  };
}