import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  ArrowUpRight,
  Boxes,
  Building2,
  Eye,
  FilePlus2,
  PackagePlus,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { todayISO, formatNepaliDate } from "@shared/clinic";

type DraftLine = {
  itemId: string;
  quantity: number;
  unitPrice: string;
};

type BannerNotice = {
  type: "success" | "error";
  message: string;
} | null;

type StockFilter = "all" | "low" | "out";
type PageMode = "sales_purchase" | "stock";

type PrintableInvoice = {
  kind: "sale" | "purchase";
  invoiceNo: string;
  voucherNo: string;
  partyLabel: string;
  partyName: string;
  partyPhone?: string | null;
  referenceNo?: string | null;
  dateISO: string;
  paymentMethod: string;
  subtotal: number;
  discount: number;
  total: number;
  paidAmount?: number;
  dueAmount?: number;
  notes?: string | null;
  lines: {
    name: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    amount: number;
  }[];
};

const LIVE_QUERY_OPTIONS = {
  staleTime: 0,
  refetchOnMount: "always" as const,
  refetchOnWindowFocus: true,
};

const BS_MONTH_NAMES = [
  "Baisakh",
  "Jestha",
  "Ashadh",
  "Shrawan",
  "Bhadra",
  "Ashwin",
  "Kartik",
  "Mangsir",
  "Poush",
  "Magh",
  "Falgun",
  "Chaitra",
] as const;

