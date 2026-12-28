// File: client/src/pages/SalesPurchase.tsx
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useLocation } from "wouter";
import {
  ArrowLeft,
  ArrowUpRight,
  Boxes,
  Building2,
  CalendarDays,
  CheckSquare,
  ClipboardList,
  Eye,
  FilePlus2,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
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
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { todayISO, formatNepaliDate, bsToAd } from "@shared/clinic";
import { NepaliCalendarDateInput } from "@/components/clinic/NepaliCalendarDateInput";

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
type PrintTarget = "invoice" | "report" | null;

type EditableStockItem = {
  id: string;
  sku: string;
  name: string;
  unit: string;
  openingStock: number;
  stockQty: number;
  lowStockThreshold: number;
  purchasePrice: number;
  salePrice: number;
};

type PrintableInvoice = {
  kind: "sale" | "purchase" | "provision";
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

type SaleBillLike = {
  id?: string;
  salesNo?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  soldAt?: string | null;
  paymentMethod?: string | null;
  subtotal?: number;
  discount?: number;
  total?: number;
  paidAmount?: number;
  dueAmount?: number;
  notes?: string | null;
  items?: unknown;
};

function resolveSaleBillFromResponse(rawRes: unknown): SaleBillLike | null {
  if (!rawRes || typeof rawRes !== "object") return null;
  const record = rawRes as Record<string, unknown>;
  const candidates: unknown[] = [
    record.salesBill,
    record.sale,
    record.bill,
    record.data,
    rawRes,
  ];

  for (const cand of candidates) {
    if (!cand || typeof cand !== "object") continue;
    const obj = cand as Record<string, unknown>;
    if ("salesNo" in obj || "customerName" in obj || "id" in obj) {
      return obj as SaleBillLike;
    }
  }
  return null;
}

const FAST_QUERY_OPTIONS = {
  staleTime: 20_000,
  refetchOnMount: true as const,
  refetchOnWindowFocus: false,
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
  prefix: "SV" | "PV" | "PRV",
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

function formatSalesReturnSerial(rawNo: string, index: number): string {
  const sequence = Number(rawNo.match(/(\d+)$/)?.[1]) || index + 1;
  return `SR-${String(sequence).padStart(3, "0")}`;
}

function formatPurchaseReturnSerial(rawNo: string, index: number): string {
  const sequence = Number(rawNo.match(/(\d+)$/)?.[1]) || index + 1;
  return `PR-${String(sequence).padStart(3, "0")}`;
}

function toChronologicalSortKey(dateKey: string): string {
  const raw = String(dateKey ?? "").trim();
  const parsedMs = Date.parse(raw);
  if (!Number.isNaN(parsedMs)) {
    return `${String(parsedMs).padStart(16, "0")}_${raw}`;
  }
  return `9999999999999999_${raw}`;
}

function buildChronologicalVoucherMap<T extends { id: string; dateKey: string }>(
  records: T[],
  prefix: "SV" | "PV" | "PRV",
): Map<string, string> {
  const ordered = [...records].sort((a, b) => {
    const kA = toChronologicalSortKey(a.dateKey);
    const kB = toChronologicalSortKey(b.dateKey);
    const dCmp = kA.localeCompare(kB);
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

function isProvisionTransferredToBill(prov: Record<string, unknown>): boolean {
  const status = String(prov.status ?? "").trim().toLowerCase();
  if (status && status !== "open" && status !== "pending" && status !== "provision") {
    return true;
  }
  const transferredMarkers = [
    prov.salesBillId,
    prov.saleId,
    prov.issuedBillId,
    prov.convertedBillId,
    prov.consolidatedBillId,
    prov.billedAt,
    prov.issuedAt,
  ];
  return transferredMarkers.some((val) => Boolean(val));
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

function parseBsDateString(
  isoOrBs: string,
  depth = 0,
): { year: number; month: number; day: number } {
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

  const fallbackIso = todayISO();
  if (depth < 1 && isoOrBs !== fallbackIso) {
    return parseBsDateString(fallbackIso, depth + 1);
  }

  return { year: 2083, month: 8, day: 28 };
}

function BsDateInput({
  valueIso,
  onChangeIso,
  disabled = false,
  minIso,
  maxIso,
  allowEmpty = false,
  ariaLabel = "BS date",
}: {
  valueIso: string;
  onChangeIso: (nextIso: string) => void;
  disabled?: boolean;
  minIso?: string;
  maxIso?: string;
  allowEmpty?: boolean;
  ariaLabel?: string;
}) {
  const initial = useMemo(() => parseBsDateString(valueIso), [valueIso]);
  const [bsMonth, setBsMonth] = useState<number>(initial.month);
  const [bsDayText, setBsDayText] = useState<string>(() =>
    allowEmpty && !valueIso ? "" : String(initial.day),
  );
  const [bsYearText, setBsYearText] = useState<string>(() =>
    allowEmpty && !valueIso ? "" : String(initial.year),
  );

  useEffect(() => {
    if (allowEmpty && !valueIso) {
      setBsDayText("");
      setBsYearText("");
      return;
    }
    const parsed = parseBsDateString(valueIso);
    setBsMonth(parsed.month);
    setBsDayText(String(parsed.day));
    setBsYearText(String(parsed.year));
  }, [valueIso, allowEmpty]);

  function commitBsDate(nextMonth: number, nextDayStr: string, nextYearStr: string) {
    if (allowEmpty && (!nextDayStr.trim() || !nextYearStr.trim())) return;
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
      let nextIso = bsToAd(yearNum, nextMonth, dayNum);
      if (nextIso) {
        if (minIso && nextIso < minIso) nextIso = minIso;
        if (maxIso && nextIso > maxIso) nextIso = maxIso;
      }
      if (nextIso && nextIso !== valueIso) {
        onChangeIso(nextIso);
      }
    }
  }

  return (
    <div className="flex items-center gap-1">
      <select
        aria-label={`${ariaLabel} month`}
        disabled={disabled}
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
        aria-label={`${ariaLabel} day`}
        disabled={disabled}
        type="number"
        min={1}
        max={32}
        placeholder={allowEmpty ? "DD" : undefined}
        value={bsDayText}
        onChange={(e) => setBsDayText(e.target.value)}
        onBlur={() => commitBsDate(bsMonth, bsDayText, bsYearText)}
        className="h-7 w-11 px-1 text-center text-xs"
      />

      <Input
        aria-label={`${ariaLabel} year`}
        disabled={disabled}
        type="number"
        min={2070}
        max={2100}
        placeholder={allowEmpty ? "YYYY" : undefined}
        value={bsYearText}
        onChange={(e) => setBsYearText(e.target.value)}
        onBlur={() => commitBsDate(bsMonth, bsDayText, bsYearText)}
        className="h-7 w-14 px-1 text-center text-xs"
      />
    </div>
  );
}

export default function SalesPurchase({
  mode = "sales_purchase",
  hideProvisionBills = false,
  hideRecentSalesBills = false,
}: {
  mode?: PageMode;
  hideProvisionBills?: boolean;
  hideRecentSalesBills?: boolean;
}) {
  const [location, navigate] = useLocation();
  const currentPath = location.split("?")[0] || "/";
  const [editingPurchaseId, setEditingPurchaseId] = useState<string | null>(null);
  const isPurchaseBillsPage = currentPath === "/purchase/bills";
  const showPurchaseBills = isPurchaseBillsPage && !editingPurchaseId;
  const isStockMode = mode === "stock" || currentPath === "/stock";
  const isSalesReturnPage = currentPath === "/sales-return";
  const isPurchaseReturnPage = currentPath === "/purchase-return";
  const isReturnEntryPage = isSalesReturnPage || isPurchaseReturnPage;
  const requestedPurchaseReturnId = isPurchaseReturnPage
    ? new URLSearchParams(location.split("?")[1] ?? "").get("purchaseId")
    : null;
  const showSalesSection =
    !isStockMode && currentPath !== "/purchase" && !isPurchaseReturnPage && !isPurchaseBillsPage;
  const showPurchaseSection =
    !isStockMode &&
    currentPath !== "/sales" &&
    !isSalesReturnPage &&
    !isPurchaseReturnPage &&
    (!isPurchaseBillsPage || Boolean(editingPurchaseId));

  const utils = trpc.useUtils();
  const { user } = useAuth();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 5 * 60_000 });
  const activeRole: string | undefined = (user ?? meQuery.data)?.role;
  const isStaffUser = activeRole === "staff";
  const canManageItems = activeRole === "owner" || activeRole === "admin";
  const canDeleteSalesBill = activeRole === "owner";
  const canDeleteReturns = activeRole === "owner";

  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency || "NPR";
  const clinicName = settingsQuery.data?.clinicName || "Physio Clinic";

  const patientsQuery = trpc.patients.list.useQuery(undefined, {
    enabled: showSalesSection,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });
  const billsQuery = trpc.bills.list.useQuery(undefined, {
    enabled: showSalesSection,
    ...FAST_QUERY_OPTIONS,
  });
  const itemsQuery = trpc.salesPurchase.listItems.useQuery(undefined, FAST_QUERY_OPTIONS);
  const purchasesQuery = trpc.salesPurchase.listPurchases.useQuery(undefined, {
    enabled: showPurchaseSection || showPurchaseBills || isStockMode || isPurchaseReturnPage,
    ...FAST_QUERY_OPTIONS,
  });
  const purchaseReturnsQuery = trpc.salesPurchase.listPurchaseReturns.useQuery(undefined, {
    enabled: showPurchaseSection || showPurchaseBills || isPurchaseReturnPage,
    ...FAST_QUERY_OPTIONS,
  });
  const salesQuery = trpc.salesPurchase.listSales.useQuery(undefined, {
    enabled: showSalesSection || isStockMode,
    ...FAST_QUERY_OPTIONS,
  });
  const salesReturnsQuery = trpc.salesPurchase.listSalesReturns.useQuery(undefined, {
    enabled: isSalesReturnPage,
    ...FAST_QUERY_OPTIONS,
  });
  const provisionsQuery = trpc.salesPurchase.listProvisions.useQuery(undefined, {
    enabled: showSalesSection,
    ...FAST_QUERY_OPTIONS,
  });
  const ledgersQuery = trpc.accounting.ledgers.useQuery(undefined, {
    enabled: !isStockMode,
    ...FAST_QUERY_OPTIONS,
  });

  const [notice, setNotice] = useState<BannerNotice>(null);
  const [activeInvoice, setActiveInvoice] = useState<PrintableInvoice | null>(null);
  const [printTarget, setPrintTarget] = useState<PrintTarget>(null);
  const [salesBillSearch, setSalesBillSearch] = useState("");
  const [salesBillsStartDate, setSalesBillsStartDate] = useState("");
  const [salesBillsEndDate, setSalesBillsEndDate] = useState("");
  const [purchaseBillSearch, setPurchaseBillSearch] = useState("");
  const [purchaseBillsStartDate, setPurchaseBillsStartDate] = useState("");
  const [purchaseBillsEndDate, setPurchaseBillsEndDate] = useState("");
  const [stockSearch, setStockSearch] = useState("");
  const [stockFilter, setStockFilter] = useState<StockFilter>("all");
  const [isBackfillingCustomers, setIsBackfillingCustomers] = useState(false);
  const [isBackfillingSuppliers, setIsBackfillingSuppliers] = useState(false);
  const [issuingProvisionId, setIssuingProvisionId] = useState<string | null>(null);
  const [editingProvisionId, setEditingProvisionId] = useState<string | null>(null);
  const [deletingProvisionId, setDeletingProvisionId] = useState<string | null>(null);
  const [deletingPurchaseId, setDeletingPurchaseId] = useState<string | null>(null);
  const [deletingSalesId, setDeletingSalesId] = useState<string | null>(null);
  const [deletingSalesReturnId, setDeletingSalesReturnId] = useState<string | null>(null);
  const [deletingPurchaseReturnId, setDeletingPurchaseReturnId] = useState<string | null>(null);
  const [returningSalesId, setReturningSalesId] = useState<string | null>(null);
  const [salesReturnSearch, setSalesReturnSearch] = useState("");
  const [salesReturnDropdownOpen, setSalesReturnDropdownOpen] = useState(false);
  const [returnQuantities, setReturnQuantities] = useState<Record<string, string>>({});
  const [returnDate, setReturnDate] = useState(() => todayISO());
  const [returnRemarks, setReturnRemarks] = useState("");
  const [returnFormError, setReturnFormError] = useState<string | null>(null);
  const [returningPurchaseId, setReturningPurchaseId] = useState<string | null>(
    () => requestedPurchaseReturnId,
  );
  const [purchaseReturnSearch, setPurchaseReturnSearch] = useState("");
  const [purchaseReturnDropdownOpen, setPurchaseReturnDropdownOpen] = useState(false);
  const [purchaseReturnQuantities, setPurchaseReturnQuantities] = useState<Record<string, string>>({});
  const [purchaseReturnDate, setPurchaseReturnDate] = useState(() => todayISO());
  const [purchaseReturnFormError, setPurchaseReturnFormError] = useState<string | null>(null);
  const [deletingStockId, setDeletingStockId] = useState<string | null>(null);

  // ── Edit Stock Item modal state ──────────────────────────────────────────
  const [editingStockItem, setEditingStockItem] = useState<EditableStockItem | null>(null);
  const [editItemName, setEditItemName] = useState("");
  const [editItemUnit, setEditItemUnit] = useState("pcs");
  const [editOpeningStock, setEditOpeningStock] = useState("0");
  const [editLiveStock, setEditLiveStock] = useState("0");
  const [editLowThreshold, setEditLowThreshold] = useState("5");
  const [editPurchasePrice, setEditPurchasePrice] = useState("0");
  const [editSalePrice, setEditSalePrice] = useState("0");
  const [editItemError, setEditItemError] = useState<string | null>(null);
  const [isSavingStockEdit, setIsSavingStockEdit] = useState(false);

  // ── Consolidate Provision Bills state ─────────────────────────────────────
  const [selectedProvisionIds, setSelectedProvisionIds] = useState<string[]>([]);
  const [provisionPatientFilter, setProvisionPatientFilter] = useState<string>("all");
  const [consolidateModalOpen, setConsolidateModalOpen] = useState(false);
  const [consolidateDate, setConsolidateDate] = useState<string>(() => todayISO());
  const [consolidateMethod, setConsolidateMethod] = useState<"cash" | "bank" | "credit">("cash");
  const [consolidateDiscount, setConsolidateDiscount] = useState("0");
  const [consolidatePaidInput, setConsolidatePaidInput] = useState("");
  const [consolidateNotes, setConsolidateNotes] = useState("");
  const [consolidateFormError, setConsolidateFormError] = useState<string | null>(null);
  const [isConsolidatingBill, setIsConsolidatingBill] = useState(false);

  const customerBlurTimeoutRef = useRef<number | null>(null);
  const supplierBlurTimeoutRef = useRef<number | null>(null);
  const salesReturnBlurTimeoutRef = useRef<number | null>(null);
  const purchaseReturnBlurTimeoutRef = useRef<number | null>(null);

  // ── Create Supplier modal state ──────────────────────────────────────────
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState("");
  const [newSupplierOpeningDue, setNewSupplierOpeningDue] = useState("0");
  const [supplierFormError, setSupplierFormError] = useState<string | null>(null);
  const [isCreatingSupplier, setIsCreatingSupplier] = useState(false);
  const [createdSupplierNames, setCreatedSupplierNames] = useState<string[]>([]);

  const triggerPrint = useCallback((target: Exclude<PrintTarget, null>) => {
    setPrintTarget(target);
    window.requestAnimationFrame(() => {
      window.print();
    });
  }, []);

  useEffect(() => {
    function handleAfterPrint() {
      setPrintTarget(null);
    }
    window.addEventListener("afterprint", handleAfterPrint);
    return () => window.removeEventListener("afterprint", handleAfterPrint);
  }, []);

  const closeOverlays = useCallback(() => {
    setSalesReturnDropdownOpen(false);
    setPurchaseReturnDropdownOpen(false);
    setSupplierModalOpen(false);
    setConsolidateModalOpen(false);
    setConsolidateFormError(null);
    setEditingStockItem(null);
    setEditItemError(null);
    setActiveInvoice(null);
    setPrintTarget(null);
  }, []);

  useEffect(() => {
    if (
      !supplierModalOpen &&
      !consolidateModalOpen &&
      !salesReturnDropdownOpen &&
      !purchaseReturnDropdownOpen &&
      !editingStockItem &&
      !activeInvoice
    )
      return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        closeOverlays();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    supplierModalOpen,
    consolidateModalOpen,
    salesReturnDropdownOpen,
    purchaseReturnDropdownOpen,
    editingStockItem,
    activeInvoice,
    closeOverlays,
  ]);

  useEffect(() => {
    return () => {
      if (customerBlurTimeoutRef.current) window.clearTimeout(customerBlurTimeoutRef.current);
      if (supplierBlurTimeoutRef.current) window.clearTimeout(supplierBlurTimeoutRef.current);
      if (salesReturnBlurTimeoutRef.current) {
        window.clearTimeout(salesReturnBlurTimeoutRef.current);
      }
      if (purchaseReturnBlurTimeoutRef.current) {
        window.clearTimeout(purchaseReturnBlurTimeoutRef.current);
      }
    };
  }, []);

  const patients = patientsQuery.data ?? [];
  const patientById = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  const items = itemsQuery.data ?? [];
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const allLedgers = ledgersQuery.data ?? [];
  const assetLedgers = useMemo(
    () => allLedgers.filter((l) => l.type === "asset" && !l.isBlocked),
    [allLedgers],
  );
  const liabilityLedgers = useMemo(
    () => allLedgers.filter((l) => l.type === "liability" && !l.isBlocked),
    [allLedgers],
  );

  // ── Role-aware provision bills (hide transferred/issued bills for staff) ──
  const roleVisibleProvisions = useMemo(() => {
    const rawList = provisionsQuery.data ?? [];
    if (!isStaffUser) return rawList;
    return rawList.filter((p) => !isProvisionTransferredToBill(p as Record<string, unknown>));
  }, [provisionsQuery.data, isStaffUser]);

  // ── Per-voucher-type sequence maps ───────────────────────────────────────
  const salesVoucherNoById = useMemo(() => {
    const rows = (salesQuery.data ?? []).map((s) => ({
      id: s.id,
      dateKey: String(s.soldAt ?? ""),
    }));
    return buildChronologicalVoucherMap(rows, "SV");
  }, [salesQuery.data]);

  const returningSale = (salesQuery.data ?? []).find((s) => s.id === returningSalesId) ?? null;
  const salesReturnRows = salesReturnsQuery.data ?? [];
  const salesWithReturnableItems = (salesQuery.data ?? []).filter((bill) =>
    bill.items.some(
      (item) => Boolean(item.itemId) && item.quantity > item.returnedQuantity,
    ),
  );
  const searchTerm = salesReturnSearch.trim().toLowerCase();
  const matchingSalesReturnBills = salesWithReturnableItems.filter((bill) =>
    `${bill.salesNo} ${bill.customerName} ${bill.customerPhone ?? ""} ${bill.paymentMethod} ${bill.soldAt}`
      .toLowerCase()
      .includes(searchTerm),
  );
  const returnGross = returningSale
    ? returningSale.items.reduce(
        (sum, line) =>
          sum + line.unitPrice * Math.max(0, Number(returnQuantities[line.id]) || 0),
        0,
      )
    : 0;
  const returnAmount =
    returningSale && returningSale.subtotal > 0
      ? Math.min(
          Math.max(0, returningSale.total - returningSale.returnedAmount),
          Math.round((returnGross * returningSale.total / returningSale.subtotal) * 100) / 100,
        )
      : 0;
  const returningPurchase =
    (purchasesQuery.data ?? []).find((purchase) => purchase.id === returningPurchaseId) ?? null;
  const purchaseReturnRows = purchaseReturnsQuery.data ?? [];
  const purchasesWithReturnableItems = (purchasesQuery.data ?? []).filter((bill) =>
    bill.items.some(
      (item) => Boolean(item.itemId) && item.quantity > item.returnedQuantity,
    ),
  );
  const purchaseReturnSearchTerm = purchaseReturnSearch.trim().toLowerCase();
  const matchingPurchaseReturnBills = purchasesWithReturnableItems.filter((bill) =>
    `${bill.purchaseNo} ${bill.supplierName} ${bill.supplierPhone ?? ""} ${bill.paymentMethod} ${bill.purchasedAt}`
      .toLowerCase()
      .includes(purchaseReturnSearchTerm),
  );
  const purchaseReturnGross = returningPurchase
    ? returningPurchase.items.reduce(
        (sum, line) =>
          sum + line.unitCost * Math.max(0, Number(purchaseReturnQuantities[line.id]) || 0),
        0,
      )
    : 0;
  const purchaseReturnAmount =
    returningPurchase && returningPurchase.subtotal > 0
      ? Math.min(
          Math.max(0, returningPurchase.total - returningPurchase.returnedAmount),
          Math.round((purchaseReturnGross * returningPurchase.total / returningPurchase.subtotal) * 100) / 100,
        )
      : 0;

  const purchaseVoucherNoById = useMemo(() => {
    const rows = (purchasesQuery.data ?? []).map((p) => ({
      id: p.id,
      dateKey: String(p.purchasedAt ?? ""),
    }));
    return buildChronologicalVoucherMap(rows, "PV");
  }, [purchasesQuery.data]);

  const filteredSalesBills = useMemo(() => {
    const query = salesBillSearch.trim().toLowerCase();
    return (salesQuery.data ?? []).filter((bill) => {
      const soldDate = String(bill.soldAt ?? "").slice(0, 10);
      return (
        (!query ||
          `${bill.salesNo} ${bill.customerName} ${bill.customerPhone ?? ""} ${bill.paymentMethod ?? ""}`
            .toLowerCase()
            .includes(query)) &&
        (!salesBillsStartDate || soldDate >= salesBillsStartDate) &&
        (!salesBillsEndDate || soldDate <= salesBillsEndDate)
      );
    });
  }, [salesQuery.data, salesBillSearch, salesBillsStartDate, salesBillsEndDate]);

  const filteredPurchaseBills = useMemo(() => {
    const query = purchaseBillSearch.trim().toLowerCase();
    return (purchasesQuery.data ?? []).filter((bill) => {
      const purchasedDate = String(bill.purchasedAt ?? "").slice(0, 10);
      return (
        (!query ||
          `${bill.purchaseNo} ${bill.supplierInvoiceNo ?? ""} ${bill.supplierName} ${bill.supplierPhone ?? ""}`
            .toLowerCase()
            .includes(query)) &&
        (!purchaseBillsStartDate || purchasedDate >= purchaseBillsStartDate) &&
        (!purchaseBillsEndDate || purchasedDate <= purchaseBillsEndDate)
      );
    });
  }, [purchasesQuery.data, purchaseBillSearch, purchaseBillsStartDate, purchaseBillsEndDate]);

  const filteredSalesBillTotal = useMemo(
    () => filteredSalesBills.reduce((sum, bill) => sum + Number(bill.total || 0), 0),
    [filteredSalesBills],
  );
  const filteredPurchaseBillTotal = useMemo(
    () => filteredPurchaseBills.reduce((sum, bill) => sum + Number(bill.total || 0), 0),
    [filteredPurchaseBills],
  );

  const provisionVoucherNoById = useMemo(() => {
    const rows = (provisionsQuery.data ?? []).map((p) => ({
      id: p.id,
      dateKey: String(p.provisionedAt ?? ""),
    }));
    return buildChronologicalVoucherMap(rows, "PRV");
  }, [provisionsQuery.data]);

  // ── Sale / Provision bill state ────────────────────────────────────────────
  const [selectedPatientId, setSelectedPatientId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerDropdownOpen, setCustomerDropdownOpen] = useState(false);
  const [soldAt, setSoldAt] = useState<string>(() => todayISO());
  const [salePaymentMethod, setSalePaymentMethod] = useState<"cash" | "bank" | "credit">("cash");
  const [saleDiscount, setSaleDiscount] = useState("0");
  const [salePaidInput, setSalePaidInput] = useState<string>("");
  const [saleNotes, setSaleNotes] = useState("");
  const [saleLines, setSaleLines] = useState<DraftLine[]>([
    { itemId: "", quantity: 1, unitPrice: "" },
  ]);

  useEffect(() => {
    const current = todayISO();
    setSoldAt((prev) => (prev !== current ? current : prev));
    setEditingProvisionId(null);
    setEditingPurchaseId(null);
    setNotice(null);
  }, [currentPath]);

  const matchedCustomerAssetLedger = useMemo(() => {
    const target = normalizePartyKey(customerName);
    if (!target) return null;
    return assetLedgers.find((l) => matchesCustomerAssetLedger(l.name, target)) ?? null;
  }, [assetLedgers, customerName]);

  const unsyncedPastCustomers = useMemo(() => {
    if (!showSalesSection) return [];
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
  }, [showSalesSection, salesQuery.data, assetLedgers]);

  // ── Purchase bill state ───────────────────────────────────────────────────
  const [supplierName, setSupplierName] = useState("");
  const [supplierDropdownOpen, setSupplierDropdownOpen] = useState(false);
  const [supplierInvoiceNo, setSupplierInvoiceNo] = useState("");
  const [purchasedAt, setPurchasedAt] = useState<string>(() => todayISO());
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
    if (!showPurchaseSection) return [];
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
  }, [showPurchaseSection, purchasesQuery.data, liabilityLedgers]);

  const payableSummary = useMemo(() => {
    if (!showPurchaseSection) {
      return { totalPayable: 0, partyCount: 0 };
    }
    const rows = (purchasesQuery.data ?? []) as Record<string, unknown>[];
    let creditPurchaseDue = 0;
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
    const creditReturns = (purchaseReturnsQuery.data ?? [])
      .filter((returned) => returned.refundMethod === "credit")
      .reduce((sum, returned) => sum + Math.max(0, Number(returned.total) || 0), 0);
    creditPurchaseDue = Math.max(0, creditPurchaseDue - creditReturns);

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

    return {
      totalPayable,
      partyCount: unionParties.size,
    };
  }, [showPurchaseSection, purchasesQuery.data, purchaseReturnsQuery.data, liabilityLedgers]);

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
      .reduce((sum, b) => {
        const row = b as Record<string, unknown>;
        const dueVal =
          row.balanceDue !== undefined && row.balanceDue !== null
            ? Number(row.balanceDue)
            : row.due !== undefined && row.due !== null
              ? Number(row.due)
              : Math.max(0, Number(row.total ?? 0) - Number(row.paid ?? 0));
        return sum + Math.max(0, Number.isFinite(dueVal) ? dueVal : 0);
      }, 0);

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

  const invalidateSalesAndLedger = async () => {
    await Promise.all([
      utils.salesPurchase.listItems.invalidate(),
      utils.salesPurchase.listSales.invalidate(),
      utils.salesPurchase.listSalesReturns.invalidate(),
      utils.salesPurchase.listProvisions.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.overview.invalidate(),
    ]);
  };

  const invalidatePurchasesAndLedger = async () => {
    await Promise.all([
      utils.salesPurchase.listItems.invalidate(),
      utils.salesPurchase.listPurchases.invalidate(),
      utils.salesPurchase.listPurchaseReturns.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.overview.invalidate(),
    ]);
  };

  // ── Provision Bills Grouping & Bill Consolidation Helpers ──────────────
  const openProvisionBills = useMemo(
    () =>
      roleVisibleProvisions.filter(
        (p) => !isProvisionTransferredToBill(p as Record<string, unknown>),
      ),
    [roleVisibleProvisions],
  );

  const openProvisionParties = useMemo(() => {
    const map = new Map<string, { key: string; label: string; count: number; total: number }>();
    for (const prov of openProvisionBills) {
      const key =
        (prov as { patientId?: string | null }).patientId ||
        normalizePartyKey(prov.customerName || "unknown");
      const label = `${prov.customerCode ? `${prov.customerCode} · ` : ""}${prov.customerName}`;
      const prev = map.get(key);
      if (prev) {
        prev.count += 1;
        prev.total += Number(prov.total || 0);
      } else {
        map.set(key, {
          key,
          label,
          count: 1,
          total: Number(prov.total || 0),
        });
      }
    }
    return Array.from(map.values());
  }, [openProvisionBills]);

  const visibleProvisionBills = useMemo(() => {
    const list = roleVisibleProvisions;
    if (provisionPatientFilter === "all") return list;
    return list.filter((prov) => {
      const key =
        (prov as { patientId?: string | null }).patientId ||
        normalizePartyKey(prov.customerName || "unknown");
      return key === provisionPatientFilter;
    });
  }, [roleVisibleProvisions, provisionPatientFilter]);

  useEffect(() => {
    const openIds = new Set(openProvisionBills.map((p) => p.id));
    setSelectedProvisionIds((prev) => prev.filter((id) => openIds.has(id)));
  }, [openProvisionBills]);

  useEffect(() => {
    if (provisionPatientFilter === "all") return;
    const stillExists = openProvisionParties.some((pt) => pt.key === provisionPatientFilter);
    if (!stillExists) {
      setProvisionPatientFilter("all");
    }
  }, [openProvisionParties, provisionPatientFilter]);

  const selectedProvisionIdSet = useMemo(
    () => new Set(selectedProvisionIds),
    [selectedProvisionIds],
  );

  const selectedProvisionsForConsolidate = useMemo(() => {
    return openProvisionBills.filter((p) => selectedProvisionIdSet.has(p.id));
  }, [openProvisionBills, selectedProvisionIdSet]);

  const consolidatePreview = useMemo(() => {
    const mergedLines: {
      name: string;
      unit: string;
      quantity: number;
      unitPrice: number;
      amount: number;
      sourceLabel: string;
    }[] = [];

    let grossSubtotal = 0;

    for (const prov of selectedProvisionsForConsolidate) {
      const prvNo =
        provisionVoucherNoById.get(prov.id) ?? formatTypedVoucherNo(prov.provisionNo, "PRV");
      const dateLabel = formatNepaliDate(prov.provisionedAt, { withBsSuffix: false });
      const rawLines = Array.isArray(prov.items) ? prov.items : [];

      for (const row of rawLines as Record<string, unknown>[]) {
        const id = String(row.itemId ?? row.id ?? "");
        const catalog = id ? itemById.get(id) : undefined;
        const quantity = Math.max(0, Number(row.quantity ?? 0) || 0);
        const unitPrice = Math.max(0, Number(row.unitPrice ?? row.rate ?? 0) || 0);
        const amount =
          Number(row.lineTotal ?? row.amount ?? row.total ?? quantity * unitPrice) ||
          quantity * unitPrice;

        mergedLines.push({
          name: String(row.itemName ?? row.name ?? catalog?.name ?? "Item"),
          unit: String(row.unit ?? catalog?.unit ?? "pcs"),
          quantity,
          unitPrice,
          amount,
          sourceLabel: `${prvNo} (${dateLabel})`,
        });
      }

      const provTotal =
        Number(prov.total) ||
        rawLines.reduce((acc, r) => {
          const rec = r as Record<string, unknown>;
          const q = Number(rec.quantity ?? 0) || 0;
          const u = Number(rec.unitPrice ?? rec.rate ?? 0) || 0;
          return acc + (Number(rec.lineTotal ?? rec.amount ?? rec.total ?? q * u) || q * u);
        }, 0);
      grossSubtotal += Math.max(0, provTotal);
    }

    const discount = Math.max(0, Number(consolidateDiscount) || 0);
    const netTotal = Math.max(0, grossSubtotal - discount);
    const paidAmount =
      consolidatePaidInput.trim() !== ""
        ? Math.min(netTotal, Math.max(0, Number(consolidatePaidInput) || 0))
        : consolidateMethod === "credit"
          ? 0
          : netTotal;
    const dueAmount = Math.max(0, netTotal - paidAmount);

    const uniqueParties = Array.from(
      new Set(
        selectedProvisionsForConsolidate.map((p) =>
          normalizePartyKey(p.customerName || ""),
        ),
      ),
    ).filter(Boolean);

    const firstProv = selectedProvisionsForConsolidate[0];

    return {
      mergedLines,
      grossSubtotal,
      discount,
      netTotal,
      paidAmount,
      dueAmount,
      hasMixedParties: uniqueParties.length > 1,
      partyName: firstProv?.customerName ?? "",
      partyPhone: firstProv?.customerPhone ?? null,
      partyCode: firstProv?.customerCode ?? null,
    };
  }, [
    selectedProvisionsForConsolidate,
    provisionVoucherNoById,
    itemById,
    consolidateDiscount,
    consolidatePaidInput,
    consolidateMethod,
  ]);

  function toggleProvisionSelection(provisionId: string) {
    setSelectedProvisionIds((prev) =>
      prev.includes(provisionId) ? prev.filter((id) => id !== provisionId) : [...prev, provisionId],
    );
  }

  function handleSelectAllOpenForFilter() {
    const matchingOpenIds = visibleProvisionBills
      .filter((p) => !isProvisionTransferredToBill(p as Record<string, unknown>))
      .map((p) => p.id);
    const allAlreadySelected =
      matchingOpenIds.length > 0 &&
      matchingOpenIds.every((id) => selectedProvisionIdSet.has(id));

    if (allAlreadySelected) {
      const matchingSet = new Set(matchingOpenIds);
      setSelectedProvisionIds((prev) => prev.filter((id) => !matchingSet.has(id)));
    } else {
      setSelectedProvisionIds((prev) => Array.from(new Set([...prev, ...matchingOpenIds])));
    }
  }

  function openConsolidateModal() {
    setConsolidateFormError(null);
    let targetIds = selectedProvisionIds;
    if (targetIds.length === 0 && provisionPatientFilter !== "all") {
      targetIds = visibleProvisionBills
        .filter((p) => !isProvisionTransferredToBill(p as Record<string, unknown>))
        .map((p) => p.id);
      setSelectedProvisionIds(targetIds);
    }

    if (targetIds.length === 0) {
      setNotice({
        type: "error",
        message: "Select at least one Open provision bill before consolidating into a final bill.",
      });
      return;
    }

    const chosen = openProvisionBills.filter((p) => targetIds.includes(p.id));
    const defaultMethod = chosen[0]?.paymentMethod;
    setConsolidateDate(todayISO());
    setConsolidateMethod(
      defaultMethod === "bank" || defaultMethod === "credit" ? defaultMethod : "cash",
    );
    setConsolidateDiscount("0");
    setConsolidatePaidInput("");
    setConsolidateNotes("");
    setConsolidateModalOpen(true);
  }

  // ── Comprehensive Stock Report Computation ────────────────────────────────
  const stockReportRows = useMemo(() => {
    if (!isStockMode && !showPurchaseSection) return [];

    const purchasedQtyByItem = new Map<string, number>();
    const purchaseReturnQtyByItem = new Map<string, number>();
    const latestBuyRateByItem = new Map<string, number>();
    const soldQtyByItem = new Map<string, number>();
    const salesReturnQtyByItem = new Map<string, number>();
    const salesRevenueByItem = new Map<string, number>();

    const sortedPurchases = [...(purchasesQuery.data ?? [])].sort((a, b) => {
      const kA = toChronologicalSortKey(String(a.purchasedAt ?? ""));
      const kB = toChronologicalSortKey(String(b.purchasedAt ?? ""));
      return kA.localeCompare(kB) || String(a.id).localeCompare(String(b.id));
    });

    for (const bill of sortedPurchases) {
      const lines = Array.isArray(bill.items) ? bill.items : [];
      for (const row of lines as Record<string, unknown>[]) {
        const id = String(row.itemId ?? row.id ?? "");
        if (!id) continue;
        const qty = Math.max(0, Number(row.quantity ?? 0) || 0);
        const returnedQty = Math.min(
          qty,
          Math.max(0, Number(row.returnedQuantity ?? 0) || 0),
        );
        const rate = Math.max(0, Number(row.unitCost ?? row.unitPrice ?? row.rate ?? 0) || 0);
        purchasedQtyByItem.set(id, (purchasedQtyByItem.get(id) ?? 0) + qty);
        purchaseReturnQtyByItem.set(
          id,
          (purchaseReturnQtyByItem.get(id) ?? 0) + returnedQty,
        );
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
        const returnedQty = Math.min(
          qty,
          Math.max(0, Number(row.returnedQuantity ?? 0) || 0),
        );
        soldQtyByItem.set(id, (soldQtyByItem.get(id) ?? 0) + qty);
        salesReturnQtyByItem.set(
          id,
          (salesReturnQtyByItem.get(id) ?? 0) + returnedQty,
        );
        salesRevenueByItem.set(
          id,
          (salesRevenueByItem.get(id) ?? 0) +
            Math.max(0, amount * (1 - (qty > 0 ? returnedQty / qty : 0))),
        );
      }
    }

    return items.map((it) => {
      const currentStock = Math.max(0, Number(it.stockQty ?? 0) || 0);
      const stockIn = purchasedQtyByItem.get(it.id) ?? 0;
      const purchaseReturnOut = purchaseReturnQtyByItem.get(it.id) ?? 0;
      const salesReturnIn = salesReturnQtyByItem.get(it.id) ?? 0;
      const stockOut = soldQtyByItem.get(it.id) ?? 0;
      const rawItem = it as Record<string, unknown>;

      const explicitOpeningRaw = rawItem.openingStock ?? rawItem.openingQty;
      const hasExplicitOpening =
        explicitOpeningRaw !== undefined &&
        explicitOpeningRaw !== null &&
        explicitOpeningRaw !== "" &&
        Number.isFinite(Number(explicitOpeningRaw));

      const openingStock = hasExplicitOpening
        ? Math.max(0, Number(explicitOpeningRaw))
        : Math.max(0, currentStock - stockIn + purchaseReturnOut - salesReturnIn + stockOut);

      const catalogCostRaw =
        rawItem.purchasePrice ?? rawItem.buyRate ?? rawItem.openingUnitCost;
      const catalogCost =
        catalogCostRaw !== undefined &&
        catalogCostRaw !== null &&
        catalogCostRaw !== "" &&
        Number.isFinite(Number(catalogCostRaw))
          ? Math.max(0, Number(catalogCostRaw))
          : 0;

      const unitCost =
        catalogCost > 0 ? catalogCost : (latestBuyRateByItem.get(it.id) ?? 0);

      const salePrice = Math.max(0, Number(rawItem.salePrice ?? 0) || 0);
      const stockValue = currentStock * unitCost;
      const salesValue = salesRevenueByItem.get(it.id) ?? 0;

      const rawThreshold = rawItem.lowStockThreshold ?? rawItem.reorderLevel;
      const lowThreshold =
        typeof rawThreshold === "number" && Number.isFinite(rawThreshold) && rawThreshold >= 0
          ? rawThreshold
          : 5;

      const status: "out" | "low" | "ok" =
        currentStock <= 0 ? "out" : currentStock <= lowThreshold ? "low" : "ok";

      return {
        id: it.id,
        sku: String(it.sku ?? ""),
        name: it.name,
        unit: it.unit,
        openingStock,
        stockIn,
        purchaseReturnOut,
        salesReturnIn,
        stockOut,
        currentStock,
        lowThreshold,
        unitCost,
        salePrice,
        stockValue,
        salesValue,
        status,
      };
    });
  }, [isStockMode, showPurchaseSection, items, purchasesQuery.data, salesQuery.data]);

  const openingByItemId = useMemo(
    () => new Map(stockReportRows.map((r) => [r.id, r.openingStock])),
    [stockReportRows],
  );

  const reportRowById = useMemo(
    () => new Map(stockReportRows.map((r) => [r.id, r])),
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
    const totalIn = stockReportRows.reduce(
      (s, r) => s + r.stockIn + r.salesReturnIn,
      0,
    );
    const totalPurchaseReturnOut = stockReportRows.reduce(
      (s, r) => s + r.purchaseReturnOut,
      0,
    );
    const totalSalesReturnIn = stockReportRows.reduce(
      (s, r) => s + r.salesReturnIn,
      0,
    );
    const totalOut = stockReportRows.reduce(
      (s, r) => s + r.stockOut + r.purchaseReturnOut,
      0,
    );
    const lowStockCount = stockReportRows.filter((r) => r.status === "low").length;
    const outOfStockCount = stockReportRows.filter((r) => r.status === "out").length;
    return {
      totalValuation,
      totalOpening,
      totalIn,
      totalPurchaseReturnOut,
      totalSalesReturnIn,
      totalOut,
      lowStockCount,
      outOfStockCount,
    };
  }, [stockReportRows]);

  function openEditStockModal(itemId: string) {
    const catalog = itemById.get(itemId);
    if (!catalog) return;
    const reportRow = reportRowById.get(itemId);
    const rawCatalog = catalog as Record<string, unknown>;
    const currentOpening = reportRow?.openingStock ?? Number(rawCatalog.openingStock ?? 0) ?? 0;
    const currentQty = Number(catalog.stockQty ?? 0) || 0;
    const currentThreshold =
      reportRow?.lowThreshold ??
      Number(rawCatalog.lowStockThreshold ?? rawCatalog.reorderLevel ?? 5);
    const safeThreshold =
      Number.isFinite(currentThreshold) && currentThreshold >= 0 ? currentThreshold : 5;
    const currentBuyRate =
      reportRow?.unitCost ?? Number(rawCatalog.purchasePrice ?? rawCatalog.buyRate ?? 0) ?? 0;
    const currentSellRate =
      reportRow?.salePrice ?? Number(rawCatalog.salePrice ?? 0) ?? 0;

    setEditItemError(null);
    setEditingStockItem({
      id: catalog.id,
      sku: String(catalog.sku ?? ""),
      name: catalog.name,
      unit: catalog.unit || "pcs",
      openingStock: currentOpening,
      stockQty: currentQty,
      lowStockThreshold: safeThreshold,
      purchasePrice: currentBuyRate,
      salePrice: currentSellRate,
    });
    setEditItemName(catalog.name);
    setEditItemUnit(catalog.unit || "pcs");
    setEditOpeningStock(String(currentOpening));
    setEditLiveStock(String(currentQty));
    setEditLowThreshold(String(safeThreshold));
    setEditPurchasePrice(String(currentBuyRate));
    setEditSalePrice(String(currentSellRate));
  }

  const spRouter = trpc.salesPurchase as unknown as {
    updateItem?: {
      useMutation: (opts?: {
        onSuccess?: () => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        mutateAsync: (input: {
          id: string;
          name: string;
          unit: string;
          openingStock: number;
          openingQty: number;
          stockQty: number;
          currentStock: number;
          lowStockThreshold: number;
          purchasePrice: number;
          buyRate: number;
          openingUnitCost: number;
          salePrice: number;
        }) => Promise<unknown>;
      };
    };
    deleteItem?: {
      useMutation: (opts?: {
        onSuccess?: () => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        mutateAsync: (input: { id: string }) => Promise<unknown>;
      };
    };
    updatePurchase?: {
      useMutation: (opts?: {
        onSuccess?: (
          res: unknown,
          vars: {
            supplierName: string;
            liabilityLedgerId?: string | null;
          },
        ) => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        isPending?: boolean;
        mutate: (input: {
          purchaseId: string;
          supplierName: string;
          supplierInvoiceNo?: string | null;
          purchasedAt: string;
          paymentMethod: "cash" | "bank" | "credit";
          liabilityLedgerId?: string | null;
          discount: number;
          notes?: string | null;
          items: { itemId: string; quantity: number; unitCost: number }[];
        }) => void;
      };
    };
    deletePurchase?: {
      useMutation: (opts?: {
        onSuccess?: (res?: unknown) => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        isPending?: boolean;
        mutate: (input: { purchaseId: string }) => void;
      };
    };
    updateProvision?: {
      useMutation: (opts?: {
        onSuccess?: (res?: unknown) => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        isPending?: boolean;
        mutate: (input: {
          provisionBillId: string;
          patientId?: string | null;
          customerCode?: string | null;
          customerName: string;
          customerPhone?: string | null;
          provisionedAt: string;
          paymentMethod: "cash" | "bank" | "credit";
          paidAmount?: number;
          discount: number;
          notes?: string | null;
          items: { itemId: string; quantity: number; unitPrice: number }[];
        }) => void;
      };
    };
    deleteProvision?: {
      useMutation: (opts?: {
        onSuccess?: (res?: unknown) => Promise<void> | void;
        onError?: (e: { message: string }) => void;
      }) => {
        isPending?: boolean;
        mutate: (input: { provisionBillId: string }) => void;
      };
    };
  };

  const updateItemMutation = spRouter.updateItem?.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.salesPurchase.listItems.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);
    },
    onError: (e) => {
      setEditItemError(e.message);
    },
  });

  const deleteItemMutation = spRouter.deleteItem?.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.salesPurchase.listItems.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);
    },
    onError: (e) => {
      setEditItemError(e.message);
    },
  });

  async function handleSaveEditedItem(e: FormEvent) {
    e.preventDefault();
    if (!editingStockItem) return;
    setEditItemError(null);

    const trimmedName = editItemName.trim();
    const trimmedUnit = editItemUnit.trim() || "pcs";
    const parsedOpening = Number(editOpeningStock);
    const parsedStock = Number(editLiveStock);
    const parsedThreshold = Number(editLowThreshold);
    const parsedBuyRate = Number(editPurchasePrice);
    const parsedSellRate = Number(editSalePrice);

    if (!trimmedName) {
      setEditItemError("Item name is required.");
      return;
    }
    if (!Number.isFinite(parsedOpening) || parsedOpening < 0) {
      setEditItemError("Opening stock must be 0 or greater.");
      return;
    }
    if (!Number.isFinite(parsedStock) || parsedStock < 0) {
      setEditItemError("Live stock must be 0 or greater.");
      return;
    }
    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
      setEditItemError("Low stock alert threshold must be 0 or greater.");
      return;
    }
    if (!Number.isFinite(parsedBuyRate) || parsedBuyRate < 0) {
      setEditItemError("Buy / opening stock rate must be 0 or greater.");
      return;
    }
    if (!Number.isFinite(parsedSellRate) || parsedSellRate < 0) {
      setEditItemError("Sell rate must be 0 or greater.");
      return;
    }

    if (!updateItemMutation) {
      setEditItemError(
        "Backend procedure `salesPurchase.updateItem` is not registered on the server yet.",
      );
      return;
    }

    setIsSavingStockEdit(true);
    try {
      await updateItemMutation.mutateAsync({
        id: editingStockItem.id,
        name: trimmedName,
        unit: trimmedUnit,
        openingStock: parsedOpening,
        openingQty: parsedOpening,
        stockQty: parsedStock,
        currentStock: parsedStock,
        lowStockThreshold: parsedThreshold,
        purchasePrice: parsedBuyRate,
        buyRate: parsedBuyRate,
        openingUnitCost: parsedBuyRate,
        salePrice: parsedSellRate,
      });
      setEditingStockItem(null);
      setNotice({
        type: "success",
        message: `Updated "${trimmedName}" (${editingStockItem.sku}) — Opening: ${parsedOpening} @ ${fmtMoney(parsedBuyRate, currency)}, Live Stock: ${parsedStock} ${trimmedUnit}.`,
      });
    } catch (err) {
      setEditItemError(err instanceof Error ? err.message : "Failed to update stock item.");
    } finally {
      setIsSavingStockEdit(false);
    }
  }

  async function handleDeleteStockItem(target: { id: string; sku: string; name: string }) {
    if (deletingStockId) return;
    setEditItemError(null);
    setNotice(null);

    if (!deleteItemMutation) {
      const msg =
        "Backend procedure `salesPurchase.deleteItem` is not registered on the server yet.";
      if (editingStockItem?.id === target.id) {
        setEditItemError(msg);
      } else {
        setNotice({ type: "error", message: msg });
      }
      return;
    }

    const confirmed = window.confirm(
      `Delete stock item "${target.name}" (${target.sku})? This will remove it from your stock catalog and update Opening Stock.`,
    );
    if (!confirmed) return;

    setDeletingStockId(target.id);
    try {
      await deleteItemMutation.mutateAsync({ id: target.id });
      if (editingStockItem?.id === target.id) {
        setEditingStockItem(null);
      }
      setNotice({
        type: "success",
        message: `Deleted stock item "${target.name}" (${target.sku}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to delete stock item.";
      if (editingStockItem?.id === target.id) {
        setEditItemError(msg);
      } else {
        setNotice({ type: "error", message: msg });
      }
    } finally {
      setDeletingStockId(null);
    }
  }

  function buildSaleInvoice(bill: SaleBillLike): PrintableInvoice {
    const rawLines = Array.isArray(bill.items) ? bill.items : [];
    const lines = rawLines.map((entry) => {
      const row = entry as Record<string, unknown>;
      const id = String(row.itemId ?? row.id ?? "");
      const catalog = id ? itemById.get(id) : undefined;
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
    const safeSalesNo = String(bill.salesNo ?? "SV-0001");
    const voucherNo =
      (bill.id ? salesVoucherNoById.get(bill.id) : undefined) ??
      formatTypedVoucherNo(safeSalesNo, "SV");

    return {
      kind: "sale",
      invoiceNo: safeSalesNo,
      voucherNo,
      partyLabel: "Customer",
      partyName: String(bill.customerName ?? "Customer"),
      partyPhone: bill.customerPhone ?? null,
      dateISO: String(bill.soldAt ?? todayISO()),
      paymentMethod: String(bill.paymentMethod ?? "cash"),
      subtotal,
      discount,
      total,
      paidAmount: Number(bill.paidAmount) || 0,
      dueAmount: Number(bill.dueAmount) || 0,
      notes: bill.notes ?? null,
      lines,
    };
  }

  function buildPurchaseInvoice(
    bill: NonNullable<(typeof purchasesQuery.data)>[number],
  ): PrintableInvoice {
    const rawLines = Array.isArray(bill.items) ? bill.items : [];
    const lines = rawLines.map((row: Record<string, unknown>) => {
      const id = String(row.itemId ?? row.id ?? "");
      const catalog = id ? itemById.get(id) : undefined;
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

  function buildProvisionInvoice(
    prov: NonNullable<(typeof provisionsQuery.data)>[number],
  ): PrintableInvoice {
    const rawLines = Array.isArray(prov.items) ? prov.items : [];
    const lines = rawLines.map((row: Record<string, unknown>) => {
      const id = String(row.itemId ?? row.id ?? "");
      const catalog = id ? itemById.get(id) : undefined;
      const quantity = Number(row.quantity ?? 0) || 0;
      const unitPrice = Number(row.unitPrice ?? row.rate ?? 0) || 0;
      const amount =
        Number(row.lineTotal ?? row.amount ?? row.total ?? quantity * unitPrice) ||
        quantity * unitPrice;
      return {
        name: String(row.itemName ?? row.name ?? catalog?.name ?? "Item"),
        unit: String(row.unit ?? catalog?.unit ?? "pcs"),
        quantity,
        unitPrice,
        amount,
      };
    });

    const subtotal =
      Number(prov.subtotal) || lines.reduce((acc, l) => acc + l.amount, 0);
    const discount = Number(prov.discount) || 0;
    const total = Number(prov.total) || Math.max(0, subtotal - discount);
    const voucherNo =
      provisionVoucherNoById.get(prov.id) ?? formatTypedVoucherNo(prov.provisionNo, "PRV");

    return {
      kind: "provision",
      invoiceNo: prov.provisionNo,
      voucherNo,
      partyLabel: "Customer / Patient",
      partyName: prov.customerName,
      partyPhone: prov.customerPhone,
      dateISO: prov.provisionedAt,
      paymentMethod: prov.paymentMethod,
      subtotal,
      discount,
      total,
      notes: prov.notes,
      lines,
    };
  }

  const createItemMutation = trpc.salesPurchase.createItem.useMutation({
    onSuccess: async (created) => {
      setNotice({ type: "success", message: `Added item "${created.name}" (${created.unit}).` });
      setNewItemName("");
      setNewItemUnit("pcs");
      setNewOpeningStock("0");
      await utils.salesPurchase.listItems.invalidate();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const createLedgerMutation = trpc.accounting.createLedger.useMutation();

  async function ensureCustomerAssetLedger(
    rawName: string,
    currentLedgers: NonNullable<(typeof ledgersQuery.data)>,
  ): Promise<{ created: boolean; error?: string }> {
    const trimmed = rawName.trim();
    const targetKey = normalizePartyKey(trimmed);
    if (!trimmed || !targetKey) return { created: false };

    const alreadyExists = currentLedgers.some(
      (l) => l.type === "asset" && matchesCustomerAssetLedger(l.name, targetKey),
    );
    if (alreadyExists) return { created: false };

    try {
      await createLedgerMutation.mutateAsync({
        name: `Customer - ${trimmed}`,
        type: "asset",
        group: "customer_receivable",
        openingBalance: 0,
      });
      return { created: true };
    } catch (err) {
      return {
        created: false,
        error: `${trimmed}: ${err instanceof Error ? err.message : "Failed to create ledger"}`,
      };
    }
  }

  async function ensureSupplierLiabilityLedger(
    rawName: string,
    currentLedgers: NonNullable<(typeof ledgersQuery.data)>,
    preferredLedgerId?: string | null,
    openingBalance = 0,
  ): Promise<{ ledgerId: string | null; error?: string }> {
    if (preferredLedgerId) {
      const chosen = currentLedgers.find(
        (l) => l.id === preferredLedgerId && l.type === "liability",
      );
      if (chosen) return { ledgerId: chosen.id };
    }

    const trimmed = rawName.trim();
    const targetKey = normalizePartyKey(trimmed);
    if (!trimmed || !targetKey) return { ledgerId: null };

    const existing = currentLedgers.find(
      (l) => l.type === "liability" && matchesSupplierLiabilityLedger(l.name, targetKey),
    );
    if (existing) return { ledgerId: existing.id };

    try {
      const created = await createLedgerMutation.mutateAsync({
        name: `Supplier - ${trimmed}`,
        type: "liability",
        group: "supplier_payable",
        openingBalance: Math.max(0, Number(openingBalance) || 0),
      });
      return { ledgerId: created?.id ?? null };
    } catch (err) {
      return {
        ledgerId: null,
        error: `${trimmed}: ${err instanceof Error ? err.message : "Failed to create ledger"}`,
      };
    }
  }

  async function handleCreateSupplier(e: FormEvent) {
    e.preventDefault();
    setSupplierFormError(null);
    const trimmed = newSupplierName.trim();
    if (!trimmed) {
      setSupplierFormError("Please enter a supplier name.");
      return;
    }

    setIsCreatingSupplier(true);
    try {
      const latestLedgers =
        allLedgers.length > 0 ? allLedgers : ((await utils.accounting.ledgers.fetch()) ?? []);
      const openingDue = Math.max(0, Number(newSupplierOpeningDue) || 0);
      const { ledgerId: createdId, error } = await ensureSupplierLiabilityLedger(
        trimmed,
        latestLedgers,
        null,
        openingDue,
      );

      if (!createdId) {
        setSupplierFormError(
          error || "Could not create supplier ledger. Check permissions or try again.",
        );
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
      await Promise.all([
        utils.accounting.ledgers.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);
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

  function resetPurchaseDraftForm(nextDate = todayISO()) {
    setEditingPurchaseId(null);
    setSupplierName("");
    setSupplierInvoiceNo("");
    setSupplierDropdownOpen(false);
    setPurchasedAt(nextDate);
    setPurchaseMethod("cash");
    setPurchaseDiscount("0");
    setPurchaseNotes("");
    setLiabilityLedgerId("");
    setPurchaseLines([{ itemId: "", quantity: 1, unitPrice: "" }]);
  }

  const createPurchaseMutation = trpc.salesPurchase.createPurchase.useMutation({
    onSuccess: async (res, vars) => {
      const trimmedSupplier = vars.supplierName.trim();
      const targetKey = normalizePartyKey(trimmedSupplier);
      const alreadyHasLedger =
        Boolean(vars.liabilityLedgerId) ||
        liabilityLedgers.some((l) => matchesSupplierLiabilityLedger(l.name, targetKey));

      if (!alreadyHasLedger && trimmedSupplier) {
        const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
        await ensureSupplierLiabilityLedger(trimmedSupplier, latestLedgers, vars.liabilityLedgerId);
      }

      const rec =
        res && typeof res === "object"
          ? (res as { purchaseNo?: unknown; total?: unknown })
          : {};
      const purchaseNo = String(rec.purchaseNo ?? "");
      const purchaseTotal = Number(rec.total ?? 0) || 0;
      const nextPvNo = formatTypedVoucherNo(
        purchaseNo,
        "PV",
        (purchasesQuery.data?.length ?? 0) + 1,
      );

      setNotice({
        type: "success",
        message: `Purchase ${purchaseNo} (${nextPvNo}) saved (${fmtMoney(purchaseTotal, currency)}) & synced "${trimmedSupplier}" to Liabilities ledger.`,
      });
      resetPurchaseDraftForm(todayISO());
      await invalidatePurchasesAndLedger();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const updatePurchaseMutation = spRouter.updatePurchase?.useMutation({
    onSuccess: async (res, vars) => {
      const trimmedSupplier = vars.supplierName.trim();
      const targetKey = normalizePartyKey(trimmedSupplier);
      const alreadyHasLedger =
        Boolean(vars.liabilityLedgerId) ||
        liabilityLedgers.some((l) => matchesSupplierLiabilityLedger(l.name, targetKey));

      if (!alreadyHasLedger && trimmedSupplier) {
        const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
        await ensureSupplierLiabilityLedger(trimmedSupplier, latestLedgers, vars.liabilityLedgerId);
      }

      const rec = res && typeof res === "object" ? (res as Record<string, unknown>) : undefined;
      const purchaseNo = String(rec?.purchaseNo ?? "");
      const pvNo = formatTypedVoucherNo(
        purchaseNo || undefined,
        "PV",
        (purchasesQuery.data?.length ?? 0) + 1,
      );
      const totalVal = Number(rec?.total ?? purchaseTotal ?? 0) || 0;

      setNotice({
        type: "success",
        message: purchaseNo
          ? `Updated Purchase ${purchaseNo} (${pvNo}) for "${trimmedSupplier}" (${fmtMoney(totalVal, currency)}).`
          : `Updated Purchase (${pvNo}) for "${trimmedSupplier}" (${fmtMoney(totalVal, currency)}).`,
      });
      resetPurchaseDraftForm(todayISO());
      await invalidatePurchasesAndLedger();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const deletePurchaseMutation = spRouter.deletePurchase?.useMutation({
    onSuccess: async (res) => {
      const deletedId = deletingPurchaseId;
      setDeletingPurchaseId(null);
      if (deletedId && editingPurchaseId === deletedId) {
        resetPurchaseDraftForm(todayISO());
      }
      const rec = res && typeof res === "object" ? (res as Record<string, unknown>) : undefined;
      const deletedNo = String(rec?.purchaseNo ?? "");
      if (activeInvoice?.kind === "purchase" && deletedNo && activeInvoice.invoiceNo === deletedNo) {
        setActiveInvoice(null);
      }
      setNotice({
        type: "success",
        message: deletedNo
          ? `Deleted purchase bill ${deletedNo} and reversed its stock/accounting entries.`
          : "Deleted purchase bill and reversed its stock/accounting entries.",
      });
      await invalidatePurchasesAndLedger();
    },
    onError: (e) => {
      setDeletingPurchaseId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  function handleStartEditPurchase(bill: NonNullable<(typeof purchasesQuery.data)>[number]) {
    setNotice(null);
    setEditingPurchaseId(bill.id);

    const billRec = bill as Record<string, unknown>;
    const cleanSupplier = stripSupplierPrefix(bill.supplierName || "");
    const matchedLedger =
      (typeof billRec.liabilityLedgerId === "string" && billRec.liabilityLedgerId
        ? liabilityLedgers.find((l) => l.id === billRec.liabilityLedgerId)
        : undefined) ??
      liabilityLedgers.find((l) =>
        matchesSupplierLiabilityLedger(l.name, normalizePartyKey(cleanSupplier)),
      );

    setSupplierName(cleanSupplier || bill.supplierName || "");
    setSupplierInvoiceNo(bill.supplierInvoiceNo || "");
    setSupplierDropdownOpen(false);
    setPurchasedAt(String(bill.purchasedAt || todayISO()));
    setPurchaseMethod(
      bill.paymentMethod === "bank" || bill.paymentMethod === "credit"
        ? bill.paymentMethod
        : "cash",
    );
    setLiabilityLedgerId(matchedLedger?.id ?? "");
    setPurchaseDiscount(String(Number(bill.discount ?? 0) || 0));
    setPurchaseNotes(bill.notes || "");

    const rawLines = Array.isArray(bill.items) ? bill.items : [];
    const mappedLines: DraftLine[] = rawLines
      .map((entry) => {
        const row = entry as Record<string, unknown>;
        const itemId = String(row.itemId ?? row.id ?? "");
        const qty = Math.max(1, Number(row.quantity ?? 1) || 1);
        const rate = Number(row.unitCost ?? row.unitPrice ?? row.rate ?? 0);
        return {
          itemId,
          quantity: qty,
          unitPrice: Number.isFinite(rate) && rate >= 0 ? String(rate) : "",
        };
      })
      .filter((l) => Boolean(l.itemId));

    setPurchaseLines(
      mappedLines.length > 0 ? mappedLines : [{ itemId: "", quantity: 1, unitPrice: "" }],
    );

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleDeletePurchase(bill: NonNullable<(typeof purchasesQuery.data)>[number]) {
    if (deletePurchaseMutation?.isPending) return;

    if (!deletePurchaseMutation) {
      setNotice({
        type: "error",
        message: "Backend procedure `salesPurchase.deletePurchase` is not available.",
      });
      return;
    }

    const pvNo =
      purchaseVoucherNoById.get(bill.id) ?? formatTypedVoucherNo(bill.purchaseNo, "PV");
    const confirmed = window.confirm(
      `Delete purchase bill ${bill.purchaseNo} (${pvNo}) from "${bill.supplierName}" (${fmtMoney(bill.total, currency)})? This will reverse its stock and accounting entries.`,
    );
    if (!confirmed) return;

    setNotice(null);
    setDeletingPurchaseId(bill.id);
    deletePurchaseMutation.mutate({ purchaseId: bill.id });
  }

  async function handleBackfillPastCustomers() {
    if (unsyncedPastCustomers.length === 0 || isBackfillingCustomers) return;
    setNotice(null);
    setIsBackfillingCustomers(true);

    try {
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? allLedgers;
      let syncedCount = 0;
      const errors: string[] = [];

      for (const customer of unsyncedPastCustomers) {
        const result = await ensureCustomerAssetLedger(customer, latestLedgers);
        if (result.created) syncedCount += 1;
        if (result.error) errors.push(result.error);
      }

      await Promise.all([
        utils.accounting.ledgers.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);

      if (errors.length > 0) {
        setNotice({
          type: "error",
          message: `Synced ${syncedCount} customer(s), but encountered errors: ${errors.join("; ")}`,
        });
      } else {
        setNotice({
          type: "success",
          message:
            syncedCount > 0
              ? `Synced ${syncedCount} past customer${syncedCount === 1 ? "" : "s"} to Assets ledgers.`
              : "All past sales customers already have Assets ledgers.",
        });
      }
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
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? allLedgers;
      let syncedCount = 0;
      const errors: string[] = [];

      for (const supplier of unsyncedPastSuppliers) {
        const result = await ensureSupplierLiabilityLedger(supplier, latestLedgers);
        if (result.ledgerId) syncedCount += 1;
        if (result.error) errors.push(result.error);
      }

      await Promise.all([
        utils.accounting.ledgers.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);

      if (errors.length > 0) {
        setNotice({
          type: "error",
          message: `Synced ${syncedCount} supplier(s), but encountered errors: ${errors.join("; ")}`,
        });
      } else {
        setNotice({
          type: "success",
          message:
            syncedCount > 0
              ? `Synced ${syncedCount} past supplier${syncedCount === 1 ? "" : "s"} to Liabilities ledgers.`
              : "All past purchase suppliers already have Liabilities ledgers.",
        });
      }
    } catch (err) {
      setNotice({
        type: "error",
        message: err instanceof Error ? err.message : "Failed to sync past suppliers.",
      });
    } finally {
      setIsBackfillingSuppliers(false);
    }
  }

  function resetSaleDraftForm(nextDate: string) {
    setEditingProvisionId(null);
    setSelectedPatientId("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerDropdownOpen(false);
    setSoldAt(nextDate);
    setSaleDiscount("0");
    setSalePaidInput("");
    setSaleNotes("");
    setSaleLines([{ itemId: "", quantity: 1, unitPrice: "" }]);
  }

  const createSaleMutation = trpc.salesPurchase.createSale.useMutation({
    onSuccess: async (res, vars) => {
      const currentDate = todayISO();
      const trimmedCustomer = vars.customerName.trim();
      const targetKey = normalizePartyKey(trimmedCustomer);
      const alreadyHasAssetLedger = assetLedgers.some((l) =>
        matchesCustomerAssetLedger(l.name, targetKey),
      );

      if (!alreadyHasAssetLedger && trimmedCustomer) {
        const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
        await ensureCustomerAssetLedger(trimmedCustomer, latestLedgers);
      }

      const saleRecord = resolveSaleBillFromResponse(res);
      const safeSalesNo = saleRecord?.salesNo ?? "SV-0001";
      const nextSvNo = formatTypedVoucherNo(
        safeSalesNo,
        "SV",
        (salesQuery.data?.length ?? 0) + 1,
      );

      setNotice({
        type: "success",
        message: `Sales bill ${safeSalesNo} (${nextSvNo}) issued (${fmtMoney(saleRecord?.total ?? 0, currency)}) & synced "${trimmedCustomer}" to Assets ledger.`,
      });
      resetSaleDraftForm(currentDate);
      await invalidateSalesAndLedger();
      if (saleRecord) {
        setActiveInvoice(buildSaleInvoice(saleRecord));
      }
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const deleteSalesBillMutation = trpc.salesPurchase.deleteSalesBill.useMutation({
    onSuccess: async (deleted) => {
      setDeletingSalesId(null);
      if (activeInvoice?.kind === "sale" && activeInvoice.invoiceNo === deleted?.salesNo) {
        setActiveInvoice(null);
      }
      setNotice({
        type: "success",
        message: `Deleted sales bill ${deleted?.salesNo ?? ""} and reversed its stock/accounting entries.`,
      });
      await invalidateSalesAndLedger();
    },
    onError: (e) => {
      setDeletingSalesId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  function handleDeleteSalesBill(bill: NonNullable<(typeof salesQuery.data)>[number]) {
    if (deleteSalesBillMutation.isPending) return;
    const svNo = salesVoucherNoById.get(bill.id) ?? formatTypedVoucherNo(bill.salesNo, "SV");
    const confirmed = window.confirm(
      `Delete sales bill ${bill.salesNo} (${svNo}) for "${bill.customerName}" (${fmtMoney(bill.total, currency)})? This will reverse its stock and ledger entries.`,
    );
    if (!confirmed) return;

    setNotice(null);
    setDeletingSalesId(bill.id);
    deleteSalesBillMutation.mutate({ salesId: bill.id });
  }

  const createSalesReturnMutation = trpc.salesPurchase.createSalesReturn.useMutation({
    onSuccess: async (returned) => {
      setReturningSalesId(null);
      setSalesReturnSearch("");
      setSalesReturnDropdownOpen(false);
      setReturnQuantities({});
      setReturnRemarks("");
      setReturnFormError(null);
      setNotice({
        type: "success",
        message:
          returned.refundMethod === "credit"
            ? `Return ${returned.returnNo} recorded. ${fmtMoney(returned.total, currency)} was credited to ${returned.customerName}'s balance and returned to stock.`
            : `Return ${returned.returnNo} recorded. ${fmtMoney(returned.total, currency)} was refunded and returned to stock.`,
      });
      await invalidateSalesAndLedger();
    },
    onError: (e) => setReturnFormError(e.message),
  });

  const deleteSalesReturnMutation = trpc.salesPurchase.deleteSalesReturn.useMutation({
    onSuccess: async (returned) => {
      setDeletingSalesReturnId(null);
      setNotice({
        type: "success",
        message: `Deleted sales return ${returned.returnNo}; stock and accounting effects were reversed.`,
      });
      await invalidateSalesAndLedger();
    },
    onError: (e) => {
      setDeletingSalesReturnId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  function handleDeleteSalesReturn(returned: (typeof salesReturnRows)[number]) {
    if (!canDeleteReturns || deleteSalesReturnMutation.isPending) return;
    const confirmed = window.confirm(
      `Delete sales return ${returned.returnNo} for "${returned.customerName}" (${fmtMoney(returned.total, currency)})? This reverses the refund/credit and removes the returned items from stock.`,
    );
    if (!confirmed) return;

    setNotice(null);
    setDeletingSalesReturnId(returned.id);
    deleteSalesReturnMutation.mutate({ returnId: returned.id });
  }

  function handleSelectSalesReturnBill(salesId: string) {
    if (salesReturnBlurTimeoutRef.current) {
      window.clearTimeout(salesReturnBlurTimeoutRef.current);
    }
    const bill = salesWithReturnableItems.find((sale) => sale.id === salesId);
    setReturningSalesId(salesId || null);
    setSalesReturnSearch(bill ? `${bill.salesNo} · ${bill.customerName}` : "");
    setSalesReturnDropdownOpen(false);
    setReturnQuantities({});
    setReturnDate(todayISO());
    setReturnRemarks("");
    setReturnFormError(null);
  }

  function handleSalesReturnSearchChange(value: string) {
    setSalesReturnSearch(value);
    setSalesReturnDropdownOpen(true);
    if (returningSalesId) {
      setReturningSalesId(null);
      setReturnQuantities({});
      setReturnDate(todayISO());
      setReturnRemarks("");
    }
    setReturnFormError(null);
  }

  function submitSalesReturn() {
    if (!returningSale || createSalesReturnMutation.isPending) return;
    const items = returningSale.items
      .map((line) => ({
        salesItemId: line.id,
        quantity: Math.floor(Number(returnQuantities[line.id]) || 0),
      }))
      .filter((line) => line.quantity > 0);
    if (items.length === 0) {
      setReturnFormError("Choose a quantity to return.");
      return;
    }

    setReturnFormError(null);
    createSalesReturnMutation.mutate({
      salesId: returningSale.id,
      returnedAt: returnDate || undefined,
      notes: returnRemarks.trim() || undefined,
      items,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  const createPurchaseReturnMutation = trpc.salesPurchase.createPurchaseReturn.useMutation({
    onSuccess: async (returned) => {
      setReturningPurchaseId(null);
      setPurchaseReturnSearch("");
      setPurchaseReturnDropdownOpen(false);
      setPurchaseReturnQuantities({});
      setPurchaseReturnFormError(null);
      setNotice({
        type: "success",
        message:
          returned.refundMethod === "credit"
            ? `Return ${returned.returnNo} recorded. ${fmtMoney(returned.total, currency)} was credited to ${returned.supplierName}'s balance and removed from stock.`
            : `Return ${returned.returnNo} recorded. ${fmtMoney(returned.total, currency)} was received back and removed from stock.`,
      });
      await invalidatePurchasesAndLedger();
    },
    onError: (e) => setPurchaseReturnFormError(e.message),
  });

  const deletePurchaseReturnMutation = trpc.salesPurchase.deletePurchaseReturn.useMutation({
    onSuccess: async (returned) => {
      setDeletingPurchaseReturnId(null);
      setNotice({
        type: "success",
        message: `Deleted purchase return ${returned.returnNo}; stock and accounting effects were reversed.`,
      });
      await invalidatePurchasesAndLedger();
    },
    onError: (e) => {
      setDeletingPurchaseReturnId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  function handleDeletePurchaseReturn(returned: (typeof purchaseReturnRows)[number]) {
    if (!canDeleteReturns || deletePurchaseReturnMutation.isPending) return;
    const confirmed = window.confirm(
      `Delete purchase return ${returned.returnNo} for "${returned.supplierName}" (${fmtMoney(returned.total, currency)})? This restores the returned items to stock and reverses the refund/credit adjustment.`,
    );
    if (!confirmed) return;

    setNotice(null);
    setDeletingPurchaseReturnId(returned.id);
    deletePurchaseReturnMutation.mutate({ returnId: returned.id });
  }

  function handleSelectPurchaseReturnBill(purchaseId: string) {
    if (purchaseReturnBlurTimeoutRef.current) {
      window.clearTimeout(purchaseReturnBlurTimeoutRef.current);
    }
    const bill = purchasesWithReturnableItems.find((purchase) => purchase.id === purchaseId);
    setReturningPurchaseId(bill?.id ?? null);
    setPurchaseReturnSearch(bill ? `${bill.purchaseNo} · ${bill.supplierName}` : "");
    setPurchaseReturnDropdownOpen(false);
    setPurchaseReturnQuantities({});
    setPurchaseReturnDate(todayISO());
    setPurchaseReturnFormError(null);
  }

  function handlePurchaseReturnSearchChange(value: string) {
    setPurchaseReturnSearch(value);
    setPurchaseReturnDropdownOpen(true);
    if (returningPurchaseId) {
      setReturningPurchaseId(null);
      setPurchaseReturnQuantities({});
      setPurchaseReturnDate(todayISO());
    }
    setPurchaseReturnFormError(null);
  }

  function choosePurchaseBillForReturn(bill: NonNullable<(typeof purchasesQuery.data)>[number]) {
    setReturningPurchaseId(bill.id);
    setPurchaseReturnSearch(`${bill.purchaseNo} · ${bill.supplierName}`);
    setPurchaseReturnQuantities({});
    setPurchaseReturnDate(todayISO());
    setPurchaseReturnFormError(null);
    navigate(`/purchase-return?purchaseId=${encodeURIComponent(bill.id)}`);
  }

  function submitPurchaseReturn() {
    if (!returningPurchase || createPurchaseReturnMutation.isPending) return;
    const items = returningPurchase.items
      .map((line) => ({
        purchaseItemId: line.id,
        quantity: Math.floor(Number(purchaseReturnQuantities[line.id]) || 0),
      }))
      .filter((line) => line.quantity > 0);
    if (items.length === 0) {
      setPurchaseReturnFormError("Choose a quantity to return.");
      return;
    }

    setPurchaseReturnFormError(null);
    createPurchaseReturnMutation.mutate({
      purchaseId: returningPurchase.id,
      returnedAt: purchaseReturnDate || undefined,
      items,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  const createProvisionMutation = trpc.salesPurchase.createProvision.useMutation({
    onSuccess: async (res) => {
      const currentDate = todayISO();
      const prvNo = formatTypedVoucherNo(
        res.provisionNo,
        "PRV",
        (provisionsQuery.data?.length ?? 0) + 1,
      );

      setNotice({
        type: "success",
        message: `Transferred items to Provision Bill ${res.provisionNo} (${prvNo}) for "${res.customerName}" (${fmtMoney(res.total, currency)}). Stock deducted immediately.`,
      });
      resetSaleDraftForm(currentDate);
      await Promise.all([
        utils.salesPurchase.listItems.invalidate(),
        utils.salesPurchase.listProvisions.invalidate(),
      ]);
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const updateProvisionMutation = spRouter.updateProvision?.useMutation({
    onSuccess: async (res) => {
      const currentDate = todayISO();
      const rec = res && typeof res === "object" ? (res as Record<string, unknown>) : undefined;
      const provNo = String(rec?.provisionNo ?? "");
      const prvNo = formatTypedVoucherNo(
        provNo || undefined,
        "PRV",
        (provisionsQuery.data?.length ?? 0) + 1,
      );
      const party = String(rec?.customerName ?? customerName ?? "Customer");
      const totalVal = Number(rec?.total ?? saleTotal ?? 0) || 0;

      setNotice({
        type: "success",
        message: provNo
          ? `Updated Provision Bill ${provNo} (${prvNo}) for "${party}" (${fmtMoney(totalVal, currency)}).`
          : `Updated Provision Bill (${prvNo}) for "${party}" (${fmtMoney(totalVal, currency)}).`,
      });
      resetSaleDraftForm(currentDate);
      await invalidateSalesAndLedger();
    },
    onError: (e) => setNotice({ type: "error", message: e.message }),
  });

  const deleteProvisionMutation = spRouter.deleteProvision?.useMutation({
    onSuccess: async (res) => {
      const deletedId = deletingProvisionId;
      setDeletingProvisionId(null);
      if (deletedId && editingProvisionId === deletedId) {
        resetSaleDraftForm(todayISO());
      }
      const rec = res && typeof res === "object" ? (res as Record<string, unknown>) : undefined;
      const provNo = String(rec?.provisionNo ?? "");
      setNotice({
        type: "success",
        message: provNo
          ? `Deleted Provision Bill ${provNo} and reversed stock/accounting entries.`
          : "Deleted Provision Bill and reversed stock/accounting entries.",
      });
      await invalidateSalesAndLedger();
    },
    onError: (e) => {
      setDeletingProvisionId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  function handleStartEditProvision(prov: NonNullable<(typeof provisionsQuery.data)>[number]) {
    setNotice(null);
    setEditingProvisionId(prov.id);

    const provRec = prov as Record<string, unknown>;
    const matchedPatientId =
      typeof provRec.patientId === "string" && provRec.patientId
        ? provRec.patientId
        : patients.find(
            (p) => normalizePartyKey(p.fullName) === normalizePartyKey(prov.customerName || ""),
          )?.id ?? "";

    setSelectedPatientId(matchedPatientId);
    setCustomerName(prov.customerName || "");
    setCustomerPhone(prov.customerPhone || "");
    setCustomerDropdownOpen(false);
    setSoldAt(String(prov.provisionedAt || todayISO()));
    setSalePaymentMethod(
      prov.paymentMethod === "bank" || prov.paymentMethod === "credit"
        ? prov.paymentMethod
        : "cash",
    );
    setSaleDiscount(String(Number(prov.discount ?? 0) || 0));
    setSalePaidInput(
      provRec.paidAmount !== undefined && provRec.paidAmount !== null
        ? String(Number(provRec.paidAmount) || 0)
        : "",
    );
    setSaleNotes(prov.notes || "");

    const rawLines = Array.isArray(prov.items) ? prov.items : [];
    const mappedLines: DraftLine[] = rawLines
      .map((entry) => {
        const row = entry as Record<string, unknown>;
        const itemId = String(row.itemId ?? row.id ?? "");
        const qty = Math.max(1, Number(row.quantity ?? 1) || 1);
        const rate = Number(row.unitPrice ?? row.rate ?? 0);
        return {
          itemId,
          quantity: qty,
          unitPrice: Number.isFinite(rate) && rate >= 0 ? String(rate) : "",
        };
      })
      .filter((l) => Boolean(l.itemId));

    setSaleLines(
      mappedLines.length > 0 ? mappedLines : [{ itemId: "", quantity: 1, unitPrice: "" }],
    );

    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleUpdateProvisionSubmit(e: FormEvent) {
    e.preventDefault();
    if (!editingProvisionId) return;

    if (!updateProvisionMutation) {
      setNotice({
        type: "error",
        message: "Backend procedure `salesPurchase.updateProvision` is not available.",
      });
      return;
    }

    const draft = validateSaleOrProvisionDraft(editingProvisionId);
    if (!draft) return;

    const selectedPatient = selectedPatientId ? patientById.get(selectedPatientId) : undefined;

    updateProvisionMutation.mutate({
      provisionBillId: editingProvisionId,
      patientId: selectedPatientId || null,
      customerCode: selectedPatient?.code ?? null,
      customerName: customerName.trim(),
      customerPhone: customerPhone || null,
      provisionedAt: soldAt || draft.todayDate,
      paymentMethod: salePaymentMethod,
      paidAmount: salePaidInput.trim() !== "" ? Number(salePaidInput) : undefined,
      discount: Number(saleDiscount) || 0,
      notes: saleNotes || null,
      items: draft.validLines,
    });
  }

  function handleDeleteProvision(prov: NonNullable<(typeof provisionsQuery.data)>[number]) {
    if (deleteProvisionMutation?.isPending) return;

    if (!deleteProvisionMutation) {
      setNotice({
        type: "error",
        message: "Backend procedure `salesPurchase.deleteProvision` is not available.",
      });
      return;
    }

    const prvNo =
      provisionVoucherNoById.get(prov.id) ?? formatTypedVoucherNo(prov.provisionNo, "PRV");
    const confirmed = window.confirm(
      `Delete provision bill ${prov.provisionNo} (${prvNo}) for "${prov.customerName}" (${fmtMoney(prov.total, currency)})? This will reverse stock and accounting entries.`,
    );
    if (!confirmed) return;

    setNotice(null);
    setDeletingProvisionId(prov.id);
    deleteProvisionMutation.mutate({ provisionBillId: prov.id });
  }

  const issueSaleFromProvisionMutation = trpc.salesPurchase.issueSaleFromProvision.useMutation({
    onSuccess: async (res) => {
      setIssuingProvisionId(null);
      const salesBill = resolveSaleBillFromResponse(res);
      const trimmedCustomer = String(salesBill?.customerName ?? "").trim();
      const targetKey = normalizePartyKey(trimmedCustomer);
      const alreadyHasAssetLedger =
        !trimmedCustomer ||
        assetLedgers.some((l) => matchesCustomerAssetLedger(l.name, targetKey));

      if (!alreadyHasAssetLedger && trimmedCustomer) {
        const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
        await ensureCustomerAssetLedger(trimmedCustomer, latestLedgers);
      }

      const safeSalesNo = salesBill?.salesNo ?? "SV-0001";
      const nextSvNo = formatTypedVoucherNo(
        safeSalesNo,
        "SV",
        (salesQuery.data?.length ?? 0) + 1,
      );
      const provNo =
        res && typeof res === "object" && "provisionNo" in res
          ? String((res as { provisionNo?: unknown }).provisionNo ?? "")
          : "";

      setNotice({
        type: "success",
        message: provNo
          ? `Issued Sales Bill ${safeSalesNo} (${nextSvNo}) from Provision ${provNo}.`
          : `Issued Sales Bill ${safeSalesNo} (${nextSvNo}).`,
      });
      await invalidateSalesAndLedger();
      if (salesBill) {
        setActiveInvoice(buildSaleInvoice(salesBill));
      }
    },
    onError: (e) => {
      setIssuingProvisionId(null);
      setNotice({ type: "error", message: e.message });
    },
  });

  const consolidateBillMutation = trpc.salesPurchase.consolidateBill.useMutation({
    onSuccess: async (res) => {
      const salesBill = resolveSaleBillFromResponse(res);
      const trimmedCustomer = String(salesBill?.customerName ?? "").trim();
      const targetKey = normalizePartyKey(trimmedCustomer);
      const alreadyHasAssetLedger =
        !trimmedCustomer ||
        assetLedgers.some((l) => matchesCustomerAssetLedger(l.name, targetKey));

      if (!alreadyHasAssetLedger && trimmedCustomer) {
        const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
        await ensureCustomerAssetLedger(trimmedCustomer, latestLedgers);
      }

      const safeSalesNo = salesBill?.salesNo ?? "SV-0001";
      const nextSvNo = formatTypedVoucherNo(
        safeSalesNo,
        "SV",
        (salesQuery.data?.length ?? 0) + 1,
      );
      const rawResObj =
        res && typeof res === "object" ? (res as Record<string, unknown>) : undefined;
      const consolidatedCount = Array.isArray(rawResObj?.provisionIds)
        ? rawResObj.provisionIds.length
        : selectedProvisionsForConsolidate.length;
      const partyLabel = trimmedCustomer || consolidatePreview.partyName || "Customer";

      setSelectedProvisionIds([]);
      setConsolidateModalOpen(false);
      setNotice({
        type: "success",
        message: `Issued 1 Consolidated Sales Bill ${safeSalesNo} (${nextSvNo}) from ${consolidatedCount} provision bill${consolidatedCount === 1 ? "" : "s"} for "${partyLabel}".`,
      });
      await invalidateSalesAndLedger();
      if (salesBill) {
        setActiveInvoice(buildSaleInvoice(salesBill));
      }
    },
    onError: (e) => {
      setConsolidateFormError(e.message);
    },
  });

  async function handleConfirmConsolidateBill(e: FormEvent) {
    e.preventDefault();
    setConsolidateFormError(null);

    if (selectedProvisionsForConsolidate.length === 0) {
      setConsolidateFormError("Select at least one open provision bill.");
      return;
    }
    if (consolidatePreview.hasMixedParties) {
      setConsolidateFormError(
        "Selected provision bills belong to different customers. Select open bills for one customer at a time.",
      );
      return;
    }
    if (consolidatePreview.netTotal <= 0) {
      setConsolidateFormError("Consolidated bill total must be greater than zero.");
      return;
    }

    setIsConsolidatingBill(true);
    try {
      const prvSummary = selectedProvisionsForConsolidate
        .map(
          (p) =>
            provisionVoucherNoById.get(p.id) ?? formatTypedVoucherNo(p.provisionNo, "PRV"),
        )
        .join(", ");
      const billBsLabel = formatNepaliDate(consolidateDate, { withBsSuffix: true });
      const combinedNotes = [
        consolidateNotes.trim(),
        `Consolidated bill (${billBsLabel}) from: ${prvSummary}`,
      ]
        .filter(Boolean)
        .join(" · ");

      await consolidateBillMutation.mutateAsync({
        provisionIds: selectedProvisionsForConsolidate.map((p) => p.id),
        soldAt: consolidateDate || todayISO(),
        paymentMethod: consolidateMethod,
        paidAmount:
          consolidatePaidInput.trim() !== "" ? Number(consolidatePaidInput) : undefined,
        discount: Math.max(0, Number(consolidateDiscount) || 0),
        notes: combinedNotes || null,
      });
    } catch (err) {
      setConsolidateFormError(
        err instanceof Error ? err.message : "Failed to consolidate provision bills.",
      );
    } finally {
      setIsConsolidatingBill(false);
    }
  }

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
    const catalogItem = itemId ? itemById.get(itemId) : undefined;
    const rawSalePrice = catalogItem
      ? (catalogItem as Record<string, unknown>).salePrice
      : undefined;
    const defaultSalePrice =
      typeof rawSalePrice === "number" && rawSalePrice > 0 ? String(rawSalePrice) : undefined;

    setSaleLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const nextPrice =
          row.unitPrice.trim() === "" && defaultSalePrice ? defaultSalePrice : row.unitPrice;
        return { ...row, itemId, unitPrice: nextPrice };
      }),
    );
  }

  function handleSelectPurchaseItem(idx: number, itemId: string) {
    const catalogItem = itemId ? itemById.get(itemId) : undefined;
    const rawBuyPrice = catalogItem
      ? (catalogItem as Record<string, unknown>).purchasePrice
      : undefined;
    const defaultBuyPrice =
      typeof rawBuyPrice === "number" && rawBuyPrice > 0 ? String(rawBuyPrice) : undefined;

    setPurchaseLines((prev) =>
      prev.map((row, i) => {
        if (i !== idx) return row;
        const nextPrice =
          row.unitPrice.trim() === "" && defaultBuyPrice ? defaultBuyPrice : row.unitPrice;
        return { ...row, itemId, unitPrice: nextPrice };
      }),
    );
  }

  function validateSaleOrProvisionDraft(
    editingProvId?: string | null,
  ):
    | {
        validLines: { itemId: string; quantity: number; unitPrice: number }[];
        netTotal: number;
        todayDate: string;
      }
    | null {
    setNotice(null);
    if (!customerName.trim()) {
      setNotice({ type: "error", message: "Enter a customer or patient name." });
      return null;
    }
    const validLines = saleLines.filter((l) => l.itemId && Number(l.quantity) > 0);
    if (validLines.length === 0) {
      setNotice({ type: "error", message: "Select at least one item." });
      return null;
    }
    if (validLines.some((l) => l.unitPrice.trim() === "" || Number(l.unitPrice) < 0)) {
      setNotice({ type: "error", message: "Enter the selling rate for every item." });
      return null;
    }

    const existingProv = editingProvId
      ? (provisionsQuery.data ?? []).find((p) => p.id === editingProvId)
      : undefined;
    const priorQtyByItem = new Map<string, number>();
    if (existingProv && Array.isArray(existingProv.items)) {
      for (const entry of existingProv.items as Record<string, unknown>[]) {
        const id = String(entry.itemId ?? entry.id ?? "");
        if (!id) continue;
        const qty = Math.max(0, Number(entry.quantity ?? 0) || 0);
        priorQtyByItem.set(id, (priorQtyByItem.get(id) ?? 0) + qty);
      }
    }

    const requestedQtyByItem = new Map<string, number>();
    for (const l of validLines) {
      requestedQtyByItem.set(l.itemId, (requestedQtyByItem.get(l.itemId) ?? 0) + Number(l.quantity));
    }

    for (const [itemId, requestedQty] of requestedQtyByItem.entries()) {
      const catalog = itemById.get(itemId);
      if (!catalog) continue;
      const availableEffective =
        Number(catalog.stockQty || 0) + (priorQtyByItem.get(itemId) ?? 0);
      if (requestedQty > availableEffective) {
        setNotice({
          type: "error",
          message: `Insufficient stock for "${catalog.name}" (${availableEffective} ${catalog.unit} available).`,
        });
        return null;
      }
    }

    const lineSum = validLines.reduce(
      (sum, l) => sum + Number(l.quantity) * Number(l.unitPrice),
      0,
    );
    const netTotal = lineSum - Math.max(0, Number(saleDiscount) || 0);
    if (netTotal <= 0) {
      setNotice({
        type: "error",
        message: "Cannot create a bill with zero or negative total value.",
      });
      return null;
    }
    const todayDate = todayISO();
    return {
      validLines: validLines.map((l) => ({
        itemId: l.itemId,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
      })),
      netTotal,
      todayDate,
    };
  }

  function submitSale(e: FormEvent) {
    e.preventDefault();
    if (editingProvisionId) {
      handleUpdateProvisionSubmit(e);
      return;
    }
    const draft = validateSaleOrProvisionDraft();
    if (!draft) return;

    createSaleMutation.mutate({
      customerName: customerName.trim(),
      customerPhone: customerPhone || null,
      soldAt: soldAt || draft.todayDate,
      paymentMethod: salePaymentMethod,
      paidAmount: salePaidInput.trim() !== "" ? Number(salePaidInput) : undefined,
      discount: Number(saleDiscount) || 0,
      notes: saleNotes || null,
      items: draft.validLines,
    });
  }

  function handleTransferToProvision() {
    if (editingProvisionId) {
      if (!updateProvisionMutation) {
        setNotice({
          type: "error",
          message: "Backend procedure `salesPurchase.updateProvision` is not available.",
        });
        return;
      }
      const draft = validateSaleOrProvisionDraft(editingProvisionId);
      if (!draft) return;
      const selectedPatient = selectedPatientId ? patientById.get(selectedPatientId) : undefined;
      updateProvisionMutation.mutate({
        provisionBillId: editingProvisionId,
        patientId: selectedPatientId || null,
        customerCode: selectedPatient?.code ?? null,
        customerName: customerName.trim(),
        customerPhone: customerPhone || null,
        provisionedAt: soldAt || draft.todayDate,
        paymentMethod: salePaymentMethod,
        paidAmount: salePaidInput.trim() !== "" ? Number(salePaidInput) : undefined,
        discount: Number(saleDiscount) || 0,
        notes: saleNotes || null,
        items: draft.validLines,
      });
      return;
    }

    const draft = validateSaleOrProvisionDraft();
    if (!draft) return;

    const selectedPatient = selectedPatientId ? patientById.get(selectedPatientId) : undefined;
    const admissionId =
      selectedPatient && "admission" in selectedPatient && selectedPatient.admission
        ? String((selectedPatient.admission as { id?: unknown }).id ?? "") || null
        : null;

    createProvisionMutation.mutate({
      patientId: selectedPatientId || null,
      admissionId,
      customerCode: selectedPatient?.code ?? null,
      customerName: customerName.trim(),
      customerPhone: customerPhone || null,
      provisionedAt: soldAt || draft.todayDate,
      paymentMethod: salePaymentMethod,
      paidAmount: salePaidInput.trim() !== "" ? Number(salePaidInput) : undefined,
      discount: Number(saleDiscount) || 0,
      notes: saleNotes || null,
      items: draft.validLines,
    });
  }

  function handleIssueSalesBillFromProvision(
    provisionBillId: string,
    method?: string | null,
  ) {
    setNotice(null);
    setIssuingProvisionId(provisionBillId);
    const normalizedMethod: "cash" | "bank" | "credit" =
      method === "bank" || method === "credit" ? method : "cash";

    issueSaleFromProvisionMutation.mutate({
      provisionBillId,
      soldAt: todayISO(),
      paymentMethod: normalizedMethod,
    });
  }

  async function validatePurchaseDraft(
    editingPurId?: string | null,
  ): Promise<{
    validLines: { itemId: string; quantity: number; unitCost: number }[];
    resolvedLiabilityId: string | null;
  } | null> {
    setNotice(null);
    if (!supplierName.trim()) {
      setNotice({ type: "error", message: "Enter a supplier name." });
      return null;
    }
    const validLines = purchaseLines.filter((l) => l.itemId && Number(l.quantity) > 0);
    if (validLines.length === 0) {
      setNotice({ type: "error", message: "Select at least one item for the purchase bill." });
      return null;
    }
    if (validLines.some((l) => l.unitPrice.trim() === "" || Number(l.unitPrice) < 0)) {
      setNotice({ type: "error", message: "Enter the purchase rate for every item." });
      return null;
    }
    const lineSum = validLines.reduce(
      (sum, l) => sum + Number(l.quantity) * Number(l.unitPrice),
      0,
    );
    const netTotal = lineSum - Math.max(0, Number(purchaseDiscount) || 0);
    if (netTotal <= 0) {
      setNotice({
        type: "error",
        message: "Cannot issue a purchase bill with zero or negative total value.",
      });
      return null;
    }

    const existingPur = editingPurId
      ? (purchasesQuery.data ?? []).find((p) => p.id === editingPurId)
      : undefined;
    const priorQtyByItem = new Map<string, number>();
    if (existingPur && Array.isArray(existingPur.items)) {
      for (const entry of existingPur.items as Record<string, unknown>[]) {
        const id = String(entry.itemId ?? entry.id ?? "");
        if (!id) continue;
        const qty = Math.max(0, Number(entry.quantity ?? 0) || 0);
        priorQtyByItem.set(id, (priorQtyByItem.get(id) ?? 0) + qty);
      }
    }

    const nextQtyByItem = new Map<string, number>();
    for (const l of validLines) {
      nextQtyByItem.set(l.itemId, (nextQtyByItem.get(l.itemId) ?? 0) + Number(l.quantity));
    }

    for (const [itemId, priorQty] of priorQtyByItem.entries()) {
      const catalog = itemById.get(itemId);
      if (!catalog) continue;
      const nextQty = nextQtyByItem.get(itemId) ?? 0;
      const netDelta = nextQty - priorQty;
      if (netDelta < 0 && Number(catalog.stockQty || 0) + netDelta < 0) {
        setNotice({
          type: "error",
          message: `Cannot reduce "${catalog.name}" by ${Math.abs(netDelta)} ${catalog.unit} because only ${catalog.stockQty} ${catalog.unit} is currently in stock.`,
        });
        return null;
      }
    }

    const trimmedSupplier = supplierName.trim();
    const targetKey = normalizePartyKey(trimmedSupplier);
    const existingLedgerId =
      liabilityLedgerId ||
      liabilityLedgers.find((l) => matchesSupplierLiabilityLedger(l.name, targetKey))?.id ||
      null;

    let resolvedLiabilityId = existingLedgerId;
    if (!resolvedLiabilityId && trimmedSupplier) {
      const latestLedgers = (await utils.accounting.ledgers.fetch()) ?? [];
      const synced = await ensureSupplierLiabilityLedger(trimmedSupplier, latestLedgers, null);
      resolvedLiabilityId = synced.ledgerId;
    }

    return {
      validLines: validLines.map((l) => ({
        itemId: l.itemId,
        quantity: Number(l.quantity),
        unitCost: Number(l.unitPrice),
      })),
      resolvedLiabilityId,
    };
  }

  async function submitPurchase(e: FormEvent) {
    e.preventDefault();
    const draft = await validatePurchaseDraft(editingPurchaseId);
    if (!draft) return;

    const trimmedSupplier = supplierName.trim();

    if (editingPurchaseId) {
      if (!updatePurchaseMutation) {
        setNotice({
          type: "error",
          message: "Backend procedure `salesPurchase.updatePurchase` is not available.",
        });
        return;
      }

      updatePurchaseMutation.mutate({
        purchaseId: editingPurchaseId,
        supplierName: trimmedSupplier,
        supplierInvoiceNo: supplierInvoiceNo || null,
        purchasedAt,
        paymentMethod: purchaseMethod,
        liabilityLedgerId: purchaseMethod === "credit" ? draft.resolvedLiabilityId : null,
        discount: Number(purchaseDiscount) || 0,
        notes: purchaseNotes || null,
        items: draft.validLines,
      });
      return;
    }

    createPurchaseMutation.mutate({
      supplierName: trimmedSupplier,
      supplierInvoiceNo: supplierInvoiceNo || null,
      purchasedAt,
      paymentMethod: purchaseMethod,
      liabilityLedgerId: purchaseMethod === "credit" ? draft.resolvedLiabilityId : null,
      discount: Number(purchaseDiscount) || 0,
      notes: purchaseNotes || null,
      items: draft.validLines,
    });
  }

  function submitNewItem(e: FormEvent) {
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

  const pageTitle = isSalesReturnPage
    ? "Sales Returns"
    : isPurchaseReturnPage
      ? "Purchase Returns"
      : isPurchaseBillsPage
        ? editingPurchaseId
          ? "Edit Purchase Bill"
          : "Purchase Bills"
    : isStockMode
    ? "Stock & Inventory"
    : currentPath === "/sales"
      ? "Sales"
      : currentPath === "/purchase"
        ? "Purchase"
        : "Sales & Purchase";

  const pageSubtitle = isSalesReturnPage
    ? "Review the original bill, adjust returned quantities, and record the return."
    : isPurchaseReturnPage
      ? "Choose a purchase bill, adjust quantities, and record returned stock."
      : isPurchaseBillsPage
        ? "Review supplier invoices and filter purchase history by date or search."
    : isStockMode
    ? "Opening stock, live stock in/out, stock valuation, low/zero stock alerts & stock reports."
    : currentPath === "/sales"
      ? "Customer sales bills, provision transfers, receivables & ledger sync."
      : currentPath === "/purchase"
        ? "Supplier purchase bills, stock replenishment & payables sync."
        : "Customer sales, supplier purchases & ledger sync.";

  const isSubmittingSaleOrProvision =
    createSaleMutation.isPending ||
    createProvisionMutation.isPending ||
    Boolean(updateProvisionMutation?.isPending) ||
    createLedgerMutation.isPending;

  const isSubmittingPurchase =
    createPurchaseMutation.isPending ||
    Boolean(updatePurchaseMutation?.isPending) ||
    createLedgerMutation.isPending;

  const editingProvisionVoucherNo = useMemo(() => {
    if (!editingProvisionId) return null;
    const found = (provisionsQuery.data ?? []).find((p) => p.id === editingProvisionId);
    if (!found) return null;
    return `${found.provisionNo} (${
      provisionVoucherNoById.get(found.id) ?? formatTypedVoucherNo(found.provisionNo, "PRV")
    })`;
  }, [editingProvisionId, provisionsQuery.data, provisionVoucherNoById]);

  const editingPurchaseVoucherNo = useMemo(() => {
    if (!editingPurchaseId) return null;
    const found = (purchasesQuery.data ?? []).find((p) => p.id === editingPurchaseId);
    if (!found) return null;
    return `${found.purchaseNo} (${
      purchaseVoucherNoById.get(found.id) ?? formatTypedVoucherNo(found.purchaseNo, "PV")
    })`;
  }, [editingPurchaseId, purchasesQuery.data, purchaseVoucherNoById]);

  const stockReportCard = (
    <Card id="printable-stock-report">
      <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
            <Boxes className="size-3.5 text-primary" />
            Stock Reports &amp; Movement Summary
          </CardTitle>
          <span className="rounded bg-secondary/70 px-1.5 py-0.5 text-[10px] text-muted-foreground">
            Opening: <strong className="text-foreground">{stockSummary.totalOpening}</strong> · In:{" "}
            <strong className="text-foreground">{stockSummary.totalIn}</strong> · Out:{" "}
            <strong className="text-foreground">{stockSummary.totalOut}</strong> · Sales Returns In:{" "}
            <strong className="text-emerald-700">{stockSummary.totalSalesReturnIn}</strong> · Purchase Returns Out:{" "}
            <strong className="text-rose-700">{stockSummary.totalPurchaseReturnOut}</strong> · Low:{" "}
            <strong className="text-amber-600">{stockSummary.lowStockCount}</strong> · Zero:{" "}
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
              onClick={() => startTransition(() => setStockFilter(filterMode))}
              className={cn(
                "rounded border px-2 py-0.5 text-[10px] font-semibold capitalize transition-none",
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
            onClick={() => triggerPrint("report")}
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
              <th className="py-1.5 pr-2 text-right">Purchase Returns Out</th>
              <th className="py-1.5 pr-2 text-right">Sales Returns In</th>
              <th className="py-1.5 pr-2 text-right">Sold Out</th>
              <th className="py-1.5 pr-2 text-right">Current Stock</th>
              <th className="py-1.5 pr-2 text-right">Buy Rate</th>
              <th className="py-1.5 pr-2 text-right">Stock Value</th>
              <th className="py-1.5 pr-2 text-right">Sales Value</th>
              <th className="py-1.5 pr-2 text-right">Status</th>
              {canManageItems && <th className="no-print py-1.5 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody>
            {filteredStockReport.length === 0 ? (
              <tr>
                <td
                  colSpan={canManageItems ? 13 : 12}
                  className="py-4 text-center text-muted-foreground"
                >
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
                  <td className="py-1.5 pr-2 text-right text-rose-700">
                    −{row.purchaseReturnOut} {row.unit}
                  </td>
                  <td className="py-1.5 pr-2 text-right text-emerald-700">
                    +{row.salesReturnIn} {row.unit}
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
                  <td className="py-1.5 pr-2 text-right">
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
                  {canManageItems && (
                    <td className="no-print py-1.5 text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => openEditStockModal(row.id)}
                        >
                          <Pencil className="mr-1 size-3" /> Edit
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={`Delete ${row.name}`}
                          title={`Delete ${row.name}`}
                          className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          disabled={deletingStockId === row.id}
                          onClick={() =>
                            handleDeleteStockItem({
                              id: row.id,
                              sku: row.sku,
                              name: row.name,
                            })
                          }
                        >
                          <Trash2 className="size-3" />
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );

  return (
    <div
      data-print-target={printTarget ?? undefined}
      className={cn(
        "space-y-2.5 text-[13px]",
        isReturnEntryPage && "mx-auto w-full max-w-4xl space-y-2 text-[11px]",
      )}
    >
      <style>{`
        @media print {
          body * {
            visibility: hidden !important;
          }
          [data-print-target="invoice"] #printable-invoice-sheet,
          [data-print-target="invoice"] #printable-invoice-sheet * {
            visibility: visible !important;
          }
          [data-print-target="invoice"] #printable-invoice-sheet {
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
          [data-print-target="report"] #printable-stock-report,
          [data-print-target="report"] #printable-stock-report * {
            visibility: visible !important;
          }
          [data-print-target="report"] #printable-stock-report {
            position: fixed !important;
            inset: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 20px !important;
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
          <h1
            className={cn(
              "font-display text-lg font-bold tracking-tight",
              isReturnEntryPage && "text-sm",
            )}
          >
            {pageTitle}
          </h1>
          <p className={cn("text-xs text-muted-foreground", isReturnEntryPage && "text-[10px]")}>
            {pageSubtitle}
          </p>
        </div>

        {!isStockMode && !isReturnEntryPage && (
          <div className="flex flex-wrap items-center gap-1.5">
            {currentPath === "/purchase" && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => navigate("/purchase/bills")}
                >
                  <ClipboardList className="mr-1 size-3.5" />
                  Purchase Bills
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 border-emerald-600/30 px-2.5 text-xs text-emerald-700 hover:bg-emerald-500/10 hover:text-emerald-800"
                  onClick={() => navigate("/purchase-return")}
                >
                  <RotateCcw className="mr-1 size-3.5" />
                  Purchase Return
                </Button>
              </>
            )}
            {isPurchaseBillsPage && (
              <Button
                type="button"
                variant={editingPurchaseId ? "outline" : "default"}
                size="sm"
                className="h-7 px-2.5 text-xs"
                onClick={() =>
                  editingPurchaseId ? resetPurchaseDraftForm(todayISO()) : navigate("/purchase")
                }
              >
                {editingPurchaseId ? (
                  <>
                    <ArrowLeft className="mr-1 size-3.5" />
                    Back to Bills
                  </>
                ) : (
                  <>
                    <Plus className="mr-1 size-3.5" />
                    New Purchase
                  </>
                )}
              </Button>
            )}
            {showPurchaseSection && !isPurchaseBillsPage && (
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
        {isSalesReturnPage && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => navigate("/sales")}
          >
            <ArrowLeft className="mr-1 size-3.5" />
            Back to Sales
          </Button>
        )}
        {isPurchaseReturnPage && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => navigate("/purchase")}
          >
            <ArrowLeft className="mr-1 size-3.5" />
            Back to Purchase
          </Button>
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

      {isStockMode && stockReportCard}

      {!isStockMode && !isSalesReturnPage && !isPurchaseBillsPage && (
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

      {!isStockMode && (
        <div
          className={cn(
            "no-print grid gap-3",
            isSalesReturnPage
              ? "grid-cols-1"
              : showSalesSection && showPurchaseSection
                ? "lg:grid-cols-2"
                : "grid-cols-1",
          )}
        >
          {showSalesSection && !isSalesReturnPage && (
            <div className="col-span-full flex w-full max-w-md rounded-xl border border-border bg-muted/40 p-1">
              <Button
                type="button"
                role="tab"
                aria-selected="true"
                variant="default"
                className="h-8 flex-1 text-xs"
                disabled={Boolean(editingProvisionId)}
                onClick={() => navigate("/sales")}
              >
                <ShoppingBag className="mr-1.5 size-3.5" />
                Sales Entry
              </Button>
              <Button
                type="button"
                role="tab"
                aria-selected="false"
                variant="ghost"
                className="h-8 flex-1 text-xs"
                disabled={Boolean(editingProvisionId)}
                onClick={() => navigate("/sales-return")}
              >
                <RotateCcw className="mr-1.5 size-3.5" />
                Sales Return
              </Button>
            </div>
          )}

          {showSalesSection && !isSalesReturnPage && (
            <Card className={cn(editingProvisionId && "ring-1 ring-amber-500/60")}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-2">
                <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                  <ShoppingBag className="size-3.5 text-primary" />
                  {editingProvisionId
                    ? `Editing Provision Bill ${editingProvisionVoucherNo ?? ""}`
                    : "New Customer Sales Bill"}
                </CardTitle>
                {editingProvisionId && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground"
                    onClick={() => resetSaleDraftForm(todayISO())}
                  >
                    <X className="mr-1 size-3" /> Cancel Edit
                  </Button>
                )}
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
                          onFocus={() => {
                            if (customerBlurTimeoutRef.current) {
                              window.clearTimeout(customerBlurTimeoutRef.current);
                            }
                            setCustomerDropdownOpen(true);
                          }}
                          onBlur={() => {
                            customerBlurTimeoutRef.current = window.setTimeout(() => {
                              setCustomerDropdownOpen(false);
                            }, 150);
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

                  <div className="space-y-0.5">
                    <Label className="text-[11px]">Sale Date (BS)</Label>
                    <NepaliCalendarDateInput
                      value={soldAt}
                      onChange={setSoldAt}
                      ariaLabel="Sale date"
                    />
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      {editingProvisionId ? (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSubmittingSaleOrProvision}
                            onClick={() => resetSaleDraftForm(todayISO())}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="submit"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSubmittingSaleOrProvision}
                          >
                            <ClipboardList className="mr-1 size-3.5" />
                            {updateProvisionMutation?.isPending
                              ? "Updating…"
                              : "Update Provision Bill"}
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSubmittingSaleOrProvision}
                            onClick={handleTransferToProvision}
                          >
                            <ClipboardList className="mr-1 size-3.5" />
                            {createProvisionMutation.isPending
                              ? "Transferring…"
                              : "Transfer to Provision Bill"}
                          </Button>
                          <Button
                            type="submit"
                            size="sm"
                            className="h-7 px-2.5 text-xs"
                            disabled={isSubmittingSaleOrProvision}
                          >
                            <FilePlus2 className="mr-1 size-3.5" />
                            {createSaleMutation.isPending ? "Saving…" : "Issue Sales Bill"}
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}

          {isPurchaseReturnPage && (
            <>
              <Card className="overflow-visible">
                <CardHeader className="border-b border-emerald-500/15 bg-gradient-to-r from-emerald-500/10 via-teal-500/5 to-transparent px-2.5 py-1.5">
                  <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                    <span className="rounded-md bg-emerald-500/15 p-1.5 text-emerald-700">
                      <RotateCcw className="size-3" />
                    </span>
                    Purchase Return Entry
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 p-2.5">
                  <div className="grid gap-1.5 sm:grid-cols-[minmax(0,1fr)_12rem]">
                    <div className="space-y-1">
                      <Label htmlFor="purchase-return-bill" className="text-[10px] font-medium">
                        Search purchase bill
                      </Label>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                        <Input
                          id="purchase-return-bill"
                          autoComplete="off"
                          role="combobox"
                          aria-autocomplete="list"
                          aria-expanded={purchaseReturnDropdownOpen}
                          aria-controls="purchase-return-bill-options"
                          value={
                            purchaseReturnDropdownOpen
                              ? purchaseReturnSearch
                              : returningPurchase
                                ? `${returningPurchase.purchaseNo} · ${returningPurchase.supplierName}`
                                : purchaseReturnSearch
                          }
                          onFocus={() => {
                            if (purchaseReturnBlurTimeoutRef.current) {
                              window.clearTimeout(purchaseReturnBlurTimeoutRef.current);
                            }
                            setPurchaseReturnSearch("");
                            setPurchaseReturnDropdownOpen(true);
                          }}
                          onBlur={() => {
                            purchaseReturnBlurTimeoutRef.current = window.setTimeout(() => {
                              setPurchaseReturnDropdownOpen(false);
                            }, 150);
                          }}
                          onChange={(e) => handlePurchaseReturnSearchChange(e.target.value)}
                          placeholder={
                            purchasesQuery.isLoading
                              ? "Loading purchase bills..."
                              : purchasesWithReturnableItems.length > 0
                                ? "Search by bill number or supplier"
                                : "No returnable bills"
                          }
                          disabled={
                            purchasesQuery.isLoading ||
                            createPurchaseReturnMutation.isPending ||
                            purchasesWithReturnableItems.length === 0
                          }
                          className="h-8 pl-8 text-xs"
                        />
                        {purchaseReturnDropdownOpen && (
                          <div
                            id="purchase-return-bill-options"
                            role="listbox"
                            aria-label="Purchase bills available for return"
                            className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg"
                          >
                            {purchasesQuery.isLoading ? (
                              <p className="px-3 py-2 text-xs text-muted-foreground">
                                Loading purchase bills...
                              </p>
                            ) : purchasesQuery.error ? (
                              <p className="px-3 py-2 text-xs text-destructive">
                                Could not load purchase bills: {purchasesQuery.error.message}
                              </p>
                            ) : matchingPurchaseReturnBills.length === 0 ? (
                              <p className="px-3 py-2 text-xs text-muted-foreground">
                                No matching returnable bills.
                              </p>
                            ) : (
                              matchingPurchaseReturnBills.map((bill) => (
                                <button
                                  key={bill.id}
                                  type="button"
                                  role="option"
                                  aria-selected={returningPurchaseId === bill.id}
                                  onMouseDown={(e) => e.preventDefault()}
                                  onClick={() => handleSelectPurchaseReturnBill(bill.id)}
                                  className="flex w-full items-center justify-between gap-3 rounded px-2.5 py-2 text-left hover:bg-accent"
                                >
                                  <span className="min-w-0">
                                    <span className="block truncate text-xs font-semibold">
                                      {bill.purchaseNo} · {bill.supplierName}
                                    </span>
                                    <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                                      {formatNepaliDate(bill.purchasedAt, { withBsSuffix: true })} ·{" "}
                                      {bill.paymentMethod === "bank"
                                        ? "Bank / QR"
                                        : bill.paymentMethod}
                                      {bill.returnedAmount > 0
                                        ? ` · Returned ${fmtMoney(bill.returnedAmount, currency)}`
                                        : ""}
                                    </span>
                                  </span>
                                  <span className="shrink-0 text-xs font-semibold">
                                    {fmtMoney(bill.total, currency)}
                                  </span>
                                </button>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[10px] font-medium">Return date (BS)</Label>
                      <BsDateInput
                        valueIso={purchaseReturnDate}
                        onChangeIso={setPurchaseReturnDate}
                        disabled={createPurchaseReturnMutation.isPending}
                      />
                    </div>
                  </div>

                  {returningPurchase ? (
                    <>
                      <div className="grid gap-1.5 rounded-md border border-border/70 bg-muted/30 p-2 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Supplier
                          </p>
                          <p className="mt-0.5 truncate text-xs font-semibold">
                            {returningPurchase.supplierName}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Bill date
                          </p>
                          <p className="mt-0.5 text-xs font-semibold">
                            {formatNepaliDate(returningPurchase.purchasedAt, { withBsSuffix: true })}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Payment mode
                          </p>
                          <p className="mt-0.5 text-xs font-semibold capitalize">
                            {returningPurchase.paymentMethod === "bank"
                              ? "Bank / QR"
                              : returningPurchase.paymentMethod}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            Bill total
                          </p>
                          <p className="mt-0.5 text-xs font-semibold">
                            {fmtMoney(returningPurchase.total, currency)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-emerald-500/20 bg-emerald-500/5 px-2 py-1.5 text-[10px] text-muted-foreground">
                        {returningPurchase.paymentMethod === "credit" ? (
                          <span>
                            Credit bill: return value reduces{" "}
                            <strong className="text-foreground">
                              {returningPurchase.supplierName}
                            </strong>
                            ’s balance.
                          </span>
                        ) : (
                          <span>
                            {returningPurchase.paymentMethod === "bank" ? "Bank" : "Cash"} bill:
                            refund is recorded back to{" "}
                            {returningPurchase.paymentMethod === "bank" ? "bank" : "cash"}.
                          </span>
                        )}
                        <span className="font-medium text-rose-700">
                          Returned items are deducted from stock.
                        </span>
                      </div>

                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <h3 className="text-[11px] font-semibold">Items on this bill</h3>
                          <span className="text-[10px] text-muted-foreground">
                            Adjust quantities to return
                          </span>
                        </div>
                        <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                          {returningPurchase.items.map((line) => {
                            const remaining = line.itemId
                              ? Math.max(0, line.quantity - line.returnedQuantity)
                              : 0;
                            return (
                              <div
                                key={line.id}
                                className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1.5 sm:grid-cols-[minmax(0,1fr)_5rem_5.5rem]"
                              >
                                <div className="min-w-0">
                                  <div className="truncate text-xs font-semibold">
                                    {line.itemName}
                                  </div>
                                  <div className="mt-0.5 text-[10px] text-muted-foreground">
                                    Purchased {line.quantity} {line.unit} · Returned{" "}
                                    {line.returnedQuantity} · {fmtMoney(line.unitCost, currency)} each
                                  </div>
                                </div>
                                <div className="hidden text-right text-[10px] text-muted-foreground sm:block">
                                  {line.itemId ? `${remaining} ${line.unit} left` : "Unavailable"}
                                </div>
                                <div className="space-y-0.5">
                                  <Label
                                    htmlFor={`purchase-return-qty-${line.id}`}
                                    className="text-[9px] font-medium"
                                  >
                                    Return qty
                                  </Label>
                                  <Input
                                    id={`purchase-return-qty-${line.id}`}
                                    type="number"
                                    min="0"
                                    max={remaining}
                                    step="1"
                                    value={purchaseReturnQuantities[line.id] ?? "0"}
                                    onChange={(e) =>
                                      setPurchaseReturnQuantities((prev) => ({
                                        ...prev,
                                        [line.id]: e.target.value,
                                      }))
                                    }
                                    className="h-7 text-right text-xs"
                                    disabled={
                                      remaining === 0 || createPurchaseReturnMutation.isPending
                                    }
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {purchaseReturnFormError && (
                        <p className="rounded-md border border-destructive/20 bg-destructive/5 px-2 py-1.5 text-[10px] text-destructive">
                          {purchaseReturnFormError}
                        </p>
                      )}

                      <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-2 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="text-[10px] text-muted-foreground">Return value</p>
                          <p className="font-display text-base font-bold">
                            {fmtMoney(purchaseReturnAmount, currency)}
                          </p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          className="h-7 bg-emerald-700 px-2.5 text-xs text-white hover:bg-emerald-800"
                          disabled={
                            createPurchaseReturnMutation.isPending ||
                            !returningPurchase.items.some(
                              (line) => (Number(purchaseReturnQuantities[line.id]) || 0) > 0,
                            )
                          }
                          onClick={submitPurchaseReturn}
                        >
                          <RotateCcw className="mr-1 size-3.5" />
                          {createPurchaseReturnMutation.isPending
                            ? "Recording..."
                            : "Issue Purchase Return"}
                        </Button>
                      </div>
                    </>
                  ) : null}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex-row items-center justify-between px-2.5 py-1.5">
                  <CardTitle className="text-xs font-semibold">Purchase Return History</CardTitle>
                  <span className="text-[10px] text-muted-foreground">
                    {purchaseReturnRows.length} returns
                  </span>
                </CardHeader>
                <CardContent className="max-h-40 overflow-auto px-2.5 pt-0 pb-2">
                  {purchaseReturnsQuery.isLoading ? (
                    <p className="py-3 text-center text-[10px] text-muted-foreground">
                      Loading purchase returns…
                    </p>
                  ) : purchaseReturnsQuery.error ? (
                    <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-[10px] text-destructive">
                      Could not load purchase returns: {purchaseReturnsQuery.error.message}
                    </p>
                  ) : purchaseReturnRows.length === 0 ? (
                    <p className="py-3 text-center text-[10px] text-muted-foreground">
                      No purchase returns have been recorded yet.
                    </p>
                  ) : (
                    <table
                      className={`w-full ${canDeleteReturns ? "min-w-[680px]" : "min-w-[640px]"} text-left text-[10px]`}
                    >
                      <thead>
                        <tr className="border-b text-[10px] uppercase tracking-wide text-muted-foreground">
                          <th className="py-1 pr-2">Serial No.</th>
                          <th className="py-1 pr-2">Date (BS)</th>
                          <th className="py-1 pr-2">Against Bill</th>
                          <th className="py-1 pr-2">Supplier</th>
                          <th className="py-1 pr-2">Items Returned</th>
                          <th className="py-1 pr-2">Refund</th>
                          <th className="py-1 pr-2 text-right">Amount</th>
                          {canDeleteReturns && <th className="py-1 text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {purchaseReturnRows.map((returned, index) => (
                          <tr key={returned.id} className="border-b border-border/50 align-top">
                            <td className="py-1 pr-2 font-semibold text-emerald-700">
                              {formatPurchaseReturnSerial(returned.returnNo, index)}
                            </td>
                            <td className="py-1 pr-2 whitespace-nowrap">
                              {formatNepaliDate(returned.returnedAt, { withBsSuffix: true })}
                            </td>
                            <td className="py-1 pr-2 font-mono">{returned.purchaseNo || "—"}</td>
                            <td className="py-1 pr-2">{returned.supplierName}</td>
                            <td className="max-w-56 py-1 pr-2">
                              {returned.items
                                .map(
                                  (item) =>
                                    `${item.itemName} × ${item.quantity} ${item.unit}`,
                                )
                                .join(", ") || "—"}
                            </td>
                            <td className="py-1 pr-2 capitalize">
                              {returned.refundMethod === "credit"
                                ? "Credit"
                                : returned.refundMethod === "bank"
                                  ? "Bank"
                                  : "Cash"}
                            </td>
                            <td className="py-1 pr-2 text-right font-semibold whitespace-nowrap">
                              {fmtMoney(returned.total, currency)}
                            </td>
                            {canDeleteReturns && (
                              <td className="py-1 text-right">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="size-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  aria-label={`Delete purchase return ${returned.returnNo}`}
                                  title="Delete purchase return"
                                  disabled={deletePurchaseReturnMutation.isPending}
                                  onClick={() => handleDeletePurchaseReturn(returned)}
                                >
                                  <Trash2
                                    className={`size-3 ${
                                      deletingPurchaseReturnId === returned.id ? "animate-pulse" : ""
                                    }`}
                                  />
                                </Button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>
            </>
          )}

          {showSalesSection && isSalesReturnPage && (
            <Card className="overflow-visible">
              <CardHeader className="border-b border-amber-500/15 bg-gradient-to-r from-amber-500/10 via-orange-500/5 to-transparent px-2.5 py-1.5">
                <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                  <span className="rounded-md bg-amber-500/15 p-1.5 text-amber-700">
                    <RotateCcw className="size-3" />
                  </span>
                  Sales Return Entry
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 p-2.5">
                <div className="grid gap-1.5 sm:grid-cols-[minmax(0,1fr)_9rem]">
                  <div className="space-y-1">
                    <Label htmlFor="sales-return-bill" className="text-[10px] font-medium">
                      Search sales bill
                    </Label>
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
                      <Input
                        id="sales-return-bill"
                        autoComplete="off"
                        role="combobox"
                        aria-autocomplete="list"
                        aria-expanded={salesReturnDropdownOpen}
                        aria-controls="sales-return-bill-options"
                        value={
                          salesReturnDropdownOpen
                            ? salesReturnSearch
                            : returningSale
                              ? `${returningSale.salesNo} · ${returningSale.customerName}`
                              : salesReturnSearch
                        }
                        onFocus={() => {
                          if (salesReturnBlurTimeoutRef.current) {
                            window.clearTimeout(salesReturnBlurTimeoutRef.current);
                          }
                          setSalesReturnSearch("");
                          setSalesReturnDropdownOpen(true);
                        }}
                        onBlur={() => {
                          salesReturnBlurTimeoutRef.current = window.setTimeout(() => {
                            setSalesReturnDropdownOpen(false);
                          }, 150);
                        }}
                        onChange={(e) => handleSalesReturnSearchChange(e.target.value)}
                        placeholder={
                          salesQuery.isLoading
                            ? "Loading sales bills..."
                            : salesWithReturnableItems.length > 0
                              ? "Search by bill number or customer"
                              : "No returnable bills"
                        }
                        disabled={
                          salesQuery.isLoading ||
                          createSalesReturnMutation.isPending ||
                          salesWithReturnableItems.length === 0
                        }
                        className="h-8 pl-8 text-xs"
                      />
                      {salesReturnDropdownOpen && (
                        <div
                          id="sales-return-bill-options"
                          role="listbox"
                          aria-label="Sales bills available for return"
                          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg"
                        >
                          {salesQuery.isLoading ? (
                            <p className="px-3 py-2 text-xs text-muted-foreground">
                              Loading sales bills...
                            </p>
                          ) : matchingSalesReturnBills.length === 0 ? (
                            <p className="px-3 py-2 text-xs text-muted-foreground">
                              No matching returnable bills.
                            </p>
                          ) : (
                            matchingSalesReturnBills.map((bill) => (
                              <button
                                key={bill.id}
                                type="button"
                                role="option"
                                aria-selected={returningSalesId === bill.id}
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={() => handleSelectSalesReturnBill(bill.id)}
                                className="flex w-full items-center justify-between gap-3 rounded px-2.5 py-2 text-left hover:bg-accent"
                              >
                                <span className="min-w-0">
                                  <span className="block truncate text-xs font-semibold">
                                    {bill.salesNo} · {bill.customerName}
                                  </span>
                                  <span className="mt-0.5 block truncate text-[10px] text-muted-foreground">
                                    {formatNepaliDate(bill.soldAt, { withBsSuffix: true })} ·{" "}
                                    {bill.paymentMethod === "bank"
                                      ? "Bank / QR"
                                      : bill.paymentMethod}
                                    {bill.returnedAmount > 0
                                      ? ` · Returned ${fmtMoney(bill.returnedAmount, currency)}`
                                      : ""}
                                  </span>
                                </span>
                                <span className="shrink-0 text-xs font-semibold">
                                  {fmtMoney(bill.total, currency)}
                                </span>
                              </button>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label className="text-[10px] font-medium">
                      Return date (BS)
                    </Label>
                    <BsDateInput
                      valueIso={returnDate}
                      onChangeIso={setReturnDate}
                      disabled={createSalesReturnMutation.isPending}
                    />
                  </div>
                </div>

                {returningSale ? (
                  <>
                    <div className="grid gap-1.5 rounded-md border border-border/70 bg-muted/30 p-2 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Customer
                        </p>
                        <p className="mt-0.5 truncate text-xs font-semibold">
                          {returningSale.customerName}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Bill date
                        </p>
                        <p className="mt-0.5 text-[10px] font-semibold">
                          {formatNepaliDate(returningSale.soldAt, { withBsSuffix: true })}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Payment mode
                        </p>
                        <p className="mt-0.5 text-xs font-semibold capitalize">
                          {returningSale.paymentMethod === "bank"
                            ? "Bank / QR"
                            : returningSale.paymentMethod}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          Bill total
                        </p>
                        <p className="mt-0.5 text-xs font-semibold">
                          {fmtMoney(returningSale.total, currency)}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-[10px] text-muted-foreground">
                      {returningSale.paymentMethod === "credit" ? (
                        <span>
                          Credit bill: return value reduces{" "}
                          <strong className="text-foreground">
                            {returningSale.customerName}
                          </strong>
                          ’s balance.
                        </span>
                      ) : (
                        <span>
                          {returningSale.paymentMethod === "bank" ? "Bank" : "Cash"} bill: refund
                          returns to {returningSale.paymentMethod === "bank" ? "bank" : "cash"}.
                        </span>
                      )}
                      <span className="font-medium text-emerald-700">Returned items go back to stock.</span>
                    </div>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <h3 className="text-[11px] font-semibold">Items on this bill</h3>
                        <span className="text-[10px] text-muted-foreground">
                          Adjust quantities to return
                        </span>
                      </div>
                      <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                        {returningSale.items.map((line) => {
                          const remaining = line.itemId
                            ? Math.max(0, line.quantity - line.returnedQuantity)
                            : 0;
                          return (
                            <div
                              key={line.id}
                              className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-1.5 rounded-md border border-border/70 bg-card px-2 py-1.5 sm:grid-cols-[minmax(0,1fr)_5rem_5.5rem]"
                            >
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold">{line.itemName}</div>
                                <div className="mt-0.5 text-[10px] text-muted-foreground">
                                  Sold {line.quantity} {line.unit} · Returned {line.returnedQuantity}{" "}
                                  · {fmtMoney(line.unitPrice, currency)} each
                                  {!line.itemId && (
                                    <span className="ml-1 text-destructive">
                                      · Not linked to inventory
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="hidden text-right text-[10px] text-muted-foreground sm:block">
                                {line.itemId ? `${remaining} ${line.unit} left` : "Unavailable"}
                              </div>
                              <div className="space-y-1">
                                <Label
                                  htmlFor={`return-qty-${line.id}`}
                                  className="text-[9px] font-medium"
                                >
                                  Return qty
                                </Label>
                                <Input
                                  id={`return-qty-${line.id}`}
                                  type="number"
                                  min="0"
                                  max={remaining}
                                  step="1"
                                  value={returnQuantities[line.id] ?? "0"}
                                  onChange={(e) =>
                                    setReturnQuantities((prev) => ({
                                      ...prev,
                                      [line.id]: e.target.value,
                                    }))
                                  }
                                  className="h-7 text-right text-xs"
                                  disabled={remaining === 0 || createSalesReturnMutation.isPending}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-0.5">
                      <Label htmlFor="sales-return-remarks" className="text-[10px] font-medium">
                        Remarks
                      </Label>
                      <textarea
                        id="sales-return-remarks"
                        value={returnRemarks}
                        onChange={(e) => setReturnRemarks(e.target.value)}
                        maxLength={1000}
                        rows={1}
                        placeholder="Reason or additional details for this return..."
                        disabled={createSalesReturnMutation.isPending}
                        className="w-full resize-y rounded-md border border-input bg-background px-2 py-1.5 text-xs shadow-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-60"
                      />
                    </div>

                    {returnFormError && (
                      <p className="rounded-md border border-destructive/20 bg-destructive/5 px-2 py-1.5 text-[10px] text-destructive">
                        {returnFormError}
                      </p>
                    )}

                    <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-2 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <p className="text-[10px] text-muted-foreground">Return value</p>
                        <p className="font-display text-base font-bold">
                          {fmtMoney(returnAmount, currency)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        className="h-7 px-2.5 text-xs bg-amber-600 text-white hover:bg-amber-700"
                        disabled={
                          createSalesReturnMutation.isPending ||
                          !returningSale.items.some(
                            (line) => (Number(returnQuantities[line.id]) || 0) > 0,
                          )
                        }
                        onClick={submitSalesReturn}
                      >
                        <RotateCcw className="mr-2 size-4" />
                        {createSalesReturnMutation.isPending
                          ? "Issuing..."
                          : "Issue Sales Return"}
                      </Button>
                    </div>
                  </>
                ) : null}
              </CardContent>
            </Card>
          )}

          {showSalesSection && isSalesReturnPage && (
            <Card>
              <CardHeader className="flex-row items-center justify-between px-2.5 py-1.5">
                <CardTitle className="text-xs font-semibold">Sales Return History</CardTitle>
                <span className="text-[10px] text-muted-foreground">
                  {salesReturnRows.length} returns
                </span>
              </CardHeader>
              <CardContent className="max-h-40 overflow-auto px-2.5 pt-0 pb-2">
                {salesReturnsQuery.isLoading ? (
                  <p className="py-3 text-center text-[10px] text-muted-foreground">
                    Loading sales returns…
                  </p>
                ) : salesReturnsQuery.error ? (
                  <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                    Could not load sales returns: {salesReturnsQuery.error.message}
                  </p>
                ) : salesReturnRows.length === 0 ? (
                  <p className="py-3 text-center text-[10px] text-muted-foreground">
                    No sales returns have been recorded yet.
                  </p>
                ) : (
                  <table
                    className={`w-full ${canDeleteReturns ? "min-w-[720px]" : "min-w-[680px]"} text-left text-[10px]`}
                  >
                    <thead>
                      <tr className="border-b text-[10px] uppercase tracking-wide text-muted-foreground">
                        <th className="py-1 pr-2">Serial No.</th>
                        <th className="py-1 pr-2">Date</th>
                        <th className="py-1 pr-2">Against Bill</th>
                        <th className="py-1 pr-2">Customer</th>
                        <th className="py-1 pr-2">Items Returned</th>
                        <th className="py-1 pr-2">Refund</th>
                        <th className="py-1 pr-2 text-right">Amount</th>
                        <th className="py-1">Remarks</th>
                        {canDeleteReturns && <th className="py-1 text-right">Action</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {salesReturnRows.map((returned, index) => (
                        <tr key={returned.id} className="border-b border-border/50 align-top">
                          <td className="py-1 pr-2 font-semibold text-amber-700">
                            {formatSalesReturnSerial(returned.returnNo, index)}
                          </td>
                          <td className="py-1 pr-2 whitespace-nowrap">
                            {formatNepaliDate(returned.returnedAt, { withBsSuffix: true })}
                          </td>
                          <td className="py-1 pr-2 font-mono">{returned.salesNo || "—"}</td>
                          <td className="py-1 pr-2">{returned.customerName}</td>
                          <td className="max-w-56 py-1 pr-2">
                            {returned.items
                              .map((item) => `${item.itemName} × ${item.quantity} ${item.unit}`)
                              .join(", ") || "—"}
                          </td>
                          <td className="py-1 pr-2 capitalize">
                            {returned.refundMethod === "credit"
                              ? "Credit"
                              : returned.refundMethod === "bank"
                                ? "Bank"
                                : "Cash"}
                          </td>
                          <td className="py-1 pr-2 text-right font-semibold whitespace-nowrap">
                            {fmtMoney(returned.total, currency)}
                          </td>
                          <td className="max-w-48 py-1 text-muted-foreground">
                            {returned.notes || "—"}
                          </td>
                          {canDeleteReturns && (
                            <td className="py-1 text-right">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="size-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                aria-label={`Delete sales return ${returned.returnNo}`}
                                title="Delete sales return"
                                disabled={deleteSalesReturnMutation.isPending}
                                onClick={() => handleDeleteSalesReturn(returned)}
                              >
                                <Trash2
                                  className={`size-3 ${
                                    deletingSalesReturnId === returned.id ? "animate-pulse" : ""
                                  }`}
                                />
                              </Button>
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </CardContent>
            </Card>
          )}

          {showPurchaseSection && (
            <Card className={cn(editingPurchaseId && "ring-1 ring-amber-500/60")}>
              <CardHeader className="flex flex-row items-center justify-between gap-2 px-3.5 py-2">
                <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
                  <PackagePlus className="size-3.5 text-primary" />
                  {editingPurchaseId
                    ? `Editing Purchase Bill ${editingPurchaseVoucherNo ?? ""}`
                    : "New Supplier Purchase Bill"}
                </CardTitle>
                <div className="flex items-center gap-2">
                  {editingPurchaseId && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground"
                      onClick={() => resetPurchaseDraftForm(todayISO())}
                    >
                      <X className="mr-1 size-3" /> Cancel Edit
                    </Button>
                  )}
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
                </div>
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
                        onFocus={() => {
                          if (supplierBlurTimeoutRef.current) {
                            window.clearTimeout(supplierBlurTimeoutRef.current);
                          }
                          setSupplierDropdownOpen(true);
                        }}
                        onBlur={() => {
                          supplierBlurTimeoutRef.current = window.setTimeout(() => {
                            setSupplierDropdownOpen(false);
                          }, 150);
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
                      <NepaliCalendarDateInput
                        value={purchasedAt}
                        onChange={setPurchasedAt}
                        ariaLabel="Purchase bill date"
                      />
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
                    <div className="flex flex-wrap items-center gap-1.5">
                      {editingPurchaseId && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2.5 text-xs"
                          disabled={isSubmittingPurchase}
                          onClick={() => resetPurchaseDraftForm(todayISO())}
                        >
                          Cancel
                        </Button>
                      )}
                      <Button
                        type="submit"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={isSubmittingPurchase}
                      >
                        <PackagePlus className="mr-1 size-3.5" />
                        {isSubmittingPurchase
                          ? editingPurchaseId
                            ? "Updating…"
                            : "Saving…"
                          : editingPurchaseId
                            ? "Update Purchase Bill"
                            : "Record Purchase Bill"}
                      </Button>
                    </div>
                  </div>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {showSalesSection && !isSalesReturnPage && !hideProvisionBills && (
        <Card className="no-print">
          <CardHeader className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold">
              <ClipboardList className="size-3.5 text-primary" />
              Provision Bills ({openProvisionBills.length} Open
              {!isStaffUser ? ` · ${roleVisibleProvisions.length} Total` : ""})
            </CardTitle>

            <div className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label="Filter provision bills by customer or patient"
                value={provisionPatientFilter}
                onChange={(e) => {
                  const nextKey = e.target.value;
                  startTransition(() => {
                    setProvisionPatientFilter(nextKey);
                    if (nextKey !== "all") {
                      const partyOpenIds = openProvisionBills
                        .filter((p) => {
                          const key =
                            (p as { patientId?: string | null }).patientId ||
                            normalizePartyKey(p.customerName || "unknown");
                          return key === nextKey;
                        })
                        .map((p) => p.id);
                      setSelectedProvisionIds(partyOpenIds);
                    } else {
                      setSelectedProvisionIds([]);
                    }
                  });
                }}
                className="h-6 rounded-md border border-input bg-background px-2 text-[11px]"
              >
                <option value="all">All Customers ({openProvisionBills.length} Open)</option>
                {openProvisionParties.map((pt) => (
                  <option key={pt.key} value={pt.key}>
                    {pt.label} ({pt.count} open · {fmtMoney(pt.total, currency)})
                  </option>
                ))}
              </select>

              {openProvisionBills.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={handleSelectAllOpenForFilter}
                >
                  <CheckSquare className="mr-1 size-3" />
                  Select Open
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                className="h-6 px-2.5 text-[11px]"
                disabled={
                  selectedProvisionIds.length === 0 && provisionPatientFilter === "all"
                }
                onClick={openConsolidateModal}
              >
                <FilePlus2 className="mr-1 size-3" />
                Consolidate Bill (
                {selectedProvisionIds.length > 0
                  ? `${selectedProvisionIds.length} → 1 Bill`
                  : "1 Final Bill"}
                )
              </Button>
            </div>
          </CardHeader>
          <CardContent className="max-h-56 overflow-y-auto overflow-x-auto px-3.5 pt-0 pb-2.5">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b text-[11px] text-muted-foreground">
                  <th className="w-7 py-1 pr-2">Sel</th>
                  <th className="py-1 pr-2">Provision / PRV #</th>
                  <th className="py-1 pr-2">Customer / Patient</th>
                  <th className="py-1 pr-2">Items</th>
                  <th className="py-1 pr-2 text-right">Total</th>
                  <th className="py-1 pr-2 text-right">Status</th>
                  <th className="py-1 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {visibleProvisionBills.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-3 text-center text-muted-foreground">
                      {isStaffUser
                        ? "No open provision bills pending transfer. Use “Transfer to Provision Bill” above to hold stock."
                        : 'No provision bills yet. Use "Transfer to Provision Bill" above to hold stock before issuing a final sales bill.'}
                    </td>
                  </tr>
                ) : (
                  visibleProvisionBills.map((prov) => {
                    const prvNo =
                      provisionVoucherNoById.get(prov.id) ??
                      formatTypedVoucherNo(prov.provisionNo, "PRV");
                    const isOpen = !isProvisionTransferredToBill(prov as Record<string, unknown>);
                    const isSelected = selectedProvisionIdSet.has(prov.id);
                    const isEditingThis = editingProvisionId === prov.id;
                    const isIssuingThis =
                      issuingProvisionId === prov.id && issueSaleFromProvisionMutation.isPending;
                    const isDeletingThis =
                      deletingProvisionId === prov.id &&
                      Boolean(deleteProvisionMutation?.isPending);
                    const itemSummary = Array.isArray(prov.items)
                      ? prov.items
                          .map((it) => {
                            const rec = it as Record<string, unknown>;
                            const label = String(rec.itemName ?? rec.name ?? "Item");
                            const qty = Number(rec.quantity ?? 0) || 0;
                            return `${label} × ${qty}`;
                          })
                          .join(", ")
                      : "";

                    return (
                      <tr
                        key={prov.id}
                        className={cn(
                          "border-b border-border/50",
                          isSelected && "bg-primary/5",
                          isEditingThis && "bg-amber-500/10",
                        )}
                      >
                        <td className="py-1 pr-2">
                          {isOpen ? (
                            <input
                              type="checkbox"
                              aria-label={`Select provision bill ${prov.provisionNo}`}
                              checked={isSelected}
                              onChange={() => toggleProvisionSelection(prov.id)}
                              className="size-3.5 rounded border-input accent-primary"
                            />
                          ) : (
                            <span className="text-[10px] text-muted-foreground">—</span>
                          )}
                        </td>
                        <td className="py-1 pr-2 font-mono text-[11px]">
                          <div>{prov.provisionNo}</div>
                          <div className="text-[10px] text-muted-foreground">{prvNo}</div>
                        </td>
                        <td className="py-1 pr-2 font-medium">
                          <div>
                            {prov.customerCode ? `${prov.customerCode} · ` : ""}
                            {prov.customerName}
                          </div>
                          <div className="text-[10px] text-muted-foreground">
                            {formatNepaliDate(prov.provisionedAt, { withBsSuffix: false })}
                          </div>
                        </td>
                        <td className="max-w-xs truncate py-1 pr-2 text-[11px] text-muted-foreground">
                          {itemSummary || "—"}
                        </td>
                        <td className="py-1 pr-2 text-right font-semibold">
                          {fmtMoney(prov.total, currency)}
                        </td>
                        <td className="py-1 pr-2 text-right">
                          <span
                            className={cn(
                              "inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-semibold",
                              isOpen
                                ? "bg-amber-500/15 text-amber-800 dark:text-amber-200"
                                : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                            )}
                          >
                            {isOpen ? "Open" : "Issued"}
                          </span>
                        </td>
                        <td className="py-1 text-right">
                          <div className="inline-flex items-center gap-1">
                            {isOpen && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  className="h-6 px-2 text-[11px]"
                                  disabled={isIssuingThis || isDeletingThis}
                                  onClick={() =>
                                    handleIssueSalesBillFromProvision(prov.id, prov.paymentMethod)
                                  }
                                >
                                  <FilePlus2 className="mr-1 size-3" />
                                  {isIssuingThis ? "Issuing…" : "Issue Sales Bill"}
                                </Button>
                                <Button
                                  type="button"
                                  variant={isEditingThis ? "secondary" : "outline"}
                                  size="sm"
                                  className="h-6 px-1.5 text-[11px]"
                                  aria-label={`Edit provision bill ${prov.provisionNo}`}
                                  title={`Edit ${prov.provisionNo}`}
                                  disabled={isIssuingThis || isDeletingThis}
                                  onClick={() => handleStartEditProvision(prov)}
                                >
                                  <Pencil className="mr-1 size-3" /> Edit
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Delete provision bill ${prov.provisionNo}`}
                                  title={`Delete ${prov.provisionNo}`}
                                  className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  disabled={
                                    isDeletingThis ||
                                    isIssuingThis ||
                                    Boolean(deleteProvisionMutation?.isPending)
                                  }
                                  onClick={() => handleDeleteProvision(prov)}
                                >
                                  <Trash2
                                    className={cn("size-3", isDeletingThis && "animate-pulse")}
                                  />
                                </Button>
                              </>
                            )}
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-6 px-1.5 text-[11px]"
                              onClick={() => setActiveInvoice(buildProvisionInvoice(prov))}
                            >
                              <Eye className="mr-1 size-3" /> Bill
                            </Button>
                          </div>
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
                      <th className="py-1 pr-2 text-right">Live Stock</th>
                      {canManageItems && <th className="py-1 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr>
                        <td
                          colSpan={canManageItems ? 5 : 4}
                          className="py-3 text-center text-muted-foreground"
                        >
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
                            <td className="py-1 pr-2 text-right">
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
                            {canManageItems && (
                              <td className="py-1 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-6 px-1.5 text-[10px]"
                                    onClick={() => openEditStockModal(it.id)}
                                  >
                                    <Pencil className="mr-1 size-3" /> Edit
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Delete ${it.name}`}
                                    title={`Delete ${it.name}`}
                                    className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    disabled={deletingStockId === it.id}
                                    onClick={() =>
                                      handleDeleteStockItem({
                                        id: it.id,
                                        sku: String(it.sku ?? ""),
                                        name: it.name,
                                      })
                                    }
                                  >
                                    <Trash2 className="size-3" />
                                  </Button>
                                </div>
                              </td>
                            )}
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
          {showSalesSection && !isSalesReturnPage && !hideRecentSalesBills && (
            <Card>
              <CardHeader className="flex flex-col gap-2 px-3.5 py-2">
                <div>
                  <CardTitle className="text-xs font-semibold">Sales Bills</CardTitle>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {filteredSalesBills.length} of {(salesQuery.data ?? []).length} bills · Bill
                    {" "}total: {fmtMoney(filteredSalesBillTotal, currency)}
                  </p>
                </div>
                <div className="grid w-full grid-cols-1 items-end gap-1.5 sm:grid-cols-2">
                  <label className="relative col-span-1 block min-w-0 sm:col-span-2">
                    <span className="sr-only">Search sales bills</span>
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={salesBillSearch}
                      onChange={(event) => setSalesBillSearch(event.currentTarget.value)}
                      placeholder="Search sales no. or customer"
                      className="h-8 rounded-lg bg-card pl-8 text-[0.68rem]"
                      aria-label="Search sales number or customer name"
                    />
                  </label>
                  <label className="block min-w-0">
                    <span className="mb-0.5 flex items-center gap-1 text-[9px] font-semibold text-muted-foreground">
                      <CalendarDays className="size-3" /> From (BS)
                    </span>
                    <NepaliCalendarDateInput
                      value={salesBillsStartDate}
                      onChange={setSalesBillsStartDate}
                      max={salesBillsEndDate || undefined}
                      allowEmpty
                      ariaLabel="Sales bills from date"
                    />
                  </label>
                  <label className="block min-w-0">
                    <span className="mb-0.5 block text-[9px] font-semibold text-muted-foreground">
                      To (BS)
                    </span>
                    <NepaliCalendarDateInput
                      value={salesBillsEndDate}
                      onChange={setSalesBillsEndDate}
                      min={salesBillsStartDate || undefined}
                      allowEmpty
                      align="end"
                      ariaLabel="Sales bills to date"
                    />
                  </label>
                  {(salesBillSearch || salesBillsStartDate || salesBillsEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSalesBillSearch("");
                        setSalesBillsStartDate("");
                        setSalesBillsEndDate("");
                      }}
                      className="col-span-1 inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-border bg-card px-2 text-[10px] font-semibold text-muted-foreground transition-colors hover:text-foreground sm:col-span-2"
                      aria-label="Clear sales bill search and date range"
                    >
                      <X className="size-3" />
                      Clear
                    </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="max-h-56 overflow-y-auto overflow-x-auto px-3.5 pt-0 pb-2.5">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b text-[11px] text-muted-foreground">
                      <th className="py-1 pr-2">Bill / SV #</th>
                      <th className="py-1 pr-2">Customer</th>
                      <th className="py-1 pr-2 text-right">Total</th>
                      <th className="py-1 pr-2 text-right">Due</th>
                      <th className="py-1 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSalesBills.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-3 text-center text-muted-foreground">
                          {(salesQuery.data ?? []).length === 0
                            ? "No sales bills yet."
                            : "No sales bills match your filters."}
                        </td>
                      </tr>
                    ) : (
                      filteredSalesBills.map((b) => {
                        const svNo =
                          salesVoucherNoById.get(b.id) ?? formatTypedVoucherNo(b.salesNo, "SV");
                        const isDeletingThis =
                          deletingSalesId === b.id && deleteSalesBillMutation.isPending;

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
                              {b.returnedAmount > 0 && (
                                <div className="text-[10px] font-medium text-amber-700">
                                  Returned {fmtMoney(b.returnedAmount, currency)}
                                </div>
                              )}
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
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="h-6 px-1.5 text-[11px]"
                                  onClick={() => setActiveInvoice(buildSaleInvoice(b))}
                                >
                                  <Eye className="mr-1 size-3" /> Bill
                                </Button>
                                {canDeleteSalesBill && (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Delete sales bill ${b.salesNo}`}
                                    title={`Delete ${b.salesNo}`}
                                    className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    disabled={isDeletingThis || deleteSalesBillMutation.isPending}
                                    onClick={() => handleDeleteSalesBill(b)}
                                  >
                                    <Trash2
                                      className={cn("size-3", isDeletingThis && "animate-pulse")}
                                    />
                                  </Button>
                                )}
                              </div>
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

          {showPurchaseBills && (
            <Card>
              <CardHeader className="flex flex-col gap-2 px-3.5 py-2 sm:flex-row sm:items-end sm:justify-between">
                <div className="shrink-0">
                  <CardTitle className="text-xs font-semibold">Purchase Bills</CardTitle>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {filteredPurchaseBills.length} of {(purchasesQuery.data ?? []).length} bills ·
                    {" "}Bill total: {fmtMoney(filteredPurchaseBillTotal, currency)}
                  </p>
                </div>
                <div className="grid w-full grid-cols-2 items-end gap-1.5 sm:w-auto sm:grid-cols-[minmax(11rem,15rem)_minmax(10rem,12rem)_minmax(10rem,12rem)_auto]">
                  <label className="relative col-span-2 block min-w-0 sm:col-span-1">
                    <span className="sr-only">Search purchase bills</span>
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={purchaseBillSearch}
                      onChange={(event) => setPurchaseBillSearch(event.currentTarget.value)}
                      placeholder="Search purchase no., bill no. or party"
                      className="h-8 rounded-lg bg-card pl-8 text-[0.68rem]"
                      aria-label="Search purchase number, party bill number or party name"
                    />
                  </label>
                  <label className="block min-w-0">
                    <span className="mb-0.5 flex items-center gap-1 text-[9px] font-semibold text-muted-foreground">
                      <CalendarDays className="size-3" /> From (BS)
                    </span>
                    <NepaliCalendarDateInput
                      value={purchaseBillsStartDate}
                      onChange={setPurchaseBillsStartDate}
                      max={purchaseBillsEndDate || undefined}
                      allowEmpty
                      ariaLabel="Purchase bills from date"
                    />
                  </label>
                  <label className="block min-w-0">
                    <span className="mb-0.5 block text-[9px] font-semibold text-muted-foreground">
                      To (BS)
                    </span>
                    <NepaliCalendarDateInput
                      value={purchaseBillsEndDate}
                      onChange={setPurchaseBillsEndDate}
                      min={purchaseBillsStartDate || undefined}
                      allowEmpty
                      align="end"
                      ariaLabel="Purchase bills to date"
                    />
                  </label>
                  {(purchaseBillSearch || purchaseBillsStartDate || purchaseBillsEndDate) && (
                    <button
                      type="button"
                      onClick={() => {
                        setPurchaseBillSearch("");
                        setPurchaseBillsStartDate("");
                        setPurchaseBillsEndDate("");
                      }}
                      className="col-span-2 inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-border bg-card px-2 text-[10px] font-semibold text-muted-foreground transition-colors hover:text-foreground sm:col-span-1"
                      aria-label="Clear purchase bill search and date range"
                    >
                      <X className="size-3" />
                      Clear
                    </button>
                  )}
                </div>
              </CardHeader>
              <CardContent className="overflow-x-auto px-3.5 pt-0 pb-2.5">
                {purchasesQuery.isLoading && (
                  <div className="py-2">
                    <SkeletonList rows={4} />
                  </div>
                )}
                {purchasesQuery.isError && (
                  <ErrorState message={purchasesQuery.error.message} onRetry={() => purchasesQuery.refetch()} />
                )}
                {purchasesQuery.data && (
                  filteredPurchaseBills.length === 0 ? (
                    <div className="py-8 text-center">
                      <p className="text-xs font-semibold text-foreground">
                        {purchasesQuery.data.length === 0
                          ? "No purchase bills yet."
                          : "No purchase bills match your filters."}
                      </p>
                      {purchasesQuery.data.length > 0 && (
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          Try another search term or date range.
                        </p>
                      )}
                    </div>
                  ) : (
                    <table className="w-full min-w-[880px] text-left text-xs">
                      <thead>
                        <tr className="border-b text-[11px] text-muted-foreground">
                          <th className="py-1.5 pr-2">Date</th>
                          <th className="py-1.5 pr-2">Purchase No.</th>
                          <th className="py-1.5 pr-2">Party Bill No.</th>
                          <th className="py-1.5 pr-2">Party Name</th>
                          <th className="py-1.5 pr-2 text-right">Amount</th>
                          <th className="py-1.5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredPurchaseBills.map((b) => {
                          const isEditingThis = editingPurchaseId === b.id;
                          const isDeletingThis =
                            deletingPurchaseId === b.id &&
                            Boolean(deletePurchaseMutation?.isPending);

                          return (
                            <tr
                              key={b.id}
                              className={cn(
                                "border-b border-border/50",
                                isEditingThis && "bg-amber-500/10",
                              )}
                            >
                              <td className="whitespace-nowrap py-1.5 pr-2 text-[11px]">
                                {formatNepaliDate(b.purchasedAt, { withBsSuffix: true })}
                              </td>
                              <td className="py-1.5 pr-2 font-mono text-[11px]">{b.purchaseNo}</td>
                              <td className="py-1.5 pr-2 font-mono text-[11px]">
                                {b.supplierInvoiceNo || "—"}
                              </td>
                              <td className="py-1.5 pr-2 font-medium">{b.supplierName}</td>
                              <td className="py-1.5 pr-2 text-right font-semibold">
                                {fmtMoney(b.total, currency)}
                                {b.returnedAmount > 0 && (
                                  <div className="text-[10px] font-medium text-emerald-700">
                                    Returned {fmtMoney(b.returnedAmount, currency)}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 text-right">
                                <div className="inline-flex items-center gap-1">
                                  {b.items.some(
                                    (item) =>
                                      Boolean(item.itemId) && item.quantity > item.returnedQuantity,
                                  ) && (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="h-6 px-1.5 text-[11px] text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                                      onClick={() => choosePurchaseBillForReturn(b)}
                                    >
                                      <RotateCcw className="mr-1 size-3" /> Return
                                    </Button>
                                  )}
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    className="h-6 px-1.5 text-[11px]"
                                    onClick={() => setActiveInvoice(buildPurchaseInvoice(b))}
                                  >
                                    <Eye className="mr-1 size-3" /> Bill
                                  </Button>
                                  <Button
                                    type="button"
                                    variant={isEditingThis ? "secondary" : "outline"}
                                    size="sm"
                                    className="h-6 px-1.5 text-[11px]"
                                    aria-label={`Edit purchase bill ${b.purchaseNo}`}
                                    title={
                                      b.hasReturns
                                        ? "A purchase bill with returns cannot be edited"
                                        : `Edit ${b.purchaseNo}`
                                    }
                                    disabled={isDeletingThis || b.hasReturns}
                                    onClick={() => handleStartEditPurchase(b)}
                                  >
                                    <Pencil className="mr-1 size-3" /> Edit
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    aria-label={`Delete purchase bill ${b.purchaseNo}`}
                                    title={
                                      b.hasReturns
                                        ? "A purchase bill with returns cannot be deleted"
                                        : `Delete ${b.purchaseNo}`
                                    }
                                    className="h-6 w-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                    disabled={
                                      isDeletingThis ||
                                      Boolean(deletePurchaseMutation?.isPending) ||
                                      b.hasReturns
                                    }
                                    onClick={() => handleDeletePurchase(b)}
                                  >
                                    <Trash2
                                      className={cn("size-3", isDeletingThis && "animate-pulse")}
                                    />
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {editingStockItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Edit stock item"
          onClick={() => setEditingStockItem(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold">
                  Edit Stock Item ({editingStockItem.sku})
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Update item name, unit, opening stock, live stock, rates, or delete the item.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close edit stock modal"
                className="h-7 w-7"
                onClick={() => setEditingStockItem(null)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={handleSaveEditedItem} className="mt-4 space-y-3">
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="edit-item-name" className="text-xs">
                    Item Name *
                  </Label>
                  <Input
                    id="edit-item-name"
                    value={editItemName}
                    onChange={(e) => setEditItemName(e.target.value)}
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-item-unit" className="text-xs">
                    Unit *
                  </Label>
                  <Input
                    id="edit-item-unit"
                    value={editItemUnit}
                    onChange={(e) => setEditItemUnit(e.target.value)}
                    className="h-8 text-xs"
                    required
                  />
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="edit-opening-stock" className="text-xs">
                    Opening Stock
                  </Label>
                  <Input
                    id="edit-opening-stock"
                    type="number"
                    min="0"
                    step="any"
                    value={editOpeningStock}
                    onChange={(e) => setEditOpeningStock(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-live-stock" className="text-xs">
                    Live Stock *
                  </Label>
                  <Input
                    id="edit-live-stock"
                    type="number"
                    min="0"
                    step="any"
                    value={editLiveStock}
                    onChange={(e) => setEditLiveStock(e.target.value)}
                    className="h-8 text-xs"
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-low-threshold" className="text-xs">
                    Low Alert ≤
                  </Label>
                  <Input
                    id="edit-low-threshold"
                    type="number"
                    min="0"
                    step="any"
                    value={editLowThreshold}
                    onChange={(e) => setEditLowThreshold(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="edit-purchase-price" className="text-xs">
                    Opening / Buy Rate ({currency})
                  </Label>
                  <Input
                    id="edit-purchase-price"
                    type="number"
                    min="0"
                    step="any"
                    value={editPurchasePrice}
                    onChange={(e) => setEditPurchasePrice(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="edit-sale-price" className="text-xs">
                    Sell Rate ({currency})
                  </Label>
                  <Input
                    id="edit-sale-price"
                    type="number"
                    min="0"
                    step="any"
                    value={editSalePrice}
                    onChange={(e) => setEditSalePrice(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-xs flex items-center justify-between">
                <span className="text-muted-foreground">Opening Stock Value</span>
                <strong className="font-display">
                  {fmtMoney(
                    Math.max(0, Number(editOpeningStock) || 0) *
                      Math.max(0, Number(editPurchasePrice) || 0),
                    currency,
                  )}
                </strong>
              </div>

              {editItemError && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                  {editItemError}
                </p>
              )}

              <div className="flex items-center justify-between gap-2 pt-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={deletingStockId === editingStockItem.id || isSavingStockEdit}
                  onClick={() =>
                    handleDeleteStockItem({
                      id: editingStockItem.id,
                      sku: editingStockItem.sku,
                      name: editingStockItem.name,
                    })
                  }
                >
                  <Trash2 className="mr-1 size-3.5" />
                  {deletingStockId === editingStockItem.id ? "Deleting…" : "Delete Item"}
                </Button>

                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={() => setEditingStockItem(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-8 text-xs"
                    disabled={isSavingStockEdit}
                  >
                    {isSavingStockEdit ? "Saving…" : "Save Changes"}
                  </Button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {consolidateModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Consolidate provision bills"
          onClick={() => setConsolidateModalOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-border bg-background p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b pb-3">
              <div>
                <h2 className="font-display text-base font-bold">
                  Consolidate Bill — Issue 1 Final Sales Bill
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Consolidates {selectedProvisionsForConsolidate.length} selected provision bill
                  {selectedProvisionsForConsolidate.length === 1 ? "" : "s"} across dates into one
                  final sales invoice.
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Close consolidate bill modal"
                className="h-7 w-7"
                onClick={() => setConsolidateModalOpen(false)}
              >
                <X className="size-4" />
              </Button>
            </div>

            <form onSubmit={handleConfirmConsolidateBill} className="mt-3 space-y-3">
              <div className="rounded-lg border border-border/70 bg-secondary/20 px-3 py-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-muted-foreground">Customer / Patient: </span>
                    <strong className="text-sm">
                      {consolidatePreview.partyCode
                        ? `${consolidatePreview.partyCode} · `
                        : ""}
                      {consolidatePreview.partyName || "—"}
                    </strong>
                    {consolidatePreview.partyPhone && (
                      <span className="ml-2 text-muted-foreground">
                        ({consolidatePreview.partyPhone})
                      </span>
                    )}
                  </div>
                  <span className="rounded bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
                    {selectedProvisionsForConsolidate.length} Provision Bill
                    {selectedProvisionsForConsolidate.length === 1 ? "" : "s"} → 1 Final Bill
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap gap-1.5">
                  {selectedProvisionsForConsolidate.map((prov) => {
                    const prvNo =
                      provisionVoucherNoById.get(prov.id) ??
                      formatTypedVoucherNo(prov.provisionNo, "PRV");
                    return (
                      <span
                        key={prov.id}
                        className="rounded border border-border bg-background px-2 py-0.5 font-mono text-[11px]"
                      >
                        {prvNo} · {formatNepaliDate(prov.provisionedAt, { withBsSuffix: false })} ·{" "}
                        {fmtMoney(prov.total, currency)}
                      </span>
                    );
                  })}
                </div>
              </div>

              <div className="max-h-40 overflow-y-auto rounded-lg border border-border/70">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b bg-secondary/30 text-[11px] text-muted-foreground">
                      <th className="py-1.5 px-2.5">Item</th>
                      <th className="py-1.5 px-2">Source Date / PRV</th>
                      <th className="py-1.5 px-2 text-right">Qty</th>
                      <th className="py-1.5 px-2 text-right">Rate</th>
                      <th className="py-1.5 px-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {consolidatePreview.mergedLines.map((line, i) => (
                      <tr key={i} className="border-b border-border/50">
                        <td className="py-1.5 px-2.5 font-medium">{line.name}</td>
                        <td className="py-1.5 px-2 text-[11px] text-muted-foreground">
                          {line.sourceLabel}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {line.quantity} {line.unit}
                        </td>
                        <td className="py-1.5 px-2 text-right">
                          {fmtMoney(line.unitPrice, currency)}
                        </td>
                        <td className="py-1.5 px-2.5 text-right font-semibold">
                          {fmtMoney(line.amount, currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label className="text-xs">Consolidated Bill Date (BS)</Label>
                  <BsDateInput valueIso={consolidateDate} onChangeIso={setConsolidateDate} />
                  <p className="text-[10px] text-muted-foreground">
                    Final Bill Date:{" "}
                    <strong>{formatNepaliDate(consolidateDate, { withBsSuffix: true })}</strong>
                  </p>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="consolidate-method" className="text-xs">
                    Payment Mode
                  </Label>
                  <select
                    id="consolidate-method"
                    value={consolidateMethod}
                    onChange={(e) =>
                      setConsolidateMethod(e.target.value as "cash" | "bank" | "credit")
                    }
                    className="flex h-8 w-full rounded-md border border-input bg-background px-2 py-1 text-xs shadow-xs"
                  >
                    <option value="cash">Cash</option>
                    <option value="bank">Bank / QR</option>
                    <option value="credit">On Credit (Due)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="consolidate-discount" className="text-xs">
                    Total Discount ({currency})
                  </Label>
                  <Input
                    id="consolidate-discount"
                    type="number"
                    min="0"
                    step="0.01"
                    value={consolidateDiscount}
                    onChange={(e) => setConsolidateDiscount(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="consolidate-paid" className="text-xs">
                    Paid Amount ({currency})
                  </Label>
                  <Input
                    id="consolidate-paid"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={String(
                      consolidateMethod === "credit" ? 0 : consolidatePreview.netTotal.toFixed(2),
                    )}
                    value={consolidatePaidInput}
                    onChange={(e) => setConsolidatePaidInput(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="consolidate-notes" className="text-xs">
                  Billing Remarks
                </Label>
                <Input
                  id="consolidate-notes"
                  placeholder="Optional billing note…"
                  value={consolidateNotes}
                  onChange={(e) => setConsolidateNotes(e.target.value)}
                  className="h-8 text-xs"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/30 px-3 py-2 text-xs">
                <div>
                  <span className="text-muted-foreground">Gross: </span>
                  <strong>{fmtMoney(consolidatePreview.grossSubtotal, currency)}</strong>
                  {consolidatePreview.discount > 0 && (
                    <span className="ml-2 text-muted-foreground">
                      Disc: <strong>-{fmtMoney(consolidatePreview.discount, currency)}</strong>
                    </span>
                  )}
                  <span className="ml-2 text-muted-foreground">Net Final Bill: </span>
                  <strong className="font-display text-sm text-primary">
                    {fmtMoney(consolidatePreview.netTotal, currency)}
                  </strong>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  Paid: <strong>{fmtMoney(consolidatePreview.paidAmount, currency)}</strong> · Due:{" "}
                  <strong className={consolidatePreview.dueAmount > 0 ? "text-destructive" : ""}>
                    {fmtMoney(consolidatePreview.dueAmount, currency)}
                  </strong>
                </div>
              </div>

              {consolidateFormError && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
                  {consolidateFormError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => setConsolidateModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={isConsolidatingBill || consolidatePreview.hasMixedParties}
                >
                  <FilePlus2 className="mr-1.5 size-3.5" />
                  {isConsolidatingBill ? "Consolidating Bill…" : "Consolidate Bill"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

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
                aria-label="Close modal"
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

      {activeInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Printable invoice preview"
          onClick={() => setActiveInvoice(null)}
        >
          <div
            id="printable-invoice-sheet"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-xl"
          >
            <div className="no-print mb-4 flex items-center justify-between border-b pb-3">
              <span className="text-xs font-medium text-muted-foreground">
                Printable Invoice Preview
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" size="sm" onClick={() => triggerPrint("invoice")}>
                  <Printer className="mr-1.5 size-4" /> Print Invoice
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Close invoice preview"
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
                    : activeInvoice.kind === "provision"
                      ? "Provision Bill (Stock Held)"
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