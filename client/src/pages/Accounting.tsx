import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronRight,
  Download,
  Landmark,
  Loader2,
  Pencil,
  PieChart,
  Plus,
  Printer,
  ReceiptText,
  Scale,
  ScrollText,
  Trash2,
  Users,
  Wallet,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Field, Panel, Pill, SkeletonList } from "@/components/clinic/ui";
import { Select, Textarea } from "@/components/clinic/form";
import { Modal } from "@/components/clinic/Modal";
import { NepaliCalendarDateInput } from "@/components/clinic/NepaliCalendarDateInput";
import {
  BS_MONTH_DAYS,
  BS_MONTHS_EN,
  BS_YEARS,
  EXPENSE_CATEGORIES,
  adToBs,
  bsToAd,
  formatDate,
  formatNepaliDate,
  money,
  todayISO,
} from "@shared/clinic";
import {
  formatLedgerTypeLabel,
  EXPENSE_CODE,
  isCashBankLedger,
  LEDGER_TYPE_LABEL,
  LIABILITY_KINDS,
  PURCHASE_CODE,
  REVENUE_CODE,
  STANDARD_LEDGER_TYPES,
  type ActualClosingStockSummary,
  type LedgerType,
  type StandardLedgerType,
} from "@shared/accounting";
import { canEditPostedEntries, canPerformActivity } from "@shared/constants";

type FigureKey = "sales" | "receivable" | "expenses" | "payable" | "cashbank";
type Tab = "dashboard" | "pnl" | "balancesheet" | "ledgers" | "vouchers" | "trial";
type VoucherKind = "sales" | "purchase" | "payment" | "receipt" | "contra" | "journal";
type VoucherFilter = "all" | VoucherKind;
type FiscalYearOption = "ALL" | `${number}/${string}`;

type JournalEntryLine = {
  code: string;
  name: string;
  debit: number;
  credit: number;
  memo?: string | null;
};

type JournalEntryRecord = {
  id: string;
  sourceId?: string;
  entryNo: string;
  entryDate: string;
  description: string;
  sourceType?: string;
  lines: JournalEntryLine[];
};

type CombinedSalesRow = {
  id: string;
  source: "clinic" | "sales_purchase";
  refNo: string;
  customerName: string;
  subLabel: string;
  issuedAt: string;
  fiscalYear: string | null;
  total: number;
  due: number;
};

type CombinedCustomerReceivable = {
  key: string;
  customerName: string;
  customerPhone?: string | null;
  patientId?: string | null;
  patientCode?: string | null;
  clinicDue: number;
  salesDue: number;
  totalDue: number;
  clinicBillCount: number;
  salesBillCount: number;
};

type SupplierDueItem = {
  key: string;
  supplierName: string;
  due: number;
  billCount: number;
  ledgerId: string | null;
  ledgerCode: string | null;
  ledgerName: string | null;
};

export type PrintableVoucher = {
  voucherType: string;
  entryNo?: string;
  date: string;
  description: string;
  notes?: string | null;
  lines: {
    code?: string;
    account: string;
    debit: number;
    credit: number;
  }[];
};

type Balance = {
  id: string;
  code: string;
  name: string;
  type: LedgerType;
  group: string | null;
  subgroup: string | null;
  isCashBank: boolean;
  isSystem: boolean;
  isBlocked: boolean;
  debit: number;
  credit: number;
  activityCount?: number;
  balance: number;
};

type LedgerPickerOption = Pick<Balance, "id" | "code" | "name" | "type" | "group"> & {
  balance?: number;
};

const DEFAULT_LEDGER_SUBGROUPS = [
  "Patients",
  "Suppliers",
  "Staff",
  "Cash and Bank",
  "Fixed Assets",
  "Other Assets",
  "Payables",
  "Equity",
  "Revenue",
  "Expenses",
  "Purchases",
  "Other",
];

function ledgerSubgroupLabel(balance: Pick<Balance, "group" | "subgroup">) {
  const subgroup = balance.subgroup?.trim() || balance.group?.trim() || "Other";
  const normalized = subgroup.toLowerCase();
  if (normalized === "customer" || normalized === "patient" || normalized === "patients") return "Patients";
  if (normalized === "supplier" || normalized === "suppliers") return "Suppliers";
  return subgroup.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

type PurchaseRecord = {
  id: string;
  purchaseNo?: string | null;
  billNo?: string | null;
  invoiceNo?: string | null;
  supplierName?: string | null;
  vendorName?: string | null;
  partyName?: string | null;
  supplierPhone?: string | null;
  ledgerId?: string | null;
  supplierLedgerId?: string | null;
  paymentMode?: string | null;
  paymentMethod?: string | null;
  paidFrom?: string | null;
  method?: string | null;
  dueAmount?: number | string | null;
  balanceDue?: number | string | null;
  due?: number | string | null;
  balance?: number | string | null;
  amountDue?: number | string | null;
  pendingAmount?: number | string | null;
  remainingAmount?: number | string | null;
  purchasedAt?: string | Date | null;
  total?: number | string | null;
  totalAmount?: number | string | null;
  grandTotal?: number | string | null;
  amount?: number | string | null;
  subtotal?: number | string | null;
  paidAmount?: number | string | null;
  amountPaid?: number | string | null;
  paid?: number | string | null;
  status?: string | null;
  billDate?: string | Date | null;
  date?: string | Date | null;
  createdAt?: string | Date | null;
};

type PurchaseReturnRecord = {
  id: string;
  returnNo: string;
  purchaseNo?: string | null;
  supplierName?: string | null;
  returnedAt?: string | Date | null;
  refundMethod?: string | null;
  total?: number | string | null;
  notes?: string | null;
};

type StockCatalogItem = {
  id?: string | null;
  itemId?: string | null;
  name?: string | null;
  itemName?: string | null;
  openingQty?: number | string | null;
  openingStock?: number | string | null;
  openingUnitCost?: number | string | null;
  unitCost?: number | string | null;
  costPrice?: number | string | null;
  purchasePrice?: number | string | null;
  rate?: number | string | null;
  price?: number | string | null;
  unit?: string | null;
};

type AccountingQueryOpts = {
  staleTime?: number;
  refetchOnWindowFocus?: boolean;
  enabled?: boolean;
};

type SalesPurchaseRouterShape = {
  overview?: { invalidate?: () => Promise<unknown> | void };
  listPurchases?: {
    invalidate?: () => Promise<unknown> | void;
    useQuery?: (
      input?: undefined,
      opts?: AccountingQueryOpts,
    ) => {
      data?: unknown;
      isLoading?: boolean;
      error?: { message: string } | null;
      refetch?: () => void;
    };
  };
  listPurchaseReturns?: {
    invalidate?: () => Promise<unknown> | void;
    useQuery?: (
      input?: undefined,
      opts?: AccountingQueryOpts,
    ) => {
      data?: PurchaseReturnRecord[];
      isLoading?: boolean;
      error?: { message: string } | null;
      refetch?: () => void;
    };
  };
  listItems?: {
    invalidate?: () => Promise<unknown> | void;
    useQuery?: (
      input?: undefined,
      opts?: AccountingQueryOpts,
    ) => {
      data?: unknown;
      isLoading?: boolean;
      error?: { message: string } | null;
      refetch?: () => void;
    };
  };
};

type RemoveAllExpensesInput = {
  allFiscalYears?: boolean;
  fiscalYear?: string;
  idempotencyKey?: string;
};

type RemoveAllExpensesResult = {
  deletedCount?: number;
};

const TABS: { key: Tab; label: string; icon: typeof Wallet }[] = [
  { key: "dashboard", label: "Dashboard", icon: Calculator },
  { key: "pnl", label: "Trading & P&L", icon: PieChart },
  { key: "balancesheet", label: "Balance Sheet", icon: Landmark },
  { key: "ledgers", label: "Ledgers", icon: BookOpen },
  { key: "vouchers", label: "Vouchers", icon: ScrollText },
  { key: "trial", label: "Trial balance", icon: Scale },
];

const VOUCHER_META: Record<
  VoucherKind,
  { prefix: string; label: string; shortLabel: string; badgeClass: string }
> = {
  sales: {
    prefix: "SV",
    label: "Sales Voucher",
    shortLabel: "Sales Voucher",
    badgeClass: "bg-sky-100 text-sky-800 ring-sky-200",
  },
  purchase: {
    prefix: "PV",
    label: "Purchase Voucher",
    shortLabel: "Purchase Voucher",
    badgeClass: "bg-indigo-100 text-indigo-800 ring-indigo-200",
  },
  payment: {
    prefix: "PMT",
    label: "Payment Voucher",
    shortLabel: "Payment Voucher",
    badgeClass: "bg-rose-100 text-rose-800 ring-rose-200",
  },
  receipt: {
    prefix: "RCT",
    label: "Receipt Voucher",
    shortLabel: "Receipt Voucher",
    badgeClass: "bg-emerald-100 text-emerald-800 ring-emerald-200",
  },
  contra: {
    prefix: "CV",
    label: "Contra Voucher",
    shortLabel: "Contra",
    badgeClass: "bg-amber-100 text-amber-800 ring-amber-200",
  },
  journal: {
    prefix: "JV",
    label: "Journal Voucher",
    shortLabel: "Journal",
    badgeClass: "bg-slate-100 text-slate-800 ring-slate-200",
  },
};

const VOUCHER_FILTERS: { key: VoucherFilter; label: string }[] = [
  { key: "all", label: "All Vouchers" },
  { key: "sales", label: "Sales Voucher" },
  { key: "purchase", label: "Purchase Voucher" },
  { key: "payment", label: "Payment Voucher" },
  { key: "receipt", label: "Receipt Voucher" },
  { key: "contra", label: "Contra" },
  { key: "journal", label: "Journal" },
];

const STANDARD_QUERY_OPTIONS: AccountingQueryOpts = {
  staleTime: 20_000,
  refetchOnWindowFocus: false,
};

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function hasNonZeroBalance(val: unknown): boolean {
  return Math.abs(Number(val ?? 0)) >= 0.005;
}

function isClosingOrStockLedger(b: Balance): boolean {
  const code = String(b.code ?? "").trim();
  const name = String(b.name ?? "").trim().toLowerCase();
  const group = String(b.group ?? "").trim().toLowerCase();
  return (
    code === "1200" ||
    /\b(closing stock|opening stock|stock[- ]in[- ]hand|inventory|stock)\b/.test(name) ||
    /\b(closing_stock|closing stock|stock|inventory)\b/.test(group)
  );
}

function isReceivableLedger(b: Balance): boolean {
  const code = String(b.code ?? "").trim();
  const name = String(b.name ?? "").trim().toLowerCase();
  const group = String(b.group ?? "").trim().toLowerCase();
  return (
    code === "1011" ||
    /\b(receivable|accounts receivable|customer|debtor)\b/.test(name) ||
    /\b(receivable|accounts_receivable|customer|debtor)\b/.test(group)
  );
}

function isPurchaseLedgerEntry(b: Pick<Balance, "code" | "name" | "group">): boolean {
  const code = String(b.code ?? "").trim().toUpperCase();
  const name = String(b.name ?? "").trim().toLowerCase();
  const group = String(b.group ?? "").trim().toLowerCase();
  return (
    code === PURCHASE_CODE.toUpperCase() ||
    code.startsWith("PUR-") ||
    code.startsWith("PV-") ||
    /\b(purchase|purchases|cost of goods|cogs|trading_purchase)\b/.test(name) ||
    /\b(purchase|purchases|cost_of_goods|cogs|trading_purchase)\b/.test(group)
  );
}

function isPurchaseExpenseRecord(expense: {
  category?: string | null;
  description?: string | null;
}): boolean {
  const cat = String(expense.category ?? "").trim().toLowerCase();
  const desc = String(expense.description ?? "").trim().toLowerCase();
  return (
    /\b(purchase|purchases|purchase bill|stock purchase|cogs|cost of goods)\b/.test(cat) ||
    /\b(purchase bill|supplier purchase|stock purchase|pv-|pur-)\b/.test(desc)
  );
}

function resolveExpenseVoucherAccount(
  category: string | null | undefined,
  balances: LedgerPickerOption[],
  expenseLedgerId?: string | null,
): { code?: string; account: string } {
  const cleanCategory = String(category ?? "").trim();
  const lowerCategory = cleanCategory.toLowerCase();

  const selectedExpenseLedger = expenseLedgerId
    ? balances.find((b) => b.id === expenseLedgerId && b.type === "expense")
    : undefined;
  if (selectedExpenseLedger) {
    return { code: selectedExpenseLedger.code, account: selectedExpenseLedger.name };
  }

  const isPurchase = /\b(purchase|purchases|stock|inventory|cogs|cost of goods)\b/.test(
    lowerCategory,
  );

  if (isPurchase) {
    const purchaseLedger = balances.find(
      (b) => b.type === "expense" && isPurchaseLedgerEntry(b),
    );
    if (purchaseLedger) {
      return { code: purchaseLedger.code, account: purchaseLedger.name };
    }
    return { code: PURCHASE_CODE, account: cleanCategory || "Purchases" };
  }

  if (cleanCategory) {
    const matchedLedger = balances.find(
      (b) => b.type === "expense" && b.name.trim().toLowerCase() === lowerCategory,
    );
    if (matchedLedger) {
      return { code: matchedLedger.code, account: matchedLedger.name };
    }
    return { code: "5000", account: cleanCategory };
  }

  return { code: "5000", account: "Clinic Expenses" };
}

function normalizeVoucherLineForDisplay(
  line: JournalEntryLine,
  kind: VoucherKind,
  purchaseLedger?: Balance,
  sourceType?: string,
): JournalEntryLine {
  const expenseName = String(line.memo ?? "").trim();
  if (
    sourceType === "expense" &&
    line.debit > 0 &&
    String(line.code ?? "").trim() === EXPENSE_CODE &&
    expenseName
  ) {
    return { ...line, name: expenseName };
  }

  const isClinicExpensesPlaceholder =
    String(line.code ?? "").trim() === "5000" &&
    String(line.name ?? "").trim().toLowerCase() === "clinic expenses";

  if (kind === "purchase" && line.debit > 0 && isClinicExpensesPlaceholder) {
    return {
      ...line,
      code: purchaseLedger?.code ?? PURCHASE_CODE,
      name: purchaseLedger?.name ?? "Purchases",
    };
  }

  return line;
}

function formatVoucherNumber(entryNo: string | undefined, kind: VoucherKind): string {
  const prefix = VOUCHER_META[kind].prefix;
  const raw = String(entryNo ?? "").trim();

  if (!raw) return `${prefix}-0000`;

  const numMatch = raw.match(/(\d+)$/);
  if (numMatch) {
    const padded = numMatch[1].padStart(4, "0");
    return `${prefix}-${padded}`;
  }

  return `${prefix}-${raw.toUpperCase()}`;
}

function isCashOrBankLine(line: JournalEntryLine): boolean {
  const code = String(line.code ?? "").trim();
  const name = String(line.name ?? "").trim().toLowerCase();
  return (
    code === "1000" ||
    code === "1010" ||
    /\b(cash|bank)\b/.test(name) ||
    name.includes("cash in hand") ||
    name.includes("bank account")
  );
}

function isIncomeLine(line: JournalEntryLine): boolean {
  const code = String(line.code ?? "").trim();
  const name = String(line.name ?? "").trim().toLowerCase();
  return (
    code.startsWith("4") ||
    /\b(sales|revenue|income|consultation|therapy|opd|service fee)\b/.test(name)
  );
}

function isPurchaseOrStockLine(line: JournalEntryLine): boolean {
  const code = String(line.code ?? "").trim();
  const name = String(line.name ?? "").trim().toLowerCase();
  return (
    code === PURCHASE_CODE ||
    /\b(purchase|purchases|stock|inventory|supplies|supplier)\b/.test(name) ||
    (code.startsWith("12") && name.includes("stock"))
  );
}

function classifyJournalVoucher(entry: JournalEntryRecord): VoucherKind {
  const ref = String(entry.entryNo ?? "").trim().toUpperCase();
  const desc = String(entry.description ?? "").trim().toLowerCase();
  const lines = entry.lines ?? [];
  const sourceType = String(entry.sourceType ?? "").trim().toLowerCase();

  if (sourceType === "manual") {
    const sourceKind = String(entry.sourceId ?? "").match(/^manual:(payment|receipt|contra|journal):/)?.[1];
    if (sourceKind === "payment" || sourceKind === "receipt" || sourceKind === "contra" || sourceKind === "journal") {
      return sourceKind;
    }
    return "journal";
  }

  if (sourceType === "expense") {
    const hasCashCredit = lines.some(
      (line) => isCashOrBankLine(line) && Number(line.credit) > 0,
    );
    const hasCashDebit = lines.some(
      (line) => isCashOrBankLine(line) && Number(line.debit) > 0,
    );
    if (!hasCashCredit && !hasCashDebit) return "journal";
    return "payment";
  }

  if (sourceType === "transfer") {
    return "contra";
  }

  if (
    ref.startsWith("SV-") ||
    ref.startsWith("SLS-") ||
    ref.startsWith("SALE-") ||
    ref.startsWith("INV-") ||
    ref.startsWith("BILL-") ||
    /\b(sales bill|sale bill|sales invoice|customer sale|clinic bill|invoice)\b/.test(desc)
  ) {
    return "sales";
  }

  if (
    ref.startsWith("PV-") ||
    ref.startsWith("PUR-") ||
    ref.startsWith("PO-") ||
    /\b(purchase bill|supplier purchase|stock purchase|items purchased|purchased from)\b/.test(desc)
  ) {
    return "purchase";
  }

  let hasCashDebit = false;
  let hasCashCredit = false;
  for (const l of lines) {
    if (!isCashOrBankLine(l)) continue;
    if (l.debit > 0) hasCashDebit = true;
    if (l.credit > 0) hasCashCredit = true;
  }

  if (
    ref.startsWith("CV-") ||
    ref.startsWith("CNT-") ||
    ref.startsWith("TRF-") ||
    /\b(contra|transfer from|transfer to|cash\s*↔\s*bank|cash to bank|bank to cash|cash deposit|bank withdrawal)\b/.test(desc) ||
    (hasCashDebit && hasCashCredit)
  ) {
    return "contra";
  }

  if (
    ref.startsWith("RCT-") ||
    ref.startsWith("RCPT-") ||
    ref.startsWith("REC-") ||
    /\b(receipt|received from|collection|receivable|due settled|payment received)\b/.test(desc) ||
    (hasCashDebit && !hasCashCredit)
  ) {
    if (desc.includes("opening balance")) return "journal";
    return "receipt";
  }

  if (
    ref.startsWith("PAY-") ||
    ref.startsWith("PMT-") ||
    /\b(payment|paid to|settlement|liability settlement|expense —|expense-|salary|rent paid)\b/.test(desc) ||
    (hasCashCredit && !hasCashDebit)
  ) {
    if (desc.includes("opening balance")) return "journal";
    return "payment";
  }

  const hasIncomeCredit = lines.some((l) => isIncomeLine(l) && l.credit > 0);
  if (hasIncomeCredit && !hasCashDebit) {
    return "sales";
  }

  const hasPurchaseDebit = lines.some((l) => isPurchaseOrStockLine(l) && l.debit > 0);
  if (hasPurchaseDebit && !hasCashCredit) {
    return "purchase";
  }

  return "journal";
}

function buildPerTypeVoucherNumbers(
  entries: JournalEntryRecord[],
): Map<string, { kind: VoucherKind; voucherNo: string }> {
  const chronological = [...entries].sort((a, b) => {
    const dateCmp = String(a.entryDate ?? "").localeCompare(String(b.entryDate ?? ""));
    if (dateCmp !== 0) return dateCmp;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });

  const counters: Record<VoucherKind, number> = {
    sales: 0,
    purchase: 0,
    payment: 0,
    receipt: 0,
    contra: 0,
    journal: 0,
  };

  const map = new Map<string, { kind: VoucherKind; voucherNo: string }>();

  for (const entry of chronological) {
    const kind = classifyJournalVoucher(entry);
    counters[kind] += 1;
    const prefix = VOUCHER_META[kind].prefix;
    const seq = String(counters[kind]).padStart(4, "0");
    map.set(entry.id, {
      kind,
      voucherNo: `${prefix}-${seq}`,
    });
  }

  return map;
}

function formatFyLabel(startBsYear: number): `${number}/${string}` {
  const nextShort = String((startBsYear + 1) % 100).padStart(2, "0");
  return `${startBsYear}/${nextShort}`;
}

function getBsFiscalYearForDate(dateVal: unknown): `${number}/${string}` | null {
  if (dateVal == null) return null;
  const raw = String(dateVal).trim();
  if (!raw || raw === "undefined" || raw === "null") return null;

  const bsMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (bsMatch && Number(bsMatch[1]) >= 2070 && Number(bsMatch[1]) <= 2100) {
    const year = Number(bsMatch[1]);
    const month = Number(bsMatch[2]);
    const startYear = month >= 4 ? year : year - 1;
    return formatFyLabel(startYear);
  }

  const adIso = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(adIso)) return null;
  const bs = adToBs(adIso);
  if (!bs) return null;
  const startYear = bs.month >= 4 ? bs.year : bs.year - 1;
  return formatFyLabel(startYear);
}

function matchesDateFiscalYear(
  dateVal: unknown,
  fiscalYear: FiscalYearOption,
  hasManualFySelection: boolean,
): boolean {
  if (fiscalYear === "ALL" || !hasManualFySelection) return true;
  const rowFy = getBsFiscalYearForDate(dateVal);
  if (!rowFy) return true;
  return rowFy === fiscalYear;
}

const DEFAULT_FY: `${number}/${string}` = getBsFiscalYearForDate(todayISO()) ?? "2083/84";

const AVAILABLE_FYS: `${number}/${string}`[] = Array.from(
  new Set([
    formatFyLabel(2081),
    formatFyLabel(2082),
    formatFyLabel(2083),
    formatFyLabel(2084),
    DEFAULT_FY,
  ]),
).sort() as `${number}/${string}`[];

function parseNumeric(val: unknown): number {
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "string" && val.trim() !== "") {
    const cleaned = val.replace(/,/g, "").trim();
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function safeFormatDate(val: unknown): string | null {
  if (val == null) return null;
  const rawStr = String(val).trim();
  if (!rawStr || rawStr === "undefined" || rawStr === "null") return null;
  const formatted = formatDate(rawStr);
  if (!formatted || formatted === "undefined" || formatted === "null" || formatted === "Invalid Date") {
    return null;
  }
  return formatted;
}

function getClinicBillDue(bill: unknown): number {
  const rawBill = (bill ?? {}) as Record<string, unknown>;
  const totalVal =
    rawBill.totalAmount ??
    rawBill.grandTotal ??
    rawBill.netAmount ??
    rawBill.total ??
    rawBill.amount;
  const paidVal =
    rawBill.paidAmount ??
    rawBill.amountPaid ??
    rawBill.paid ??
    rawBill.receivedAmount;
  const explicitDue =
    rawBill.balanceDue ??
    rawBill.dueAmount ??
    rawBill.balance ??
    rawBill.due ??
    rawBill.amountDue ??
    rawBill.pendingAmount ??
    rawBill.remainingAmount;

  const derivedRemaining =
    totalVal != null && paidVal != null ? parseNumeric(totalVal) - parseNumeric(paidVal) : 0;

  let due = Math.max(0, explicitDue != null ? parseNumeric(explicitDue) : derivedRemaining);

  const statusNorm = String(rawBill.status ?? "").trim().toLowerCase();
  if (due <= 0.005 && ["unpaid", "partial", "partially_paid", "due", "pending"].includes(statusNorm)) {
    due = Math.max(0, totalVal != null ? parseNumeric(totalVal) - parseNumeric(paidVal ?? 0) : 0);
  }

  return due;
}

function extractPurchaseArray(payload: unknown): PurchaseRecord[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is PurchaseRecord => Boolean(item) && typeof item === "object",
    );
  }
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    const candidate = rec.purchases ?? rec.items ?? rec.rows ?? rec.data;
    if (Array.isArray(candidate)) {
      return candidate.filter(
        (item): item is PurchaseRecord => Boolean(item) && typeof item === "object",
      );
    }
  }
  return [];
}

function extractStockItemsArray(payload: unknown): StockCatalogItem[] {
  if (Array.isArray(payload)) {
    return payload.filter(
      (item): item is StockCatalogItem => Boolean(item) && typeof item === "object",
    );
  }
  if (payload && typeof payload === "object") {
    const rec = payload as Record<string, unknown>;
    const candidate = rec.items ?? rec.stockItems ?? rec.rows ?? rec.data;
    if (Array.isArray(candidate)) {
      return candidate.filter(
        (item): item is StockCatalogItem => Boolean(item) && typeof item === "object",
      );
    }
  }
  return [];
}

function getPurchaseDue(purchase: PurchaseRecord): number {
  const statusNorm = String(purchase.status ?? "").trim().toLowerCase();
  const modeNorm = String(
    purchase.paymentMode ??
      purchase.paymentMethod ??
      purchase.paidFrom ??
      purchase.method ??
      "",
  )
    .trim()
    .toLowerCase();

  if (["paid", "settled", "completed", "cleared"].includes(statusNorm)) {
    return 0;
  }

  const totalVal =
    purchase.totalAmount ??
    purchase.grandTotal ??
    purchase.total ??
    purchase.amount ??
    purchase.subtotal;
  const paidVal = purchase.paidAmount ?? purchase.amountPaid ?? purchase.paid;

  const hasTotal =
    totalVal !== undefined && totalVal !== null && String(totalVal).trim() !== "";
  const hasPaid =
    paidVal !== undefined && paidVal !== null && String(paidVal).trim() !== "";

  const explicitDue =
    purchase.dueAmount ??
    purchase.balanceDue ??
    purchase.due ??
    purchase.balance ??
    purchase.amountDue ??
    purchase.pendingAmount ??
    purchase.remainingAmount;

  const hasExplicitDue =
    explicitDue !== undefined && explicitDue !== null && String(explicitDue).trim() !== "";
  const explicitDueNum = hasExplicitDue
    ? roundMoney(Math.max(0, parseNumeric(explicitDue)))
    : 0;

  const isCashMode =
    modeNorm === "cash" ||
    modeNorm === "cash_in_hand" ||
    modeNorm === "cash in hand" ||
    statusNorm === "cash";

  if (isCashMode) {
    return hasExplicitDue && explicitDueNum > 0.005 ? explicitDueNum : 0;
  }

  if (hasTotal && hasPaid) {
    return roundMoney(
      Math.max(0, parseNumeric(totalVal) - parseNumeric(paidVal)),
    );
  }

  if (hasExplicitDue) {
    return explicitDueNum;
  }

  const isCreditOrUnpaid =
    [
      "credit",
      "on_credit",
      "on credit",
      "unpaid",
      "due",
      "pending",
      "partial",
      "partially_paid",
    ].includes(modeNorm) ||
    [
      "credit",
      "unpaid",
      "due",
      "pending",
      "partial",
      "partially_paid",
    ].includes(statusNorm);

  if (hasTotal && isCreditOrUnpaid) {
    return roundMoney(Math.max(0, parseNumeric(totalVal)));
  }

  return 0;
}