const fmtMoney = (n: number, currency = "NPR") =>
  `${currency} ${Number(n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;

function formatTypedVoucherNo(
  rawNo: string | undefined | null,
  prefix: "SV" | "PV",
  fallbackIndex?: number,
): string {
  const cleaned = String(rawNo ?? "").trim();
  const trailingDigits = cleaned.match(/(\d+)$/);
  if (trailingDigits) {
    return `${prefix}-${trailingDigits[1].padStart(4, "0")}`;
  }
  if (typeof fallbackIndex === "number" && fallbackIndex > 0) {
    return `${prefix}-${String(fallbackIndex).padStart(4, "0")}`;
  }
  return cleaned ? `${prefix}-${cleaned.toUpperCase()}` : `${prefix}-0001`;
}

function buildChronologicalVoucherMap<T extends { id: string; dateKey: string }>(
  records: T[],
  prefix: "SV" | "PV",
): Map<string, string> {
  const ordered = [...records].sort((a, b) => {
    const dCmp = String(a.dateKey ?? "").localeCompare(String(b.dateKey ?? ""));
    if (dCmp !== 0) return dCmp;
    return String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
  const map = new Map<string, string>();
  ordered.forEach((rec, idx) => {
    map.set(rec.id, `${prefix}-${String(idx + 1).padStart(4, "0")}`);
  });
  return map;
}

function normalizePartyKey(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

function stripSupplierPrefix(ledgerName: string) {
  return ledgerName.replace(/^supplier\s*[-:]\s*/i, "").trim();
}

function matchesCustomerAssetLedger(ledgerName: string, targetKey: string) {
  if (!targetKey) return false;
  const lKey = normalizePartyKey(ledgerName);
  return (
    lKey === targetKey ||
    lKey === `customer - ${targetKey}` ||
    lKey === `customer: ${targetKey}` ||
    lKey.endsWith(` - ${targetKey}`)
  );
}

function matchesSupplierLiabilityLedger(ledgerName: string, targetKey: string) {
  if (!targetKey) return false;
  const lKey = normalizePartyKey(ledgerName);
  return (
    lKey === targetKey ||
    lKey === `supplier - ${targetKey}` ||
    lKey === `supplier: ${targetKey}` ||
    lKey.endsWith(` - ${targetKey}`)
  );
}

function parseBsDateString(isoOrBs: string): { year: number; month: number; day: number } {
  const bsMatch = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(isoOrBs);
  if (bsMatch) {
    const day = Number(bsMatch[1]);
    const monthIdx = BS_MONTH_NAMES.findIndex(
      (m) => m.toLowerCase() === bsMatch[2].toLowerCase(),
    );
    const year = Number(bsMatch[3]);
    if (year >= 2000 && monthIdx >= 0 && day >= 1 && day <= 32) {
      return { year, month: monthIdx + 1, day };
    }
  }

  const formatted = formatNepaliDate(isoOrBs, { withBsSuffix: false });
  const partsMatch = /(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/.exec(formatted);
  if (partsMatch) {
    const day = Number(partsMatch[1]);
    const monthIdx = BS_MONTH_NAMES.findIndex(
      (m) => m.toLowerCase() === partsMatch[2].toLowerCase(),
    );
    const year = Number(partsMatch[3]);
    if (year >= 2000 && monthIdx >= 0 && day >= 1 && day <= 32) {
      return { year, month: monthIdx + 1, day };
    }
  }

  return { year: 2083, month: 8, day: 21 };
}

function approximateBsToAdIso(bsYear: number, bsMonth: number, bsDay: number): string {
  const approxYear = bsYear - (bsMonth >= 4 ? 57 : 56);
  const approxMonth = ((bsMonth + 7) % 12) + 1;
  const anchor = new Date(approxYear, approxMonth - 1, Math.min(28, bsDay));

  const targetDay = String(bsDay);
  const targetMonthName = BS_MONTH_NAMES[Math.min(11, Math.max(0, bsMonth - 1))].toLowerCase();
  const targetYearStr = String(bsYear);

  for (let offset = -45; offset <= 45; offset++) {
    const d = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + offset);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const iso = `${y}-${m}-${day}`;
    const label = formatNepaliDate(iso, { withBsSuffix: false }).toLowerCase();

    if (
      label.includes(targetYearStr) &&
      label.includes(targetMonthName) &&
      new RegExp(`\\b0?${targetDay}\\b`).test(label)
    ) {
      return iso;
    }
  }

  const y = anchor.getFullYear();
  const m = String(anchor.getMonth() + 1).padStart(2, "0");
  const day = String(anchor.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function BsDateInput({
  valueIso,
  onChangeIso,
}: {
  valueIso: string;
  onChangeIso: (nextIso: string) => void;
}) {
  const initial = useMemo(() => parseBsDateString(valueIso), [valueIso]);
  const [bsMonth, setBsMonth] = useState<number>(initial.month);
  const [bsDayText, setBsDayText] = useState<string>(String(initial.day));
  const [bsYearText, setBsYearText] = useState<string>(String(initial.year));

  useEffect(() => {
    const parsed = parseBsDateString(valueIso);
    setBsMonth(parsed.month);
    setBsDayText(String(parsed.day));
    setBsYearText(String(parsed.year));
  }, [valueIso]);

  function commitBsDate(nextMonth: number, nextDayStr: string, nextYearStr: string) {
    const yearNum = Number(nextYearStr);
    const dayNum = Number(nextDayStr);
    if (
      Number.isInteger(yearNum) &&
      yearNum >= 2070 &&
      yearNum <= 2100 &&
      Number.isInteger(dayNum) &&
      dayNum >= 1 &&
      dayNum <= 32
    ) {
      onChangeIso(approximateBsToAdIso(yearNum, nextMonth, dayNum));
    }
  }

  return (
    <div className="flex items-center gap-1">
      <select
        aria-label="Purchase BS Month"
        value={bsMonth}
        onChange={(e) => {
          const m = Number(e.target.value);
          setBsMonth(m);
          commitBsDate(m, bsDayText, bsYearText);
        }}
        className="flex h-7 min-w-0 flex-1 rounded-md border border-input bg-background px-1.5 py-0.5 text-xs shadow-xs"
      >
        {BS_MONTH_NAMES.map((label, idx) => (
          <option key={label} value={idx + 1}>
            {label}
          </option>
        ))}
      </select>

      <Input
        aria-label="Purchase BS Day"
        type="number"
        min={1}
        max={32}
        value={bsDayText}
        onChange={(e) => setBsDayText(e.target.value)}
        onBlur={() => commitBsDate(bsMonth, bsDayText, bsYearText)}
        className="h-7 w-11 px-1 text-center text-xs"
      />

      <Input
        aria-label="Purchase BS Year"
        type="number"
        min={2070}
        max={2100}
        value={bsYearText}
        onChange={(e) => setBsYearText(e.target.value)}
        onBlur={() => commitBsDate(bsMonth, bsDayText, bsYearText)}
        className="h-7 w-14 px-1 text-center text-xs"
      />
    </div>
  );
}

export default function SalesPurchase({ mode = "sales_purchase" }: { mode?: PageMode }) {
  const [location] = useLocation();
  const currentPath = location.split("?")[0] || "/";
  const isStockMode = mode === "stock" || currentPath === "/stock";
  const showSalesSection = !isStockMode && currentPath !== "/purchase";
  const showPurchaseSection = !isStockMode && currentPath !== "/sales";

  const utils = trpc.useUtils();
  const { user } = useAuth();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 5 * 60_000 });
  const activeRole = (user ?? meQuery.data)?.role;
  const canManageItems = activeRole === "owner" || activeRole === "admin";

  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency || "NPR";
  const clinicName = settingsQuery.data?.clinicName || "Physio Clinic";

  const patientsQuery = trpc.patients.list.useQuery(undefined, {
    staleTime: 30_000,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  const billsQuery = trpc.bills.list.useQuery(undefined, LIVE_QUERY_OPTIONS);
  const itemsQuery = trpc.salesPurchase.listItems.useQuery(undefined, LIVE_QUERY_OPTIONS);
  const purchasesQuery = trpc.salesPurchase.listPurchases.useQuery(undefined, LIVE_QUERY_OPTIONS);
  const salesQuery = trpc.salesPurchase.listSales.useQuery(undefined, LIVE_QUERY_OPTIONS);
  const ledgersQuery = trpc.accounting.ledgers.useQuery(undefined, LIVE_QUERY_OPTIONS);

  const [notice, setNotice] = useState<BannerNotice>(null);
  const [activeInvoice, setActiveInvoice] = useState<PrintableInvoice | null>(null);
  const [stockSearch, setStockSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [isBackfillingCustomers, setIsBackfillingCustomers] = useState(false);
  const [isBackfillingSuppliers, setIsBackfillingSuppliers] = useState(false);

  // ── Create Supplier modal state ──────────────────────────────────────────
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierOpeningDue, setNewSupplierOpeningDue] = useState("0");
  const [supplierFormError, setSupplierFormError] = useState<string | null>(null);
  const [isCreatingSupplier, setIsCreatingSupplier] = useState(false);
  const [createdSupplierNames, setCreatedSupplierNames] = useState<string[]>([]);

  const patients = patientsQuery.data ?? [];
  const patientById = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  const items = itemsQuery.data ?? [];
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const allLedgers = ledgersQuery.data ?? [];
  const assetLedgers = useMemo(
    () => allLedgers.filter((l) => l.type === "asset"),
    [allLedgers],
  );
  const liabilityLedgers = useMemo(
    () => allLedgers.filter((l) => l.type === "liability"),
    [allLedgers],
  );

  // ── Per-voucher-type sequence maps (SV-0001.. and PV-0001..) ────────────
  const salesVoucherNoById = useMemo(() => {
    const rows = (salesQuery.data ?? []).map((s) => ({
      id: s.id,
      dateKey: String(s.soldAt ?? ""),
    }));
    return buildChronologicalVoucherMap(rows, "SV");
  }, [salesQuery.data]);

  const purchaseVoucherNoById = useMemo(() => {
    const rows = (purchasesQuery.data ?? []).map((p) => ({
      id: p.id,
      dateKey: String(p.purchasedAt ?? ""),
    }));
    return buildChronologicalVoucherMap(rows, "PV");
  }, [purchasesQuery.data]);

  // ── Sale bill state (always uses today's date) ───────────────────────────
  const defaultDateISO = todayISO();
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [soldAt, setSoldAt] = useState<string>(defaultDateISO);
  const [salePaymentMethod, setSalePaymentMethod] = useState<"cash" | "bank" | "credit">("cash");
  const [saleDiscount, setSaleDiscount] = useState("0");
  const [salePaidInput, setSalePaidInput] = useState<string>("");
  const [saleNotes, setSaleNotes] = useState("");
  const [saleLines, setSaleLines] = useState<DraftLine[]>([
    { itemId: "", quantity: 1, unitPrice: "" },
  ]);

  const matchedCustomerAssetLedger = useMemo(() => {
    const target = normalizePartyKey(customerName);
    if (!target) return null;
    return assetLedgers.find((l) => matchesCustomerAssetLedger(l.name, target)) ?? null;
  }, [assetLedgers, customerName]);

  const unsyncedPastCustomers = useMemo(() => {
    const uniqueByKey = new Map<string, string>();
    for (const bill of salesQuery.data ?? []) {
      const rawName = String(bill.customerName ?? "").trim();
      const key = normalizePartyKey(rawName);
      if (!key || uniqueByKey.has(key)) continue;
      uniqueByKey.set(key, rawName);
    }

    const missing: string[] = [];
    for (const [key, displayName] of uniqueByKey.entries()) {
      const exists = assetLedgers.some((l) => matchesCustomerAssetLedger(l.name, key));
      if (!exists) {
        missing.push(displayName);
      }
    }
    return missing;
  }, [salesQuery.data, assetLedgers]);

  // ── Purchase bill state ───────────────────────────────────────────────────
  const [supplierName, setSupplierName] = useState("");
  const [supplierDropdownOpen, setSupplierDropdownOpen] = useState(false);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState("");
  const [purchasedAt, setPurchasedAt] = useState(defaultDateISO);
  const [purchaseMethod, setPurchaseMethod] = useState<"cash" | "bank" | "credit">("cash");
  const [liabilityLedgerId, setLiabilityLedgerId] = useState("");
  const [purchaseDiscount, setPurchaseDiscount] = useState("0");
  const [purchaseNotes, setPurchaseNotes] = useState("");
  const [purchaseLines, setPurchaseLines] = useState<DraftLine[]>([
    { itemId: "", quantity: 1, unitPrice: "" },
  ]);

  const knownSuppliers = useMemo(() => {
    const map = new Map<string, { name: string; ledgerId?: string }>();

    const isExplicitSupplierLedger = (l: (typeof liabilityLedgers)[number]) => {
      const name = String(l.name ?? "").trim();
      const code = String(l.code ?? "").trim().toUpperCase();
      return (
        /^supplier\s*[-:]/i.test(name) ||
        code.startsWith("LIA-SUP") ||
        code.startsWith("SUP-")
      );
    };

    for (const l of liabilityLedgers) {
      if (!isExplicitSupplierLedger(l)) continue;
      const clean = stripSupplierPrefix(l.name);
      const key = normalizePartyKey(clean);
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, { name: clean, ledgerId: l.id });
      }
    }

    for (const rawName of createdSupplierNames) {
      const clean = stripSupplierPrefix(rawName);
      const key = normalizePartyKey(clean);
      if (!key) continue;
      if (!map.has(key)) {
        const matchedLedger = liabilityLedgers.find((l) =>
          matchesSupplierLiabilityLedger(l.name, key),
        );
        map.set(key, { name: clean, ledgerId: matchedLedger?.id });
      }
    }

    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [liabilityLedgers, createdSupplierNames]);

  const matchingSuppliers = useMemo(() => {
    const q = supplierName.trim().toLowerCase();
    if (!q) return knownSuppliers.slice(0, 8);
    return knownSuppliers.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 10);
  }, [knownSuppliers, supplierName]);

  const matchedSupplierLiabilityLedger = useMemo(() => {
    if (liabilityLedgerId) {
      const byId = liabilityLedgers.find((l) => l.id === liabilityLedgerId);
      if (byId) return byId;
    }
    const target = normalizePartyKey(supplierName);
    if (!target) return null;
    return liabilityLedgers.find((l) => matchesSupplierLiabilityLedger(l.name, target)) ?? null;
  }, [liabilityLedgers, liabilityLedgerId, supplierName]);

  const unsyncedPastSuppliers = useMemo(() => {
    const uniqueByKey = new Map<string, string>();
    for (const bill of purchasesQuery.data ?? []) {
      const rawName = String(bill.supplierName ?? "").trim();
      const key = normalizePartyKey(rawName);
      if (!key || uniqueByKey.has(key)) continue;
      uniqueByKey.set(key, rawName);
    }

    const missing: string[] = [];
    for (const [key, displayName] of uniqueByKey.entries()) {
      const exists = liabilityLedgers.some((l) => matchesSupplierLiabilityLedger(l.name, key));
      if (!exists) {
        missing.push(displayName);
      }
    }
    return missing;
  }, [purchasesQuery.data, liabilityLedgers]);

  const payableSummary = useMemo(() => {
    const rows = (purchasesQuery.data ?? []) as Record<string, unknown>[];
    let creditPurchaseDue = 0;
    let creditPartyCount = 0;
    const creditParties = new Set<string>();

    for (const row of rows) {
      const method = String(row.paymentMethod ?? "").toLowerCase();
      const total = Math.max(0, Number(row.total ?? row.totalAmount ?? 0) || 0);
      const hasPaid = row.paidAmount !== undefined && row.paidAmount !== null;
      const hasDue = row.dueAmount !== undefined && row.dueAmount !== null;

      let rowDue = 0;
      if (hasDue) {
        rowDue = Math.max(0, Number(row.dueAmount) || 0);
      } else if (hasPaid) {
        rowDue = Math.max(0, total - (Number(row.paidAmount) || 0));
      } else if (method === "credit") {
        rowDue = total;
      }

      if (rowDue > 0) {
        creditPurchaseDue += rowDue;
        const party = normalizePartyKey(String(row.supplierName ?? ""));
        if (party) creditParties.add(party);
      }
    }

    let ledgerPayableTotal = 0;
    const ledgerParties = new Set<string>();
    for (const l of liabilityLedgers) {
      const raw = l as Record<string, unknown>;
      const bal = Number(
        raw.currentBalance ?? raw.balance ?? raw.closingBalance ?? raw.openingBalance ?? 0,
      );
      if (bal > 0) {
        ledgerPayableTotal += bal;
        const clean = normalizePartyKey(stripSupplierPrefix(l.name));
        if (clean) ledgerParties.add(clean);
      }
    }

    const totalPayable = Math.max(creditPurchaseDue, ledgerPayableTotal);
    const unionParties = new Set([...creditParties, ...ledgerParties]);
    creditPartyCount = unionParties.size;

    return {
      totalPayable,
      partyCount: creditPartyCount,
    };
  }, [purchasesQuery.data, liabilityLedgers]);

  const matchingPatients = useMemo(() => {
    const q = customerName.trim().toLowerCase();
    if (!q) return patients.slice(0, 8);
    return patients
      .filter(
        (p) =>
          p.fullName.toLowerCase().includes(q) ||
          (p.phone && p.phone.toLowerCase().includes(q)),
      )
      .slice(0, 10);
  }, [patients, customerName]);

  const selectedPatientDueSummary = useMemo(() => {
    if (!selectedPatientId) return null;
    const patient = patientById.get(selectedPatientId);
    if (!patient) return null;

    const clinicDue = (billsQuery.data ?? [])
      .filter((b) => b.patientId === selectedPatientId)
      .reduce((sum, b) => sum + Math.max(0, Number(b.balanceDue ?? 0)), 0);

    const normalizedName = patient.fullName.trim().toLowerCase();
    const salesDue = (salesQuery.data ?? [])
      .filter(
        (s) =>
          s.customerName.trim().toLowerCase() === normalizedName ||
          (patient.phone &&
            s.customerPhone &&
            s.customerPhone.trim() === patient.phone.trim()),
      )
      .reduce((sum, s) => sum + Math.max(0, Number(s.dueAmount ?? 0)), 0);

    return {
      clinicDue,
      salesDue,
      totalDue: clinicDue + salesDue,
    };
  }, [selectedPatientId, patientById, billsQuery.data, salesQuery.data]);

  // ── New item state (Admin/Owner only) ────────────────────────────────────
  const [newItemName, setNewItemName] = useState("");
  const [newItemUnit, setNewItemUnit] = useState("pcs");
  const [newOpeningStock, setNewOpeningStock] = useState("0");

  const invalidateAll = async () => {
    await Promise.all([
      utils.patients.list.invalidate(),
      utils.salesPurchase.listItems.invalidate(),
      utils.salesPurchase.listPurchases.invalidate(),
      utils.salesPurchase.listSales.invalidate(),
      utils.salesPurchase.overview.invalidate(),
      utils.bills.list.invalidate(),
      utils.accounting.overview.invalidate(),
      utils.accounting.balances.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.statement.invalidate(),
      utils.accounting.trial.invalidate(),
      utils.accounting.journal.invalidate(),
    ]);
  };

  // ── Comprehensive Stock Report Computation ────────────────────────────────
  const stockReportRows = useMemo(() => {
    const purchasedQtyByItem = new Map<string, number>();
    const latestBuyRateByItem = new Map<string, number>();
    const soldQtyByItem = new Map<string, number>();
    const salesRevenueByItem = new Map<string, number>();

    for (const bill of purchasesQuery.data ?? []) {
      const lines = Array.isArray(bill.items) ? bill.items : [];
      for (const row of lines as Record<string, unknown>[]) {
        const id = String(row.itemId ?? row.id ?? "");
        if (!id) continue;
        const qty = Math.max(0, Number(row.quantity ?? 0) || 0);
        const rate = Math.max(0, Number(row.unitCost ?? row.unitPrice ?? row.rate ?? 0) || 0);
        purchasedQtyByItem.set(id, (purchasedQtyByItem.get(id) ?? 0) + qty);
        if (rate > 0) {
          latestBuyRateByItem.set(id, rate);
        }
      }
    }

    for (const bill of salesQuery.data ?? []) {
      const lines = Array.isArray(bill.items) ? bill.items : [];
      for (const row of lines as Record<string, unknown>[]) {
        const id = String(row.itemId ?? row.id ?? "");
        if (!id) continue;
        const qty = Math.max(0, Number(row.quantity ?? 0) || 0);
        const rate = Math.max(0, Number(row.unitPrice ?? row.rate ?? 0) || 0);
        const amount = Number(row.amount ?? row.total ?? qty * rate) || qty * rate;
        soldQtyByItem.set(id, (soldQtyByItem.get(id) ?? 0) + qty);
        salesRevenueByItem.set(id, (salesRevenueByItem.get(id) ?? 0) + amount);
      }
    }

    return items.map((it) => {
      const currentStock = Math.max(0, Number(it.stockQty ?? 0) || 0);
      const stockIn = purchasedQtyByItem.get(it.id) ?? 0;
      const stockOut = soldQtyByItem.get(it.id) ?? 0;
      const explicitOpening = (it as { openingStock?: number | null }).openingStock;
      const openingStock =
        typeof explicitOpening === "number" && !Number.isNaN(explicitOpening)
          ? Math.max(0, explicitOpening)
          : Math.max(0, currentStock - stockIn + stockOut);

      const catalogCost = Number((it as { purchasePrice?: number }).purchasePrice ?? 0) || 0;
      const unitCost = latestBuyRateByItem.get(it.id) ?? catalogCost;
      const stockValue = currentStock * unitCost;
      const salesValue = salesRevenueByItem.get(it.id) ?? 0;

      const status: "out" | "low" | "ok" =
        currentStock <= 0 ? "out" : currentStock <= 5 ? "low" : "ok";

      return {
        id: it.id,
        sku: it.sku,
        name: it.name,
        unit: it.unit,
        openingStock,
        stockIn,
        stockOut,
        currentStock,
        unitCost,
        stockValue,
        salesValue,
        status,
      };
    });
  }, [items, purchasesQuery.data, salesQuery.data]);

  const openingByItemId = useMemo(
    () => new Map(stockReportRows.map((r) => [r.id, r.openingStock])),
    [stockReportRows],
  );

  const filteredStockReport = useMemo(() => {
    const q = stockSearch.trim().toLowerCase();
    return stockReportRows.filter((row) => {
      if (stockFilter === "out" && row.status !== "out") return false;
      if (stockFilter === "low" && row.status !== "low") return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        row.unit.toLowerCase().includes(q)
      );
    });
  }, [stockReportRows, stockSearch, stockFilter]);

  const stockSummary = useMemo(() => {
    const totalValuation = stockReportRows.reduce((s, r) => s + r.stockValue, 0);
    const totalOpening = stockReportRows.reduce((s, r) => s + r.openingStock, 0);
    const totalIn = stockReportRows.reduce((s, r) => s + r.stockIn, 0);
    const totalOut = stockReportRows.reduce((s, r) => s + r.stockOut, 0);
    const lowStockCount = stockReportRows.filter((r) => r.status === "low").length;
    const outOfStockCount = stockReportRows.filter((r) => r.status === "out").length;
    return {
      totalValuation,
      totalOpening,
      totalIn,
      totalOut,
      lowStockCount,
      outOfStockCount,
    };
  }, [stockReportRows]);

  function buildSaleInvoice(
    bill: NonNullable<(typeof salesQuery.data)>[number],
  ): PrintableInvoice {
    const rawLines = Array.isArray(bill.items) ? bill.items : [];
    const lines = rawLines.map((row: Record<string, unknown>) => {
      const id = String(row.itemId ?? row.id ?? "");
      const catalog = itemById.get(id);
      const quantity = Number(row.quantity ?? 0) || 0;
      const unitPrice = Number(row.unitPrice ?? row.rate ?? 0) || 0;
      const amount = Number(row.amount ?? row.total ?? quantity * unitPrice) || quantity * unitPrice;
      return {
        name: String(row.name ?? row.itemName ?? catalog?.name ?? "Item"),
        unit: String(row.unit ?? catalog?.unit ?? "pcs"),
        quantity,
        unitPrice,
        amount,
      };
    });

    const subtotal =
      Number(bill.subtotal) || lines.reduce((acc, l) => acc + l.amount, 0);
    const discount = Number(bill.discount) || 0;
    const total = Number(bill.total) || Math.max(0, subtotal - discount);
    const voucherNo =
      salesVoucherNoById.get(bill.id) ?? formatTypedVoucherNo(bill.salesNo, "SV");

    return {
      kind: "sale",
      invoiceNo: bill.salesNo,
      voucherNo,
      partyLabel: "Customer",
      partyName: bill.customerName,
      partyPhone: bill.customerPhone,
      dateISO: bill.soldAt,
      paymentMethod: bill.paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount: Number(bill.paidAmount) || 0,
      dueAmount: Number(bill.dueAmount) || 0,
      notes: bill.notes,
      lines,
    };
  }

  function buildPurchaseInvoice(
    bill: NonNullable<(typeof purchasesQuery.data)>[number],
  ): PrintableInvoice {
    const rawLines = Array.isArray(bill.items) ? bill.items : [];
    const lines = rawLines.map((row: Record<string, unknown>) => {
      const id = String(row.itemId ?? row.id ?? "");
      const catalog = itemById.get(id);
      const quantity = Number(row.quantity ?? 0) || 0;
      const unitPrice = Number(row.unitCost ?? row.unitPrice ?? row.rate ?? 0) || 0;
      const amount = Number(row.amount ?? row.total ?? quantity * unitPrice) || quantity * unitPrice;
      return {
        name: String(row.name ?? row.itemName ?? catalog?.name ?? "Item"),
        unit: String(row.unit ?? catalog?.unit ?? "pcs"),
        quantity,
        unitPrice,
        amount,
      };
    });

    const subtotal =
      Number(bill.subtotal) || lines.reduce((acc, l) => acc + l.amount, 0);
    const discount = Number(bill.discount) || 0;
    const total = Number(bill.total) || Math.max(0, subtotal - discount);
    const voucherNo =
      purchaseVoucherNoById.get(bill.id) ?? formatTypedVoucherNo(bill.purchaseNo, "PV");

    return {
      kind: "purchase",
      invoiceNo: bill.purchaseNo,
      voucherNo,
      partyLabel: "Supplier",
      partyName: bill.supplierName,
      referenceNo: bill.supplierInvoiceNo,
      dateISO: bill.purchasedAt,
      paymentMethod: bill.paymentMethod,
      subtotal,
      discount,
      total,
      notes: bill.notes,
      lines,
    };
  }

  const createItemMutation = trpc.salesPurchase.createItem.useMutation({
    onSuccess: async (created) => {
      setNotice({ type: "success", message: `Added item "${created.name}" (${created.unit}).` });
      setNewItemName("");
      setNewItemUnit("pcs");
      setNewOpeningStock("0");
      await invalidateAll();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const createLedgerMutation = trpc.accounting.createLedger.useMutation();

  async function ensureCustomerAssetLedger(
    rawName: string,
    currentLedgers: NonNullable<(typeof ledgersQuery.data)>,
    usedCodes: Set<string>,
    nextSeqRef: { current: number },
  ): Promise<boolean> {
    const trimmed = rawName.trim();
    const targetKey = normalizePartyKey(trimmed);
    if (!trimmed || !targetKey) return false;

    const alreadyExists = currentLedgers.some(
      (l) => l.type === "asset" && matchesCustomerAssetLedger(l.name, targetKey),
    );
    if (alreadyExists) return false;

    while (usedCodes.has(`AST-CUS-${nextSeqRef.current}`)) {
      nextSeqRef.current += 1;
    }
    const code = `AST-CUS-${nextSeqRef.current}`;
    usedCodes.add(code);
    nextSeqRef.current += 1;

    try {
      await createLedgerMutation.mutateAsync({
        name: `Customer - ${trimmed}`,
        code,
        type: "asset",
        openingBalance: 0,
      });
      return true;
    } catch {
      return false;
    }
  }

  async function ensureSupplierLiabilityLedger(
    rawName: string,
    currentLedgers: NonNullable<(typeof ledgersQuery.data)>,
    usedCodes: Set<string>,
    nextSeqRef: { current: number },
    preferredLedgerId?: string | null,
    openingBalance = 0,
  ): Promise<string | null> {
    if (preferredLedgerId) {
      const chosen = currentLedgers.find(
        (l) => l.id === preferredLedgerId && l.type === "liability",
      );
      if (chosen) return chosen.id;
    }

    const trimmed = rawName.trim();
    const targetKey = normalizePartyKey(trimmed);
    if (!trimmed || !targetKey) return null;

    const existing = currentLedgers.find(
      (l) => l.type === "liability" && matchesSupplierLiabilityLedger(l.name, targetKey),
    );
    if (existing) return existing.id;

    while (usedCodes.has(`LIA-SUP-${nextSeqRef.current}`)) {
      nextSeqRef.current += 1;
    }
    const code = `LIA-SUP-${nextSeqRef.current}`;
    usedCodes.add(code);
    nextSeqRef.current += 1;

    try {
      const created = await createLedgerMutation.mutateAsync({
        name: `Supplier - ${trimmed}`,
        code,
        type: "liability",
        openingBalance: Math.max(0, Number(openingBalance) || 0),
      });
      return created?.id ?? null;
    } catch {
      return null;
    }
  }

  async function handleCreateSupplier(e: React.FormEvent) {
    e.preventDefault();
    setSupplierFormError(null);
    const trimmed = newSupplierName.trim();
    if (!trimmed) {
      setSupplierFormError("Please enter a supplier name.");
      return;
    }

    setIsCreatingSupplier(true);
    try {
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const usedCodes = new Set(
        latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
      );
      const nextSeqRef = { current: 101 };
      const openingDue = Math.max(0, Number(newSupplierOpeningDue) || 0);
      const createdId = await ensureSupplierLiabilityLedger(
        trimmed,
        latestLedgers,
        usedCodes,
        nextSeqRef,
        null,
        openingDue,
      );

      if (!createdId) {
        setSupplierFormError("Could not create supplier ledger. Check permissions or try again.");
        return;
      }

      setSupplierName(trimmed);
      setCreatedSupplierNames((prev) =>
        prev.some((n) => normalizePartyKey(n) === normalizePartyKey(trimmed))
          ? prev
          : [...prev, trimmed],
      );
      setLiabilityLedgerId(createdId);
      setNewSupplierName("");
      setNewSupplierOpeningDue("0");
      setSupplierModalOpen(false);
      await invalidateAll();
      setNotice({
        type: "success",
        message: `Created supplier "${trimmed}" and linked to Liabilities ledger.`,
      });
    } catch (err) {
      setSupplierFormError(
        err instanceof Error ? err.message : "Failed to create supplier.",
      );
    } finally {
      setIsCreatingSupplier(false);
    }
  }

  const createPurchaseMutation = trpc.salesPurchase.createPurchase.useMutation({
    onSuccess: async (res, vars) => {
      const trimmedSupplier = vars.supplierName.trim();
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const usedCodes = new Set(
        latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
      );
      const nextSeqRef = { current: 101 };
      await ensureSupplierLiabilityLedger(
        trimmedSupplier,
        latestLedgers,
        usedCodes,
        nextSeqRef,
        vars.liabilityLedgerId,
      );

      const nextPvNo = formatTypedVoucherNo(
        res.purchaseNo,
        "PV",
        (purchasesQuery.data?.length ?? 0) + 1,
      );

      setNotice({
        type: "success",
        message: `Purchase ${res.purchaseNo} (${nextPvNo}) saved (${fmtMoney(res.total, currency)}) & synced "${trimmedSupplier}" to Liabilities ledger.`,
      });
      setSupplierName("");
      setSupplierInvoiceNo("");
      setPurchaseDiscount("0");
      setPurchaseNotes("");
      setLiabilityLedgerId("");
      setPurchaseLines([{ itemId: "", quantity: 1, unitPrice: "" }]);
      await invalidateAll();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  async function handleBackfillPastCustomers() {
    if (unsyncedPastCustomers.length === 0 || isBackfillingCustomers) return;
    setNotice(null);
    setIsBackfillingCustomers(true);

    try {
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const usedCodes = new Set(
        latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
      );
      const nextSeqRef = { current: 101 };

      let syncedCount = 0;
      for (const customer of unsyncedPastCustomers) {
        const created = await ensureCustomerAssetLedger(
          customer,
          latestLedgers,
          usedCodes,
          nextSeqRef,
        );
        if (created) syncedCount += 1;
      }

      await invalidateAll();
      setNotice({
        type: "success",
        message:
          syncedCount > 0
            ? `Synced ${syncedCount} past customer${syncedCount === 1 ? "" : "s"} to Assets ledgers.`
            : "All past sales customers already have Assets ledgers.",
      });
    } catch (err) {
      setNotice({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to sync past customers.",
      });
    } finally {
      setIsBackfillingCustomers(false);
    }
  }

  async function handleBackfillPastSuppliers() {
    if (unsyncedPastSuppliers.length === 0 || isBackfillingSuppliers) return;
    setNotice(null);
    setIsBackfillingSuppliers(true);

    try {
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const usedCodes = new Set(
        latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
      );
      const nextSeqRef = { current: 101 };

      let syncedCount = 0;
      for (const supplier of unsyncedPastSuppliers) {
        const createdId = await ensureSupplierLiabilityLedger(
          supplier,
          latestLedgers,
          usedCodes,
          nextSeqRef,
        );
        if (createdId) syncedCount += 1;
      }

      await invalidateAll();
      setNotice({
        type: "success",
        message:
          syncedCount > 0
            ? `Synced ${syncedCount} past supplier${syncedCount === 1 ? "" : "s"} to Liabilities ledgers.`
            : "All past purchase suppliers already have Liabilities ledgers.",
      });
    } catch (err) {
      setNotice({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to sync past suppliers.",
      });
    } finally {
      setIsBackfillingSuppliers(false);
    }
  }

  const createSaleMutation = trpc.salesPurchase.createSale.useMutation({
    onSuccess: async (res, vars) => {
      const currentDate = todayISO();
      const trimmedCustomer = vars.customerName.trim();

      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const usedCodes = new Set(
        latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
      );
      const nextSeqRef = { current: 101 };
      await ensureCustomerAssetLedger(trimmedCustomer, latestLedgers, usedCodes, nextSeqRef);

      const nextSvNo = formatTypedVoucherNo(
        res.salesNo,
        "SV",
        (salesQuery.data?.length ?? 0) + 1,
      );

      setNotice({
        type: "success",
        message: `Sales bill ${res.salesNo} (${nextSvNo}) issued (${fmtMoney(res.total, currency)}) & synced "${trimmedCustomer}" to Assets ledger.`,
      });
      setSelectedPatientId("");
      setCustomerName("");
      setCustomerPhone("");
      setCustomerDropdownOpen(false);
      setSoldAt(currentDate);
      setSaleDiscount("0");
      setSalePaidInput("");
      setSaleNotes("");
      setSaleLines([{ itemId: "", quantity: 1, unitPrice: "" }]);
      await invalidateAll();
      if (res && typeof res === "object" && "salesNo" in res) {
        setActiveInvoice(buildSaleInvoice(res as NonNullable<(typeof salesQuery.data)>[number]));
      }
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const saleSubtotal = useMemo(
    () =>
      saleLines.reduce((sum, l) => {
        if (!l.itemId) return sum;
        return sum + Math.max(0, Number(l.quantity) || 0) * Math.max(0, Number(l.unitPrice) || 0);
      }, 0),
    [saleLines],
  );
  const saleTotal = Math.max(0, saleSubtotal - Math.max(0, Number(saleDiscount) || 0));
  const effectiveSalePaid =
    salePaidInput.trim() !== ""
      ? Math.min(saleTotal, Math.max(0, Number(salePaidInput) || 0))
      : salePaymentMethod === "credit"
        ? 0
        : saleTotal;
  const effectiveSaleDue = Math.max(0, saleTotal - effectiveSalePaid);

  const purchaseSubtotal = useMemo(
    () =>
      purchaseLines.reduce((sum, l) => {
        if (!l.itemId) return sum;
        return sum + Math.max(0, Number(l.quantity) || 0) * Math.max(0, Number(l.unitPrice) || 0);
      }, 0),
    [purchaseLines],
  );
  const purchaseTotal = Math.max(
    0,
    purchaseSubtotal - Math.max(0, Number(purchaseDiscount) || 0),
  );

  const totalStockUnits = useMemo(
    () => items.reduce((s, i) => s + (i.stockQty || 0), 0),
    [items],
  );
  const totalSalesAmount = useMemo(
    () => (salesQuery.data ?? []).reduce((s, b) => s + b.total, 0),
    [salesQuery.data],
  );
  const totalSalesDue = useMemo(
    () => (salesQuery.data ?? []).reduce((s, b) => s + Math.max(0, b.dueAmount || 0), 0),
    [salesQuery.data],
  );
  const totalPurchaseAmount = useMemo(
    () => (purchasesQuery.data ?? []).reduce((s, b) => s + b.total, 0),
    [purchasesQuery.data],
  );

  function handlePickPatient(patient: { id: string; fullName: string; phone?: string | null }) {
    setSelectedPatientId(patient.id);
    setCustomerName(patient.fullName);
    if (patient.phone) {
      setCustomerPhone(patient.phone);
    }
    setCustomerDropdownOpen(false);
  }

  function handlePickSupplier(supplier: { name: string; ledgerId?: string }) {
    setSupplierName(supplier.name);
    if (supplier.ledgerId) {
      setLiabilityLedgerId(supplier.ledgerId);
    }
    setSupplierDropdownOpen(false);
  }

  function handleSelectSaleItem(idx: number, itemId: string) {
    setSaleLines((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, itemId } : row)),
    );
  }

  function handleSelectPurchaseItem(idx: number, itemId: string) {
    setPurchaseLines((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, itemId } : row)),
    );
  }

  function submitSale(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const validLines = saleLines.filter((l) => l.itemId && Number(l.quantity) > 0);
    if (validLines.length === 0) {
      setNotice({ type: "error", message: "Select at least one item for the sales bill." });
      return;
    }
    if (validLines.some((l) => l.unitPrice.trim() === "" || Number(l.unitPrice) < 0)) {
      setNotice({ type: "error", message: "Enter the selling rate for every item." });
      return;
    }
    const todayDate = todayISO();
    setSoldAt(todayDate);
    createSaleMutation.mutate({
      customerName: customerName.trim(),
      customerPhone: customerPhone || null,
      soldAt: todayDate,
      paymentMethod: salePaymentMethod,
      paidAmount: salePaidInput.trim() !== "" ? Number(salePaidInput) : undefined,
      discount: Number(saleDiscount) || 0,
      notes: saleNotes || null,
      items: validLines.map((l) => ({
        itemId: l.itemId,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
      })),
    });
  }

  async function submitPurchase(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const validLines = purchaseLines.filter((l) => l.itemId && Number(l.quantity) > 0);
    if (validLines.length === 0) {
      setNotice({ type: "error", message: "Select at least one item for the purchase bill." });
      return;
    }
    if (validLines.some((l) => l.unitPrice.trim() === "" || Number(l.unitPrice) < 0)) {
      setNotice({ type: "error", message: "Enter the purchase rate for every item." });
      return;
    }

    const trimmedSupplier = supplierName.trim();
    const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
    const usedCodes = new Set(
      latestLedgers.map((l) => String(l.code ?? "").toUpperCase()),
    );
    const nextSeqRef = { current: 101 };
    const resolvedLiabilityId = await ensureSupplierLiabilityLedger(
      trimmedSupplier,
      latestLedgers,
      usedCodes,
      nextSeqRef,
      liabilityLedgerId || null,
    );

    createPurchaseMutation.mutate({
      supplierName: trimmedSupplier,
      supplierInvoiceNo: supplierInvoiceNo || null,
      purchasedAt,
      paymentMethod: purchaseMethod,
      liabilityLedgerId:
        purchaseMethod === "credit" ? resolvedLiabilityId || liabilityLedgerId || null : null,
      discount: Number(purchaseDiscount) || 0,
      notes: purchaseNotes || null,
      items: validLines.map((l) => ({
        itemId: l.itemId,
        quantity: Number(l.quantity),
        unitCost: Number(l.unitPrice),
      })),
    });
  }

  function submitNewItem(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    createItemMutation.mutate({
      name: newItemName,
      unit: newItemUnit || "pcs",
      purchasePrice: 0,
      salePrice: 0,
      openingStock: Number(newOpeningStock) || 0,
    });
  }

  const pageTitle = isStockMode
    ? "Stock & Inventory"
    : currentPath === "/sales"
      ? "Sales"
      : currentPath === "/purchase"
        ? "Purchase"
        : "Sales & Purchase";

  const pageSubtitle = isStockMode
    ? "Opening stock, live stock in/out, stock valuation, low/zero stock alerts & stock reports."
    : currentPath === "/sales"
      ? "Customer sales bills, receivables & ledger sync."
      : currentPath === "/purchase"
        ? "Supplier purchase bills, stock replenishment & payables sync."
        : "Customer sales, supplier purchases & ledger sync.";

  const stockReportCard = (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
            <Boxes className="size-3.5 text-primary" />
            Stock Reports &amp; Movement Summary
          </CardTitle>
          <span className="rounded bg-secondary/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            Opening: <strong className="text-foreground">{stockSummary.totalOpening}</strong> · In:{" "}
            <strong className="text-foreground">{stockSummary.totalIn}</strong> · Out:{" "}
            <strong className="text-foreground">{stockSummary.totalOut}</strong> · Low:{" "}
            <strong className="text-amber-600">{stockSummary.lowStockCount}</strong> · Out:{" "}
            <strong className="text-destructive">{stockSummary.outOfStockCount}</strong>
          </span>
        </div>

        <div className="no-print flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1.5 size-3 text-muted-foreground" />
            <Input
              value={stockSearch}
              onChange={(e) => setStockSearch(e.target.value)}
              placeholder="Filter SKU or item…"
              className="h-6 w-36 pl-6 text-[11px]"
            />
          </div>
          {(["all", "low", "out"] as const).map((filterMode) => (
            <button
              key={filterMode}
              type="button"
              onClick={() => setStockFilter(filterMode)}
              className={cn(
                "rounded border px-2 py-0.5 text-[10px] font-semibold capitalize transition",
                stockFilter === filterMode
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {filterMode === "all"
                ? "All Stock"
                : filterMode === "low"
                  ? "Low Stock"
                  : "Out of Stock"}
            </button>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-[10px]"
            onClick={() => window.print()}
          >
            <Printer className="mr-1 size-3" /> Print Report
          </Button>
        </div>
      </CardHeader>

      <CardContent className="overflow-x-auto px-3.5 pt-0 pb-3">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b text-[11px] text-muted-foreground">
              <th className="py-1.5 pr-2">SKU</th>
              <th className="py-1.5 pr-2">Item</th>
              <th className="py-1.5 pr-2 text-right">Opening Stock</th>
              <th className="py-1.5 pr-2 text-right">Purchased In</th>
              <th className="py-1.5 pr-2 text-right">Sold Out</th>
              <th className="py-1.5 pr-2 text-right">Current Stock</th>
              <th className="py-1.5 pr-2 text-right">Buy Rate</th>
              <th className="py-1.5 pr-2 text-right">Stock Value</th>
              <th className="py-1.5 pr-2 text-right">Sales Value</th>
              <th className="py-1.5 text-right">Status</th>
            </tr>
          </thead>
          <tbody>
            {filteredStockReport.length === 0 ? (
              <tr>
                <td colSpan={10} className="py-4 text-center text-muted-foreground">
                  No matching stock records found.
                </td>
              </tr>
            ) : (
              filteredStockReport.map((row) => (
                <tr key={row.id} className="border-b border-border/50">
                  <td className="py-1.5 pr-2 font-mono text-[11px]">{row.sku}</td>
                  <td className="py-1.5 pr-2 font-medium">{row.name}</td>
                  <td className="py-1.5 pr-2 text-right font-medium text-muted-foreground">
                    {row.openingStock} {row.unit}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-muted-foreground">
                    +{row.stockIn} {row.unit}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-muted-foreground">
                    -{row.stockOut} {row.unit}
                  </td>
                  <td className="py-1.5 pr-2 text-right font-semibold">
                    {row.currentStock} {row.unit}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-muted-foreground">
                    {row.unitCost > 0 ? fmtMoney(row.unitCost, currency) : "—"}
                  </td>
                  <td className="py-1.5 pr-2 text-right font-semibold">
                    {fmtMoney(row.stockValue, currency)}
                  </td>
                  <td className="py-1.5 pr-2 text-right">
                    {fmtMoney(row.salesValue, currency)}
                  </td>
                  <td className="py-1.5 text-right">
                    <span
                      className={cn(
                        "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold",
                        row.status === "out"
                          ? "bg-destructive/15 text-destructive"
                          : row.status === "low"
                            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                      )}
                    >
                      {row.status === "out"
                        ? "Out of Stock"
                        : row.status === "low"
                          ? "Low Stock"
                          : "In Stock"}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );

  return (
    <div className="space-y-2.5 text-[13px]">
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          #printable-invoice-sheet,
          #printable-invoice-sheet * {
            visibility: visible !important;
          }
          #printable-invoice-sheet {
            position: fixed !important;
            inset: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 24px !important;
            border: none !important;
            box-shadow: none !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          .no-print {
            display: none !important;
          }
        }
      `}</style>

      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-2">
          <h1 className="font-display text-lg font-bold tracking-tight">{pageTitle}</h1>
          <p className="text-[11px] text-muted-foreground">{pageSubtitle}</p>
        </div>

        {!isStockMode && (
          <div className="flex flex-wrap items-center gap-1.5">
            {showPurchaseSection && (
              <Button
                type="button"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() => {
                  setSupplierFormError(null);
                  setNewSupplierName("");
                  setNewSupplierOpeningDue("0");
                  setSupplierModalOpen(true);
                }}
              >
                <Building2 className="mr-1.5 size-3.5" />
                Create Supplier
              </Button>
            )}
            {showSalesSection && unsyncedPastCustomers.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={handleBackfillPastCustomers}
                disabled={isBackfillingCustomers}
              >
                <RefreshCw
                  className={cn("mr-1.5 size-3", isBackfillingCustomers && "animate-spin")}
                />
                {isBackfillingCustomers
                  ? "Syncing Customers…"
                  : `Sync ${unsyncedPastCustomers.length} Past Customer${unsyncedPastCustomers.length === 1 ? "" : "s"} to Assets`}
              </Button>
            )}
            {showPurchaseSection && unsyncedPastSuppliers.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={handleBackfillPastSuppliers}
                disabled={isBackfillingSuppliers}
              >
                <RefreshCw
                  className={cn("mr-1.5 size-3", isBackfillingSuppliers && "animate-spin")}
                />
                {isBackfillingSuppliers
                  ? "Syncing Suppliers…"
                  : `Sync ${unsyncedPastSuppliers.length} Past Supplier${unsyncedPastSuppliers.length === 1 ? "" : "s"} to Liabilities`}
              </Button>
            )}
          </div>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={
            notice.type === "error"
              ? "no-print flex items-center justify-between rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs font-medium text-destructive"
              : "no-print flex items-center justify-between rounded-lg border border-emerald-600/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300"
          }
        >
          <span>{notice.message}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="ml-3 text-xs underline underline-offset-2"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* ── Stock mode puts Stock Reports & Movement Summary right at top ──── */}
      {isStockMode && stockReportCard}

      {/* ── Top KPI Strip ─────────────────────────────────────────────── */}
      {!isStockMode && (
        <div className="no-print grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {showSalesSection && (
            <>
              <Card>
                <CardContent className="px-3 py-1.5">
                  <p className="text-[10px] font-medium text-muted-foreground">Customer Sales</p>
                  <p className="mt-0.5 font-display text-sm font-bold leading-tight">
                    {fmtMoney(totalSalesAmount, currency)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="px-3 py-1.5">
                  <p className="text-[10px] font-medium text-muted-foreground">Outstanding Dues</p>
                  <p
                    className={cn(
                      "mt-0.5 font-display text-sm font-bold leading-tight",
                      totalSalesDue > 0 ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {fmtMoney(totalSalesDue, currency)}
                  </p>
                </CardContent>
              </Card>
            </>
          )}
          {showPurchaseSection && (
            <>
              <Card>
                <CardContent className="px-3 py-1.5">
                  <p className="text-[10px] font-medium text-muted-foreground">Supplier Purchases</p>
                  <p className="mt-0.5 font-display text-sm font-bold leading-tight">
                    {fmtMoney(totalPurchaseAmount, currency)}
                  </p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="px-3 py-1.5">
                  <p className="text-[10px] font-medium text-muted-foreground">
                    Payable (Due to Parties)
                  </p>
                  <p
                    className={cn(
                      "mt-0.5 font-display text-sm font-bold leading-tight",
                      payableSummary.totalPayable > 0 ? "text-destructive" : "text-foreground",
                    )}
                  >
                    {fmtMoney(payableSummary.totalPayable, currency)}
                  </p>
                  <p className="text-[9px] text-muted-foreground">
                    {payableSummary.partyCount}{" "}
                    {payableSummary.partyCount === 1 ? "party" : "parties"} · {knownSuppliers.length}{" "}
                    suppliers
                  </p>
                </CardContent>
              </Card>
            </>
          )}
          <Card>
            <CardContent className="px-3 py-1.5">
              <p className="text-[10px] font-medium text-muted-foreground">Catalog Items</p>
              <p className="mt-0.5 font-display text-sm font-bold leading-tight">{items.length}</p>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="px-3 py-1.5">
              <p className="text-[10px] font-medium text-muted-foreground">Total Stock Units</p>
              <p className="mt-0.5 font-display text-sm font-bold leading-tight">
                {totalStockUnits}
              </p>
            </CardContent>
          </Card>
          {!showPurchaseSection && (
            <Card>
              <CardContent className="px-3 py-1.5">
                <p className="text-[10px] font-medium text-muted-foreground">Stock Valuation</p>
                <p className="mt-0.5 font-display text-sm font-bold leading-tight">
                  {fmtMoney(stockSummary.totalValuation, currency)}
                </p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ── New Customer Sales Bill / New Supplier Purchase Bill ──────────── */}
      {!isStockMode && (
        <div
          className={cn(
            "no-print grid gap-3",
            showSalesSection && showPurchaseSection ? "lg:grid-cols-2" : "grid-cols-1",
          )}
        >
          {showSalesSection && (
            <Card>
              <CardHeader className="px-3.5 py-2">
                <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                  <ShoppingBag className="size-3.5 text-primary" />
                  New Customer Sales Bill
                </CardTitle>
              </CardHeader>
              <CardContent className="px-3.5 pt-0 pb-3">
                <form onSubmit={submitSale} className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-4">
                    <div className="relative space-y-0.5 sm:col-span-2">
                      <div className="flex items-center justify-between gap-1">
                        <Label htmlFor="sale-customer" className="text-[11px]">
                          Customer *
                        </Label>
                        <div className="flex items-center gap-1.5">
                          {selectedPatientId && (
                            <span className="rounded bg-primary/10 px-1 text-[9px] font-medium text-primary">
                              Patient
                            </span>
                          )}
                          {matchedCustomerAssetLedger && (
                            <a
                              href="/accounting"
                              className="inline-flex items-center gap-0.5 rounded bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-semibold text-emerald-700 hover:underline dark:text-emerald-300"
                              title={`Asset Ledger: ${matchedCustomerAssetLedger.name}`}
                            >
                              {matchedCustomerAssetLedger.code}
                              <ArrowUpRight className="size-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2 top-2 size-3 text-muted-foreground" />
                        <Input
                          id="sale-customer"
                          autoComplete="off"
                          placeholder="Search patient or customer…"
                          value={customerName}
                          onFocus={() => setCustomerDropdownOpen(true)}
                          onBlur={() => {
                            setTimeout(() => setCustomerDropdownOpen(false), 150);
                          }}
                          onChange={(e) => {
                            setSelectedPatientId("");
                            setCustomerName(e.target.value);
                            setCustomerDropdownOpen(true);
                          }}
                          className="h-7 pl-7 text-xs"
                          required
                        />
                      </div>

                      {customerDropdownOpen && matchingPatients.length > 0 && (
                        <div className="absolute z-30 mt-1 max-h-44 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
                          <p className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            Registered Clinic Patients
                          </p>
                          {matchingPatients.map((p) => (
                            <button
                              key={p.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                handlePickPatient(p);
                              }}
                              className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                            >
                              <span className="font-medium">{p.fullName}</span>
                              {p.phone && (
                                <span className="text-[11px] text-muted-foreground">{p.phone}</span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="space-y-0.5">
                      <Label htmlFor="sale-phone" className="text-[11px]">
                        Phone
                      </Label>
                      <Input
                        id="sale-phone"
                        placeholder="98XXXXXXXX"
                        value={customerPhone}
                        onChange={(e) => setCustomerPhone(e.target.value)}
                        className="h-7 px-2 text-xs"
                      />
                    </div>

                    <div className="space-y-0.5">
                      <Label htmlFor="sale-method" className="text-[11px]">
                        Payment Mode
                      </Label>
                      <select
                        id="sale-method"
                        value={salePaymentMethod}
                        onChange={(e) =>
                          setSalePaymentMethod(e.target.value as "cash" | "bank" | "credit")
                        }
                        className="flex h-7 w-full rounded-md border border-input bg-background px-2 py-0.5 text-xs shadow-xs"
                      >
                        <option value="cash">Cash</option>
                        <option value="bank">Bank / QR</option>
                        <option value="credit">On Credit (Due)</option>
                      </select>
                    </div>
                  </div>

                  {selectedPatientDueSummary && selectedPatientDueSummary.totalDue > 0 && (
                    <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-900 dark:text-amber-200">
                      Existing Receivable — Clinic Due:{" "}
                      <strong>{fmtMoney(selectedPatientDueSummary.clinicDue, currency)}</strong> +
                      Sales Due:{" "}
                      <strong>{fmtMoney(selectedPatientDueSummary.salesDue, currency)}</strong> ={" "}
                      <strong>{fmtMoney(selectedPatientDueSummary.totalDue, currency)}</strong>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Label className="text-[11px]">Items Sold</Label>
                        <span className="rounded bg-secondary/70 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          Date:{" "}
                          <strong className="text-foreground">
                            {formatNepaliDate(soldAt, { withBsSuffix: true })}
                          </strong>
                        </span>
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
                        onClick={() =>
                          setSaleLines((prev) => [...prev, { itemId: "", quantity: 1, unitPrice: "" }])
                        }
                      >
                        <Plus className="mr-0.5 size-3" /> Add Row
                      </Button>
                    </div>

                    {saleLines.map((line, idx) => {
                      const catalogItem = line.itemId ? itemById.get(line.itemId) : undefined;
                      const lineAmount =
                        Math.max(0, Number(line.quantity) || 0) *
                        Math.max(0, Number(line.unitPrice) || 0);
                      return (
                        <div
                          key={idx}
                          className="grid grid-cols-12 items-center gap-1.5 rounded-md border border-border/70 bg-secondary/20 px-2 py-1"
                        >
                          <div className="col-span-5">
                            <select
                              aria-label="Item"
                              value={line.itemId}
                              onChange={(e) => handleSelectSaleItem(idx, e.target.value)}
                              className="flex h-7 w-full rounded-md border border-input bg-background px-1.5 py-0.5 text-xs"
                            >
                              <option value="">Select item…</option>
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name} ({it.stockQty} {it.unit})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-2">
                            <Input
                              aria-label="Qty"
                              type="number"
                              min="1"
                              placeholder="Qty"
                              value={line.quantity}
                              onChange={(e) =>
                                setSaleLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, quantity: Number(e.target.value) || 0 } : r,
                                  ),
                                )
                              }
                              className="h-7 px-1.5 text-xs"
                            />
                          </div>
                          <div className="col-span-2">
                            <Input
                              aria-label="Sell Rate"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Rate"
                              value={line.unitPrice}
                              onChange={(e) =>
                                setSaleLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitPrice: e.target.value } : r,
                                  ),
                                )
                              }
                              className="h-7 px-1.5 text-xs"
                            />
                          </div>
                          <div className="col-span-2 text-right text-xs font-semibold">
                            {fmtMoney(lineAmount, currency)}
                          </div>
                          <div className="col-span-1 flex justify-end">
                            {saleLines.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-6 text-muted-foreground hover:text-destructive"
                                onClick={() =>
                                  setSaleLines((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 className="size-3" />
                              </Button>
                            )}
                          </div>
                          {catalogItem && Number(line.quantity) > catalogItem.stockQty && (
                            <p className="col-span-12 text-[10px] font-medium text-destructive">
                              Only {catalogItem.stockQty} {catalogItem.unit} available in stock.
                            </p>
                          )}
                        </div>
                      );
                    })}

                    <div className="grid items-center gap-2 rounded-md border border-border/70 bg-secondary/15 px-2.5 py-1.5 sm:grid-cols-4">
                      <div>
                        <p className="text-[10px] text-muted-foreground">Subtotal</p>
                        <p className="font-display text-xs font-bold">
                          {fmtMoney(saleSubtotal, currency)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor="sale-discount" className="shrink-0 text-[10px]">
                          Disc:
                        </Label>
                        <Input
                          id="sale-discount"
                          type="number"
                          min="0"
                          step="0.01"
                          value={saleDiscount}
                          onChange={(e) => setSaleDiscount(e.target.value)}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor="sale-paid" className="shrink-0 text-[10px]">
                          Paid:
                        </Label>
                        <Input
                          id="sale-paid"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder={String(
                            salePaymentMethod === "credit" ? 0 : saleTotal.toFixed(2),
                          )}
                          value={salePaidInput}
                          onChange={(e) => setSalePaidInput(e.target.value)}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <Input
                          id="sale-notes"
                          aria-label="Notes"
                          placeholder="Remarks…"
                          value={saleNotes}
                          onChange={(e) => setSaleNotes(e.target.value)}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1.5 text-xs">
                    <div>
                      <span className="text-muted-foreground">Net: </span>
                      <strong className="font-display text-sm">
                        {fmtMoney(saleTotal, currency)}
                      </strong>
                      <span className="ml-2 text-[11px] text-muted-foreground">
                        Paid: <strong>{fmtMoney(effectiveSalePaid, currency)}</strong> · Due:{" "}
                        <strong>{fmtMoney(effectiveSaleDue, currency)}</strong>
                      </span>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      disabled={createSaleMutation.isPending || createLedgerMutation.isPending}
                    >
                      <FilePlus2 className="mr-1 size-3.5" />
                      {createSaleMutation.isPending ? "Saving…" : "Issue Sales Bill"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {showPurchaseSection && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between px-3.5 py-2">
                <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                  <PackagePlus className="size-3.5 text-primary" />
                  New Supplier Purchase Bill
                </CardTitle>
                <button
                  type="button"
                  onClick={() => {
                    setSupplierFormError(null);
                    setNewSupplierName("");
                    setNewSupplierOpeningDue("0");
                    setSupplierModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary hover:bg-primary/15"
                >
                  <Plus className="size-3" /> New Supplier
                </button>
              </CardHeader>
              <CardContent className="px-3.5 pt-0 pb-3">
                <form onSubmit={submitPurchase} className="space-y-2">
                  <div className="grid gap-2 sm:grid-cols-12">
                    <div className="relative space-y-0.5 sm:col-span-3">
                      <div className="flex items-center justify-between gap-1">
                        <Label htmlFor="pur-supplier" className="text-[11px]">
                          Supplier *
                        </Label>
                        {matchedSupplierLiabilityLedger && (
                          <a
                            href="/accounting"
                            className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-800 hover:underline dark:text-amber-200"
                            title={`Liability Ledger: ${matchedSupplierLiabilityLedger.name}`}
                          >
                            {matchedSupplierLiabilityLedger.code}
                            <ArrowUpRight className="size-2.5" />
                          </a>
                        )}
                      </div>
                      <Input
                        id="pur-supplier"
                        autoComplete="off"
                        placeholder="MedSupply Nepal"
                        value={supplierName}
                        onFocus={() => setSupplierDropdownOpen(true)}
                        onBlur={() => {
                          setTimeout(() => setSupplierDropdownOpen(false), 150);
                        }}
                        onChange={(e) => {
                          setLiabilityLedgerId("");
                          setSupplierName(e.target.value);
                          setSupplierDropdownOpen(true);
                        }}
                        className="h-7 px-2 text-xs"
                        required
                      />

                      {supplierDropdownOpen && (
                        <div className="absolute z-30 mt-1 max-h-48 w-56 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-md">
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              setSupplierDropdownOpen(false);
                              setSupplierFormError(null);
                              setNewSupplierName(supplierName.trim());
                              setNewSupplierOpeningDue("0");
                              setSupplierModalOpen(true);
                            }}
                            className="flex w-full items-center gap-1.5 rounded-md bg-primary/10 px-2 py-1 text-left text-xs font-semibold text-primary hover:bg-primary/15"
                          >
                            <Plus className="size-3.5" />
                            <span>
                              {supplierName.trim()
                                ? `Create "${supplierName.trim()}"`
                                : "Create new supplier…"}
                            </span>
                          </button>

                          {matchingSuppliers.length > 0 && (
                            <>
                              <p className="mt-1 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                Created Suppliers
                              </p>
                              {matchingSuppliers.map((s) => (
                                <button
                                  key={s.name}
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    handlePickSupplier(s);
                                  }}
                                  className="flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                                >
                                  <span className="truncate font-medium">{s.name}</span>
                                </button>
                              ))}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="space-y-0.5 sm:col-span-2">
                      <Label htmlFor="pur-inv" className="text-[11px]">
                        Bill / VAT No.
                      </Label>
                      <Input
                        id="pur-inv"
                        placeholder="SUP-409"
                        value={supplierInvoiceNo}
                        onChange={(e) => setSupplierInvoiceNo(e.target.value)}
                        className="h-7 px-2 text-xs"
                      />
                    </div>
                    <div className="space-y-0.5 sm:col-span-4">
                      <Label className="text-[11px]">Date (BS)</Label>
                      <BsDateInput valueIso={purchasedAt} onChangeIso={setPurchasedAt} />
                    </div>
                    <div className="space-y-0.5 sm:col-span-3">
                      <Label htmlFor="pur-method" className="text-[11px]">
                        Paid From
                      </Label>
                      <select
                        id="pur-method"
                        value={purchaseMethod}
                        onChange={(e) =>
                          setPurchaseMethod(e.target.value as "cash" | "bank" | "credit")
                        }
                        className="flex h-7 w-full rounded-md border border-input bg-background px-2 py-0.5 text-xs shadow-xs"
                      >
                        <option value="cash">Cash in Hand</option>
                        <option value="bank">Bank Account</option>
                        <option value="credit">On Credit</option>
                      </select>
                    </div>
                  </div>

                  {purchaseMethod === "credit" && (
                    <div className="flex items-center gap-2">
                      <Label htmlFor="pur-liability" className="shrink-0 text-[11px]">
                        Liability Ledger
                      </Label>
                      <select
                        id="pur-liability"
                        value={liabilityLedgerId}
                        onChange={(e) => setLiabilityLedgerId(e.target.value)}
                        className="flex h-7 w-full rounded-md border border-input bg-background px-2 py-0.5 text-xs shadow-xs"
                      >
                        <option value="">
                          {supplierName.trim()
                            ? `Auto-sync: Supplier - ${supplierName.trim()}`
                            : "Select or auto-create liability ledger…"}
                        </option>
                        {liabilityLedgers.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.name} ({l.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <Label className="text-[11px]">Items Purchased</Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-6 px-2 text-[10px]"
                        onClick={() =>
                          setPurchaseLines((prev) => [
                            ...prev,
                            { itemId: "", quantity: 1, unitPrice: "" },
                          ])
                        }
                      >
                        <Plus className="mr-0.5 size-3" /> Add Row
                      </Button>
                    </div>

                    {purchaseLines.map((line, idx) => {
                      const lineAmount =
                        Math.max(0, Number(line.quantity) || 0) *
                        Math.max(0, Number(line.unitPrice) || 0);
                      return (
                        <div
                          key={idx}
                          className="grid grid-cols-12 items-center gap-1.5 rounded-md border border-border/70 bg-secondary/20 px-2 py-1"
                        >
                          <div className="col-span-5">
                            <select
                              aria-label="Item"
                              value={line.itemId}
                              onChange={(e) => handleSelectPurchaseItem(idx, e.target.value)}
                              className="flex h-7 w-full rounded-md border border-input bg-background px-1.5 py-0.5 text-xs"
                            >
                              <option value="">Select item…</option>
                              {items.map((it) => (
                                <option key={it.id} value={it.id}>
                                  {it.name} ({it.unit})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="col-span-2">
                            <Input
                              aria-label="Qty"
                              type="number"
                              min="1"
                              placeholder="Qty"
                              value={line.quantity}
                              onChange={(e) =>
                                setPurchaseLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, quantity: Number(e.target.value) || 0 } : r,
                                  ),
                                )
                              }
                              className="h-7 px-1.5 text-xs"
                            />
                          </div>
                          <div className="col-span-2">
                            <Input
                              aria-label="Buy Rate"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Rate"
                              value={line.unitPrice}
                              onChange={(e) =>
                                setPurchaseLines((prev) =>
                                  prev.map((r, i) =>
                                    i === idx ? { ...r, unitPrice: e.target.value } : r,
                                  ),
                                )
                              }
                              className="h-7 px-1.5 text-xs"
                            />
                          </div>
                          <div className="col-span-2 text-right text-xs font-semibold">
                            {fmtMoney(lineAmount, currency)}
                          </div>
                          <div className="col-span-1 flex justify-end">
                            {purchaseLines.length > 1 && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-6 text-muted-foreground hover:text-destructive"
                                onClick={() =>
                                  setPurchaseLines((prev) => prev.filter((_, i) => i !== idx))
                                }
                              >
                                <Trash2 className="size-3" />
                              </Button>
                            )}
                          </div>
                        </div>
                      );
                    })}

                    <div className="grid items-center gap-2 rounded-md border border-border/70 bg-secondary/15 px-2.5 py-1.5 sm:grid-cols-3">
                      <div>
                        <p className="text-[10px] text-muted-foreground">Subtotal</p>
                        <p className="font-display text-xs font-bold">
                          {fmtMoney(purchaseSubtotal, currency)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor="pur-discount" className="shrink-0 text-[10px]">
                          Disc:
                        </Label>
                        <Input
                          id="pur-discount"
                          type="number"
                          min="0"
                          step="0.01"
                          value={purchaseDiscount}
                          onChange={(e) => setPurchaseDiscount(e.target.value)}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <Input
                          id="pur-notes"
                          aria-label="Notes"
                          placeholder="Delivery note / remarks…"
                          value={purchaseNotes}
                          onChange={(e) => setPurchaseNotes(e.target.value)}
                          className="h-7 px-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-2.5 py-1.5 text-xs">
                    <div>
                      <span className="text-muted-foreground">Total: </span>
                      <strong className="font-display text-sm">
                        {fmtMoney(purchaseTotal, currency)}
                      </strong>
                    </div>
                    <Button
                      type="submit"
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      disabled={createPurchaseMutation.isPending || createLedgerMutation.isPending}
                    >
                      <PackagePlus className="mr-1 size-3.5" />
                      {createPurchaseMutation.isPending ? "Saving…" : "Record Purchase Bill"}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* ── Stock Catalog (Stock mode only) & Recent Bills ─────────────── */}
      <div className="no-print grid gap-3 lg:grid-cols-12">
        {isStockMode && (
          <Card className="lg:col-span-6">
            <CardHeader className="px-3.5 py-2">
              <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                <Boxes className="size-3.5 text-primary" />
                Stock Catalog &amp; Live Stock
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 px-3.5 pt-0 pb-3">
              {canManageItems ? (
                <form
                  onSubmit={submitNewItem}
                  className="grid items-end gap-2 rounded-lg border border-border/70 bg-secondary/20 p-2 sm:grid-cols-12"
                >
                  <div className="space-y-0.5 sm:col-span-5">
                    <Label htmlFor="new-item-name" className="text-[10px]">
                      Item Name *
                    </Label>
                    <Input
                      id="new-item-name"
                      placeholder="e.g., Kinesio Tape Roll"
                      value={newItemName}
                      onChange={(e) => setNewItemName(e.target.value)}
                      className="h-7 px-2 text-xs"
                      required
                    />
                  </div>
                  <div className="space-y-0.5 sm:col-span-2">
                    <Label htmlFor="new-item-unit" className="text-[10px]">
                      Unit *
                    </Label>
                    <Input
                      id="new-item-unit"
                      placeholder="pcs"
                      value={newItemUnit}
                      onChange={(e) => setNewItemUnit(e.target.value)}
                      className="h-7 px-2 text-xs"
                      required
                    />
                  </div>
                  <div className="space-y-0.5 sm:col-span-2">
                    <Label htmlFor="new-item-stock" className="text-[10px]">
                      Stock
                    </Label>
                    <Input
                      id="new-item-stock"
                      type="number"
                      min="0"
                      value={newOpeningStock}
                      onChange={(e) => setNewOpeningStock(e.target.value)}
                      className="h-7 px-2 text-xs"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <Button
                      type="submit"
                      size="sm"
                      className="h-7 w-full text-xs"
                      disabled={createItemMutation.isPending}
                    >
                      <Plus className="mr-1 size-3" />
                      {createItemMutation.isPending ? "Adding…" : "Add Item"}
                    </Button>
                  </div>
                </form>
              ) : (
                <p className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-1.5 text-[11px] text-muted-foreground">
                  Only Owner or Admin accounts can create new catalog items. Staff can select existing
                  items during a Purchase or Sale entry.
                </p>
              )}

              <div className="max-h-44 overflow-y-auto overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-muted-foreground">
                      <th className="py-1 pr-2">SKU</th>
                      <th className="py-1 pr-2">Item Name</th>
                      <th className="py-1 pr-2 text-right">Opening</th>
                      <th className="py-1 text-right">Live Stock</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-3 text-center text-muted-foreground">
                          No items in catalog yet.
                        </td>
                      </tr>
                    ) : (
                      items.map((it) => {
                        const openingQty = openingByItemId.get(it.id) ?? 0;
                        return (
                          <tr key={it.id} className="border-b border-border/50">
                            <td className="py-1 pr-2 font-mono text-[11px]">{it.sku}</td>
                            <td className="py-1 pr-2 font-medium">{it.name}</td>
                            <td className="py-1 pr-2 text-right text-muted-foreground">
                              {openingQty} {it.unit}
                            </td>
                            <td className="py-1 text-right">
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold",
                                  it.stockQty > 0
                                    ? "bg-secondary text-secondary-foreground"
                                    : "bg-destructive/15 text-destructive",
                                )}
                              >
                                {it.stockQty} {it.unit}
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        )}

        <div
          className={cn(
            "grid gap-3",
            showSalesSection && showPurchaseSection ? "sm:grid-cols-2" : "grid-cols-1",
            isStockMode ? "lg:col-span-6" : "lg:col-span-12",
          )}
        >
          {showSalesSection && (
            <Card>
              <CardHeader className="px-3.5 py-2">
                <CardTitle className="text-xs font-semibold">Recent Sales Bills</CardTitle>
              </CardHeader>
              <CardContent className="max-h-56 overflow-y-auto overflow-x-auto px-3.5 pt-0 pb-2.5">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-muted-foreground">
                      <th className="py-1 pr-2">Bill / SV #</th>
                      <th className="py-1 pr-2">Customer</th>
                      <th className="py-1 pr-2 text-right">Total</th>
                      <th className="py-1 pr-2 text-right">Due</th>
                      <th className="py-1 text-right">Print</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(salesQuery.data ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-3 text-center text-muted-foreground">
                          No sales bills yet.
                        </td>
                      </tr>
                    ) : (
                      (salesQuery.data ?? []).map((b) => {
                        const svNo =
                          salesVoucherNoById.get(b.id) ?? formatTypedVoucherNo(b.salesNo, "SV");
                        return (
                          <tr key={b.id} className="border-b border-border/50">
                            <td className="py-1 pr-2 font-mono text-[11px]">
                              <div>{b.salesNo}</div>
                              <div className="text-[10px] text-muted-foreground">{svNo}</div>
                            </td>
                            <td className="py-1 pr-2 font-medium">
                              <div>{b.customerName}</div>
                              <div className="text-[10px] text-muted-foreground">
                                {formatNepaliDate(b.soldAt, { withBsSuffix: false })}
                              </div>
                            </td>
                            <td className="py-1 pr-2 text-right font-semibold">
                              {fmtMoney(b.total, currency)}
                            </td>
                            <td className="py-1 pr-2 text-right text-[11px]">
                              {b.dueAmount > 0 ? (
                                <span className="font-semibold text-destructive">
                                  {fmtMoney(b.dueAmount, currency)}
                                </span>
                              ) : (
                                <span className="text-muted-foreground">Paid</span>
                              )}
                            </td>
                            <td className="py-1 text-right">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-6 px-1.5 text-[11px]"
                                onClick={() => setActiveInvoice(buildSaleInvoice(b))}
                              >
                                <Eye className="mr-1 size-3" /> Bill
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}

          {showPurchaseSection && (
            <Card>
              <CardHeader className="px-3.5 py-2">
                <CardTitle className="text-xs font-semibold">Recent Purchase Bills</CardTitle>
              </CardHeader>
              <CardContent className="max-h-56 overflow-y-auto overflow-x-auto px-3.5 pt-0 pb-2.5">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-muted-foreground">
                      <th className="py-1 pr-2">Bill / PV #</th>
                      <th className="py-1 pr-2">Supplier</th>
                      <th className="py-1 pr-2 text-right">Total</th>
                      <th className="py-1 text-right">Print</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(purchasesQuery.data ?? []).length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-3 text-center text-muted-foreground">
                          No purchase bills yet.
                        </td>
                      </tr>
                    ) : (
                      (purchasesQuery.data ?? []).map((b) => {
                        const pvNo =
                          purchaseVoucherNoById.get(b.id) ?? formatTypedVoucherNo(b.purchaseNo, "PV");
                        return (
                          <tr key={b.id} className="border-b border-border/50">
                            <td className="py-1 pr-2 font-mono text-[11px]">
                              <div>{b.purchaseNo}</div>
                              <div className="text-[10px] text-muted-foreground">{pvNo}</div>
                            </td>
                            <td className="py-1 pr-2 font-medium">
                              <div>{b.supplierName}</div>
                              <div className="text-[10px] uppercase text-muted-foreground">
                                {formatNepaliDate(b.purchasedAt, { withBsSuffix: false })} ·{" "}
                                {b.paymentMethod}
                              </div>
                            </td>
                            <td className="py-1 pr-2 text-right font-semibold">
                              {fmtMoney(b.total, currency)}
                            </td>
                            <td className="py-1 text-right">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-6 px-1.5 text-[11px]"
                                onClick={() => setActiveInvoice(buildPurchaseInvoice(b))}
                              >
                                <Eye className="mr-1 size-3" /> Bill
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* ── Create Supplier Modal ───────────────────────────────────────── */}
      {supplierModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Create supplier"
          onClick={() => setSupplierModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold">Create Supplier</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Creates a supplier party and liability ledger so you can select it in purchase bills
                  and track payables.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-7 w-7"
                onClick={() => setSupplierModalOpen(false)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={handleCreateSupplier} className="mt-4 space-y-3">
              <div className="space-y-1">
                <Label htmlFor="new-supplier-name" className="text-xs">
                  Supplier Name *
                </Label>
                <Input
                  id="new-supplier-name"
                  placeholder="e.g., MedSupply Nepal"
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  className="h-8 text-xs"
                  required
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="new-supplier-opening" className="text-xs">
                  Opening Payable Balance ({currency})
                </Label>
                <Input
                  id="new-supplier-opening"
                  type="number"
                  min="0"
                  step="0.01"
                  value={newSupplierOpeningDue}
                  onChange={(e) => setNewSupplierOpeningDue(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              {supplierFormError && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                  {supplierFormError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setSupplierModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={isCreatingSupplier}
                >
                  {isCreatingSupplier ? "Creating…" : "Save Supplier"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Printable Invoice Preview Modal ─────────────────────────────────── */}
      {activeInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div
            id="printable-invoice-sheet"
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-xl"
          >
            <div className="no-print mb-4 flex items-center justify-between border-b pb-3">
              <span className="text-xs font-medium text-muted-foreground">
                Printable Invoice Preview
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => window.print()}>
                  <Printer className="mr-1.5 size-4" /> Print Invoice
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                  onClick={() => setActiveInvoice(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>
            </div>

            <div className="flex items-start justify-between border-b border-border/80 pb-4">
              <div>
                <h2 className="font-display text-xl font-bold">{clinicName}</h2>
                <p className="text-xs uppercase tracking-wider text-muted-foreground">
                  {activeInvoice.kind === "sale"
                    ? "Customer Sales Invoice"
                    : "Supplier Purchase Bill"}
                </p>
              </div>
              <div className="text-right text-xs">
                <p className="font-mono text-sm font-bold">{activeInvoice.invoiceNo}</p>
                <p className="font-mono text-[11px] font-semibold text-primary">
                  Voucher: {activeInvoice.voucherNo}
                </p>
                <p className="text-muted-foreground">
                  Date: {formatNepaliDate(activeInvoice.dateISO)}
                </p>
                <p className="uppercase text-muted-foreground">
                  Mode: {activeInvoice.paymentMethod}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 py-4 text-xs">
              <div>
                <p className="text-[11px] uppercase text-muted-foreground">
                  Billed {activeInvoice.partyLabel}
                </p>
                <p className="mt-0.5 text-sm font-semibold">{activeInvoice.partyName}</p>
                {activeInvoice.partyPhone && (
                  <p className="text-muted-foreground">Phone: {activeInvoice.partyPhone}</p>
                )}
              </div>
              {activeInvoice.referenceNo && (
                <div className="text-right">
                  <p className="text-[11px] uppercase text-muted-foreground">
                    Supplier Ref / Bill No.
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold">
                    {activeInvoice.referenceNo}
                  </p>
                </div>
              )}
            </div>

            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-y border-border text-muted-foreground">
                  <th className="py-2 pr-2">Item</th>
                  <th className="py-2 px-2 text-right">Qty</th>
                  <th className="py-2 px-2 text-right">Rate</th>
                  <th className="py-2 pl-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {activeInvoice.lines.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-muted-foreground">
                      Itemized rows not stored on legacy bill record.
                    </td>
                  </tr>
                ) : (
                  activeInvoice.lines.map((l, i) => (
                    <tr key={i} className="border-b border-border/50">
                      <td className="py-2 pr-2 font-medium">{l.name}</td>
                      <td className="py-2 px-2 text-right">
                        {l.quantity} {l.unit}
                      </td>
                      <td className="py-2 px-2 text-right">
                        {fmtMoney(l.unitPrice, currency)}
                      </td>
                      <td className="py-2 pl-2 text-right font-semibold">
                        {fmtMoney(l.amount, currency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>

            <div className="mt-4 flex justify-end">
              <div className="w-64 space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{fmtMoney(activeInvoice.subtotal, currency)}</span>
                </div>
                {activeInvoice.discount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Discount</span>
                    <span>-{fmtMoney(activeInvoice.discount, currency)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1.5 text-sm font-bold">
                  <span>Net Total</span>
                  <span>{fmtMoney(activeInvoice.total, currency)}</span>
                </div>
                {typeof activeInvoice.paidAmount === "number" && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Paid</span>
                    <span>{fmtMoney(activeInvoice.paidAmount, currency)}</span>
                  </div>
                )}
                {typeof activeInvoice.dueAmount === "number" && activeInvoice.dueAmount > 0 && (
                  <div className="flex justify-between font-semibold text-destructive">
                    <span>Balance Due</span>
                    <span>{fmtMoney(activeInvoice.dueAmount, currency)}</span>
                  </div>
                )}
              </div>
            </div>

            {activeInvoice.notes && (
              <p className="mt-4 border-t border-border/60 pt-3 text-xs text-muted-foreground">
                Notes: {activeInvoice.notes}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}