function NepaliDateInput({
  value,
  onChange,
  max,
}: {
  value: string;
  onChange: (adIso: string) => void;
  max?: string;
}) {
  const fallbackBs = adToBs(todayISO()) ?? { year: 2083, month: 8, day: 20 };
  const currentBs = (value ? adToBs(value) : null) ?? fallbackBs;
  const monthDays = BS_MONTH_DAYS[currentBs.year]?.[currentBs.month - 1] ?? 30;

  function commit(year: number, month: number, day: number) {
    const maxForMonth = BS_MONTH_DAYS[year]?.[month - 1] ?? 30;
    const safeDay = Math.min(Math.max(1, day), maxForMonth);
    let ad = bsToAd(year, month, safeDay);
    if (!ad) return;
    if (max && ad > max) ad = max;
    onChange(ad);
  }

  return (
    <div className="grid grid-cols-12 gap-1.5">
      <select
        aria-label="Nepali Year (BS)"
        value={currentBs.year}
        onChange={(e) => commit(Number(e.target.value), currentBs.month, currentBs.day)}
        className="col-span-4 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {BS_YEARS.map((y) => (
          <option key={y} value={y}>
            {y} BS
          </option>
        ))}
      </select>

      <select
        aria-label="Nepali Month (BS)"
        value={currentBs.month}
        onChange={(e) => commit(currentBs.year, Number(e.target.value), currentBs.day)}
        className="col-span-5 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {BS_MONTHS_EN.map((mName, idx) => (
          <option key={mName} value={idx + 1}>
            {mName}
          </option>
        ))}
      </select>

      <select
        aria-label="Nepali Day (BS)"
        value={Math.min(currentBs.day, monthDays)}
        onChange={(e) => commit(currentBs.year, currentBs.month, Number(e.target.value))}
        className="col-span-3 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {Array.from({ length: monthDays }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>
            {String(d).padStart(2, "0")}
          </option>
        ))}
      </select>
    </div>
  );
}

function ClearAllExpensesModal({
  expenseCount,
  totalAmount,
  currency,
  fiscalYear,
  fiscalYearLabel,
  onClose,
  onCleared,
}: {
  expenseCount: number;
  totalAmount: number;
  currency: string;
  fiscalYear: FiscalYearOption;
  fiscalYearLabel: string;
  onClose: () => void;
  onCleared: (deletedCount: number) => void;
}) {
  const [allFiscalYears, setAllFiscalYears] = useState(fiscalYear === "ALL");
  const [confirmText, setConfirmText] = useState("");
  const [error, setError] = useState<string | null>(null);

  const expensesRouter = trpc.expenses as unknown as {
    removeAll?: {
      useMutation: (opts: {
        onSuccess: (res: RemoveAllExpensesResult | undefined) => void;
        onError: (e: { message: string }) => void;
      }) => {
        isPending: boolean;
        mutate: (input: RemoveAllExpensesInput) => void;
      };
    };
  };

  const removeAllMutation = expensesRouter.removeAll?.useMutation?.({
    onSuccess: (res) => {
      const count =
        typeof res?.deletedCount === "number" ? res.deletedCount : expenseCount;
      onClose();
      onCleared(count);
    },
    onError: (e) => setError(e.message),
  });

  const canConfirm =
    confirmText.trim().toUpperCase() === "CLEAR" &&
    Boolean(removeAllMutation) &&
    !removeAllMutation?.isPending;

  function handleConfirm() {
    setError(null);
    if (confirmText.trim().toUpperCase() !== "CLEAR") {
      setError('Type "CLEAR" to confirm deleting expenses.');
      return;
    }
    if (!removeAllMutation) {
      setError("trpc.expenses.removeAll is not available on the server router.");
      return;
    }

    removeAllMutation.mutate({
      allFiscalYears,
      fiscalYear: allFiscalYears || fiscalYear === "ALL" ? undefined : fiscalYear,
      idempotencyKey: `clear-expenses-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    });
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!removeAllMutation?.isPending) onClose();
      }}
      title="Clear all expenses?"
      description={
        allFiscalYears
          ? "Permanently deletes expense entries across all fiscal years and reverses their ledger postings."
          : `Permanently deletes ${expenseCount} expense ${expenseCount === 1 ? "entry" : "entries"} (${money(totalAmount, currency)}) in ${fiscalYearLabel} and reverses their ledger postings.`
      }
      footer={
        <div className="flex gap-2">
          <Button
            type="button"
            variant="ghost"
            className="flex-1"
            onClick={onClose}
            disabled={removeAllMutation?.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="flex-[1.5]"
            disabled={!canConfirm}
            onClick={handleConfirm}
          >
            {removeAllMutation?.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Trash2 className="size-4" />
            )}
            Clear All Expenses
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/80 p-3 text-xs text-rose-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-700" />
          <div className="space-y-1">
            <p className="font-semibold">This action cannot be undone</p>
            <p className="text-[0.7rem] text-rose-700">
              Expense vouchers, cash/bank outflows, and liability payables posted by these expenses will be removed/reversed.
            </p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border/85 bg-muted/25 px-3 py-2.5 text-xs font-medium">
          <input
            type="checkbox"
            checked={allFiscalYears}
            onChange={(e) => setAllFiscalYears(e.target.checked)}
            disabled={removeAllMutation?.isPending}
            className="size-4 rounded border-border accent-rose-600"
          />
          <span>Clear across all fiscal years</span>
        </label>

        <Field label='Type "CLEAR" to confirm' htmlFor="clear-expenses-confirm">
          <Input
            id="clear-expenses-confirm"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="CLEAR"
            autoComplete="off"
            disabled={removeAllMutation?.isPending}
            className="h-9 text-xs"
          />
        </Field>

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

export default function Accounting() {
  const { user } = useAuth();
  const normalizedRole = user?.role?.trim().toLowerCase();
  const canAct = canPerformActivity(user?.role);
  const canEditPosted = canEditPostedEntries(user?.role);
  const isStaff = normalizedRole === "staff";
  const canViewBooks = !isStaff;

  const utils = trpc.useUtils();
  const spRouter = trpc.salesPurchase as unknown as SalesPurchaseRouterShape;

  const overview = trpc.accounting.overview.useQuery(undefined, STANDARD_QUERY_OPTIONS);
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const patientsQuery = trpc.patients.list.useQuery(undefined, {
    staleTime: 2 * 60_000,
    refetchOnWindowFocus: false,
  });
  const billsQuery = trpc.bills.list.useQuery(undefined, STANDARD_QUERY_OPTIONS);
  const salesQuery = trpc.salesPurchase.listSales.useQuery(undefined, STANDARD_QUERY_OPTIONS);
  const salesReturnsQuery = trpc.salesPurchase.listSalesReturns.useQuery(
    undefined,
    STANDARD_QUERY_OPTIONS,
  );
  const purchasesQuery = spRouter.listPurchases?.useQuery?.(undefined, STANDARD_QUERY_OPTIONS);
  const purchaseReturnsQuery = spRouter.listPurchaseReturns?.useQuery?.(
    undefined,
    STANDARD_QUERY_OPTIONS,
  );
  const stockItemsQuery = spRouter.listItems?.useQuery?.(undefined, STANDARD_QUERY_OPTIONS);

  const currency = settings.data?.currency ?? "NPR";
  const clinicName = settings.data?.clinicName || "Clinic Accounts";
  const subgroupOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...DEFAULT_LEDGER_SUBGROUPS,
          ...((overview.data?.balances ?? []) as Balance[]).map((balance) => ledgerSubgroupLabel(balance)),
        ]),
      ).sort((a, b) => a.localeCompare(b)),
    [overview.data?.balances],
  );

  const [fiscalYear, setFiscalYear] = useState<FiscalYearOption>(DEFAULT_FY);
  const [hasManualFySelection, setHasManualFySelection] = useState(false);

  const [tab, setTab] = useState<Tab>("dashboard");
  const [figure, setFigure] = useState<FigureKey | null>(null);
  const [receiptTarget, setReceiptTarget] = useState<CombinedCustomerReceivable | null>(null);
  const [addExpense, setAddExpense] = useState(false);
  const [clearExpensesOpen, setClearExpensesOpen] = useState(false);
  const [expenseBanner, setExpenseBanner] = useState<string | null>(null);
  const [addLiability, setAddLiability] = useState(false);
  const [payLiabilityId, setPayLiabilityId] = useState<string | null | undefined>(undefined);
  const [addLedgerModal, setAddLedgerModal] = useState<StandardLedgerType | "other" | null>(null);
  const [ledgerToEdit, setLedgerToEdit] = useState<Balance | null>(null);
  const [transfer, setTransfer] = useState(false);
  const [statementId, setStatementId] = useState<string | null>(null);
  const [voucherToPrint, setVoucherToPrint] = useState<PrintableVoucher | null>(null);

  useEffect(() => {
    const openTransfer = () => {
      if (canAct) setTransfer(true);
    };
    const openExpense = () => {
      if (canAct) setAddExpense(true);
    };
    window.addEventListener("accounting:open-transfer", openTransfer);
    window.addEventListener("accounting:open-expense", openExpense);
    return () => {
      window.removeEventListener("accounting:open-transfer", openTransfer);
      window.removeEventListener("accounting:open-expense", openExpense);
    };
  }, [canAct]);

  const o = overview.data;
  const overviewExt = o;

  const actualStockSummary = overviewExt?.actualClosingStock ?? null;

  const closingStockAmount = useMemo(() => {
    if (actualStockSummary?.items?.length) {
      const fromItems = roundMoney(
        actualStockSummary.items.reduce((sum, item) => {
          const qty = Math.max(0, Number(item.closingQty ?? 0));
          const avgCost = Math.max(0, Number(item.avgUnitCost ?? 0));
          return sum + qty * avgCost;
        }, 0),
      );
      if (fromItems > 0) return fromItems;
    }

    if (actualStockSummary && Number.isFinite(Number(actualStockSummary.totalClosingValue))) {
      return roundMoney(Number(actualStockSummary.totalClosingValue));
    }

    const fromOverview = roundMoney(
      Number(
        overviewExt?.closingStockValue ??
          overviewExt?.closingStock ??
          overviewExt?.figures?.closingStockValue ??
          0,
      ) || 0,
    );
    if (fromOverview > 0) {
      return fromOverview;
    }

    const balances = (o?.balances ?? []) as Balance[];
    const stockLedgerSum = roundMoney(
      balances
        .filter((b) => isClosingOrStockLedger(b))
        .reduce((sum, b) => sum + Number(b.balance ?? 0), 0),
    );
    return Math.abs(stockLedgerSum) >= 0.005 ? stockLedgerSum : 0;
  }, [actualStockSummary, overviewExt, o?.balances]);

  const closingStockQty = useMemo(() => {
    if (actualStockSummary?.items?.length) {
      return actualStockSummary.items.reduce(
        (sum, item) => sum + Math.max(0, Number(item.closingQty ?? 0)),
        0,
      );
    }
    if (actualStockSummary && Number.isFinite(Number(actualStockSummary.totalClosingQty))) {
      return Number(actualStockSummary.totalClosingQty);
    }
    return Number(
      overviewExt?.closingStockUnits ?? overviewExt?.figures?.closingStockQty ?? 0,
    ) || 0;
  }, [actualStockSummary, overviewExt]);

  const balanceMaps = useMemo(() => {
    const balances = (o?.balances ?? []) as Balance[];
    const byId = new Map<string, Balance>();
    const byCode = new Map<string, Balance>();
    const byLowerName = new Map<string, Balance>();
    const liabilityByLowerName = new Map<string, Balance>();

    for (const b of balances) {
      byId.set(b.id, b);
      const codeKey = String(b.code ?? "").trim();
      if (codeKey && !byCode.has(codeKey)) byCode.set(codeKey, b);
      const nameKey = b.name.trim().toLowerCase();
      if (nameKey && !byLowerName.has(nameKey)) byLowerName.set(nameKey, b);
      if (b.type === "liability" && nameKey && !liabilityByLowerName.has(nameKey)) {
        liabilityByLowerName.set(nameKey, b);
      }
    }

    return { byId, byCode, byLowerName, liabilityByLowerName };
  }, [o?.balances]);

  const nonSupplierLiabilityRows = useMemo(() => {
    return (o?.payableRows ?? []).filter((r) => {
      const name = String(r.name ?? "").trim().toLowerCase();
      const group = String(
        (r as { group?: string | null; kind?: string | null }).group ??
          (r as { group?: string | null; kind?: string | null }).kind ??
          "",
      )
        .trim()
        .toLowerCase();
      const isSupplierLedger =
        group.includes("supplier") ||
        (name.includes("supplier") && name !== "accounts payable");
      return !isSupplierLedger;
    });
  }, [o?.payableRows]);

  const liabilitiesFromRows = useMemo(() => {
    return roundMoney(
      nonSupplierLiabilityRows.reduce(
        (sum, r) => sum + Math.max(0, Number(r.balance ?? 0) || 0),
        0,
      ),
    );
  }, [nonSupplierLiabilityRows]);

  const liabilitiesPayable = useMemo(() => {
    if (!o) return 0;
    const rawFromBackend = Number(
      overviewExt?.liabilitiesPayableTotal ?? o.figures?.totalPayable ?? 0,
    );
    if (Number.isFinite(rawFromBackend) && rawFromBackend > 0) {
      return roundMoney(rawFromBackend);
    }
    return liabilitiesFromRows;
  }, [o, overviewExt?.liabilitiesPayableTotal, liabilitiesFromRows]);

  const purchasesList = useMemo(
    () => extractPurchaseArray(purchasesQuery?.data),
    [purchasesQuery?.data],
  );
  const purchasesForFiscalYear = useMemo(
    () =>
      purchasesList.filter((purchase) =>
        matchesDateFiscalYear(
          purchase.purchasedAt ?? purchase.billDate ?? purchase.date ?? purchase.createdAt,
          fiscalYear,
          hasManualFySelection,
        ),
      ),
    [purchasesList, fiscalYear, hasManualFySelection],
  );

  const stockItemsList = useMemo(
    () => extractStockItemsArray(stockItemsQuery?.data),
    [stockItemsQuery?.data],
  );

  const supplierDueItems = useMemo<SupplierDueItem[]>(() => {
    const payableRows = o?.payableRows ?? [];
    const payableById = new Map(payableRows.map((r) => [r.ledgerId, r]));
    const payableByLowerName = new Map(
      payableRows.map((r) => [r.name.trim().toLowerCase(), r]),
    );

    const apLedger =
      balanceMaps.byCode.get("2000") ??
      balanceMaps.byLowerName.get("accounts payable") ??
      payableRows.find((r) => String(r.code).trim() === "2000") ??
      payableByLowerName.get("accounts payable") ??
      null;

    const byKey = new Map<string, SupplierDueItem>();

    for (const p of purchasesList) {
      const due = getPurchaseDue(p);
      if (due <= 0.005) continue;

      const rawName = String(
        p.supplierName ?? p.vendorName ?? p.partyName ?? "Supplier",
      ).trim();
      const normName = rawName.toLowerCase();
      const explicitLedgerId = p.supplierLedgerId ?? p.ledgerId ?? null;

      const matchedLedger =
        (explicitLedgerId
          ? balanceMaps.byId.get(explicitLedgerId) ?? payableById.get(explicitLedgerId)
          : undefined) ??
        balanceMaps.liabilityByLowerName.get(normName) ??
        payableByLowerName.get(normName) ??
        apLedger;

      const resolvedLedgerId = matchedLedger
        ? "ledgerId" in matchedLedger
          ? matchedLedger.ledgerId
          : matchedLedger.id
        : null;
      const resolvedCode = matchedLedger?.code ?? null;
      const resolvedName = matchedLedger?.name ?? null;

      const key = `supplier:${normName || p.id}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, {
          key,
          supplierName: rawName || "Supplier",
          due,
          billCount: 1,
          ledgerId: resolvedLedgerId,
          ledgerCode: resolvedCode,
          ledgerName: resolvedName,
        });
      } else {
        existing.due = roundMoney(existing.due + due);
        existing.billCount += 1;
        if (!existing.ledgerId && resolvedLedgerId) {
          existing.ledgerId = resolvedLedgerId;
          existing.ledgerCode = resolvedCode;
          existing.ledgerName = resolvedName;
        }
      }
    }

    return [...byKey.values()].sort((a, b) => b.due - a.due);
  }, [purchasesList, o?.payableRows, balanceMaps]);

  const hasPurchasesResponse = purchasesQuery?.data !== undefined;

  const suppliersDue = useMemo(() => {
    const fromCreditPurchases = roundMoney(
      supplierDueItems.reduce((sum, item) => sum + item.due, 0),
    );
    if (hasPurchasesResponse) {
      return fromCreditPurchases;
    }
    return roundMoney(
      Math.max(
        0,
        Number(
          overviewExt?.suppliersDueTotal ??
            overviewExt?.suppliersSummary?.dueAmount ??
            overviewExt?.figures?.suppliersDue ??
            0,
        ) || 0,
      ),
    );
  }, [hasPurchasesResponse, supplierDueItems, overviewExt]);

  const unpaidSupplierCount = useMemo(() => {
    if (hasPurchasesResponse) {
      return supplierDueItems.reduce((sum, item) => sum + item.billCount, 0);
    }
    return Math.max(
      0,
      Number(
        overviewExt?.unpaidSupplierCount ??
          overviewExt?.suppliersSummary?.unpaidCount ??
          0,
      ) || 0,
    );
  }, [hasPurchasesResponse, supplierDueItems, overviewExt]);

  const combinedPayable = useMemo(() => {
    if (
      overviewExt?.totalPayableWithSuppliers !== undefined &&
      Number(overviewExt.totalPayableWithSuppliers) >= 0 &&
      !hasPurchasesResponse
    ) {
      return roundMoney(Number(overviewExt.totalPayableWithSuppliers) || 0);
    }
    return roundMoney(liabilitiesPayable + suppliersDue);
  }, [overviewExt?.totalPayableWithSuppliers, hasPurchasesResponse, liabilitiesPayable, suppliersDue]);

  const {
    combinedSalesRows,
    totalClinicSales,
    totalSalesAmount,
    totalCombinedSales,
    totalSalesCount,
  } = useMemo(() => {
    const spRows: CombinedSalesRow[] = (salesQuery.data ?? [])
      .map((s): CombinedSalesRow | null => {
        const raw = s as typeof s & {
          totalAmount?: number | string | null;
          grandTotal?: number | string | null;
          netAmount?: number | string | null;
          billNo?: string | null;
          invoiceNo?: string | null;
          billDate?: string | Date | null;
          date?: string | Date | null;
          createdAt?: string | Date | null;
        };
        const rawDate = raw.billDate ?? raw.date ?? raw.createdAt ?? null;
        if (!matchesDateFiscalYear(rawDate, fiscalYear, hasManualFySelection)) return null;

        const total = Number(
          raw.total ?? raw.totalAmount ?? raw.grandTotal ?? raw.netAmount ?? raw.subtotal ?? 0,
        );
        const due = Math.max(0, Number(s.dueAmount ?? 0));
        const formattedSpDate = safeFormatDate(rawDate);
        const refNo =
          s.salesNo ??
          raw.billNo ??
          raw.invoiceNo ??
          `SALE-${String(s.id).slice(0, 6).toUpperCase()}`;

        return {
          id: `sp:${s.id}`,
          source: "sales_purchase",
          refNo,
          customerName: s.customerName,
          subLabel: [s.customerPhone, formattedSpDate].filter(Boolean).join(" · "),
          issuedAt: rawDate ? String(rawDate) : "",
          fiscalYear: getBsFiscalYearForDate(rawDate),
          total,
          due,
        };
      })
      .filter((r): r is CombinedSalesRow => r !== null);

    const spIdAndRefSet = new Set<string>();
    for (const r of spRows) {
      spIdAndRefSet.add(r.id.replace(/^sp:/, "").trim().toLowerCase());
      spIdAndRefSet.add(String(r.refNo).trim().toUpperCase());
    }

    const clinicRows: CombinedSalesRow[] = (o?.salesRows ?? [])
      .filter((r) => {
        const rowId = String(r.id ?? "").trim().toLowerCase();
        const refUpper = String(r.billNo ?? "").trim().toUpperCase();
        const isStockSaleRow =
          spIdAndRefSet.has(rowId) ||
          spIdAndRefSet.has(refUpper) ||
          /^SAL(?:E|-|_|$)/i.test(refUpper);
        if (isStockSaleRow) return false;
        return matchesDateFiscalYear(r.issuedAt, fiscalYear, hasManualFySelection);
      })
      .map((r) => {
        const formattedClinicDate = safeFormatDate(r.issuedAt);
        return {
          id: `clinic:${r.id}`,
          source: "clinic",
          refNo: r.billNo,
          customerName: r.patientName,
          subLabel: [r.patientCode, formattedClinicDate].filter(Boolean).join(" · "),
          issuedAt: r.issuedAt ? String(r.issuedAt) : "",
          fiscalYear: getBsFiscalYearForDate(r.issuedAt),
          total: Number(r.total ?? 0),
          due: Number(r.due ?? 0),
        };
      });

    const clinicSum = roundMoney(clinicRows.reduce((sum, r) => sum + r.total, 0));
    const salesSum = roundMoney(spRows.reduce((sum, r) => sum + r.total, 0));
    const merged = [...clinicRows, ...spRows].sort((a, b) =>
      String(b.issuedAt).localeCompare(String(a.issuedAt)),
    );

    return {
      combinedSalesRows: merged,
      totalClinicSales: clinicSum,
      totalSalesAmount: salesSum,
      totalCombinedSales: roundMoney(clinicSum + salesSum),
      totalSalesCount: merged.length,
    };
  }, [o?.salesRows, salesQuery.data, fiscalYear, hasManualFySelection]);

  const totalSalesReturns = useMemo(
    () =>
      roundMoney(
        (salesReturnsQuery.data ?? [])
          .filter((returned) =>
            matchesDateFiscalYear(returned.returnedAt, fiscalYear, hasManualFySelection),
          )
          .reduce((sum, returned) => sum + Number(returned.total ?? 0), 0),
      ),
    [salesReturnsQuery.data, fiscalYear, hasManualFySelection],
  );
  const totalPurchaseReturns = useMemo(
    () =>
      roundMoney(
        (purchaseReturnsQuery?.data ?? [])
          .filter((returned) =>
            matchesDateFiscalYear(returned.returnedAt, fiscalYear, hasManualFySelection),
          )
          .reduce((sum, returned) => sum + Math.max(0, parseNumeric(returned.total)), 0),
      ),
    [purchaseReturnsQuery?.data, fiscalYear, hasManualFySelection],
  );

  const filteredExpenses = useMemo(() => {
    const list = (o?.expenseList ?? []).filter((e) => !isPurchaseExpenseRecord(e));
    if (fiscalYear === "ALL" || !hasManualFySelection) return list;
    return list.filter((e) => matchesDateFiscalYear(e.spentAt, fiscalYear, hasManualFySelection));
  }, [o?.expenseList, fiscalYear, hasManualFySelection]);

  const totalFilteredExpenses = useMemo(() => {
    return roundMoney(
      filteredExpenses.reduce((sum, e) => sum + Math.max(0, Number(e.amount ?? 0)), 0),
    );
  }, [filteredExpenses]);

  const computedNetProfitLoss = useMemo(() => {
    const balances = (o?.balances ?? []) as Balance[];
    let incomeLedgerTotal = 0;
    let operatingExpenseTotal = 0;
    let openingStockFromLedger = 0;
    let purchaseFromLedger = 0;

    for (const b of balances) {
      const t = String(b.type).toLowerCase();
      const nameLower = String(b.name ?? "").trim().toLowerCase();
      const groupLower = String(b.group ?? "").trim().toLowerCase();

      const isOpeningStockLedger =
        nameLower.includes("opening stock") || groupLower.includes("opening_stock");
      const isPurchaseLedger = isPurchaseLedgerEntry(b);
      const isStockLedger = isClosingOrStockLedger(b);

      if (isOpeningStockLedger) {
        openingStockFromLedger += Math.max(0, Number(b.balance ?? 0));
      } else if (isPurchaseLedger) {
        purchaseFromLedger += Math.max(0, Number(b.balance ?? 0));
      }

      if (t === "income") {
        incomeLedgerTotal += Number(b.balance ?? 0);
      } else if (t === "expense" && !isPurchaseLedger && !isStockLedger) {
        operatingExpenseTotal += Math.max(0, Number(b.balance ?? 0));
      }
    }

    const grossSalesAmount =
      totalCombinedSales > 0 ? totalCombinedSales : incomeLedgerTotal + totalSalesReturns;
    const salesAmount = roundMoney(grossSalesAmount - totalSalesReturns);

    let openingStockFromItems = 0;
    for (const sItem of stockItemsList) {
      const openQty = Math.max(
        0,
        parseNumeric(sItem.openingQty ?? sItem.openingStock ?? 0),
      );
      const openRate = Math.max(
        0,
        parseNumeric(
          sItem.openingUnitCost ??
            sItem.costPrice ??
            sItem.purchasePrice ??
            sItem.unitCost ??
            sItem.rate ??
            sItem.price ??
            0,
        ),
      );
      openingStockFromItems += openQty * openRate;
    }
    const openingStockValue = roundMoney(
      openingStockFromItems > 0 ? openingStockFromItems : openingStockFromLedger,
    );

    const purchasesFromBills = roundMoney(
      purchasesForFiscalYear.reduce((sum, p) => {
        const val =
          p.totalAmount ??
          p.grandTotal ??
          p.total ??
          p.amount ??
          p.subtotal ??
          0;
        return sum + Math.max(0, parseNumeric(val));
      }, 0),
    );
    const grossPurchasesValue = roundMoney(
      purchasesFromBills > 0 ? purchasesFromBills : purchaseFromLedger + totalPurchaseReturns,
    );
    const purchasesValue = roundMoney(
      Math.max(0, grossPurchasesValue - totalPurchaseReturns),
    );

    const grossProfitLoss = roundMoney(
      salesAmount + closingStockAmount - openingStockValue - purchasesValue,
    );
    return roundMoney(grossProfitLoss - operatingExpenseTotal);
  }, [
    o?.balances,
    totalCombinedSales,
    totalSalesReturns,
    totalPurchaseReturns,
    closingStockAmount,
    stockItemsList,
    purchasesForFiscalYear,
  ]);

  const filteredCashMovements = useMemo(() => {
    const list = o?.cashBankMovements ?? [];
    if (fiscalYear === "ALL" || !hasManualFySelection) return list;
    return list.filter((m) => matchesDateFiscalYear(m.entryDate, fiscalYear, hasManualFySelection));
  }, [o?.cashBankMovements, fiscalYear, hasManualFySelection]);

  const combinedReceivables = useMemo<CombinedCustomerReceivable[]>(() => {
    const patients = patientsQuery.data ?? [];
    const bills = (billsQuery.data ?? []).filter((b) => {
      const bRec = b as Record<string, unknown>;
      return matchesDateFiscalYear(bRec.issuedAt ?? bRec.createdAt, fiscalYear, hasManualFySelection);
    });
    const sales = (salesQuery.data ?? []).filter((s) => {
      const sRec = s as Record<string, unknown>;
      return matchesDateFiscalYear(sRec.billDate ?? sRec.date ?? sRec.createdAt, fiscalYear, hasManualFySelection);
    });

    const patientById = new Map(patients.map((p) => [p.id, p]));
    const patientByName = new Map(
      patients.map((p) => [p.fullName.trim().toLowerCase(), p]),
    );
    const patientByPhone = new Map(
      patients
        .filter((p) => Boolean(p.phone && p.phone.trim()))
        .map((p) => [p.phone!.trim(), p]),
    );

    const map = new Map<string, CombinedCustomerReceivable>();

    const getOrCreate = (
      key: string,
      defaults: Omit<
        CombinedCustomerReceivable,
        "key" | "clinicDue" | "salesDue" | "totalDue" | "clinicBillCount" | "salesBillCount"
      >,
    ) => {
      let existing = map.get(key);
      if (!existing) {
        existing = {
          key,
          customerName: defaults.customerName,
          customerPhone: defaults.customerPhone ?? null,
          patientId: defaults.patientId ?? null,
          patientCode: defaults.patientCode ?? null,
          clinicDue: 0,
          salesDue: 0,
          totalDue: 0,
          clinicBillCount: 0,
          salesBillCount: 0,
        };
        map.set(key, existing);
      } else {
        if (!existing.customerPhone && defaults.customerPhone) {
          existing.customerPhone = defaults.customerPhone;
        }
        if (!existing.patientId && defaults.patientId) {
          existing.patientId = defaults.patientId;
        }
        if (!existing.patientCode && defaults.patientCode) {
          existing.patientCode = defaults.patientCode;
        }
      }
      return existing;
    };

    for (const bill of bills) {
      const due = getClinicBillDue(bill);
      if (due <= 0.005) continue;

      const rawBill = bill as typeof bill & {
        patientName?: string | null;
        customerName?: string | null;
        phone?: string | null;
        patientPhone?: string | null;
      };

      const normName = String(rawBill.patientName ?? rawBill.customerName ?? "")
        .trim()
        .toLowerCase();
      const normPhone = String(rawBill.phone ?? rawBill.patientPhone ?? "").trim();

      const patient =
        (bill.patientId ? patientById.get(bill.patientId) : undefined) ??
        (normPhone ? patientByPhone.get(normPhone) : undefined) ??
        (normName ? patientByName.get(normName) : undefined);

      const fallbackLabel =
        rawBill.patientName?.trim() ||
        rawBill.customerName?.trim() ||
        (bill.patientId ? `Patient (${bill.patientId})` : "Clinic Customer");

      const key = patient
        ? `patient:${patient.id}`
        : `clinic-bill:${bill.patientId || normPhone || normName || fallbackLabel}`;

      const patientRec = patient as (typeof patient & { patientCode?: string | null }) | undefined;

      const row = getOrCreate(key, {
        customerName: patient?.fullName ?? fallbackLabel,
        customerPhone: patient?.phone ?? (normPhone || null),
        patientId: patient?.id ?? bill.patientId ?? null,
        patientCode: patientRec?.patientCode ?? null,
      });
      row.clinicDue += due;
      row.clinicBillCount += 1;
    }

    for (const sale of sales) {
      const due = Math.max(0, Number(sale.dueAmount ?? 0));
      if (due <= 0.005) continue;

      const normName = sale.customerName.trim().toLowerCase();
      const normPhone = sale.customerPhone ? sale.customerPhone.trim() : "";
      const matchedPatient =
        (normPhone ? patientByPhone.get(normPhone) : undefined) ??
        patientByName.get(normName);

      const key = matchedPatient
        ? `patient:${matchedPatient.id}`
        : `customer:${normPhone || normName}`;

      const matchedRec = matchedPatient as
        | (typeof matchedPatient & { patientCode?: string | null })
        | undefined;

      const row = getOrCreate(key, {
        customerName: matchedPatient?.fullName ?? sale.customerName.trim(),
        customerPhone: matchedPatient?.phone ?? (sale.customerPhone || null),
        patientId: matchedPatient?.id ?? null,
        patientCode: matchedRec?.patientCode ?? null,
      });
      row.salesDue += due;
      row.salesBillCount += 1;
    }

    return [...map.values()]
      .map((r) => ({
        ...r,
        totalDue: roundMoney(r.clinicDue + r.salesDue),
      }))
      .sort((a, b) => b.totalDue - a.totalDue);
  }, [patientsQuery.data, billsQuery.data, salesQuery.data, fiscalYear, hasManualFySelection]);

  const receivableByLowerName = useMemo(() => {
    const map = new Map<string, CombinedCustomerReceivable>();
    for (const c of combinedReceivables) {
      const key = c.customerName.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, c);
    }
    return map;
  }, [combinedReceivables]);

  const totalSalesDue = useMemo(
    () => roundMoney(combinedReceivables.reduce((sum, r) => sum + r.salesDue, 0)),
    [combinedReceivables],
  );
  const totalClinicDue = useMemo(() => {
    const fromBills = roundMoney(combinedReceivables.reduce((sum, r) => sum + r.clinicDue, 0));
    if (fromBills > 0) return fromBills;
    if (fiscalYear !== "ALL" && hasManualFySelection) return 0;
    const overviewRec = Number(o?.figures.receivable ?? 0);
    return !billsQuery.data && overviewRec > totalSalesDue
      ? Number((overviewRec - totalSalesDue).toFixed(2))
      : 0;
  }, [combinedReceivables, o?.figures.receivable, billsQuery.data, totalSalesDue, fiscalYear, hasManualFySelection]);

  const totalCombinedReceivable = useMemo(() => {
    if (combinedReceivables.length > 0 || billsQuery.data !== undefined) {
      return roundMoney(totalClinicDue + totalSalesDue);
    }
    return fiscalYear === "ALL" || !hasManualFySelection ? (o?.figures.receivable ?? 0) : 0;
  }, [
    combinedReceivables.length,
    billsQuery.data,
    totalClinicDue,
    totalSalesDue,
    o?.figures.receivable,
    fiscalYear,
    hasManualFySelection,
  ]);

  const openCustomerDueForParty = useCallback(
    (partyName: string) => {
      const matched = receivableByLowerName.get(partyName.trim().toLowerCase());
      setFigure(null);
      if (matched) {
        setReceiptTarget(matched);
      } else {
        setFigure("receivable");
      }
    },
    [receivableByLowerName],
  );

  const liabilityOptions = useMemo(() => {
    if (!o) return [];
    const byId = new Map<
      string,
      { ledgerId: string; code: string; name: string; balance: number; isSystem?: boolean }
    >();
    for (const row of o.payableRows) {
      byId.set(row.ledgerId, row);
    }
    for (const b of o.balances) {
      if (b.type === "liability" && !byId.has(b.id)) {
        byId.set(b.id, {
          ledgerId: b.id,
          code: b.code,
          name: b.name,
          balance: b.balance,
          isSystem: b.isSystem,
        });
      }
    }
    const blockedLedgerIds = new Set(
      o.balances.filter((ledger) => ledger.isBlocked).map((ledger) => ledger.id),
    );
    return [...byId.values()].filter((ledger) => !blockedLedgerIds.has(ledger.ledgerId));
  }, [o]);

  const liabilityLedgers = useMemo(
    () => ((o?.balances ?? []) as Balance[]).filter((b) => b.type === "liability" && !b.isBlocked),
    [o?.balances],
  );

  const refresh = useCallback(() => {
    const spUtils = utils.salesPurchase as unknown as SalesPurchaseRouterShape;
    void Promise.all([
      utils.accounting.overview.invalidate(),
      utils.accounting.trial.invalidate(),
      utils.accounting.journal.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.balances.invalidate(),
      utils.expenses.list.invalidate(),
      utils.expenses.summary.invalidate(),
      utils.bills.list.invalidate(),
      utils.salesPurchase.listSales.invalidate(),
      spUtils.overview?.invalidate?.(),
      spUtils.listPurchases?.invalidate?.(),
      spUtils.listItems?.invalidate?.(),
    ]);
  }, [utils]);

  const activeFiscalYear: FiscalYearOption =
    fiscalYear === "ALL" || !hasManualFySelection ? "ALL" : fiscalYear;
  const fyBadgeText =
    activeFiscalYear === "ALL" ? "All Fiscal Years" : `FY ${activeFiscalYear} BS`;

  return (
    <div className="accounting-compact space-y-3">
      <style>{`
        .accounting-compact .text-2xl { font-size: 1.25rem; line-height: 1.75rem; }
        .accounting-compact .text-xl { font-size: 1.125rem; line-height: 1.5rem; }
        .accounting-compact .text-lg { font-size: 1rem; line-height: 1.5rem; }
        .accounting-compact .text-base { font-size: 0.875rem; line-height: 1.25rem; }
        .accounting-compact .text-sm { font-size: 0.8125rem; line-height: 1.125rem; }
        .accounting-compact .text-xs { font-size: 0.6875rem; line-height: 1rem; }
      `}</style>
      <h1 className="sr-only">Accounts</h1>
      <div className="no-scrollbar sticky top-14 z-20 -mx-1 flex flex-wrap items-center gap-x-1.5 gap-y-2 border-b border-border/75 bg-background/95 px-1 pb-2.5 backdrop-blur">
        <div className="flex shrink-0 items-center gap-1.5 sm:hidden">
          {canAct && (
            <>
              <Button
                size="sm"
                variant="outline"
                className="h-7 rounded-lg px-2.5 text-[0.68rem]"
                onClick={() => setTransfer(true)}
              >
                <ArrowLeftRight className="size-3.5" /> Transfer
              </Button>
              <Button
                size="sm"
                className="h-7 rounded-lg px-2.5 text-[0.68rem]"
                onClick={() => setAddExpense(true)}
              >
                <Plus className="size-3.5" /> Expense
              </Button>
            </>
          )}
        </div>
        <div className="no-scrollbar order-3 flex w-full min-w-0 gap-1 overflow-x-auto lg:order-none lg:w-auto lg:flex-1">
          {TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                aria-pressed={active}
                className={cn(
                  "flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[0.68rem] font-semibold transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "border-border/85 bg-card text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                <Icon className="size-3" />
                {t.label}
              </button>
            );
          })}
          <Link
            to="/billing"
            className="flex shrink-0 items-center gap-1 rounded-full border border-border/85 bg-card px-2.5 py-1 text-[0.68rem] font-semibold text-muted-foreground transition-colors hover:border-border hover:text-foreground"
          >
            <ReceiptText className="size-3" />
            Bills &amp; receipts
          </Link>
        </div>
        <select
          aria-label="Fiscal Year"
          value={hasManualFySelection ? fiscalYear : "ALL"}
          onChange={(e) => {
            const val = e.target.value as FiscalYearOption;
            setFiscalYear(val);
            setHasManualFySelection(val !== "ALL");
          }}
          className="order-2 ml-auto h-7 shrink-0 rounded-lg border border-border/85 bg-background px-2 text-[0.68rem] font-semibold text-foreground shadow-2xs lg:order-none lg:ml-0"
        >
          <option value="ALL">All Fiscal Years</option>
          {AVAILABLE_FYS.map((fy) => (
            <option key={fy} value={fy}>
              FY {fy} BS
            </option>
          ))}
        </select>
      </div>

      {expenseBanner && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800">
          <span>{expenseBanner}</span>
          <button
            type="button"
            onClick={() => setExpenseBanner(null)}
            className="text-[0.68rem] font-semibold underline hover:text-emerald-950"
          >
            Dismiss
          </button>
        </div>
      )}

      {overview.isLoading && <SkeletonList rows={3} />}
      {overview.isError && <ErrorState message={overview.error.message} onRetry={() => overview.refetch()} />}

      {o && tab === "dashboard" && (
        <>
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
            <FigureCard
              label="Sales"
              value={money(totalCombinedSales, currency)}
              onClick={() => setFigure("sales")}
            />
            <FigureCard
              label="Receivable"
              value={money(totalCombinedReceivable, currency)}
              onClick={() => setFigure("receivable")}
            />
            <FigureCard
              label="Total expenses"
              value={money(totalFilteredExpenses, currency)}
              onClick={() => setFigure("expenses")}
            />
            <FigureCard
              label="Total payable"
              value={money(combinedPayable, currency)}
              onClick={() => setFigure("payable")}
            />
            <FigureCard
              label="Cash–bank"
              value={money(o.figures.cashBankBalance, currency)}
              onClick={() => setFigure("cashbank")}
              wide
            />
          </div>

          {canViewBooks && (
            <Panel
              title="Books"
              hint={`Active period: ${fyBadgeText}. A trial balance only means something when both columns agree.`}
              action={
                <Pill
                  tone={
                    o.trial.balanced
                      ? "bg-emerald-100 text-emerald-700 ring-emerald-200"
                      : "bg-rose-100 text-rose-700 ring-rose-200"
                  }
                >
                  {o.trial.balanced ? "Balanced" : "Out of balance"}
                </Pill>
              }
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <MiniStat label="Total debits" value={money(o.trial.debit, currency)} />
                <MiniStat label="Total credits" value={money(o.trial.credit, currency)} />
                <MiniStat label="Received today" value={money(o.todayIncome, currency)} />
                <MiniStat label="Spent today" value={money(o.todayExpenses, currency)} />
              </div>
            </Panel>
          )}
        </>
      )}

      {o && tab === "pnl" && (
        <ProfitAndLossTab
          balances={o.balances as Balance[]}
          salesRows={combinedSalesRows}
          salesTotal={totalCombinedSales}
          salesReturns={(salesReturnsQuery.data ?? []) as Array<{ returnedAt?: string | null; total?: number | string | null }>}
          salesReturnsTotal={totalSalesReturns}
          purchasesList={purchasesForFiscalYear}
          purchaseReturns={(purchaseReturnsQuery?.data ?? []) as Array<{ returnedAt?: string | null; total?: number | string | null }>}
          purchaseReturnsTotal={totalPurchaseReturns}
          expenseRows={(o.expenseList ?? []) as Array<{ spentAt?: string | null; amount?: number | string | null }>}
          expenseTotal={totalFilteredExpenses}
          stockItems={stockItemsList}
          actualClosingStock={actualStockSummary}
          closingStockBalance={closingStockAmount}
          currency={currency}
        />
      )}

      {o && tab === "balancesheet" && (
        <BalanceSheetTab
          balances={o.balances as Balance[]}
          cashBankBalance={Number(o.figures.cashBankBalance ?? 0)}
          receivableBalance={totalCombinedReceivable}
          closingStockBalance={closingStockAmount}
          closingStockQty={closingStockQty}
          liabilitiesPayable={liabilitiesPayable}
          suppliersDue={suppliersDue}
          netProfitLoss={computedNetProfitLoss}
          currency={currency}
          fiscalYearLabel={fyBadgeText}
          onOpenLedger={(id) => setStatementId(id)}
        />
      )}

      {o && tab === "ledgers" && (
        <LedgersTab
          balances={o.balances as Balance[]}
          uniqueCustomerCount={o.uniqueCustomerCount}
          currency={currency}
          canAct={canAct}
          canEdit={canEditPosted}
          onOpen={(id) => setStatementId(id)}
          onAddLedger={(presetType) => setAddLedgerModal(presetType ?? "asset")}
          onEdit={setLedgerToEdit}
        />
      )}

      {o && tab === "vouchers" && (
        <VouchersTab
          active={tab === "vouchers"}
          balances={o.balances as Balance[]}
          currency={currency}
          fiscalYear={activeFiscalYear}
          canEditPosted={canEditPosted}
          onMutated={refresh}
          onPrintEntry={(voucher) => setVoucherToPrint(voucher)}
        />
      )}

      {o && tab === "trial" && (
        <TrialTab
          active={tab === "trial"}
          currency={currency}
          fiscalYearLabel={fyBadgeText}
        />
      )}

      {/* Detail modals & dialogs */}
      {o && figure === "sales" && (
        <DetailSheet
          title={`Sales (${fyBadgeText})`}
          subtitle={`${totalSalesCount} bill${totalSalesCount === 1 ? "" : "s"} · Total ${money(totalCombinedSales, currency)} (Clinic ${money(totalClinicSales, currency)} + Sales ${money(totalSalesAmount, currency)})`}
          onClose={() => setFigure(null)}
        >
          {combinedSalesRows.length === 0 ? (
            <EmptyState
              compact
              icon={<ReceiptText className="size-5" />}
              title={`No sales recorded in ${fyBadgeText}`}
              body="Switch the financial year above or issue new bills to see them here."
            />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-border/85 bg-muted/30 p-2.5 text-center">
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Clinic Sales</p>
                  <p className="text-xs font-bold tabular-nums text-foreground">
                    {money(totalClinicSales, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Sales</p>
                  <p className="text-xs font-bold tabular-nums text-foreground">
                    {money(totalSalesAmount, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Total Sales</p>
                  <p className="text-xs font-bold tabular-nums text-sky-700">
                    {money(totalCombinedSales, currency)}
                  </p>
                </div>
              </div>

              <ul className="divide-y divide-border/75">
                {combinedSalesRows.map((r) => (
                  <li key={r.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-bold tracking-tight">{r.customerName}</p>
                        <span
                          className={cn(
                            "shrink-0 rounded px-1.5 py-0.5 text-[0.6rem] font-semibold",
                            r.source === "clinic"
                              ? "bg-sky-100 text-sky-700"
                              : "bg-indigo-100 text-indigo-700",
                          )}
                        >
                          {r.source === "clinic" ? "Clinic" : "Sales"}
                        </span>
                        {r.fiscalYear && (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.6rem] font-medium text-muted-foreground">
                            FY {r.fiscalYear}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[0.68rem] text-muted-foreground">
                        {r.refNo}
                        {r.subLabel ? ` · ${r.subLabel}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="text-sm font-bold tabular-nums">{money(r.total, currency)}</p>
                      {r.due > 0.005 && (
                        <p className="text-[0.68rem] font-medium text-amber-700">{money(r.due, currency)} due</p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DetailSheet>
      )}

      {o && figure === "receivable" && (
        <DetailSheet
          title={`Receivable (${fyBadgeText})`}
          subtitle={`${combinedReceivables.length} customer${combinedReceivables.length === 1 ? "" : "s"} · Total ${money(totalCombinedReceivable, currency)} (Clinic ${money(totalClinicDue, currency)} + Sales ${money(totalSalesDue, currency)})`}
          onClose={() => setFigure(null)}
        >
          {combinedReceivables.length === 0 ? (
            <EmptyState
              compact
              icon={<Users className="size-5" />}
              title={`Nothing outstanding in ${fyBadgeText}`}
              body="Every customer bill in this selection has been settled."
            />
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-border/85 bg-muted/30 p-2.5 text-center">
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Clinic Due</p>
                  <p className="text-xs font-bold tabular-nums text-foreground">
                    {money(totalClinicDue, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Sales Due</p>
                  <p className="text-xs font-bold tabular-nums text-foreground">
                    {money(totalSalesDue, currency)}
                  </p>
                </div>
                <div>
                  <p className="text-[0.65rem] font-medium text-muted-foreground">Combined Due</p>
                  <p className="text-xs font-bold tabular-nums text-amber-700">
                    {money(totalCombinedReceivable, currency)}
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border/85">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border/85 bg-muted/30 text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                      <th className="py-2 pr-2 pl-3">Customer</th>
                      <th className="py-2 px-2 text-right">Clinic Due</th>
                      <th className="py-2 px-2 text-right">Sales Due</th>
                      <th className="py-2 px-2 text-right">Total Due</th>
                      {canAct && <th className="py-2 pr-3 pl-2 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/75">
                    {combinedReceivables.map((r) => (
                      <tr key={r.key}>
                        <td className="py-2.5 pr-2 pl-3">
                          <p className="font-semibold text-foreground">{r.customerName}</p>
                          <p className="text-[0.65rem] text-muted-foreground">
                            {[
                              r.patientCode,
                              r.customerPhone,
                              r.clinicBillCount > 0
                                ? `${r.clinicBillCount} clinic bill${r.clinicBillCount === 1 ? "" : "s"}`
                                : null,
                              r.salesBillCount > 0
                                ? `${r.salesBillCount} sales bill${r.salesBillCount === 1 ? "" : "s"}`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </td>
                        <td className="py-2.5 px-2 text-right font-medium tabular-nums">
                          {money(r.clinicDue, currency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-medium tabular-nums">
                          {money(r.salesDue, currency)}
                        </td>
                        <td className="py-2.5 px-2 text-right font-bold tabular-nums text-amber-700">
                          {money(r.totalDue, currency)}
                        </td>
                        {canAct && (
                          <td className="py-2.5 pr-3 pl-2 text-right">
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 rounded-lg px-2 text-[0.68rem]"
                              onClick={() => {
                                setFigure(null);
                                setReceiptTarget(r);
                              }}
                            >
                              <Banknote className="size-3" />
                              Receipt
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </DetailSheet>
      )}

      {o && figure === "expenses" && (
        <DetailSheet
          title={`Total expenses (${fyBadgeText})`}
          subtitle={`${filteredExpenses.length} entr${filteredExpenses.length === 1 ? "y" : "ies"} · ${money(totalFilteredExpenses, currency)}`}
          onClose={() => setFigure(null)}
          action={
            <div className="flex flex-wrap items-center gap-2">
              {canEditPosted && filteredExpenses.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-lg border-rose-200 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                  onClick={() => {
                    setFigure(null);
                    setClearExpensesOpen(true);
                  }}
                >
                  <Trash2 className="size-3.5" /> Clear All Expenses
                </Button>
              )}
              {canAct && (
                <Button
                  type="button"
                  size="sm"
                  className="rounded-lg text-xs"
                  onClick={() => {
                    setFigure(null);
                    setAddExpense(true);
                  }}
                >
                  <Plus className="size-3.5" /> Add
                </Button>
              )}
            </div>
          }
        >
          {filteredExpenses.length === 0 ? (
            <EmptyState
              compact
              icon={<Calculator className="size-5" />}
              title={`No expenses recorded in ${fyBadgeText}`}
              body="Purchases are excluded from expenses. Add rent, salaries, supplies and other clinic costs."
            />
          ) : (
            <ul className="divide-y divide-border/75">
              {filteredExpenses.map((e) => {
                const ext = e as typeof e & { payeeName?: string | null };
                const modeLabel =
                  e.paidFrom === "bank"
                    ? "Bank"
                    : e.paidFrom === "credit"
                      ? `Credit${ext.payeeName ? ` · ${ext.payeeName}` : ""}`
                      : "Cash";
                const formattedSpentAt = safeFormatDate(e.spentAt);
                const rowFy = getBsFiscalYearForDate(e.spentAt);
                return (
                  <li key={e.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold">{e.category}</p>
                        {rowFy && (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.6rem] font-medium text-muted-foreground">
                            FY {rowFy}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[0.68rem] text-muted-foreground">
                        {[formattedSpentAt, modeLabel, e.description].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <p className="shrink-0 text-sm font-bold tabular-nums text-rose-700">−{money(e.amount, currency)}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </DetailSheet>
      )}

      {o && figure === "payable" && (
        <DetailSheet
          title="Total payable — liabilities & supplier credit due"
          subtitle={`Combined ${money(combinedPayable, currency)} · Liabilities ${money(liabilitiesPayable, currency)} + Suppliers Due ${money(suppliersDue, currency)}${unpaidSupplierCount > 0 ? ` (${unpaidSupplierCount} credit)` : ""}`}
          onClose={() => setFigure(null)}
          action={
            canAct ? (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="rounded-lg text-xs"
                  onClick={() => {
                    const topReceivable = combinedReceivables[0] ?? null;
                    setFigure(null);
                    if (topReceivable) {
                      setReceiptTarget(topReceivable);
                    } else {
                      setFigure("receivable");
                    }
                  }}
                >
                  <Users className="size-3.5" /> Customer Due ({money(totalCombinedReceivable, currency)})
                </Button>
                {liabilityOptions.length > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-lg text-xs"
                    onClick={() => {
                      const firstDue = liabilityOptions.find((l) => l.balance > 0) ?? liabilityOptions[0];
                      setFigure(null);
                      setPayLiabilityId(firstDue?.ledgerId ?? null);
                    }}
                  >
                    <Banknote className="size-3.5" /> Payment
                  </Button>
                )}
                <Button size="sm" className="rounded-lg text-xs" onClick={() => { setFigure(null); setAddLiability(true); }}>
                  <Plus className="size-3.5" /> New
                </Button>
              </div>
            ) : undefined
          }
        >
          <div className="mb-3 grid grid-cols-3 gap-2 rounded-xl border border-border/85 bg-muted/30 p-2.5 text-center">
            <div>
              <p className="text-[0.65rem] font-medium text-muted-foreground">Liabilities</p>
              <p className="text-xs font-bold tabular-nums text-foreground">
                {money(liabilitiesPayable, currency)}
              </p>
            </div>
            <div>
              <p className="text-[0.65rem] font-medium text-muted-foreground">Suppliers Due (Credit)</p>
              <p className="text-xs font-bold tabular-nums text-amber-700">
                {money(suppliersDue, currency)}
              </p>
              {unpaidSupplierCount > 0 && (
                <p className="text-[0.6rem] tabular-nums text-muted-foreground">
                  {unpaidSupplierCount} credit
                </p>
              )}
            </div>
            <div>
              <p className="text-[0.65rem] font-medium text-muted-foreground">Total Payable</p>
              <p className="text-xs font-bold tabular-nums text-violet-700">
                {money(combinedPayable, currency)}
              </p>
            </div>
          </div>

          {nonSupplierLiabilityRows.length === 0 && supplierDueItems.length === 0 ? (
            <EmptyState
              compact
              icon={<Landmark className="size-5" />}
              title="No liabilities or supplier credit dues"
              body="Cash purchases are already settled. Only credit purchases or liability ledgers appear under payable."
            />
          ) : (
            <div className="space-y-4">
              {nonSupplierLiabilityRows.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                    Liability Ledgers ({nonSupplierLiabilityRows.length})
                  </p>
                  <ul className="divide-y divide-border/75 rounded-xl border border-border/80 px-3">
                    {nonSupplierLiabilityRows.map((b) => (
                      <li key={b.ledgerId} className="flex items-center gap-2 py-2.5 first:pt-2 last:pb-2">
                        <button
                          type="button"
                          onClick={() => {
                            setFigure(null);
                            setStatementId(b.ledgerId);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left transition-colors hover:bg-secondary/40"
                          title={`Open ${b.name} ledger statement`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline">
                              {b.name}
                            </p>
                            <p className="text-[0.68rem] text-muted-foreground">
                              Ledger {b.code}
                              {b.isSystem ? " · system" : ""}
                            </p>
                          </div>
                          <p className="shrink-0 text-sm font-bold tabular-nums text-violet-700">
                            {money(b.balance, currency)}
                          </p>
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                        </button>
                        {canAct && (
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 shrink-0 rounded-lg px-2 text-[0.68rem]"
                            onClick={() => {
                              setFigure(null);
                              setPayLiabilityId(b.ledgerId);
                            }}
                          >
                            Payment
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {supplierDueItems.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                    Suppliers Due — Credit Balance Only ({supplierDueItems.length})
                  </p>
                  <ul className="divide-y divide-border/75 rounded-xl border border-border/80 px-3">
                    {supplierDueItems.map((sup) => {
                      const matchedCustomer = receivableByLowerName.get(
                        sup.supplierName.trim().toLowerCase(),
                      );
                      return (
                        <li key={sup.key} className="flex items-center gap-2 py-2.5 first:pt-2 last:pb-2">
                          {sup.ledgerId ? (
                            <button
                              type="button"
                              onClick={() => {
                                setFigure(null);
                                setStatementId(sup.ledgerId);
                              }}
                              className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left transition-colors hover:bg-secondary/40"
                              title={`Open ${sup.ledgerName ?? sup.supplierName} ledger statement`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-sm font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline">
                                    {sup.supplierName}
                                  </p>
                                  <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[0.6rem] font-semibold text-amber-800">
                                    Credit Due
                                  </span>
                                </div>
                                <p className="text-[0.68rem] text-muted-foreground">
                                  {sup.billCount} credit bill{sup.billCount === 1 ? "" : "s"}
                                  {sup.ledgerName ? ` · Ledger: ${sup.ledgerName}` : ""}
                                  {sup.ledgerCode ? ` (${sup.ledgerCode})` : ""}
                                </p>
                              </div>
                              <p className="shrink-0 text-sm font-bold tabular-nums text-amber-700">
                                {money(sup.due, currency)}
                              </p>
                              <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                            </button>
                          ) : (
                            <div className="flex min-w-0 flex-1 items-center gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-sm font-semibold text-foreground">
                                    {sup.supplierName}
                                  </p>
                                  <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[0.6rem] font-semibold text-amber-800">
                                    Credit Due
                                  </span>
                                </div>
                                <p className="text-[0.68rem] text-muted-foreground">
                                  {sup.billCount} credit bill{sup.billCount === 1 ? "" : "s"}
                                </p>
                              </div>
                              <p className="shrink-0 text-sm font-bold tabular-nums text-amber-700">
                                {money(sup.due, currency)}
                              </p>
                            </div>
                          )}

                          {canAct && (
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 shrink-0 rounded-lg px-2 text-[0.68rem]"
                              onClick={() => openCustomerDueForParty(sup.supplierName)}
                              title={
                                matchedCustomer
                                  ? `Record receipt for ${matchedCustomer.customerName} (${money(matchedCustomer.totalDue, currency)} due)`
                                  : "Open customer receivables"
                              }
                            >
                              <Banknote className="size-3" />
                              {matchedCustomer
                                ? `Customer Due (${money(matchedCustomer.totalDue, currency)})`
                                : "Customer Due"}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </DetailSheet>
      )}

      {o && figure === "cashbank" && (
        <DetailSheet
          title={`Cash–bank balance (${fyBadgeText})`}
          subtitle={`${money(o.figures.cashBankBalance, currency)} across ${o.cashBankLedgers.length} account${o.cashBankLedgers.length === 1 ? "" : "s"}`}
          onClose={() => setFigure(null)}
        >
          <div className="mb-3 grid grid-cols-2 gap-2">
            {o.cashBankLedgers.map((l) => (
              <div key={l.id} className="rounded-xl border border-border/85 bg-muted/30 px-3 py-2">
                <p className="text-[0.68rem] font-semibold text-muted-foreground">{l.name}</p>
                <p className="text-sm font-bold tabular-nums">{money(l.balance, currency)}</p>
              </div>
            ))}
          </div>
          {filteredCashMovements.length === 0 ? (
            <EmptyState
              compact
              icon={<Wallet className="size-5" />}
              title={`No movements in ${fyBadgeText}`}
              body="Receipts, expenses, liabilities and transfers all move cash or bank."
            />
          ) : (
            <ul className="divide-y divide-border/75">
              {filteredCashMovements.map((m) => {
                const inflow = m.debit > 0;
                const formattedEntryDate = safeFormatDate(m.entryDate);
                return (
                  <li key={m.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span
                      className={cn(
                        "grid size-8 shrink-0 place-items-center rounded-lg border",
                        inflow
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-rose-200 bg-rose-50 text-rose-600",
                      )}
                    >
                      {inflow ? <ArrowDownRight className="size-4" /> : <ArrowUpRight className="size-4" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{m.description}</p>
                      <p className="text-[0.68rem] text-muted-foreground">
                        {[m.entryNo, formattedEntryDate, m.ledgerName].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <p
                      className={cn(
                        "shrink-0 text-sm font-bold tabular-nums",
                        inflow ? "text-emerald-700" : "text-rose-700",
                      )}
                    >
                      {inflow ? "+" : "−"}
                      {money(inflow ? m.debit : m.credit, currency)}
                    </p>
                  </li>
                );
              })}
            </ul>
          )}
        </DetailSheet>
      )}

      {receiptTarget && canAct && (
        <RecordReceivableReceiptDialog
          key={receiptTarget.key}
          customer={receiptTarget}
          currency={currency}
          onClose={() => setReceiptTarget(null)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {statementId && (
        <StatementSheet ledgerId={statementId} currency={currency} onClose={() => setStatementId(null)} />
      )}

      {payLiabilityId !== undefined && canAct && (
        <PayLiabilityDialog
          currency={currency}
          liabilities={liabilityOptions}
          initialLiabilityId={payLiabilityId}
          onClose={() => setPayLiabilityId(undefined)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {o && addExpense && canAct && (
        <AddExpenseDialog
          currency={currency}
          balances={o.balances as Balance[]}
          liabilityLedgers={liabilityLedgers}
          onLedgerCreated={refresh}
          onClose={() => setAddExpense(false)}
          onDone={(voucher) => {
            setExpenseBanner(null);
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {clearExpensesOpen && canEditPosted && (
        <ClearAllExpensesModal
          expenseCount={filteredExpenses.length}
          totalAmount={totalFilteredExpenses}
          currency={currency}
          fiscalYear={activeFiscalYear}
          fiscalYearLabel={fyBadgeText}
          onClose={() => setClearExpensesOpen(false)}
          onCleared={(deletedCount) => {
            refresh();
            setExpenseBanner(
              `Cleared ${deletedCount} expense ${deletedCount === 1 ? "entry" : "entries"} and updated books.`,
            );
          }}
        />
      )}

      {addLiability && canAct && (
        <AddLiabilityDialog
          currency={currency}
          onClose={() => setAddLiability(false)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {addLedgerModal && canAct && (
        <AddLedgerDialog
          currency={currency}
          initialType={addLedgerModal}
          subgroupOptions={subgroupOptions}
          onClose={() => setAddLedgerModal(null)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {ledgerToEdit && canEditPosted && (
        <EditLedgerDialog
          ledger={ledgerToEdit}
          subgroupOptions={subgroupOptions}
          onClose={() => setLedgerToEdit(null)}
          onSaved={() => {
            setLedgerToEdit(null);
            refresh();
          }}
        />
      )}

      {transfer && canAct && (
        <TransferDialog
          currency={currency}
          balances={(overview.data?.balances ?? []) as Balance[]}
          onClose={() => setTransfer(false)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {voucherToPrint && (
        <VoucherPrintModal
          voucher={voucherToPrint}
          currency={currency}
          clinicName={clinicName}
          onClose={() => setVoucherToPrint(null)}
        />
      )}
    </div>
  );
}

function RecordReceivableReceiptDialog({
  customer,
  currency,
  onClose,
  onDone,
}: {
  customer: CombinedCustomerReceivable;
  currency: string;
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const [amount, setAmount] = useState<string>(() =>
    customer.totalDue > 0 ? String(roundMoney(customer.totalDue)) : "",
  );
  const [account, setAccount] = useState<"cash" | "bank">("cash");
  const [paidAt, setPaidAt] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const recordReceipt = trpc.accounting.recordReceipt.useMutation({
    onSuccess: (_res, variables) => {
      const voucher: PrintableVoucher = {
        voucherType: "Receipt Voucher (Customer Receivable)",
        date: variables.paidAt,
        description: `Receipt received from ${customer.customerName}`,
        notes: variables.notes,
        lines: [
          {
            code: variables.account === "bank" ? "1010" : "1000",
            account: variables.account === "bank" ? "Bank Account" : "Cash in Hand",
            debit: variables.amount,
            credit: 0,
          },
          {
            account: `Customer — ${customer.customerName}`,
            debit: 0,
            credit: variables.amount,
          },
        ],
      };
      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  function handleSubmit() {
    setError(null);
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) {
      setError("Enter a receipt amount greater than zero.");
      return;
    }
    recordReceipt.mutate({
      customerName: customer.customerName,
      customerPhone: customer.customerPhone,
      patientId: customer.patientId,
      amount: n,
      account,
      paidAt: paidAt || todayISO(),
      notes: notes.trim() || null,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Record receipt — ${customer.customerName}`}
      description={`Outstanding due: ${money(customer.totalDue, currency)} (Clinic ${money(customer.clinicDue, currency)} + Sales ${money(customer.salesDue, currency)})`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={recordReceipt.isPending}>
            Cancel
          </Button>
          <Button className="flex-[1.5]" disabled={recordReceipt.isPending} onClick={handleSubmit}>
            {recordReceipt.isPending ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Save & Print
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Received amount" htmlFor="rcpt-amt" hint={currency}>
            <Input
              id="rcpt-amt"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </Field>

          <Field label="Received into" htmlFor="rcpt-acct">
            <Select
              id="rcpt-acct"
              value={account}
              onChange={(e) => setAccount(e.target.value as "cash" | "bank")}
            >
              <option value="cash">Cash in hand</option>
              <option value="bank">Bank account</option>
            </Select>
          </Field>
        </div>

        <Field label="Receipt date (BS)" htmlFor="rcpt-date" hint={`AD: ${paidAt}`}>
          <NepaliDateInput value={paidAt} max={todayISO()} onChange={setPaidAt} />
        </Field>

        <Field label="Notes" htmlFor="rcpt-notes" hint="Optional">
          <Textarea
            id="rcpt-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Settlement against pending bill or reference no."
          />
        </Field>

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>
        )}
      </div>
    </Modal>
  );
}

function BalanceSheetTab({
  balances,
  cashBankBalance,
  receivableBalance,
  closingStockBalance,
  closingStockQty,
  liabilitiesPayable,
  suppliersDue,
  netProfitLoss = 0,
  currency,
  fiscalYearLabel,
  onOpenLedger,
}: {
  balances: Balance[];
  cashBankBalance: number;
  receivableBalance: number;
  closingStockBalance: number;
  closingStockQty: number;
  liabilitiesPayable: number;
  suppliersDue: number;
  netProfitLoss?: number;
  currency: string;
  fiscalYearLabel: string;
  onOpenLedger: (id: string) => void;
}) {
  const sheet = useMemo(() => {
    const assetLedgers: Balance[] = [];
    const liabilityLedgers: Balance[] = [];
    const equityLedgers: Balance[] = [];

    for (const b of balances) {
      const t = String(b.type).toLowerCase();
      if (t === "asset") assetLedgers.push(b);
      else if (t === "liability") liabilityLedgers.push(b);
      else if (t === "equity") equityLedgers.push(b);
    }

    const stockLedgers = balances.filter((b) => isClosingOrStockLedger(b));
    const resolvedClosingStock = roundMoney(Number(closingStockBalance ?? 0));
    const primaryStockLedger = stockLedgers[0] ?? null;
    const receivableLedgers = assetLedgers.filter((b) => isReceivableLedger(b));
    const hasReceivableLedgerActivity = receivableLedgers.some(
      (b) => Number(b.activityCount ?? (hasNonZeroBalance(b.balance) ? 1 : 0)) > 0,
    );
    const resolvedReceivable = hasReceivableLedgerActivity
      ? roundMoney(receivableLedgers.reduce((sum, b) => sum + Number(b.balance ?? 0), 0))
      : roundMoney(Number(receivableBalance ?? 0));

    const otherAssetLedgers = assetLedgers.filter(
      (b) =>
        !b.isCashBank &&
        !isClosingOrStockLedger(b) &&
        !isReceivableLedger(b) &&
        hasNonZeroBalance(b.balance),
    );
    const otherAssetsSum = roundMoney(
      otherAssetLedgers.reduce((sum, b) => sum + Number(b.balance ?? 0), 0),
    );

    const totalAssets = roundMoney(
      Number(cashBankBalance ?? 0) +
        resolvedReceivable +
        resolvedClosingStock +
        otherAssetsSum,
    );

    const visibleLiabilityLedgers = liabilityLedgers.filter((b) => hasNonZeroBalance(b.balance));
    const visibleEquityLedgers = equityLedgers.filter((b) => hasNonZeroBalance(b.balance));

    const ledgerEquitySum = roundMoney(
      equityLedgers.reduce((sum, b) => sum + Number(b.balance ?? 0), 0),
    );
    const appliedProfitLoss = roundMoney(Number(netProfitLoss ?? 0));
    const totalEquity = roundMoney(ledgerEquitySum + appliedProfitLoss);

    const totalLiabilities = roundMoney(
      Number(liabilitiesPayable ?? 0) + Number(suppliersDue ?? 0),
    );
    const totalLiabilitiesAndEquity = roundMoney(totalLiabilities + totalEquity);
    const difference = roundMoney(totalAssets - totalLiabilitiesAndEquity);
    const isBalanced = Math.abs(difference) < 0.01;

    return {
      cashBankBalance: roundMoney(cashBankBalance),
      receivableBalance: resolvedReceivable,
      closingStock: resolvedClosingStock,
      closingStockQty: Number(closingStockQty ?? 0),
      primaryStockLedger,
      otherAssetLedgers,
      totalAssets,
      visibleLiabilityLedgers,
      liabilitiesPayable: roundMoney(liabilitiesPayable),
      suppliersDue: roundMoney(suppliersDue),
      totalLiabilities,
      visibleEquityLedgers,
      appliedProfitLoss,
      totalEquity,
      totalLiabilitiesAndEquity,
      difference,
      isBalanced,
    };
  }, [
    balances,
    cashBankBalance,
    receivableBalance,
    closingStockBalance,
    closingStockQty,
    liabilitiesPayable,
    suppliersDue,
    netProfitLoss,
  ]);

  const stockSubtitle =
    sheet.closingStockQty > 0
      ? `Closing stock (${sheet.closingStockQty} units) × weighted avg cost`
      : "Closing stock × weighted avg cost";

  return (
    <div className="balance-sheet-compact space-y-2">
      <style>{`
        .balance-sheet-compact .balance-sheet-summary { padding: .625rem .75rem; }
        .balance-sheet-compact .balance-sheet-summary-value { margin-top: .5rem; font-size: 1.05rem; line-height: 1.25rem; }
        .balance-sheet-compact .balance-sheet-summary-note { margin-top: .35rem; font-size: .625rem; line-height: .9rem; }
        .balance-sheet-compact .balance-sheet-panel > header { padding: .625rem .875rem; }
        .balance-sheet-compact .balance-sheet-panel > header h2 { font-size: .95rem; line-height: 1.25rem; }
        .balance-sheet-compact .balance-sheet-panel > header p { font-size: .6875rem; line-height: 1rem; }
        .balance-sheet-compact .balance-sheet-section-label { margin-bottom: .35rem; }
      `}</style>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <div className="balance-sheet-summary card-soft relative overflow-hidden border border-border/85">
          <p className="text-caption">Total Assets</p>
          <p className="balance-sheet-summary-value font-display leading-none font-bold tabular-nums text-sky-700">
            {money(sheet.totalAssets, currency)}
          </p>
          <p className="balance-sheet-summary-note text-muted-foreground">
            Cash–bank, receivables, closing stock &amp; assets · {fiscalYearLabel}
          </p>
        </div>

        <div className="balance-sheet-summary card-soft relative overflow-hidden border border-border/85">
          <p className="text-caption">Total Liabilities</p>
          <p className="balance-sheet-summary-value font-display leading-none font-bold tabular-nums text-rose-700">
            {money(sheet.totalLiabilities, currency)}
          </p>
          <p className="balance-sheet-summary-note text-muted-foreground">
            Payables &amp; supplier credit dues · {fiscalYearLabel}
          </p>
        </div>

        <div className="balance-sheet-summary card-soft relative overflow-hidden border border-border/85">
          <div className="flex items-start justify-between gap-2">
            <p className="text-caption">Total Equity</p>
            <Pill
              className="px-1.5 py-0.5 text-[0.62rem]"
              tone={
                sheet.isBalanced
                  ? "bg-emerald-100 text-emerald-700 ring-emerald-200"
                  : "bg-amber-100 text-amber-800 ring-amber-200"
              }
            >
              {sheet.isBalanced ? "Balanced" : `Diff ${money(Math.abs(sheet.difference), currency)}`}
            </Pill>
          </div>
          <p className="balance-sheet-summary-value font-display leading-none font-bold tabular-nums text-emerald-700">
            {money(sheet.totalEquity, currency)}
          </p>
          <p className="balance-sheet-summary-note text-muted-foreground">
            Owner capital &amp; equity ledgers · {fiscalYearLabel}
          </p>
        </div>
      </div>

      <div className="grid gap-2 lg:grid-cols-2">
        <Panel
          className="balance-sheet-panel"
          bodyClassName="p-2.5 sm:p-3"
          title="Assets"
          hint={`Financial position assets including closing stock (${fiscalYearLabel})`}
          action={
            <span className="text-xs font-bold tabular-nums text-sky-700">
              {money(sheet.totalAssets, currency)}
            </span>
          }
        >
          <ul className="divide-y divide-border/75">
            {hasNonZeroBalance(sheet.cashBankBalance) && (
              <li className="flex items-center justify-between gap-3 py-1 first:pt-0">
                <div>
                  <p className="text-xs font-semibold">Cash &amp; Bank</p>
                  <p className="text-[0.62rem] leading-4 text-muted-foreground">Cash in hand &amp; bank accounts</p>
                </div>
                <span className="text-xs font-bold tabular-nums">{money(sheet.cashBankBalance, currency)}</span>
              </li>
            )}

            {hasNonZeroBalance(sheet.receivableBalance) && (
              <li className="flex items-center justify-between gap-3 py-1">
                <div>
                  <p className="text-xs font-semibold">Net Accounts Receivable</p>
                  <p className="text-[0.62rem] leading-4 text-muted-foreground">Net patient &amp; customer ledger balance</p>
                </div>
                <span className="text-xs font-bold tabular-nums text-amber-700">
                  {money(sheet.receivableBalance, currency)}
                </span>
              </li>
            )}

            {sheet.primaryStockLedger ? (
              <li>
                <button
                  type="button"
                  onClick={() => onOpenLedger(sheet.primaryStockLedger!.id)}
                  className="flex w-full items-center gap-3 py-1 text-left transition-colors hover:bg-secondary/40"
                >
                  <span className="w-10 shrink-0 font-mono text-[0.68rem] text-muted-foreground">
                    {sheet.primaryStockLedger.code}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold">Closing Stock</p>
                    <p className="truncate text-[0.68rem] text-muted-foreground">
                      {stockSubtitle}
                    </p>
                  </div>
                  <span className="shrink-0 text-xs font-bold tabular-nums text-sky-700">
                    {money(sheet.closingStock, currency)}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ) : (
              <li className="flex items-center justify-between gap-3 py-1">
                <div>
                  <p className="text-xs font-semibold">Closing Stock</p>
                  <p className="text-[0.62rem] leading-4 text-muted-foreground">{stockSubtitle}</p>
                </div>
                <span className="text-xs font-bold tabular-nums text-sky-700">
                  {money(sheet.closingStock, currency)}
                </span>
              </li>
            )}

            {sheet.otherAssetLedgers.map((b) => (
              <li key={b.id}>
                <button
                  type="button"
                  onClick={() => onOpenLedger(b.id)}
                  className="flex w-full items-center gap-3 py-1 text-left transition-colors hover:bg-secondary/40"
                >
                  <span className="w-10 shrink-0 font-mono text-[0.68rem] text-muted-foreground">{b.code}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{b.name}</span>
                  <span className="shrink-0 text-xs font-bold tabular-nums">
                    {money(b.balance, currency)}
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </li>
            ))}

            <li className="flex items-center justify-between pt-1.5 text-[0.7rem] font-bold">
              <span>Total Assets</span>
              <span className="tabular-nums text-sky-700">{money(sheet.totalAssets, currency)}</span>
            </li>
          </ul>
        </Panel>

        <Panel
          className="balance-sheet-panel"
          bodyClassName="p-2.5 sm:p-3"
          title="Liabilities & Equity"
          hint={`Obligations and owner equity (${fiscalYearLabel})`}
          action={
            <span className="text-xs font-bold tabular-nums text-foreground">
              {money(sheet.totalLiabilitiesAndEquity, currency)}
            </span>
          }
        >
          <div className="space-y-2">
            <div>
              <p className="balance-sheet-section-label text-[0.62rem] font-bold tracking-wide text-muted-foreground uppercase">
                Liabilities
              </p>
              <ul className="divide-y divide-border/75 rounded-xl border border-border/80 px-2.5">
                {sheet.visibleLiabilityLedgers.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => onOpenLedger(b.id)}
                      className="flex w-full items-center gap-3 py-1 text-left transition-colors hover:bg-secondary/40"
                    >
                      <span className="w-10 shrink-0 font-mono text-[0.68rem] text-muted-foreground">{b.code}</span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">{b.name}</span>
                      <span className="shrink-0 text-xs font-bold tabular-nums text-rose-700">
                        {money(b.balance, currency)}
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
                {hasNonZeroBalance(sheet.suppliersDue) && (
                  <li className="flex items-center justify-between gap-3 py-1 text-[0.7rem]">
                    <span className="font-medium text-foreground">Supplier Credit Due</span>
                    <span className="font-bold tabular-nums text-amber-700">
                      {money(sheet.suppliersDue, currency)}
                    </span>
                  </li>
                )}
                <li className="flex items-center justify-between py-1 text-[0.7rem] font-bold">
                  <span>Total Liabilities</span>
                  <span className="tabular-nums text-rose-700">
                    {money(sheet.totalLiabilities, currency)}
                  </span>
                </li>
              </ul>
            </div>

            <div>
              <p className="balance-sheet-section-label text-[0.62rem] font-bold tracking-wide text-muted-foreground uppercase">
                Equity
              </p>
              <ul className="divide-y divide-border/75 rounded-xl border border-border/80 px-2.5">
                {sheet.visibleEquityLedgers.map((b) => (
                  <li key={b.id}>
                    <button
                      type="button"
                      onClick={() => onOpenLedger(b.id)}
                      className="flex w-full items-center gap-3 py-1 text-left transition-colors hover:bg-secondary/40"
                    >
                      <span className="w-10 shrink-0 font-mono text-[0.68rem] text-muted-foreground">{b.code}</span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium">{b.name}</span>
                      <span className="shrink-0 text-xs font-bold tabular-nums">
                        {money(b.balance, currency)}
                      </span>
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
                {hasNonZeroBalance(sheet.appliedProfitLoss) && (
                  <li className="flex items-center justify-between gap-3 py-1 text-[0.7rem]">
                    <span className="font-medium text-foreground">
                      {sheet.appliedProfitLoss >= 0 ? "Current Net Profit" : "Current Net Loss"}
                    </span>
                    <span
                      className={cn(
                        "font-bold tabular-nums",
                        sheet.appliedProfitLoss >= 0 ? "text-emerald-700" : "text-rose-700",
                      )}
                    >
                      {sheet.appliedProfitLoss >= 0 ? "+" : "−"}
                      {money(Math.abs(sheet.appliedProfitLoss), currency)}
                    </span>
                  </li>
                )}
                <li className="flex items-center justify-between py-1 text-[0.7rem] font-bold">
                  <span>Total Equity</span>
                  <span className="tabular-nums text-emerald-700">
                    {money(sheet.totalEquity, currency)}
                  </span>
                </li>
              </ul>
            </div>

            <div className="flex items-center justify-between border-t border-border/85 pt-1.5 text-xs font-bold">
              <span>Total Liabilities &amp; Equity</span>
              <span className="tabular-nums">{money(sheet.totalLiabilitiesAndEquity, currency)}</span>
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}

export function ChartOfAccountsSection() {
  const { user } = useAuth();
  const canEditSettings = canEditPostedEntries(user?.role);
  const isOwner = user?.role === "owner";

  const utils = trpc.useUtils();
  const overview = trpc.accounting.overview.useQuery(undefined, STANDARD_QUERY_OPTIONS);
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settings.data?.currency ?? "NPR";
  const clinicName = settings.data?.clinicName || "Clinic Accounts";

  const [addLedgerModal, setAddLedgerModal] = useState<StandardLedgerType | "other" | null>(null);
  const [ledgerToEdit, setLedgerToEdit] = useState<Balance | null>(null);
  const [statementId, setStatementId] = useState<string | null>(null);
  const [voucherToPrint, setVoucherToPrint] = useState<PrintableVoucher | null>(null);
  const [ledgerStatusError, setLedgerStatusError] = useState<string | null>(null);

  const balances = (overview.data?.balances ?? []) as Balance[];
  const subgroupOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...DEFAULT_LEDGER_SUBGROUPS,
          ...balances.map((balance) => ledgerSubgroupLabel(balance)),
        ]),
      ).sort((a, b) => a.localeCompare(b)),
    [balances],
  );

  const groups = useMemo(() => {
    const standardSet = new Set<string>(STANDARD_LEDGER_TYPES);
    const byType = new Map<string, Balance[]>();

    for (const b of balances) {
      const key = String(b.type).trim().toLowerCase() || "other";
      const list = byType.get(key);
      if (list) {
        list.push(b);
      } else {
        byType.set(key, [b]);
      }
    }

    const makeGroup = (key: string, rows: Balance[]) => {
      const bySubgroup = new Map<string, Balance[]>();
      for (const row of rows) {
        const label = ledgerSubgroupLabel(row);
        const subgroupKey = label.toLowerCase();
        const subgroupRows = bySubgroup.get(subgroupKey);
        if (subgroupRows) subgroupRows.push(row);
        else bySubgroup.set(subgroupKey, [row]);
      }
      return {
        key,
        label: STANDARD_LEDGER_TYPES.includes(key as StandardLedgerType)
          ? LEDGER_TYPE_LABEL[key as StandardLedgerType]
          : formatLedgerTypeLabel(key),
        rows,
        subgroups: Array.from(bySubgroup.entries()).map(([subgroupKey, subgroupRows]) => ({
          key: subgroupKey,
          label: ledgerSubgroupLabel(subgroupRows[0]),
          rows: subgroupRows,
          balance: subgroupRows.reduce((total, row) => total + row.balance, 0),
        })),
      };
    };

    const result: ReturnType<typeof makeGroup>[] = [];

    for (const type of STANDARD_LEDGER_TYPES) {
      const rows = byType.get(type);
      if (rows && rows.length > 0) {
        result.push(makeGroup(type, rows));
      }
    }

    for (const [key, rows] of byType.entries()) {
      if (!standardSet.has(key) && rows.length > 0) {
        result.push(makeGroup(key, rows));
      }
    }

    return result;
  }, [balances]);

  const refresh = useCallback(() => {
    void Promise.all([
      utils.accounting.overview.invalidate(),
      utils.accounting.trial.invalidate(),
      utils.accounting.journal.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.balances.invalidate(),
    ]);
  }, [utils]);

  const setLedgerBlocked = trpc.accounting.setLedgerBlocked.useMutation({
    onSuccess: () => {
      setLedgerStatusError(null);
      refresh();
    },
    onError: (error) => setLedgerStatusError(error.message),
  });

  const deleteNilBalanceLedger = trpc.accounting.deleteNilBalanceLedger.useMutation({
    onSuccess: async () => {
      setLedgerStatusError(null);
      refresh();
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
      ]);
    },
    onError: (error) => setLedgerStatusError(error.message),
  });

  return (
    <>
      <Panel
        title="Chart of accounts"
        hint="Account groups and ledger classifications used across accounting books. Click a ledger to inspect its statement."
        action={
          canEditSettings ? (
            <Button size="sm" variant="outline" className="rounded-lg text-xs" onClick={() => setAddLedgerModal("asset")}>
              <Plus className="size-3.5" /> Add Ledger
            </Button>
          ) : undefined
        }
      >
        {ledgerStatusError && (
          <p role="alert" className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {ledgerStatusError}
          </p>
        )}
        {overview.isLoading && <SkeletonList rows={3} />}
        {overview.isError && <ErrorState message={overview.error.message} onRetry={() => overview.refetch()} />}

        {!overview.isLoading && !overview.isError && (
          <div className="space-y-3">
            {groups.map((g) => (
              <div key={g.key} className="rounded-xl border border-border/85 bg-card/60 p-3">
                <div className="mb-2 flex items-center justify-between gap-2 border-b border-border/65 pb-2">
                  <div className="flex items-center gap-2">
                    <p className="text-[0.7rem] font-bold tracking-wide text-muted-foreground uppercase">
                      {g.label}
                    </p>
                    <span className="rounded-full bg-muted px-2 py-0.5 text-[0.62rem] font-semibold text-muted-foreground">
                      {g.rows.length}
                    </span>
                  </div>
                  {canEditSettings && (
                    <button
                      type="button"
                      onClick={() =>
                        setAddLedgerModal(
                          (STANDARD_LEDGER_TYPES as readonly string[]).includes(g.key)
                            ? (g.key as StandardLedgerType)
                            : "other",
                        )
                      }
                      className="text-[0.68rem] font-semibold text-primary hover:underline"
                    >
                      + Add {g.label.toLowerCase()}
                    </button>
                  )}
                </div>

                <div className="space-y-2">
                  {g.subgroups.map((subgroup) => (
                    <section key={subgroup.key} className="rounded-lg bg-background/70 px-2.5">
                      <div className="flex items-center justify-between gap-2 border-b border-border/50 py-1.5">
                        <p className="text-[0.68rem] font-semibold text-muted-foreground">
                          {subgroup.label}
                          <span className="ml-1.5 font-normal">({subgroup.rows.length})</span>
                        </p>
                        <p className="text-xs font-semibold tabular-nums text-muted-foreground">
                          {money(subgroup.balance, currency)}
                        </p>
                      </div>
                      <ul className="divide-y divide-border/75">
                        {subgroup.rows.map((b) => (
                          <li key={b.id} className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setStatementId(b.id)}
                              className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left transition-colors hover:bg-secondary/40"
                            >
                              <span className="w-10 shrink-0 font-mono text-[0.68rem] text-muted-foreground">
                                {b.code}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-sm font-medium">{b.name}</span>
                              {b.isSystem && (
                                <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[0.62rem] font-medium text-primary">
                                  system
                                </span>
                              )}
                              {b.isBlocked && (
                                <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[0.62rem] font-semibold text-rose-700">
                                  blocked
                                </span>
                              )}
                              <span
                                className={cn(
                                  "shrink-0 text-sm font-bold tabular-nums",
                                  b.balance < 0 && "text-rose-700",
                                )}
                              >
                                {money(b.balance, currency)}
                              </span>
                              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
                            </button>
                            {canEditSettings && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => setLedgerToEdit(b)}
                                className="h-7 shrink-0 rounded-lg px-2 text-[0.68rem] text-muted-foreground hover:text-primary"
                                aria-label={`Edit ledger ${b.name}`}
                                title="Edit ledger"
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                            )}
                            {canEditSettings && (
                              <Button
                                type="button"
                                size="sm"
                                variant={b.isBlocked ? "outline" : "ghost"}
                                disabled={setLedgerBlocked.isPending}
                                onClick={() => {
                                  setLedgerStatusError(null);
                                  setLedgerBlocked.mutate({
                                    ledgerId: b.id,
                                    isBlocked: !b.isBlocked,
                                  });
                                }}
                                className={cn(
                                  "h-7 shrink-0 rounded-lg px-2 text-[0.68rem]",
                                  b.isBlocked
                                    ? "text-emerald-700 hover:text-emerald-800"
                                    : "text-muted-foreground hover:text-rose-700",
                                )}
                              >
                                {b.isBlocked ? "Unblock" : "Block"}
                              </Button>
                            )}
                            {isOwner &&
                              !b.isSystem &&
                              Math.abs(b.balance) < 0.005 &&
                              (b.activityCount ?? 0) === 0 && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  disabled={deleteNilBalanceLedger.isPending}
                                  onClick={() => {
                                    const confirmed = window.confirm(
                                      b.group?.trim().toLowerCase() === "customer" ||
                                        /^customer\s*-/i.test(b.name)
                                        ? `Delete customer "${b.name}" and matching clinic patient records? Deletion is blocked if linked clinical or financial history exists.`
                                        : `Delete ledger "${b.name}"? Only unused, zero-balance ledgers can be deleted.`,
                                    );
                                    if (!confirmed) return;
                                    setLedgerStatusError(null);
                                    deleteNilBalanceLedger.mutate({ ledgerId: b.id });
                                  }}
                                  className="h-7 shrink-0 rounded-lg px-2 text-[0.68rem] text-muted-foreground hover:text-destructive"
                                  aria-label={`Delete zero-balance ledger ${b.name}`}
                                  title="Delete unused zero-balance ledger"
                                >
                                  <Trash2 className="size-3.5" />
                                </Button>
                              )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {addLedgerModal && canEditSettings && (
        <AddLedgerDialog
          currency={currency}
          initialType={addLedgerModal}
          subgroupOptions={subgroupOptions}
          onClose={() => setAddLedgerModal(null)}
          onDone={(voucher) => {
            refresh();
            if (voucher) setVoucherToPrint(voucher);
          }}
        />
      )}

      {ledgerToEdit && canEditSettings && (
        <EditLedgerDialog
          ledger={ledgerToEdit}
          subgroupOptions={subgroupOptions}
          onClose={() => setLedgerToEdit(null)}
          onSaved={() => {
            setLedgerToEdit(null);
            refresh();
          }}
        />
      )}

      {statementId && (
        <StatementSheet ledgerId={statementId} currency={currency} onClose={() => setStatementId(null)} />
      )}

      {voucherToPrint && (
        <VoucherPrintModal
          voucher={voucherToPrint}
          currency={currency}
          clinicName={clinicName}
          onClose={() => setVoucherToPrint(null)}
        />
      )}
    </>
  );
}

function VoucherPrintModal({
  voucher,
  currency,
  clinicName,
  onClose,
}: {
  voucher: PrintableVoucher;
  currency: string;
  clinicName: string;
  onClose: () => void;
}) {
  const { totalDebit, totalCredit } = useMemo(() => {
    let dr = 0;
    let cr = 0;
    for (const l of voucher.lines) {
      dr += l.debit;
      cr += l.credit;
    }
    return { totalDebit: dr, totalCredit: cr };
  }, [voucher.lines]);

  return (
    <Modal
      open
      onClose={onClose}
      title="Entry Saved — Print Voucher"
      description="Review the accounting voucher below or print a copy for your records."
      footer={
        <div className="flex gap-2 print:hidden">
          <Button variant="ghost" className="flex-1" onClick={onClose}>
            Done
          </Button>
          <Button className="flex-[1.4]" onClick={() => window.print()}>
            <Printer className="size-4" /> Print Voucher
          </Button>
        </div>
      }
    >
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-accounting-voucher,
          #printable-accounting-voucher * {
            visibility: visible !important;
          }
          #printable-accounting-voucher {
            position: relative !important;
            width: 100% !important;
            padding: 24px !important;
            background: #ffffff !important;
            color: #000000 !important;
            border: none !important;
            box-shadow: none !important;
          }
        }
      `}</style>

      <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 print:hidden">
        <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
        <span>Posted to voucher books. Ready to print.</span>
      </div>

      <div
        id="printable-accounting-voucher"
        className="rounded-xl border border-border/85 bg-white p-4 text-slate-900 shadow-2xs"
      >
        <div className="flex items-start justify-between border-b border-slate-300 pb-3">
          <div>
            <p className="font-display text-base font-bold">{clinicName}</p>
            <p className="text-[0.7rem] font-semibold tracking-wider text-slate-600 uppercase">
              {voucher.voucherType}
            </p>
          </div>
          <div className="text-right text-xs">
            {voucher.entryNo && (
              <p className="font-mono font-bold text-slate-800">{voucher.entryNo}</p>
            )}
            <p className="font-medium text-slate-700">
              BS: {formatNepaliDate(voucher.date, { withBsSuffix: true })}
            </p>
            <p className="text-[0.68rem] text-slate-500">AD: {voucher.date.slice(0, 10)}</p>
          </div>
        </div>

        <div className="mt-3 text-xs">
          <p className="text-[0.65rem] font-bold tracking-wide text-slate-500 uppercase">Particulars</p>
          <p className="mt-0.5 font-semibold text-slate-900">{voucher.description}</p>
          {voucher.notes && (
            <p className="mt-1 text-[0.7rem] text-slate-600">Note: {voucher.notes}</p>
          )}
        </div>

        <table className="mt-3 w-full border-collapse text-xs">
          <thead>
            <tr className="border-y border-slate-300 bg-slate-50 text-left text-[0.65rem] font-bold tracking-wide text-slate-600 uppercase">
              <th className="py-1.5 pr-2">Code</th>
              <th className="py-1.5 pr-2">Account Head</th>
              <th className="py-1.5 pr-2 text-right">Debit</th>
              <th className="py-1.5 text-right">Credit</th>
            </tr>
          </thead>
          <tbody>
            {voucher.lines.map((line, idx) => (
              <tr key={idx} className="border-b border-slate-200">
                <td className="py-1.5 pr-2 font-mono text-[0.65rem] text-slate-500">
                  {line.code || "—"}
                </td>
                <td className="py-1.5 pr-2 font-medium">{line.account}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">
                  {line.debit > 0 ? money(line.debit, currency) : "—"}
                </td>
                <td className="py-1.5 text-right tabular-nums">
                  {line.credit > 0 ? money(line.credit, currency) : "—"}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-400 font-bold">
              <td />
              <td className="py-2 text-[0.7rem] uppercase">Total</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(totalDebit, currency)}</td>
              <td className="py-2 text-right tabular-nums">{money(totalCredit, currency)}</td>
            </tr>
          </tfoot>
        </table>

        <div className="mt-8 grid grid-cols-2 gap-6 pt-4 text-[0.7rem] text-slate-600">
          <div className="border-t border-slate-400 pt-1 text-center">Prepared by</div>
          <div className="border-t border-slate-400 pt-1 text-center">Approved / Received by</div>
        </div>
      </div>
    </Modal>
  );
}

function ProfitAndLossTab({
  balances,
  salesRows = [],
  salesTotal = 0,
  salesReturns = [],
  salesReturnsTotal = 0,
  purchasesList = [],
  purchaseReturns = [],
  purchaseReturnsTotal = 0,
  expenseRows = [],
  expenseTotal = 0,
  stockItems = [],
  actualClosingStock = null,
  closingStockBalance = 0,
  currency,
}: {
  balances: Balance[];
  salesRows?: Array<{ issuedAt?: string | null; total?: number | string | null }>;
  salesTotal?: number;
  salesReturns?: Array<{ returnedAt?: string | null; total?: number | string | null }>;
  salesReturnsTotal?: number;
  purchasesList?: PurchaseRecord[];
  purchaseReturns?: Array<{ returnedAt?: string | null; total?: number | string | null }>;
  purchaseReturnsTotal?: number;
  expenseRows?: Array<{ spentAt?: string | null; amount?: number | string | null }>;
  expenseTotal?: number;
  stockItems?: StockCatalogItem[];
  actualClosingStock?: ActualClosingStockSummary | null;
  closingStockBalance?: number;
  currency: string;
}) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState(todayISO());
  const hasDateFilter = Boolean(dateFrom || dateTo);
  const dateMatches = (value: unknown) => {
    const date = String(value ?? "").slice(0, 10);
    return (!dateFrom || date >= dateFrom) && (!dateTo || date <= dateTo);
  };
  const rangeSalesTotal = roundMoney(
    salesRows
      .filter((row) => dateMatches(row.issuedAt))
      .reduce((sum, row) => sum + Math.max(0, parseNumeric(row.total)), 0),
  );
  const rangeSalesReturnsTotal = roundMoney(
    salesReturns
      .filter((row) => dateMatches(row.returnedAt))
      .reduce((sum, row) => sum + Math.max(0, parseNumeric(row.total)), 0),
  );
  const rangePurchaseReturnsTotal = roundMoney(
    purchaseReturns
      .filter((row) => dateMatches(row.returnedAt))
      .reduce((sum, row) => sum + Math.max(0, parseNumeric(row.total)), 0),
  );
  const rangePurchasesTotal = roundMoney(
    purchasesList
      .filter((row) => dateMatches(row.purchasedAt ?? row.billDate ?? row.date ?? row.createdAt))
      .reduce((sum, row) => {
        const value =
          row.totalAmount ?? row.grandTotal ?? row.total ?? row.amount ?? row.subtotal ?? 0;
        return sum + Math.max(0, parseNumeric(value));
      }, 0),
  );
  const rangeExpenseTotal = roundMoney(
    expenseRows
      .filter((row) => dateMatches(row.spentAt))
      .reduce((sum, row) => sum + Math.max(0, parseNumeric(row.amount)), 0),
  );
  const effectiveSalesTotal = hasDateFilter ? rangeSalesTotal : salesTotal;
  const effectiveSalesReturnsTotal = hasDateFilter ? rangeSalesReturnsTotal : salesReturnsTotal;
  const effectivePurchaseReturnsTotal = hasDateFilter ? rangePurchaseReturnsTotal : purchaseReturnsTotal;
  const effectivePurchasesTotal = hasDateFilter ? rangePurchasesTotal : purchasesList.reduce((sum, row) => {
    const value = row.totalAmount ?? row.grandTotal ?? row.total ?? row.amount ?? row.subtotal ?? 0;
    return sum + Math.max(0, parseNumeric(value));
  }, 0);
  const effectiveExpenseTotal = hasDateFilter ? rangeExpenseTotal : expenseTotal;

  const pnl = useMemo(() => {
    let incomeLedgerTotal = 0;
    let operatingExpenseTotal = 0;
    let openingStockFromLedger = 0;
    let purchaseFromLedger = 0;

    for (const b of balances) {
      const t = String(b.type).toLowerCase();
      const nameLower = String(b.name ?? "").trim().toLowerCase();
      const groupLower = String(b.group ?? "").trim().toLowerCase();

      const isOpeningStockLedger =
        nameLower.includes("opening stock") || groupLower.includes("opening_stock");
      const isPurchaseLedger = isPurchaseLedgerEntry(b);
      const isStockLedger = isClosingOrStockLedger(b);

      if (isOpeningStockLedger) {
        openingStockFromLedger += Math.max(0, Number(b.balance ?? 0));
      } else if (isPurchaseLedger) {
        purchaseFromLedger += Math.max(0, Number(b.balance ?? 0));
      }

      if (t === "income") {
        incomeLedgerTotal += Number(b.balance ?? 0);
      } else if (t === "expense" && !isPurchaseLedger && !isStockLedger) {
        operatingExpenseTotal += Math.max(0, Number(b.balance ?? 0));
      }
    }

    const grossSalesAmount =
      Number(effectiveSalesTotal ?? 0) > 0
        ? Number(effectiveSalesTotal)
        : incomeLedgerTotal + effectiveSalesReturnsTotal;
    const salesAmount = roundMoney(grossSalesAmount - effectiveSalesReturnsTotal);

    let closingStockQty = 0;
    let closingStockValue = 0;
    if (actualClosingStock?.items?.length) {
      for (const item of actualClosingStock.items) {
        const qty = Math.max(0, Number(item.closingQty ?? 0));
        const avgCost = Math.max(0, Number(item.avgUnitCost ?? 0));
        closingStockQty += qty;
        closingStockValue += qty * avgCost;
      }
      closingStockValue = roundMoney(closingStockValue);
    } else {
      closingStockQty = Number(actualClosingStock?.totalClosingQty ?? 0);
      closingStockValue = roundMoney(
        Number.isFinite(Number(actualClosingStock?.totalClosingValue))
          ? Number(actualClosingStock?.totalClosingValue)
          : Number(closingStockBalance ?? 0),
      );
    }

    let openingStockFromItems = 0;
    for (const sItem of stockItems) {
      const openQty = Math.max(
        0,
        parseNumeric(sItem.openingQty ?? sItem.openingStock ?? 0),
      );
      const openRate = Math.max(
        0,
        parseNumeric(
          sItem.openingUnitCost ??
            sItem.costPrice ??
            sItem.purchasePrice ??
            sItem.unitCost ??
            sItem.rate ??
            sItem.price ??
            0,
        ),
      );
      openingStockFromItems += openQty * openRate;
    }
    const openingStockValue = roundMoney(
      openingStockFromItems > 0 ? openingStockFromItems : openingStockFromLedger,
    );

    const purchasesFromBills = roundMoney(effectivePurchasesTotal);

    const grossPurchasesValue = roundMoney(
      purchasesFromBills > 0 ? purchasesFromBills : purchaseFromLedger + effectivePurchaseReturnsTotal,
    );
    const purchasesValue = roundMoney(
      Math.max(0, grossPurchasesValue - effectivePurchaseReturnsTotal),
    );
    const grossProfitLoss = roundMoney(
      salesAmount + closingStockValue - openingStockValue - purchasesValue,
    );

    const totalExpenses = roundMoney(hasDateFilter ? effectiveExpenseTotal : operatingExpenseTotal);
    const netProfitLoss = roundMoney(grossProfitLoss - totalExpenses);

    return {
      grossSalesAmount,
      salesReturnsTotal,
      salesAmount,
      closingStockQty,
      closingStockValue,
      openingStockValue,
      grossPurchasesValue,
      purchaseReturnsTotal,
      purchasesValue,
      grossProfitLoss,
      totalExpenses,
      netProfitLoss,
    };
  }, [
    balances,
    effectiveSalesTotal,
    effectiveSalesReturnsTotal,
    effectivePurchasesTotal,
    effectivePurchaseReturnsTotal,
    effectiveExpenseTotal,
    hasDateFilter,
    stockItems,
    actualClosingStock,
    closingStockBalance,
  ]);

  const isGrossProfit = pnl.grossProfitLoss >= 0;
  const isNetProfit = pnl.netProfitLoss >= 0;

  function printPnl() {
    const escapeHtml = (value: string | number) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) return;
    printWindow.document.write(`
      <!doctype html><html><head><meta charset="utf-8"><title>Profit and Loss Statement</title>
      <style>
        @page { size: A4; margin: 12mm; } body { font-family: Arial,sans-serif; font-size: 11px; color:#111; margin:0 }
        h1 { font-size:16px; margin:0 0 4px } .meta { color:#555; margin-bottom:10px }
        .grid { display:grid; grid-template-columns:1fr 1fr; gap:10px } .box { border:1px solid #ccc; padding:8px }
        .row { display:flex; justify-content:space-between; border-bottom:1px solid #eee; padding:4px 0 }
        .total { font-weight:bold; padding-top:6px } @media print { body { -webkit-print-color-adjust:exact } }
      </style></head><body>
      <h1>Profit & Loss Statement</h1><div class="meta">Period: ${escapeHtml(dateFrom || "Beginning")} to ${escapeHtml(dateTo || "Latest")}</div>
      <div class="grid">
        <div class="box"><h2>Trading Account</h2>
          <div class="row"><span>Sales</span><b>${escapeHtml(money(pnl.grossSalesAmount, currency))}</b></div>
          <div class="row"><span>Sales Returns</span><b>${escapeHtml(money(pnl.salesReturnsTotal, currency))}</b></div>
          <div class="row"><span>Purchases</span><b>${escapeHtml(money(pnl.purchasesValue, currency))}</b></div>
          <div class="row total"><span>${isGrossProfit ? "Gross Profit" : "Gross Loss"}</span><b>${escapeHtml(money(Math.abs(pnl.grossProfitLoss), currency))}</b></div>
        </div>
        <div class="box"><h2>Profit & Loss Summary</h2>
          <div class="row"><span>Gross ${isGrossProfit ? "Profit" : "Loss"}</span><b>${escapeHtml(money(Math.abs(pnl.grossProfitLoss), currency))}</b></div>
          <div class="row"><span>Expenses</span><b>${escapeHtml(money(pnl.totalExpenses, currency))}</b></div>
          <div class="row total"><span>Net ${isNetProfit ? "Profit" : "Loss"}</span><b>${escapeHtml(money(Math.abs(pnl.netProfitLoss), currency))}</b></div>
        </div>
      </div></body></html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => printWindow.print();
  }

  return (
    <div className="pnl-compact space-y-2">
      <div className="flex items-center gap-1.5 rounded-lg border border-border/70 bg-card px-2 py-1.5">
        <span className="shrink-0 text-[0.65rem] font-semibold text-muted-foreground">From</span>
        <NepaliCalendarDateInput
          value={dateFrom}
          onChange={setDateFrom}
          max={dateTo || undefined}
          allowEmpty
          ariaLabel="P and L from date"
          className="w-32 sm:w-36"
        />
        <span className="shrink-0 text-[0.65rem] font-semibold text-muted-foreground">To</span>
        <NepaliCalendarDateInput
          value={dateTo}
          onChange={setDateTo}
          min={dateFrom || undefined}
          ariaLabel="P and L to date"
          className="w-32 sm:w-36"
        />
        <Button size="sm" variant="outline" className="h-9 shrink-0 px-2" onClick={printPnl}>
          <Printer className="size-3.5" /> Print
        </Button>
      </div>
      <style>{`
        .pnl-compact .pnl-panel > header { padding: .625rem .875rem; }
        .pnl-compact .pnl-panel > header h2 { font-size: .95rem; line-height: 1.25rem; }
      `}</style>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
      <Panel
        className="pnl-panel"
        bodyClassName="p-2.5 sm:p-3"
        title="Trading Account"
      >
        <div className="divide-y divide-border/75 text-xs">
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">(+) Sales</span>
            <span className="font-semibold tabular-nums text-sky-700">
              +{money(pnl.grossSalesAmount, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">(−) Sales Returns</span>
            <span className="font-semibold tabular-nums text-rose-700">
              −{money(pnl.salesReturnsTotal, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 font-semibold">
            <span>(=) Net Sales</span>
            <span className="tabular-nums text-sky-700">{money(pnl.salesAmount, currency)}</span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">
              (+) Closing Stock ({pnl.closingStockQty} units × weighted avg cost)
            </span>
            <span className="font-semibold tabular-nums text-sky-700">
              +{money(pnl.closingStockValue, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">(−) Opening Stock</span>
            <span className="font-semibold tabular-nums text-rose-700">
              −{money(pnl.openingStockValue, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">(−) Purchases (Trading Cost Only)</span>
            <span className="font-semibold tabular-nums text-rose-700">
              −{money(pnl.grossPurchasesValue, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="text-muted-foreground">(+) Purchase Returns</span>
            <span className="font-semibold tabular-nums text-emerald-700">
              +{money(pnl.purchaseReturnsTotal, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1 font-semibold">
            <span>(=) Net Purchases</span>
            <span className="tabular-nums text-rose-700">
              −{money(pnl.purchasesValue, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1.5 text-xs font-bold">
            <span>{isGrossProfit ? "Gross Profit" : "Gross Loss"}</span>
            <span className={cn("tabular-nums", isGrossProfit ? "text-sky-700" : "text-rose-700")}>
              {isGrossProfit ? "+" : "−"}
              {money(Math.abs(pnl.grossProfitLoss), currency)}
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        className="pnl-panel"
        bodyClassName="p-2.5 sm:p-3"
        title="Profit & Loss Summary"
      >
        <div className="divide-y divide-border/75 text-xs">
          <div className="flex items-center justify-between py-1">
            <span className="font-medium text-muted-foreground">
              {isGrossProfit ? "Gross Profit (from Trading)" : "Gross Loss (from Trading)"}
            </span>
            <span className={cn("font-semibold tabular-nums", isGrossProfit ? "text-sky-700" : "text-rose-700")}>
              {isGrossProfit ? "+" : "−"}
              {money(Math.abs(pnl.grossProfitLoss), currency)}
            </span>
          </div>
          <div className="flex items-center justify-between py-1">
            <span className="font-medium text-muted-foreground">Less: Expenses</span>
            <span className="font-semibold tabular-nums text-rose-700">
              −{money(pnl.totalExpenses, currency)}
            </span>
          </div>
          <div className="flex items-center justify-between pt-1.5 text-xs font-bold">
            <span>{isNetProfit ? "Net Profit" : "Net Loss"}</span>
            <span className={cn("tabular-nums", isNetProfit ? "text-emerald-700" : "text-rose-700")}>
              {isNetProfit ? "+" : "−"}
              {money(Math.abs(pnl.netProfitLoss), currency)}
            </span>
          </div>
        </div>
      </Panel>
      </div>
    </div>
  );
}

function FigureCard({
  label,
  value,
  onClick,
  wide,
}: {
  label: string;
  value: string;
  onClick: () => void;
  wide?: boolean;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onClick();
        }
      }}
      className={cn(
        "card-soft relative cursor-pointer overflow-hidden border border-border/85 p-2.5 text-left transition-colors hover:border-primary/45 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-none",
        wide && "col-span-2 lg:col-span-1",
      )}
    >
      <div>
        <p className="text-caption">{label}</p>
        <p className="font-display mt-1 text-base leading-tight font-bold tracking-tight tabular-nums">
          {value}
        </p>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/85 bg-muted/25 px-3 py-2">
      <p className="text-[0.68rem] font-semibold text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-bold tabular-nums">{value}</p>
    </div>
  );
}

function DetailSheet({
  title,
  subtitle,
  onClose,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Modal open onClose={onClose} title={title} description={subtitle} footer={action}>
      <div className="max-h-[60vh] overflow-y-auto">{children}</div>
    </Modal>
  );
}

function LedgersTab({
  balances,
  uniqueCustomerCount,
  currency,
  canAct,
  canEdit,
  onOpen,
  onAddLedger,
  onEdit,
}: {
  balances: Balance[];
  uniqueCustomerCount: number;
  currency: string;
  canAct: boolean;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onAddLedger: (presetType?: StandardLedgerType | "other") => void;
  onEdit: (ledger: Balance) => void;
}) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [subgroupFilter, setSubgroupFilter] = useState<string>("all");
  const deferredSearch = useDeferredValue(search.trim().toLowerCase());

  const { typeOptions, subgroupOptions, indexedBalances } = useMemo(() => {
    const unique = new Map<string, string>();
    const subgroups = new Set<string>();
    const prepared = balances.map((b) => {
      const typeKey = String(b.type).toLowerCase();
      const typeLabel = formatLedgerTypeLabel(typeKey);
      const subgroupLabel = ledgerSubgroupLabel(b);
      if (!unique.has(typeKey)) {
        unique.set(typeKey, typeLabel);
      }
      subgroups.add(subgroupLabel);
      return {
        row: b,
        typeKey,
        subgroupLabel,
        searchBlob: `${b.name.toLowerCase()} ${b.code.toLowerCase()} ${typeLabel.toLowerCase()} ${subgroupLabel.toLowerCase()}`,
      };
    });
    return {
      typeOptions: [...unique.entries()],
      subgroupOptions: [...subgroups].sort((a, b) => a.localeCompare(b)),
      indexedBalances: prepared,
    };
  }, [balances]);

  const filtered = useMemo(() => {
    return indexedBalances
      .filter(({ typeKey, subgroupLabel, searchBlob }) => {
        if (typeFilter !== "all" && typeKey !== typeFilter) return false;
        if (subgroupFilter !== "all" && subgroupLabel !== subgroupFilter) return false;
        if (!deferredSearch) return true;
        return searchBlob.includes(deferredSearch);
      })
      .map((item) => item.row);
  }, [indexedBalances, deferredSearch, subgroupFilter, typeFilter]);

  const subgroups = useMemo(() => {
    const grouped = new Map<string, Balance[]>();
    for (const balance of filtered) {
      const label = ledgerSubgroupLabel(balance);
      const rows = grouped.get(label);
      if (rows) rows.push(balance);
      else grouped.set(label, [balance]);
    }
    return [...grouped.entries()].map(([label, rows]) => ({
      label,
      rows,
      balance: rows.reduce((total, row) => total + row.balance, 0),
    }));
  }, [filtered]);

  return (
    <div className="space-y-3">
      <Panel
        title="All ledgers"
        hint="Click any ledger name to view its full statement."
        action={
          canAct ? (
            <Button size="sm" variant="outline" className="rounded-lg text-xs" onClick={() => onAddLedger("asset")}>
              <Plus className="size-3.5" /> Add Ledger
            </Button>
          ) : undefined
        }
      >
        <div className="mb-3 flex flex-col gap-2 sm:flex-row">
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ledger name or code..."
            className="h-9 text-xs sm:flex-1"
          />
          <Select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="h-9 text-xs sm:w-44"
            aria-label="Filter by account group"
          >
            <option value="all">All types ({balances.length})</option>
            {typeOptions.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
          <Select
            value={subgroupFilter}
            onChange={(e) => setSubgroupFilter(e.target.value)}
            className="h-9 text-xs sm:w-44"
            aria-label="Filter by subgroup"
          >
            <option value="all">All subgroups ({balances.length})</option>
            {subgroupOptions.map((subgroup) => (
              <option key={subgroup} value={subgroup}>
                {subgroup}
              </option>
            ))}
          </Select>
        </div>
        <p className="mb-3 text-xs text-muted-foreground">
          Unique customer names across clinic patients and customer ledgers: {uniqueCustomerCount}
        </p>

        {filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<BookOpen className="size-5" />}
            title="No matching ledgers"
            body="Try clearing your search or changing the account type filter."
          />
        ) : (
          <div className="space-y-3">
            {subgroups.map((subgroup) => (
              <section key={subgroup.label} className="overflow-hidden rounded-xl border border-border/80">
                <div className="flex items-center justify-between gap-3 bg-muted/40 px-3 py-2">
                  <p className="text-xs font-semibold text-muted-foreground">
                    {subgroup.label} <span className="font-normal">({subgroup.rows.length})</span>
                  </p>
                  <p className="text-xs font-bold tabular-nums">{money(subgroup.balance, currency)}</p>
                </div>
                <ul className="divide-y divide-border/75 px-3">
                  {subgroup.rows.map((b) => (
                    <li
                      key={b.id}
                      className="flex items-center justify-between gap-3 py-2.5 hover:bg-secondary/30"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <span className="w-11 shrink-0 font-mono text-[0.68rem] text-muted-foreground">
                          {b.code}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpen(b.id)}
                          className="truncate text-left text-sm font-semibold text-foreground underline-offset-4 hover:text-primary hover:underline"
                          title="Open ledger statement"
                        >
                          {b.name}
                        </button>
                        <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.62rem] font-medium text-muted-foreground sm:inline">
                          {formatLedgerTypeLabel(String(b.type))}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpen(b.id)}
                          className="flex items-center gap-1.5 text-right"
                          title="Open ledger statement"
                        >
                          <span
                            className={cn(
                              "text-sm font-bold tabular-nums",
                              b.balance < 0 && "text-rose-700",
                            )}
                          >
                            {money(b.balance, currency)}
                          </span>
                          <ChevronRight className="size-3.5 text-muted-foreground" />
                        </button>
                        {canEdit && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => onEdit(b)}
                            className="h-7 rounded-lg px-2 text-muted-foreground hover:text-primary"
                            aria-label={`Edit ledger ${b.name}`}
                            title="Edit ledger"
                          >
                            <Pencil className="size-3.5" />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

type ManualVoucherLine = {
  ledgerId: string;
  debit: number;
  credit: number;
  memo: string;
};

function SearchableLedgerSelect({
  value,
  options,
  onChange,
  lineNumber,
}: {
  value: string;
  options: Balance[];
  onChange: (ledgerId: string) => void;
  lineNumber: number;
}) {
  const [search, setSearch] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const normalizedSearch = search.trim().toLowerCase();
  const matchingOptions = options.filter((balance) =>
    `${balance.code} ${balance.name} ${balance.group ?? ""} ${balance.subgroup ?? ""}`
      .toLowerCase()
      .includes(normalizedSearch),
  );
  const selectedOption = options.find((balance) => balance.id === value);
  const inputId = `ledger-picker-${lineNumber}`;
  const listboxId = `${inputId}-options`;

  return (
    <div className="relative col-span-2 sm:col-span-1">
      <Input
        id={inputId}
        role="combobox"
        aria-label={`Account for line ${lineNumber}`}
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={
          isOpen && matchingOptions[activeIndex]
            ? `${listboxId}-${matchingOptions[activeIndex].id}`
            : undefined
        }
        autoComplete="off"
        value={isOpen ? search : selectedOption ? `${selectedOption.code} - ${selectedOption.name}` : ""}
        placeholder="Search or select account"
        onFocus={() => {
          setSearch("");
          setActiveIndex(-1);
          setIsOpen(true);
        }}
        onBlur={() => setIsOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setIsOpen(true);
            setActiveIndex((index) => Math.min(index + 1, matchingOptions.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter" && isOpen && matchingOptions[activeIndex]) {
            event.preventDefault();
            onChange(matchingOptions[activeIndex].id);
            setIsOpen(false);
          } else if (event.key === "Escape") {
            setIsOpen(false);
          }
        }}
        onChange={(event) => {
          setSearch(event.target.value);
          setActiveIndex(-1);
          setIsOpen(true);
        }}
      />
      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`Accounts for line ${lineNumber}`}
          className="absolute z-50 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border bg-card p-1 shadow-lg"
        >
          {matchingOptions.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">No matching accounts</p>
          ) : (
            matchingOptions.map((balance, index) => (
              <div
                key={balance.id}
                id={`${listboxId}-${balance.id}`}
                role="option"
                aria-selected={balance.id === value}
                className={cn(
                  "cursor-pointer rounded-lg px-3 py-2 text-sm",
                  index === activeIndex ? "bg-muted" : "hover:bg-muted/70",
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  onChange(balance.id);
                  setIsOpen(false);
                }}
              >
                {balance.code} - {balance.name}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function ManualVoucherModal({
  balances,
  entry,
  kind,
  onClose,
  onSaved,
}: {
  balances: Balance[];
  entry?: JournalEntryRecord;
  kind: "payment" | "receipt" | "contra" | "journal";
  onClose: () => void;
  onSaved: () => void;
}) {
  const create = trpc.accounting.createManualVoucher.useMutation();
  const update = trpc.accounting.updateManualVoucher.useMutation();
  const [entryDate, setEntryDate] = useState(entry?.entryDate ?? todayISO());
  const [description, setDescription] = useState(entry?.description ?? "");
  const [error, setError] = useState<string | null>(null);
  const [lines, setLines] = useState<ManualVoucherLine[]>(() => {
    if (entry) {
      return entry.lines.map((line) => {
        const match = balances.find(
          (balance) =>
            balance.code === line.code ||
            balance.name.toLowerCase() === String(line.name ?? "").trim().toLowerCase(),
        );
        return {
          ledgerId: match?.id ?? "",
          debit: line.debit,
          credit: line.credit,
          memo: line.memo ?? "",
        };
      });
    }
    return [
      { ledgerId: "", debit: 0, credit: 0, memo: "" },
      { ledgerId: "", debit: 0, credit: 0, memo: "" },
    ];
  });

  const isPartyLedger = (balance: Balance) =>
    /customer|supplier|vendor|party|receivable|payable/i.test(
      `${balance.name} ${balance.group ?? ""} ${balance.subgroup ?? ""}`,
    );
  const isSystemManagedVoucherLedger = (balance: Balance) => {
    const code = balance.code.trim().toUpperCase();
    const name = balance.name.trim().toLowerCase();
    const group = String(balance.group ?? "").trim().toLowerCase();
    return (
      code === REVENUE_CODE ||
      code === EXPENSE_CODE ||
      code === PURCHASE_CODE ||
      name === "patient revenue" ||
      name === "clinic expenses" ||
      name === "purchases" ||
      group === "purchase" ||
      isPurchaseLedgerEntry(balance)
    );
  };
  const getLedgerOptions = (line: ManualVoucherLine) => {
    return balances.filter((balance) => {
      if (balance.isBlocked) return false;
      if (kind !== "payment" && isSystemManagedVoucherLedger(balance)) return false;
      const ledgerIsCashBank = isCashBankLedger(balance);
      if (kind === "payment") {
        if (line.credit > 0) return ledgerIsCashBank;
        if (line.debit > 0) return !ledgerIsCashBank;
        return true;
      }
      if (kind === "receipt") {
        if (line.debit > 0) return ledgerIsCashBank;
        if (line.credit > 0) return !ledgerIsCashBank;
        return true;
      }
      if (kind === "contra") return ledgerIsCashBank;
      if (kind === "journal") {
        return balance.type === "liability" || isPartyLedger(balance) || !ledgerIsCashBank;
      }
      return !ledgerIsCashBank && !isPartyLedger(balance);
    });
  };
  const totalDebit = roundMoney(lines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0));
  const totalCredit = roundMoney(lines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0));
  const balanced = totalDebit > 0 && totalDebit === totalCredit;
  const isPending = create.isPending || update.isPending;

  function updateLine(index: number, patch: Partial<ManualVoucherLine>) {
    setLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  }

  function submit() {
    setError(null);
    if (!description.trim()) {
      setError("Enter a voucher description.");
      return;
    }
    if (lines.length < 2 || lines.some((line) => !line.ledgerId)) {
      setError("Select an account for every line.");
      return;
    }
    if (!balanced) {
      setError(`Voucher is unbalanced: debits ${totalDebit}, credits ${totalCredit}.`);
      return;
    }
    const payload = {
      kind,
      entryDate,
      description: description.trim(),
      lines: lines.map((line) => ({
        ledgerId: line.ledgerId,
        debit: Number(line.debit) || 0,
        credit: Number(line.credit) || 0,
        memo: line.memo.trim() || null,
      })),
    };
    const onError = (e: { message: string }) => setError(e.message);
    if (entry) {
      update.mutate({ id: entry.id, ...payload }, { onSuccess: () => onSaved(), onError });
    } else {
      create.mutate(payload, { onSuccess: () => onSaved(), onError });
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={
        entry
          ? `Edit ${VOUCHER_META[kind].label}`
          : `New ${VOUCHER_META[kind].label}`
      }
      description={
        kind === "payment"
            ? "Debit any non-Cash/Bank ledger. Credit only Cash or Bank."
          : kind === "receipt"
            ? "Debit only Cash or Bank. Credit the customer, supplier, income, or other account."
            : kind === "contra"
              ? "Transfer only between Cash and Bank ledgers."
              : "Balanced adjustment. Liability, customer, and supplier accounts are available across all groups."
      }
      className="sm:max-w-3xl"
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={isPending}>Cancel</Button>
          <Button className="flex-[1.4]" onClick={submit} disabled={isPending || !balanced}>
            {isPending ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
            {entry ? "Save changes" : "Post voucher"}
          </Button>
        </div>
      }
    >
      <div className="space-y-3">
        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
        <div className="grid gap-3 sm:grid-cols-[10rem_1fr]">
          <Field label="Voucher date" htmlFor="manual-voucher-date">
            <Input id="manual-voucher-date" type="date" value={entryDate} onChange={(e) => setEntryDate(e.target.value)} />
          </Field>
          <Field label="Description" htmlFor="manual-voucher-description">
            <Input id="manual-voucher-description" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Bank charges adjustment" />
          </Field>
        </div>
        <div className="space-y-2">
          <div className="hidden grid-cols-[minmax(12rem,1.5fr)_7.5rem_7.5rem_minmax(8rem,1fr)_2.25rem] gap-2 px-2 text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase sm:grid">
            <span>Account</span>
            <span>Debit</span>
            <span>Credit</span>
            <span>Memo</span>
            <span />
          </div>
          {lines.map((line, index) => (
            <div
              key={index}
              className="grid grid-cols-2 gap-2 rounded-xl border bg-card p-2.5 sm:grid-cols-[minmax(12rem,1.5fr)_7.5rem_7.5rem_minmax(8rem,1fr)_2.25rem]"
            >
              <SearchableLedgerSelect
                value={line.ledgerId}
                options={getLedgerOptions(line)}
                onChange={(ledgerId) => updateLine(index, { ledgerId })}
                lineNumber={index + 1}
              />
              <Input
                aria-label={`Line ${index + 1} debit`}
                type="number"
                min="0"
                step="0.01"
                value={line.debit || ""}
                onChange={(e) => updateLine(index, { debit: Number(e.target.value) || 0 })}
                placeholder="Debit"
              />
              <Input
                aria-label={`Line ${index + 1} credit`}
                type="number"
                min="0"
                step="0.01"
                value={line.credit || ""}
                onChange={(e) => updateLine(index, { credit: Number(e.target.value) || 0 })}
                placeholder="Credit"
              />
              <Input
                className="col-span-2 sm:col-span-1"
                value={line.memo}
                onChange={(e) => updateLine(index, { memo: e.target.value })}
                placeholder="Memo"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="mx-auto"
                disabled={lines.length <= 2}
                onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                aria-label="Remove line"
              >
                <Trash2 className="size-4" />
              </Button>
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setLines((current) => [...current, { ledgerId: "", debit: 0, credit: 0, memo: "" }])}>
            <Plus className="size-3" /> Add line
          </Button>
          <p className={cn("text-xs font-semibold", balanced ? "text-emerald-700" : "text-rose-700")}>
            Debit {totalDebit} · Credit {totalCredit} {balanced ? "· Balanced" : "· Unbalanced"}
          </p>
        </div>
      </div>
    </Modal>
  );
}

function VouchersTab({
  active,
  balances,
  currency,
  fiscalYear,
  canEditPosted,
  onMutated,
  onPrintEntry,
}: {
  active: boolean;
  balances: Balance[];
  currency: string;
  fiscalYear: FiscalYearOption;
  canEditPosted: boolean;
  onMutated: () => void;
  onPrintEntry: (voucher: PrintableVoucher) => void;
}) {
  const [selectedKind, setSelectedKind] = useState<VoucherFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery.trim().toLowerCase());
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [manualEditor, setManualEditor] = useState<JournalEntryRecord | "new" | null>(null);

  const purchaseLedger = useMemo(
    () => balances.find((b) => isPurchaseLedgerEntry(b)),
    [balances],
  );

  const journal = trpc.accounting.journal.useQuery(
    { limit: 200 },
    { ...STANDARD_QUERY_OPTIONS, enabled: active },
  );

  const deleteVoucher = trpc.accounting.deleteVoucher.useMutation({
    onSuccess: () => {
      setActionError(null);
      setConfirmDeleteId(null);
      onMutated();
    },
    onError: (e) => setActionError(e.message),
  });

  const deleteAllVouchers = trpc.accounting.deleteAllVouchers.useMutation({
    onSuccess: () => {
      setActionError(null);
      setConfirmDeleteAll(false);
      setConfirmDeleteId(null);
      onMutated();
    },
    onError: (e) => setActionError(e.message),
  });

  const handleSelectKind = (nextKind: VoucherFilter) => {
    setSelectedKind(nextKind);
    setConfirmDeleteId(null);
    setConfirmDeleteAll(false);
    setActionError(null);
  };

  const handleSearchChange = (val: string) => {
    setSearchQuery(val);
    setConfirmDeleteId(null);
    setConfirmDeleteAll(false);
  };

  const allEntries = (journal.data ?? []) as JournalEntryRecord[];
  const fyEntries = useMemo(
    () =>
      fiscalYear === "ALL"
        ? allEntries
        : allEntries.filter((e) => {
            const entryFy = getBsFiscalYearForDate(e.entryDate);
            return !entryFy || entryFy === fiscalYear;
          }),
    [allEntries, fiscalYear],
  );

  const voucherInfoById = useMemo(
    () => buildPerTypeVoucherNumbers(fyEntries),
    [fyEntries],
  );

  const { classifiedEntries, countsByKind } = useMemo(() => {
    const counts: Record<VoucherFilter, number> = {
      all: fyEntries.length,
      sales: 0,
      purchase: 0,
      payment: 0,
      receipt: 0,
      contra: 0,
      journal: 0,
    };

    const items = fyEntries.map((entry) => {
      const info = voucherInfoById.get(entry.id);
      const kind = info?.kind ?? classifyJournalVoucher(entry);
      const displayVoucherNo = info?.voucherNo ?? formatVoucherNumber(entry.entryNo, kind);
      counts[kind] += 1;

      const displayLines = (entry.lines ?? []).map((l) =>
        normalizeVoucherLineForDisplay(l, kind, purchaseLedger, entry.sourceType),
      );

      let totalDebit = 0;
      const lineParts: string[] = [];
      for (const l of displayLines) {
        totalDebit += l.debit;
        if (l.name) lineParts.push(String(l.name).toLowerCase());
        if (l.code) lineParts.push(String(l.code).toLowerCase());
      }

      const searchBlob = [
        String(entry.description ?? "").toLowerCase(),
        displayVoucherNo.toLowerCase(),
        String(entry.entryNo ?? "").toLowerCase(),
        VOUCHER_META[kind].label.toLowerCase(),
        ...lineParts,
      ].join(" ");

      return {
        entry,
        kind,
        displayVoucherNo,
        displayLines,
        totalDebit,
        formattedDate: safeFormatDate(entry.entryDate),
        entryFy: getBsFiscalYearForDate(entry.entryDate),
        searchBlob,
      };
    });

    return { classifiedEntries: items, countsByKind: counts };
  }, [fyEntries, voucherInfoById, purchaseLedger]);

  const visibleEntries = useMemo(() => {
    return classifiedEntries.filter((item) => {
      if (selectedKind !== "all" && item.kind !== selectedKind) return false;
      if (!deferredSearch) return true;
      return item.searchBlob.includes(deferredSearch);
    });
  }, [classifiedEntries, deferredSearch, selectedKind]);

  if (journal.isLoading) return <SkeletonList rows={4} />;
  if (journal.isError) return <ErrorState message={journal.error.message} onRetry={() => journal.refetch()} />;

  const activeFilterLabel =
    selectedKind === "all" ? "Vouchers" : VOUCHER_META[selectedKind].label;

  const isBusy = deleteVoucher.isPending || deleteAllVouchers.isPending;

  return (
    <Panel
      title={activeFilterLabel}
      hint={
        canEditPosted
          ? `${visibleEntries.length} of ${fyEntries.length} vouchers (${fiscalYear === "ALL" ? "All FYs" : `FY ${fiscalYear} BS`}) · debits equal credits in each`
          : `${visibleEntries.length} of ${fyEntries.length} vouchers (${fiscalYear === "ALL" ? "All FYs" : `FY ${fiscalYear} BS`}) · posted vouchers are locked from staff/viewer edits`
      }
      action={
        canEditPosted ? (
          <div className="flex items-center gap-1.5">
            {(selectedKind === "payment" ||
              selectedKind === "receipt" ||
              selectedKind === "contra" ||
              selectedKind === "journal") && (
              <Button
                type="button"
                size="sm"
                className="h-7 rounded-lg px-2.5 text-xs"
                onClick={() => setManualEditor("new")}
              >
                <Plus className="size-3" /> New {VOUCHER_META[selectedKind].label}
              </Button>
            )}
            {allEntries.length > 0 &&
              (confirmDeleteAll ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-7 rounded-lg px-2.5 text-xs"
                    disabled={isBusy}
                    onClick={() => {
                      setActionError(null);
                      deleteAllVouchers.mutate();
                    }}
                  >
                    {deleteAllVouchers.isPending ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
                    Confirm Delete All ({allEntries.length})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="h-7 rounded-lg px-2 text-xs"
                    disabled={isBusy}
                    onClick={() => setConfirmDeleteAll(false)}
                  >
                    Cancel
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 rounded-lg border-rose-200 px-2.5 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                  disabled={isBusy}
                  onClick={() => {
                    setActionError(null);
                    setConfirmDeleteAll(true);
                  }}
                >
                  <Trash2 className="size-3" /> Delete All
                </Button>
              ))}
          </div>
        ) : undefined
      }
    >
      {actionError && (
        <p className="mb-3 rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
          {actionError}
        </p>
      )}

      {confirmDeleteAll && (
        <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50/80 px-3 py-2.5 text-xs text-rose-900">
          <p className="font-semibold">
            Delete all {allEntries.length} posted vouchers and recalculate ledger balances?
          </p>
          <p className="mt-0.5 text-[0.7rem] text-rose-700">
            This removes every voucher entry in the books and resets ledger postings.
          </p>
        </div>
      )}

      <div className="mb-3 flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          {VOUCHER_FILTERS.map((vf) => {
            const activeFilter = selectedKind === vf.key;
            return (
              <button
                key={vf.key}
                type="button"
                onClick={() => handleSelectKind(vf.key)}
                aria-pressed={activeFilter}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors",
                  activeFilter
                    ? "border-primary bg-primary text-primary-foreground shadow-2xs"
                    : "border-border/85 bg-muted/30 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                )}
              >
                <span>{vf.label}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-[0.62rem] tabular-nums",
                    activeFilter
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : "bg-background text-foreground",
                  )}
                >
                  {countsByKind[vf.key]}
                </span>
              </button>
            );
          })}
        </div>

        <Input
          value={searchQuery}
          onChange={(e) => handleSearchChange(e.target.value)}
          placeholder="Search voucher no. (SV-, PV-, PMT-, RCT-, CV-, JV-), particulars, or ledger..."
          className="h-9 text-xs"
        />
      </div>

      {visibleEntries.length === 0 ? (
        <EmptyState
          icon={<ScrollText className="size-5" />}
          title={
            selectedKind === "all"
              ? fiscalYear === "ALL"
                ? "No vouchers yet"
                : `No vouchers in FY ${fiscalYear} BS`
              : `No ${VOUCHER_META[selectedKind].label.toLowerCase()} entries found`
          }
          body="Sales bills, purchase bills, payments, receipts, contra transfers, and adjustments appear here under their matching voucher."
        />
      ) : (
        <ul className="space-y-3">
          {visibleEntries.map(
            ({
              entry: e,
              kind,
              displayVoucherNo,
              displayLines,
              totalDebit,
              formattedDate,
              entryFy,
            }) => {
              const meta = VOUCHER_META[kind];
              const isConfirmingThis = confirmDeleteId === e.id;
              const isDeletingThis = deleteVoucher.isPending && isConfirmingThis;

              return (
                <li key={e.id} className="rounded-xl border border-border/85 bg-card p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Pill tone={meta.badgeClass}>{meta.shortLabel}</Pill>
                        <p className="text-sm font-semibold">{e.description}</p>
                        {entryFy && (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[0.6rem] font-medium text-muted-foreground">
                            FY {entryFy}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 font-mono text-[0.68rem] text-muted-foreground">
                        {[displayVoucherNo, formattedDate].filter(Boolean).join(" · ")}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-7 rounded-lg px-2 text-xs"
                        disabled={isBusy}
                        onClick={() =>
                          onPrintEntry({
                            voucherType: meta.label,
                            entryNo: displayVoucherNo,
                            date: e.entryDate,
                            description: e.description,
                            lines: displayLines.map((l) => ({
                              code: l.code,
                              account: l.name,
                              debit: l.debit,
                              credit: l.credit,
                            })),
                          })
                        }
                      >
                        <Printer className="size-3" /> Print
                      </Button>

                      {canEditPosted && e.sourceType === "manual" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 rounded-lg px-2 text-xs"
                          disabled={isBusy}
                          onClick={() => setManualEditor(e)}
                        >
                          <Pencil className="size-3" /> Edit
                        </Button>
                      )}

                      {canEditPosted &&
                        (isConfirmingThis ? (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="destructive"
                              className="h-7 rounded-lg px-2 text-xs"
                              disabled={isBusy}
                              onClick={() => {
                                setActionError(null);
                                deleteVoucher.mutate({ id: e.id });
                              }}
                            >
                              {isDeletingThis ? (
                                <Loader2 className="size-3 animate-spin" />
                              ) : (
                                <Trash2 className="size-3" />
                              )}
                              Confirm
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 rounded-lg px-2 text-xs"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="h-7 rounded-lg border-rose-200 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            disabled={isBusy}
                            onClick={() => {
                              setActionError(null);
                              setConfirmDeleteId(e.id);
                            }}
                            title={`Delete ${displayVoucherNo}`}
                          >
                            <Trash2 className="size-3" /> Delete
                          </Button>
                        ))}
                    </div>
                  </div>

                  <table className="mt-2 w-full border-collapse text-xs">
                    <tbody>
                      {displayLines.map((l, i) => (
                        <tr key={i} className="border-t border-border/75">
                          <td className="py-1 pr-2 font-mono text-[0.65rem] text-muted-foreground">{l.code}</td>
                          <td className="py-1 pr-2">{l.name}</td>
                          <td className="py-1 text-right tabular-nums">
                            {l.debit > 0 ? money(l.debit, currency) : ""}
                          </td>
                          <td className="py-1 pl-3 text-right tabular-nums">
                            {l.credit > 0 ? money(l.credit, currency) : ""}
                          </td>
                        </tr>
                      ))}
                      <tr className="border-t border-border font-semibold">
                        <td />
                        <td className="py-1 text-[0.68rem] text-muted-foreground">Total</td>
                        <td className="py-1 text-right tabular-nums">{money(totalDebit, currency)}</td>
                        <td className="py-1 pl-3 text-right tabular-nums">{money(totalDebit, currency)}</td>
                      </tr>
                    </tbody>
                  </table>
                </li>
              );
            },
          )}
        </ul>
      )}
      {manualEditor && (
        <ManualVoucherModal
          balances={balances}
          entry={manualEditor === "new" ? undefined : manualEditor}
          kind={
            manualEditor === "new"
              ? (selectedKind as "payment" | "receipt" | "contra" | "journal")
              : (() => {
                  const kind = String(manualEditor.sourceId ?? "").match(
                    /^manual:(payment|receipt|contra|journal):/,
                  )?.[1];
                  return kind === "payment" ||
                    kind === "receipt" ||
                    kind === "contra" ||
                    kind === "journal"
                    ? kind
                    : "journal";
                })()
          }
          onClose={() => setManualEditor(null)}
          onSaved={() => {
            setManualEditor(null);
            setActionError(null);
            onMutated();
          }}
        />
      )}
    </Panel>
  );
}

function TrialTab({
  active,
  currency,
  fiscalYearLabel,
}: {
  active: boolean;
  currency: string;
  fiscalYearLabel: string;
}) {
  const trial = trpc.accounting.trial.useQuery(undefined, {
    ...STANDARD_QUERY_OPTIONS,
    enabled: active,
  });

  if (trial.isLoading) return <SkeletonList rows={4} />;
  if (trial.isError) return <ErrorState message={trial.error.message} onRetry={() => trial.refetch()} />;
  const t = trial.data;
  if (!t) return null;

  return (
    <Panel
      title="Trial balance"
      hint={`Every ledger's total debits and credits · ${fiscalYearLabel}`}
      action={
        <Pill
          tone={
            t.balanced
              ? "bg-emerald-100 text-emerald-700 ring-emerald-200"
              : "bg-rose-100 text-rose-700 ring-rose-200"
          }
        >
          {t.balanced ? "Balanced" : "Out of balance"}
        </Pill>
      }
    >
      <div className="overflow-x-auto rounded-xl border border-border/85">
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr className="border-b border-border/85 bg-muted/30 text-left text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
              <th className="py-1.5 pr-2 pl-3">Code</th>
              <th className="py-1.5 pr-2">Ledger</th>
              <th className="py-1.5 pr-2 text-right">Debit</th>
              <th className="py-1.5 pr-3 text-right">Credit</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/75">
            {t.rows.map((r) => (
              <tr key={r.ledgerId}>
                <td className="py-1.5 pr-2 pl-3 font-mono text-[0.65rem] text-muted-foreground">{r.code}</td>
                <td className="py-1.5 pr-2">{r.name}</td>
                <td className="py-1.5 pr-2 text-right tabular-nums">{r.debit > 0 ? money(r.debit, currency) : "—"}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{r.credit > 0 ? money(r.credit, currency) : "—"}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-border bg-muted/20 font-bold">
              <td />
              <td className="py-2 text-[0.7rem]">Total</td>
              <td className="py-2 pr-2 text-right tabular-nums">{money(t.debit, currency)}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{money(t.credit, currency)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function StatementSheet({
  ledgerId,
  currency,
  onClose,
}: {
  ledgerId: string;
  currency: string;
  onClose: () => void;
}) {
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState(todayISO());
  const statement = trpc.accounting.statement.useQuery(
    { ledgerId, dateFrom: dateFrom || null, dateTo: dateTo || null },
    { ...STANDARD_QUERY_OPTIONS, enabled: Boolean(ledgerId) },
  );

  function printStatement() {
    if (!statement.data) return;
    const data = statement.data;
    const escapeHtml = (value: string | number) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const rows = data.movements
      .map(
        (movement) => `
          <tr>
            <td>${escapeHtml(safeFormatDate(movement.entryDate) ?? movement.entryDate)}</td>
            <td>${escapeHtml(movement.entryNo)} - ${escapeHtml(movement.description)}</td>
            <td>${movement.debit > 0 ? escapeHtml(money(movement.debit, currency)) : ""}</td>
            <td>${movement.credit > 0 ? escapeHtml(money(movement.credit, currency)) : ""}</td>
            <td>${escapeHtml(money(movement.balance, currency))}</td>
          </tr>`,
      )
      .join("");
    const printWindow = window.open("", "_blank", "width=900,height=700");
    if (!printWindow) return;
    printWindow.document.write(`
      <!doctype html>
      <html>
        <head>
          <meta charset="utf-8">
          <title>${escapeHtml(data.ledger.name)} - Ledger Statement</title>
          <style>
            @page { size: A4; margin: 14mm; }
            body { margin: 0; color: #111; font-family: Arial, sans-serif; font-size: 12px; }
            h1 { margin: 0 0 4px; font-size: 18px; }
            .meta { margin-bottom: 14px; color: #555; font-size: 11px; }
            .summary { display: flex; justify-content: space-between; border: 1px solid #ddd; padding: 8px; margin-bottom: 8px; }
            table { width: 100%; border-collapse: collapse; }
            th, td { border: 1px solid #bbb; padding: 6px; vertical-align: top; }
            th { background: #eee; text-align: left; }
            td:nth-child(3), td:nth-child(4), td:nth-child(5) { text-align: right; white-space: nowrap; }
            tfoot td { font-weight: bold; background: #f5f5f5; }
          </style>
        </head>
        <body>
          <h1>${escapeHtml(data.ledger.name)}</h1>
          <div class="meta">Ledger ${escapeHtml(data.ledger.code)} · Period: ${escapeHtml(dateFrom || "Beginning")} to ${escapeHtml(dateTo || "Latest")}</div>
          <div class="summary"><span>Opening balance</span><b>${escapeHtml(money(data.openingBalance, currency))}</b></div>
          <table>
            <thead><tr><th>Date</th><th>Entry</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="4">Balance as on ${escapeHtml(dateTo || "latest")}</td><td>${escapeHtml(money(data.balance, currency))}</td></tr></tfoot>
          </table>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.onload = () => printWindow.print();
  }

  function exportStatement() {
    if (!statement.data) return;
    const data = statement.data;
    const escapeHtml = (value: string | number) =>
      String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    const rows = data.movements
      .map(
        (movement) => `
          <tr>
            <td>${escapeHtml(safeFormatDate(movement.entryDate) ?? movement.entryDate)}</td>
            <td>${escapeHtml(movement.entryNo)} - ${escapeHtml(movement.description)}</td>
            <td>${movement.debit > 0 ? escapeHtml(money(movement.debit, currency)) : ""}</td>
            <td>${movement.credit > 0 ? escapeHtml(money(movement.credit, currency)) : ""}</td>
            <td>${escapeHtml(money(movement.balance, currency))}</td>
          </tr>`,
      )
      .join("");
    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
        <head><meta charset="utf-8"><style>
          table { border-collapse: collapse; width: 100%; font-family: Arial, sans-serif; }
          th, td { border: 1px solid #999; padding: 6px; text-align: left; }
          th { background: #eee; }
          td:nth-child(3), td:nth-child(4), td:nth-child(5) { text-align: right; }
        </style></head>
        <body>
          <h2>${escapeHtml(data.ledger.name)} - Ledger Statement</h2>
          <p>Ledger: ${escapeHtml(data.ledger.code)} | Period: ${escapeHtml(dateFrom || "Beginning")} to ${escapeHtml(dateTo || "Latest")}</p>
          <p>Opening balance: ${escapeHtml(money(data.openingBalance, currency))}</p>
          <table>
            <thead><tr><th>Date</th><th>Entry</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
            <tbody>${rows}</tbody>
            <tfoot><tr><td colspan="4"><b>Balance as on ${escapeHtml(dateTo || "latest")}</b></td><td><b>${escapeHtml(money(data.balance, currency))}</b></td></tr></tfoot>
          </table>
        </body>
      </html>`;
    const blob = new Blob([html], { type: "application/vnd.ms-excel;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.ledger.name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "").trim() || "ledger"}.xls`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={statement.data?.ledger.name ?? "Ledger statement"}
      description={
        statement.data
          ? `Ledger ${statement.data.ledger.code} · ${formatLedgerTypeLabel(statement.data.ledger.type)} · balance as on ${dateTo || "latest"} ${money(statement.data.balance, currency)}`
          : "Loading…"
      }
      footer={
        <div className="flex gap-2 print:hidden">
          <Button variant="outline" className="flex-1" onClick={exportStatement} disabled={!statement.data}>
            <Download className="size-4" /> Export Excel
          </Button>
          <Button className="flex-1" onClick={printStatement} disabled={!statement.data}>
            <Printer className="size-4" /> Print
          </Button>
        </div>
      }
      className="sm:max-w-3xl"
    >
      <style>{`
        @media print {
          @page { size: A4; margin: 14mm; }
          body * { visibility: hidden !important; }
          #printable-ledger-statement,
          #printable-ledger-statement * { visibility: visible !important; }
          #printable-ledger-statement {
            position: absolute !important;
            left: 0 !important;
            top: 0 !important;
            width: 100% !important;
            max-height: none !important;
            overflow: visible !important;
            background: #fff !important;
            color: #000 !important;
          }
          #printable-ledger-statement .print-hide { display: none !important; }
        }
      `}</style>
      <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div>
          <span className="mb-1 block text-xs font-semibold">From date (BS)</span>
          <NepaliCalendarDateInput
            value={dateFrom}
            onChange={setDateFrom}
            max={dateTo || undefined}
            allowEmpty
            ariaLabel="Ledger statement from date"
          />
        </div>
        <div>
          <span className="mb-1 block text-xs font-semibold">To date (BS)</span>
          <NepaliCalendarDateInput
            value={dateTo}
            onChange={setDateTo}
            min={dateFrom || undefined}
            ariaLabel="Ledger statement to date"
          />
        </div>
      </div>
      {statement.isLoading && <SkeletonList rows={3} />}
      {statement.isError && <ErrorState message={statement.error.message} onRetry={() => statement.refetch()} />}
      {statement.data && (
        <div id="printable-ledger-statement">
          <div className="mb-3 border-b border-border pb-2 print:text-black">
            <h3 className="font-bold">{statement.data.ledger.name}</h3>
            <p className="text-xs text-muted-foreground">
              Ledger {statement.data.ledger.code} · Period: {dateFrom || "Beginning"} to {dateTo || "Latest"}
            </p>
          </div>
          <div className="mb-2 flex items-center justify-between rounded-lg bg-muted/40 px-3 py-2 text-xs">
            <span className="text-muted-foreground">Opening balance</span>
            <span className="font-semibold tabular-nums">{money(statement.data.openingBalance, currency)}</span>
          </div>
          <div className="mb-2 flex items-center justify-between rounded-lg bg-primary/10 px-3 py-2 text-xs">
            <span className="font-semibold">Balance as on {dateTo || "latest"}</span>
            <span className="font-bold tabular-nums">{money(statement.data.balance, currency)}</span>
          </div>
          <div className="max-h-[60vh] overflow-y-auto rounded-xl border border-border/85 print:max-h-none print:overflow-visible">
          {statement.data.movements.length === 0 ? (
            <EmptyState
              compact
              icon={<BookOpen className="size-5" />}
              title="No movements"
              body="This ledger has no postings yet."
            />
          ) : (
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="border-b border-border/85 bg-muted/30 text-left text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                  <th className="py-1.5 pr-2 pl-3">Date</th>
                  <th className="py-1.5 pr-2">Entry</th>
                  <th className="py-1.5 pr-2 text-right">Dr</th>
                  <th className="py-1.5 pr-2 text-right">Cr</th>
                  <th className="py-1.5 pr-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/75">
                {statement.data.movements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-1.5 pr-2 pl-3 whitespace-nowrap text-muted-foreground">
                      {safeFormatDate(m.entryDate) ?? "—"}
                    </td>
                    <td className="py-1.5 pr-2">
                      <span className="block font-mono text-[0.62rem] text-muted-foreground">{m.entryNo}</span>
                      <span className="block">{m.description}</span>
                    </td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{m.debit > 0 ? money(m.debit, currency) : "—"}</td>
                    <td className="py-1.5 pr-2 text-right tabular-nums">{m.credit > 0 ? money(m.credit, currency) : "—"}</td>
                    <td className="py-1.5 pr-3 text-right font-semibold tabular-nums">{money(m.balance, currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function PayLiabilityDialog({
  currency,
  liabilities,
  initialLiabilityId,
  onClose,
  onDone,
}: {
  currency: string;
  liabilities: { ledgerId: string; code: string; name: string; balance: number }[];
  initialLiabilityId: string | null;
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const defaultId = initialLiabilityId ?? liabilities[0]?.ledgerId ?? "";
  const [liabilityId, setLiabilityId] = useState<string>(defaultId);

  const liabilityById = useMemo(
    () => new Map(liabilities.map((l) => [l.ledgerId, l])),
    [liabilities],
  );

  const selected = useMemo(
    () => liabilityById.get(liabilityId) ?? liabilities[0] ?? null,
    [liabilityById, liabilities, liabilityId],
  );

  const [amount, setAmount] = useState<string>(() => {
    const target = liabilityById.get(defaultId) ?? liabilities[0];
    return target && target.balance > 0 ? String(target.balance) : "";
  });
  const [account, setAccount] = useState<"cash" | "bank">("cash");
  const [paidAt, setPaidAt] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const settle = trpc.accounting.settleLiability.useMutation({
    onSuccess: (_res, variables) => {
      const targetLedger = liabilityById.get(variables.liabilityId);
      const voucher: PrintableVoucher = {
        voucherType: "Payment Voucher (Liability Settlement)",
        date: variables.paidAt ?? "",
        description: `Liability settlement — ${targetLedger?.name ?? "Liability"}`,
        notes: variables.notes,
        lines: [
          {
            code: targetLedger?.code,
            account: targetLedger?.name ?? "Liability Ledger",
            debit: variables.amount,
            credit: 0,
          },
          {
            code: variables.account === "bank" ? "1010" : "1000",
            account: variables.account === "bank" ? "Bank Account" : "Cash in Hand",
            debit: 0,
            credit: variables.amount,
          },
        ],
      };
      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  function submit() {
    setError(null);
    const targetId = selected?.ledgerId ?? "";
    if (!targetId) {
      setError("Select a liability ledger to pay.");
      return;
    }
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) {
      setError("Enter a payment amount greater than zero.");
      return;
    }
    settle.mutate({
      liabilityId: targetId,
      amount: n,
      account,
      paidAt: paidAt || todayISO(),
      notes: notes.trim() || null,
    });
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Pay liability"
      description="Posts Dr Liability Ledger / Cr Cash or Bank so Total payable and Cash–bank stay balanced."
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={settle.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={settle.isPending || liabilities.length === 0}
            onClick={submit}
          >
            {settle.isPending ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Save & Print
          </Button>
        </div>
      }
    >
      {liabilities.length === 0 ? (
        <EmptyState
          compact
          icon={<Landmark className="size-5" />}
          title="No liability ledgers available"
          body="Create a liability ledger first to record a payment against it."
        />
      ) : (
        <div className="space-y-4">
          <Field
            label="Liability ledger"
            htmlFor="pay-li-ledger"
            hint={selected ? `Current payable: ${money(selected.balance, currency)}` : undefined}
          >
            <Select
              id="pay-li-ledger"
              value={selected?.ledgerId ?? ""}
              onChange={(e) => {
                const nextId = e.target.value;
                setLiabilityId(nextId);
                const nextRow = liabilityById.get(nextId);
                if (nextRow && nextRow.balance > 0) {
                  setAmount(String(nextRow.balance));
                }
              }}
            >
              {liabilities.map((l) => (
                <option key={l.ledgerId} value={l.ledgerId}>
                  {l.name} ({l.code}) · {money(l.balance, currency)} payable
                </option>
              ))}
            </Select>
          </Field>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Payment amount" htmlFor="pay-li-amt" hint={currency}>
              <Input
                id="pay-li-amt"
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </Field>

            <Field label="Paid from" htmlFor="pay-li-acct">
              <Select
                id="pay-li-acct"
                value={account}
                onChange={(e) => setAccount(e.target.value as "cash" | "bank")}
              >
                <option value="cash">Cash in hand</option>
                <option value="bank">Bank account</option>
              </Select>
            </Field>
          </div>

          <Field label="Payment date (BS)" htmlFor="pay-li-date" hint={`AD: ${paidAt}`}>
            <NepaliDateInput value={paidAt} max={todayISO()} onChange={setPaidAt} />
          </Field>

          <Field label="Notes" htmlFor="pay-li-notes" hint="Optional">
            <Textarea
              id="pay-li-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Partial settlement or voucher reference"
            />
          </Field>

          {error && (
            <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>
          )}
        </div>
      )}
    </Modal>
  );
}

function AddLedgerDialog({
  currency,
  initialType = "asset",
  subgroupOptions,
  onClose,
  onDone,
}: {
  currency: string;
  initialType?: StandardLedgerType | "other";
  subgroupOptions: string[];
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const [name, setName] = useState("");
  const [selectedType, setSelectedType] = useState<StandardLedgerType | "other">(initialType);
  const [customType, setCustomType] = useState("");
  const [subgroup, setSubgroup] = useState("Other");
  const [customSubgroup, setCustomSubgroup] = useState("");
  const [openingBalance, setOpeningBalance] = useState("");
  const [openedAt, setOpenedAt] = useState(todayISO());
  const [contraAccount, setContraAccount] = useState<"equity" | "bank" | "cash">("equity");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const ledgerMutation = trpc.accounting.createLedger.useMutation({
    onSuccess: (_res, variables) => {
      const opening = variables.openingBalance ?? 0;
      const isCreditNormal =
        variables.type === "liability" || variables.type === "equity" || variables.type === "income";
      const contraLabel =
        variables.contraAccount === "bank"
          ? "Bank Account"
          : variables.contraAccount === "cash"
            ? "Cash in Hand"
            : "Owner's Equity";

      const voucher: PrintableVoucher | undefined =
        opening > 0
          ? {
              voucherType: "Journal Voucher (Opening Balance)",
              date: variables.openedAt ?? todayISO(),
              description: `Opening balance — ${variables.name}`,
              notes: variables.notes,
              lines: isCreditNormal
                ? [
                    { account: contraLabel, debit: opening, credit: 0 },
                    { account: variables.name, debit: 0, credit: opening },
                  ]
                : [
                    { account: variables.name, debit: opening, credit: 0 },
                    { account: contraLabel, debit: 0, credit: opening },
                  ],
            }
          : undefined;

      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  const resolvedType =
    selectedType === "other" ? customType.trim().toLowerCase().replace(/\s+/g, "_") || "other" : selectedType;
  const resolvedSubgroup = subgroup === "__custom__" ? customSubgroup.trim() : subgroup;

  return (
    <Modal
      open
      onClose={onClose}
      title="Add ledger"
      description="Create a ledger under Assets, Liabilities, Equity, Income, Expenses, or any custom/other account type."
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={ledgerMutation.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={ledgerMutation.isPending}
            onClick={() => {
              setError(null);
              if (name.trim().length < 2) {
                setError("Enter a ledger name (at least 2 characters).");
                return;
              }
              if (selectedType === "other" && !customType.trim()) {
                setError("Enter a custom account type for Other.");
                return;
              }
              if (!resolvedSubgroup) {
                setError("Select or enter a subgroup.");
                return;
              }
              const opening = Number(openingBalance || 0);
              if (!Number.isFinite(opening) || opening < 0) {
                setError("Opening balance must be zero or more.");
                return;
              }

              ledgerMutation.mutate({
                name: name.trim(),
                type: resolvedType as StandardLedgerType,
                subgroup: resolvedSubgroup,
                openingBalance: opening,
                openedAt,
                contraAccount,
                notes: notes.trim() || null,
              });
            }}
          >
            {ledgerMutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {Number(openingBalance || 0) > 0 ? "Save & Print" : "Add ledger"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Ledger name" htmlFor="ldg-name" hint="e.g. Physiotherapy Equipment, Security Deposit, Consulting Income">
          <Input
            id="ldg-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter ledger name"
          />
        </Field>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Account type" htmlFor="ldg-type">
            <Select
              id="ldg-type"
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value as StandardLedgerType | "other")}
            >
              {STANDARD_LEDGER_TYPES.map((typeKey) => (
                <option key={typeKey} value={typeKey}>
                  {LEDGER_TYPE_LABEL[typeKey]}
                </option>
              ))}
              <option value="other">Other (custom type)</option>
            </Select>
          </Field>

          <Field label="Subgroup" htmlFor="ldg-subgroup">
            <Select id="ldg-subgroup" value={subgroup} onChange={(e) => setSubgroup(e.target.value)}>
              {subgroupOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
              <option value="__custom__">Add a new subgroup…</option>
            </Select>
          </Field>
        </div>

        {subgroup === "__custom__" && (
          <Field label="New subgroup name" htmlFor="ldg-custom-subgroup">
            <Input
              id="ldg-custom-subgroup"
              value={customSubgroup}
              onChange={(e) => setCustomSubgroup(e.target.value)}
              placeholder="e.g. Staff"
              maxLength={60}
            />
          </Field>
        )}

        {selectedType === "other" && (
          <Field label="Custom account type" htmlFor="ldg-custom-type" hint="Any custom type name">
            <Input
              id="ldg-custom-type"
              value={customType}
              onChange={(e) => setCustomType(e.target.value)}
              placeholder="e.g. contra_asset, non_operating_income"
            />
          </Field>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Opening balance" htmlFor="ldg-opening" hint={currency}>
            <Input
              id="ldg-opening"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              placeholder="0"
            />
          </Field>

          <Field label="Offset account" htmlFor="ldg-contra" hint="For opening balance">
            <Select
              id="ldg-contra"
              value={contraAccount}
              onChange={(e) => setContraAccount(e.target.value as "equity" | "bank" | "cash")}
            >
              <option value="equity">Owner&apos;s Equity</option>
              <option value="bank">Bank account</option>
              <option value="cash">Cash in hand</option>
            </Select>
          </Field>

          <Field label="Date (BS)" htmlFor="ldg-date" hint={`AD: ${openedAt}`}>
            <NepaliDateInput value={openedAt} max={todayISO()} onChange={setOpenedAt} />
          </Field>
        </div>

        <Field label="Notes" htmlFor="ldg-notes" hint="Optional">
          <Textarea id="ldg-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>

        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}

function EditLedgerDialog({
  ledger,
  subgroupOptions,
  onClose,
  onSaved,
}: {
  ledger: Balance;
  subgroupOptions: string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const isStandardType = STANDARD_LEDGER_TYPES.includes(ledger.type as StandardLedgerType);
  const [name, setName] = useState(ledger.name);
  const [selectedType, setSelectedType] = useState<StandardLedgerType | "other">(
    isStandardType ? (ledger.type as StandardLedgerType) : "other",
  );
  const [customType, setCustomType] = useState(isStandardType ? "" : ledger.type);
  const currentSubgroup = ledgerSubgroupLabel(ledger);
  const accountTypeLocked =
    ledger.isSystem ||
    ledger.isCashBank ||
    ledger.group === "customer" ||
    ledger.group === "supplier" ||
    (ledger.activityCount ?? 0) > 0;
  const [subgroup, setSubgroup] = useState(currentSubgroup);
  const [customSubgroup, setCustomSubgroup] = useState("");
  const [error, setError] = useState<string | null>(null);

  const mutation = trpc.accounting.updateLedger.useMutation({
    onSuccess: onSaved,
    onError: (mutationError) => setError(mutationError.message),
  });
  const resolvedType =
    selectedType === "other" ? customType.trim().toLowerCase().replace(/\s+/g, "_") : selectedType;
  const resolvedSubgroup = subgroup === "__custom__" ? customSubgroup.trim() : subgroup;

  return (
    <Modal
      open
      onClose={onClose}
      title="Edit ledger"
      description={
        accountTypeLocked
          ? "Update the ledger name and subgroup. This ledger's account group is locked to protect accounting history."
          : "Update the ledger name, account group, and subgroup. Account group changes are only allowed before posting activity."
      }
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={mutation.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={mutation.isPending}
            onClick={() => {
              setError(null);
              if (name.trim().length < 2) {
                setError("Enter a ledger name (at least 2 characters).");
                return;
              }
              if (!resolvedType) {
                setError("Select or enter an account type.");
                return;
              }
              if (!resolvedSubgroup) {
                setError("Select or enter a subgroup.");
                return;
              }
              mutation.mutate({
                ledgerId: ledger.id,
                name: name.trim(),
                type: resolvedType,
                subgroup: resolvedSubgroup,
              });
            }}
          >
            {mutation.isPending ? <Loader2 className="size-4 animate-spin" /> : <Pencil className="size-4" />}
            Save changes
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Ledger name" htmlFor="edit-ldg-name">
          <Input id="edit-ldg-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Account group" htmlFor="edit-ldg-type">
            <Select
              id="edit-ldg-type"
              value={selectedType}
              disabled={accountTypeLocked}
              onChange={(e) => setSelectedType(e.target.value as StandardLedgerType | "other")}
            >
              {STANDARD_LEDGER_TYPES.map((typeKey) => (
                <option key={typeKey} value={typeKey}>
                  {LEDGER_TYPE_LABEL[typeKey]}
                </option>
              ))}
              <option value="other">Other (custom type)</option>
            </Select>
          </Field>
          <Field label="Subgroup" htmlFor="edit-ldg-subgroup">
            <Select id="edit-ldg-subgroup" value={subgroup} onChange={(e) => setSubgroup(e.target.value)}>
              {Array.from(new Set([...subgroupOptions, currentSubgroup])).map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
              <option value="__custom__">Add a new subgroup…</option>
            </Select>
          </Field>
        </div>
        {selectedType === "other" && (
          <Field label="Custom account group" htmlFor="edit-ldg-custom-type">
            <Input
              id="edit-ldg-custom-type"
              value={customType}
              disabled={accountTypeLocked}
              onChange={(e) => setCustomType(e.target.value)}
              placeholder="e.g. contra_asset"
              maxLength={50}
            />
          </Field>
        )}
        {subgroup === "__custom__" && (
          <Field label="New subgroup name" htmlFor="edit-ldg-custom-subgroup">
            <Input
              id="edit-ldg-custom-subgroup"
              value={customSubgroup}
              onChange={(e) => setCustomSubgroup(e.target.value)}
              placeholder="e.g. Staff"
              maxLength={60}
            />
          </Field>
        )}
        {error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}

function SearchableLedgerPicker({
  id,
  value,
  options,
  placeholder,
  searchPlaceholder,
  createLabel,
  onChange,
  onCreate,
  creating = false,
}: {
  id: string;
  value: string;
  options: LedgerPickerOption[];
  placeholder: string;
  searchPlaceholder: string;
  createLabel: string;
  onChange: (ledgerId: string) => void;
  onCreate: (name: string) => void;
  creating?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find((option) => option.id === value);
  const normalizedQuery = query.trim().toLowerCase();
  const matches = options.filter((option) =>
    `${option.name} ${option.code}`.toLowerCase().includes(normalizedQuery),
  );
  const canCreate = normalizedQuery.length >= 2 && matches.length === 0 && !creating;
  const optionId = (index: number) => `${id}-option-${index}`;

  const selectOption = (option: LedgerPickerOption) => {
    onChange(option.id);
    setOpen(false);
    setQuery("");
  };

  const createOption = () => {
    if (!canCreate) return;
    setOpen(false);
    onCreate(query.trim());
    setQuery("");
  };

  return (
    <div
      className="space-y-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
    >
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${id}-listbox`}
        aria-activedescendant={open && matches[activeIndex] ? optionId(activeIndex) : undefined}
        autoComplete="off"
        value={open ? query : selected ? `${selected.name} (${selected.code})` : ""}
        placeholder={open ? searchPlaceholder : placeholder}
        onFocus={() => {
          setQuery("");
          setActiveIndex(0);
          setOpen(true);
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setOpen(false);
            return;
          }
          if (event.key === "ArrowDown" && open) {
            event.preventDefault();
            setActiveIndex((index) => Math.min(index + 1, Math.max(matches.length - 1, 0)));
          } else if (event.key === "ArrowUp" && open) {
            event.preventDefault();
            setActiveIndex((index) => Math.max(index - 1, 0));
          } else if (event.key === "Enter" && open) {
            event.preventDefault();
            if (matches[activeIndex]) selectOption(matches[activeIndex]);
            else createOption();
          }
        }}
      />
      {open && (
        <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div
            id={`${id}-listbox`}
            role="listbox"
            className="max-h-40 overflow-y-auto p-1"
            aria-label="Matching ledgers"
          >
            {matches.length > 0 ? (
              matches.map((option, index) => (
                <button
                  key={option.id}
                  id={optionId(index)}
                  type="button"
                  role="option"
                  aria-selected={value === option.id}
                  tabIndex={-1}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => selectOption(option)}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                    activeIndex === index
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )}
                >
                  <span className="min-w-0 truncate font-medium">{option.name}</span>
                  <span className="shrink-0 font-mono text-[0.65rem]">{option.code}</span>
                </button>
              ))
            ) : (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">No matching ledgers.</p>
            )}
          </div>
          {normalizedQuery && matches.length === 0 && (
            <button
              type="button"
              disabled={!canCreate}
              onPointerDown={(event) => event.preventDefault()}
              onClick={createOption}
              className="flex w-full items-center gap-2 border-t border-border px-2.5 py-2 text-left text-xs font-semibold text-primary hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-60"
            >
              {creating ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {creating ? "Creating ledger..." : `Create "${query.trim()}" as ${createLabel}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function AddExpenseDialog({
  currency,
  balances,
  liabilityLedgers,
  onLedgerCreated,
  onClose,
  onDone,
}: {
  currency: string;
  balances: Balance[];
  liabilityLedgers: Balance[];
  onLedgerCreated: () => void;
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const [spentAt, setSpentAt] = useState(todayISO());
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [expenseMode, setExpenseMode] = useState<"payment" | "credit">("payment");
  const [paidFrom, setPaidFrom] = useState<"cash" | "bank">("cash");
  const [createdExpenseLedgers, setCreatedExpenseLedgers] = useState<LedgerPickerOption[]>([]);
  const [createdLiabilityLedgers, setCreatedLiabilityLedgers] = useState<LedgerPickerOption[]>([]);
  const expenseLedgerOptions = useMemo(() => {
    const byId = new Map<string, LedgerPickerOption>();
    for (const ledger of balances) {
      if (ledger.type === "expense" && !ledger.isBlocked) byId.set(ledger.id, ledger);
    }
    for (const ledger of createdExpenseLedgers) byId.set(ledger.id, ledger);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [balances, createdExpenseLedgers]);
  const liabilityOptions = useMemo(() => {
    const byId = new Map<string, LedgerPickerOption>();
    for (const ledger of liabilityLedgers) byId.set(ledger.id, ledger);
    for (const ledger of createdLiabilityLedgers) byId.set(ledger.id, ledger);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [liabilityLedgers, createdLiabilityLedgers]);
  const [expenseLedgerId, setExpenseLedgerId] = useState(
    () =>
      balances.find((ledger) => ledger.type === "expense" && ledger.code === EXPENSE_CODE)?.id ??
      balances.find((ledger) => ledger.type === "expense")?.id ??
      "",
  );
  const [payeeLedgerId, setPayeeLedgerId] = useState<string>(
    () => liabilityLedgers[0]?.id ?? "",
  );
  const [error, setError] = useState<string | null>(null);

  const selectedExpenseLedger =
    expenseLedgerOptions.find((ledger) => ledger.id === expenseLedgerId) ??
    expenseLedgerOptions[0] ??
    null;
  const category = selectedExpenseLedger?.name ?? EXPENSE_CATEGORIES[0];
  const liabilityById = useMemo(() => new Map(liabilityOptions.map((l) => [l.id, l])), [liabilityOptions]);

  const selectedPayee = useMemo(
    () => liabilityById.get(payeeLedgerId) ?? liabilityOptions[0] ?? null,
    [liabilityById, liabilityOptions, payeeLedgerId],
  );

  const createExpenseLedger = trpc.accounting.createLedger.useMutation({
    onSuccess: (ledger) => {
      setCreatedExpenseLedgers((current) => [...current.filter((item) => item.id !== ledger.id), ledger]);
      setExpenseLedgerId(ledger.id);
      setError(null);
      onLedgerCreated();
    },
    onError: (mutationError) => setError(mutationError.message),
  });
  const createLiabilityLedger = trpc.accounting.createLiability.useMutation({
    onSuccess: (ledger) => {
      setCreatedLiabilityLedgers((current) => [
        ...current.filter((item) => item.id !== ledger.id),
        { ...ledger, type: "liability", group: "payable" },
      ]);
      setPayeeLedgerId(ledger.id);
      setError(null);
      onLedgerCreated();
    },
    onError: (mutationError) => setError(mutationError.message),
  });

  const create = trpc.expenses.create.useMutation({
    onSuccess: (_res, variables) => {
      const varRec = variables as typeof variables & { paidFrom?: string };
      const debitAccount = resolveExpenseVoucherAccount(
        variables.category,
        expenseLedgerOptions,
        varRec.expenseLedgerId,
      );
      const creditAccount =
        varRec.paidFrom === "credit"
          ? {
              code: selectedPayee?.code,
              account: selectedPayee?.name ?? "Liability Payable",
            }
          : {
              code: varRec.paidFrom === "bank" ? "1010" : "1000",
              account: varRec.paidFrom === "bank" ? "Bank Account" : "Cash in Hand",
            };

      const voucher: PrintableVoucher = {
        voucherType:
          varRec.paidFrom === "credit"
            ? "Journal Voucher (Credit Expense)"
            : "Payment Voucher (Expense)",
        date: variables.spentAt,
        description: `${variables.category}${variables.description ? ` — ${variables.description}` : ""}`,
        notes: variables.description,
        lines: [
          {
            code: debitAccount.code,
            account: debitAccount.account,
            debit: variables.amount,
            credit: 0,
          },
          {
            code: creditAccount.code,
            account: creditAccount.account,
            debit: 0,
            credit: variables.amount,
          },
        ],
      };

      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Add an expense"
      description={
        expenseMode === "credit"
          ? "Posts Dr expense/purchase ledger, Cr selected party / staff / liability ledger (shows in Total payable)."
          : "Posts Dr expense/purchase ledger, Cr Cash or Bank."
      }
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={
              create.isPending || createExpenseLedger.isPending || createLiabilityLedger.isPending
            }
            onClick={() => {
              setError(null);
              const n = Number(amount);
              if (!Number.isFinite(n) || n <= 0) {
                setError("Enter an amount greater than zero.");
                return;
              }
              if (!selectedExpenseLedger) {
                setError("Create or select an active expense ledger first.");
                return;
              }
              if (expenseMode === "credit" && !selectedPayee) {
                setError("Create or select a party, staff, or liability ledger first.");
                return;
              }

              const payeeTag =
                expenseMode === "credit" && selectedPayee
                  ? `[Payable to: ${selectedPayee.name} (${selectedPayee.code})]`
                  : "";
              const mergedDescription =
                expenseMode === "credit"
                  ? [description.trim(), payeeTag].filter(Boolean).join(" ")
                  : description.trim() || null;

              const payload =
                expenseMode === "credit"
                  ? {
                      spentAt,
                      category,
                      description: mergedDescription,
                      amount: n,
                      expenseLedgerId: selectedExpenseLedger?.id ?? null,
                      paidFrom: "credit" as const,
                      settlementType: "credit" as const,
                      liabilityLedgerId: selectedPayee!.id,
                      payeeLedgerId: selectedPayee!.id,
                      payeeName: selectedPayee!.name,
                    }
                  : {
                      spentAt,
                      category,
                      description: mergedDescription,
                      amount: n,
                      expenseLedgerId: selectedExpenseLedger?.id ?? null,
                      paidFrom,
                      settlementType: "payment" as const,
                    };

              create.mutate(payload as Parameters<typeof create.mutate>[0]);
            }}
          >
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Save & Print
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-foreground">Expense settlement</label>
          <div className="grid grid-cols-2 gap-2 rounded-xl border border-border/85 bg-muted/40 p-1">
            <button
              type="button"
              onClick={() => setExpenseMode("payment")}
              className={cn(
                "rounded-lg py-1.5 text-xs font-semibold transition-colors",
                expenseMode === "payment"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Payment (Cash / Bank)
            </button>
            <button
              type="button"
              onClick={() => setExpenseMode("credit")}
              className={cn(
                "rounded-lg py-1.5 text-xs font-semibold transition-colors",
                expenseMode === "credit"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              Credit (Payable)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Date (BS)" htmlFor="ex-date" hint={`AD: ${spentAt}`}>
            <NepaliDateInput value={spentAt} max={todayISO()} onChange={setSpentAt} />
          </Field>
          <Field label="Amount" htmlFor="ex-amount" hint={currency}>
            <Input
              id="ex-amount"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </Field>
        </div>

        <Field
          label="Expense ledger"
          htmlFor="ex-expense-ledger"
          hint="Search existing ledgers or type a new name to create one."
        >
          <SearchableLedgerPicker
            id="ex-expense-ledger"
            value={selectedExpenseLedger?.id ?? ""}
            options={expenseLedgerOptions}
            placeholder="Choose an expense ledger"
            searchPlaceholder="Search expense ledgers..."
            createLabel="expense ledger"
            onChange={setExpenseLedgerId}
            onCreate={(name) =>
              createExpenseLedger.mutate({
                name,
                type: "expense",
                openingBalance: 0,
                openedAt: todayISO(),
                contraAccount: "equity",
              })
            }
            creating={createExpenseLedger.isPending}
          />
        </Field>

        {expenseMode === "payment" ? (
          <Field label="Paid from" htmlFor="ex-from">
            <Select id="ex-from" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value as "cash" | "bank")}>
              <option value="cash">Cash in hand</option>
              <option value="bank">Bank account</option>
            </Select>
          </Field>
        ) : (
          <Field
            label="To whom"
            htmlFor="ex-to-whom"
            hint="Search a liability ledger or type a new party, staff, or payable name to create one."
          >
            <SearchableLedgerPicker
              id="ex-to-whom"
              value={selectedPayee?.id ?? ""}
              options={liabilityOptions}
              placeholder="Choose a liability ledger"
              searchPlaceholder="Search liability ledgers..."
              createLabel="liability ledger"
              onChange={setPayeeLedgerId}
              onCreate={(name) =>
                createLiabilityLedger.mutate({
                  name,
                  kind: LIABILITY_KINDS[0],
                  openingBalance: 0,
                  openedAt: todayISO(),
                  account: "cash",
                })
              }
              creating={createLiabilityLedger.isPending}
            />
          </Field>
        )}

        <Field label="Description" htmlFor="ex-desc" hint="What was it for?">
          <Textarea
            id="ex-desc"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={
              expenseMode === "credit"
                ? "e.g. Physiotherapy supplies on credit or staff allowance due"
                : "e.g. Monthly electricity bill"
            }
          />
        </Field>

        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}

function AddLiabilityDialog({
  currency,
  onClose,
  onDone,
}: {
  currency: string;
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>(LIABILITY_KINDS[0]);
  const [openingBalance, setOpeningBalance] = useState("");
  const [openedAt, setOpenedAt] = useState(todayISO());
  const [account, setAccount] = useState<"cash" | "bank">("bank");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = trpc.accounting.createLiability.useMutation({
    onSuccess: (_res, variables) => {
      const opening = variables.openingBalance ?? 0;
      const voucher: PrintableVoucher | undefined =
        opening > 0
          ? {
              voucherType: "Receipt Voucher (Liability Opening)",
              date: variables.openedAt ?? todayISO(),
              description: `Liability opened — ${variables.name} (${variables.kind})`,
              notes: variables.notes,
              lines: [
                {
                  code: variables.account === "bank" ? "1010" : "1000",
                  account: variables.account === "bank" ? "Bank Account" : "Cash in Hand",
                  debit: opening,
                  credit: 0,
                },
                {
                  account: variables.name,
                  debit: 0,
                  credit: opening,
                },
              ],
            }
          : undefined;

      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="New liability ledger"
      description="A party, staff payable, loan, supplier payable or rent payable. Its balance shows under Total payable."
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={create.isPending}
            onClick={() => {
              setError(null);
              if (name.trim().length < 2) {
                setError("Give the liability a name.");
                return;
              }
              const n = Number(openingBalance || 0);
              if (!Number.isFinite(n) || n < 0) {
                setError("Opening balance must be zero or more.");
                return;
              }
              create.mutate({
                name: name.trim(),
                kind: kind as (typeof LIABILITY_KINDS)[number],
                openingBalance: n,
                openedAt,
                account,
                notes: notes.trim() || null,
              });
            }}
          >
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Landmark className="size-4" />}
            {Number(openingBalance || 0) > 0 ? "Save & Print" : "Create ledger"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Name" htmlFor="li-name" hint="e.g. Party / supplier name, staff name, or equipment loan">
          <Input id="li-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Ledger name" />
        </Field>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Kind" htmlFor="li-kind">
            <Select id="li-kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              {LIABILITY_KINDS.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Opened on (BS)" htmlFor="li-date" hint={`AD: ${openedAt}`}>
            <NepaliDateInput value={openedAt} max={todayISO()} onChange={setOpenedAt} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Opening balance" htmlFor="li-amt" hint={currency}>
            <Input
              id="li-amt"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={openingBalance}
              onChange={(e) => setOpeningBalance(e.target.value)}
              placeholder="0"
            />
          </Field>
          <Field label="Received into" htmlFor="li-acct">
            <Select id="li-acct" value={account} onChange={(e) => setAccount(e.target.value as "cash" | "bank")}>
              <option value="bank">Bank account</option>
              <option value="cash">Cash in hand</option>
            </Select>
          </Field>
        </div>
        <Field label="Notes" htmlFor="li-notes" hint="Optional">
          <Textarea id="li-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <p className="rounded-lg bg-muted/50 px-3 py-2 text-[0.7rem] text-muted-foreground">
          Posts Dr {account === "bank" ? "Bank" : "Cash"} / Cr the new liability ledger, so the books stay balanced.
        </p>
        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}

function TransferDialog({
  currency,
  balances,
  onClose,
  onDone,
}: {
  currency: string;
  balances: Balance[];
  onClose: () => void;
  onDone: (voucher?: PrintableVoucher) => void;
}) {
  const cashBankOptions = useMemo(
    () =>
      balances
        .filter((balance) => !balance.isBlocked && isCashBankLedger(balance))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [balances],
  );
  const [from, setFrom] = useState("cash");
  const [to, setTo] = useState("bank");
  const [amount, setAmount] = useState("");
  const [movedAt, setMovedAt] = useState(todayISO());
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const create = trpc.accounting.transfer.useMutation({
    onSuccess: (_res, variables) => {
      const optionLabel = (value: string) =>
        value === "cash"
          ? "Cash in Hand"
          : value === "bank"
            ? "Bank Account"
            : cashBankOptions.find((option) => option.id === value)?.name ?? value;
      const toLabel = optionLabel(variables.to);
      const fromLabel = optionLabel(variables.from);
      const optionCode = (value: string) =>
        value === "cash"
          ? "1000"
          : value === "bank"
            ? "1010"
            : cashBankOptions.find((option) => option.id === value)?.code ?? "";
      const voucher: PrintableVoucher = {
        voucherType: "Contra Voucher (Cash ↔ Bank Transfer)",
        date: variables.movedAt,
        description: `Transfer from ${fromLabel} to ${toLabel}`,
        notes: variables.notes,
        lines: [
          {
            code: optionCode(variables.to),
            account: toLabel,
            debit: variables.amount,
            credit: 0,
          },
          {
            code: optionCode(variables.from),
            account: fromLabel,
            debit: 0,
            credit: variables.amount,
          },
        ],
      };

      onClose();
      onDone(voucher);
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="Transfer cash ↔ bank"
      description="Moves money between the two accounts. Both sides post in one balanced entry."
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={create.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={create.isPending}
            onClick={() => {
              setError(null);
              if (from === to) {
                setError("Choose two different accounts.");
                return;
              }
              const n = Number(amount);
              if (!Number.isFinite(n) || n <= 0) {
                setError("Enter an amount greater than zero.");
                return;
              }
              create.mutate({ from, to, amount: n, movedAt, notes: notes.trim() || null });
            }}
          >
            {create.isPending ? <Loader2 className="size-4 animate-spin" /> : <Printer className="size-4" />}
            Save & Print
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="From" htmlFor="tr-from">
            <Select id="tr-from" value={from} onChange={(e) => setFrom(e.target.value)}>
              <option value="cash">Cash in hand</option>
              {cashBankOptions
                .filter((option) => option.code !== "1000" && option.code !== "1010")
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              <option value="bank">Bank account</option>
            </Select>
          </Field>
          <Field label="To" htmlFor="tr-to">
            <Select id="tr-to" value={to} onChange={(e) => setTo(e.target.value)}>
              <option value="bank">Bank account</option>
              {cashBankOptions
                .filter((option) => option.code !== "1000" && option.code !== "1010")
                .map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              <option value="cash">Cash in hand</option>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Amount" htmlFor="tr-amt" hint={currency}>
            <Input
              id="tr-amt"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0"
            />
          </Field>
          <Field label="Date (BS)" htmlFor="tr-date" hint={`AD: ${movedAt}`}>
            <NepaliDateInput value={movedAt} max={todayISO()} onChange={setMovedAt} />
          </Field>
        </div>
        <Field label="Notes" htmlFor="tr-notes" hint="Optional">
          <Textarea id="tr-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}