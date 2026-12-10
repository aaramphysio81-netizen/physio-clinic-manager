import { useMemo, useState } from "react";
import { Link } from "wouter";
import {
  ArrowRight,
  ArrowUpRight,
  Boxes,
  Calculator,
  ReceiptText,
  Search,
  ShoppingBag,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import { BILL_STATUS_META, billStatus, formatDate, money } from "@shared/clinic";
import { canEditPostedEntries, canPerformActivity } from "@shared/constants";

type DrillDownMetric = "sales" | "purchase" | "stock" | "cashBank" | "expenses" | null;

type DrillDownRow = {
  label: string;
  sub: string;
  amount: string;
};

export default function Billing() {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);
  const canEditPosted = canEditPostedEntries(user?.role);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<"all" | "due" | "paid">("all");
  const [activeMetric, setActiveMetric] = useState<DrillDownMetric>(null);

  const bills = trpc.bills.list.useQuery();
  const salesQuery = trpc.salesPurchase.listSales.useQuery(undefined, { staleTime: 60_000 });
  const purchasesQuery = trpc.salesPurchase.listPurchases.useQuery(undefined, { staleTime: 60_000 });
  const accountingQuery = trpc.accounting.overview.useQuery(undefined, { staleTime: 60_000 });
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settings.data?.currency ?? "NPR";

  const totals = useMemo(() => {
    const rows = bills.data ?? [];
    return {
      billed: rows.reduce((s, b) => s + Number(b.total ?? 0), 0),
      received: rows.reduce((s, b) => s + Number(b.paid ?? 0), 0),
      due: rows.reduce((s, b) => s + Number(b.due ?? 0), 0),
    };
  }, [bills.data]);

  const leftMetrics = useMemo(() => {
    const directSalesList = salesQuery.data ?? [];
    const directSales = directSalesList.reduce((sum, s) => {
      const raw = s as typeof s & {
        total?: number | string | null;
        totalAmount?: number | string | null;
        grandTotal?: number | string | null;
        netAmount?: number | string | null;
        subtotal?: number | string | null;
      };
      return (
        sum +
        Number(
          raw.total ??
            raw.totalAmount ??
            raw.grandTotal ??
            raw.netAmount ??
            raw.subtotal ??
            s.dueAmount ??
            0,
        )
      );
    }, 0);

    const purchaseList = purchasesQuery.data ?? [];
    const purchaseTotal = purchaseList.reduce((sum, p) => {
      const raw = p as typeof p & {
        total?: number | string | null;
        totalAmount?: number | string | null;
        grandTotal?: number | string | null;
        netAmount?: number | string | null;
        subtotal?: number | string | null;
      };
      return (
        sum +
        Number(
          raw.total ?? raw.totalAmount ?? raw.grandTotal ?? raw.netAmount ?? raw.subtotal ?? 0,
        )
      );
    }, 0);

    const balances = accountingQuery.data?.balances ?? [];
    const stockItems = balances.filter((b) => {
      const label = `${b.name} ${b.group ?? ""}`.toLowerCase();
      return (
        String(b.type).toLowerCase() === "asset" &&
        (label.includes("stock") || label.includes("inventory") || label.includes("supply"))
      );
    });
    const stockAssets = stockItems.reduce((sum, b) => sum + Number(b.balance ?? 0), 0);

    const cashBankItems = balances.filter((b) => {
      const label = `${b.name} ${b.group ?? ""}`.toLowerCase();
      return label.includes("cash") || label.includes("bank");
    });

    const expenseItems = balances.filter((b) => String(b.type).toLowerCase() === "expense");

    return {
      clinicSales: totals.billed + directSales,
      directSales,
      directSalesCount: directSalesList.length,
      purchaseTotal,
      purchaseCount: purchaseList.length,
      stockAssets,
      stockItems,
      cashBank: Number(accountingQuery.data?.figures.cashBankBalance ?? 0),
      cashBankItems,
      totalExpenses: Number(accountingQuery.data?.figures.totalExpenses ?? 0),
      expenseItems,
    };
  }, [totals.billed, salesQuery.data, purchasesQuery.data, accountingQuery.data]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bills.data ?? []).filter((b) => {
      const matchQ =
        !q ||
        b.billNo.toLowerCase().includes(q) ||
        b.patientName.toLowerCase().includes(q) ||
        b.patientCode.toLowerCase().includes(q);
      const matchF = filter === "all" || (filter === "due" ? b.due > 0 : b.due <= 0);
      return matchQ && matchF;
    });
  }, [bills.data, search, filter]);

  const drillDownDetails = useMemo<{
    title: string;
    total: string;
    href: string;
    linkLabel: string;
    items: DrillDownRow[];
  } | null>(() => {
    if (!activeMetric) return null;
    if (activeMetric === "sales") {
      return {
        title: "Clinic Sales Breakdown",
        total: money(leftMetrics.clinicSales, currency),
        href: "/sales-purchase",
        linkLabel: "Open Sales & Purchase",
        items: [
          {
            label: "Patient Invoices Billed",
            sub: `${bills.data?.length ?? 0} bills`,
            amount: money(totals.billed, currency),
          },
          {
            label: "Direct Sales Records",
            sub: `${leftMetrics.directSalesCount} entries`,
            amount: money(leftMetrics.directSales, currency),
          },
        ],
      };
    }
    if (activeMetric === "purchase") {
      return {
        title: "Purchase Breakdown",
        total: money(leftMetrics.purchaseTotal, currency),
        href: "/sales-purchase",
        linkLabel: "Open Purchases",
        items: (purchasesQuery.data ?? []).slice(0, 10).map((p, idx) => {
          const raw = p as typeof p & {
            invoiceNo?: string;
            billNo?: string;
            supplierName?: string;
            vendorName?: string;
            purchasedAt?: string;
            total?: number | string | null;
            totalAmount?: number | string | null;
            grandTotal?: number | string | null;
            netAmount?: number | string | null;
            subtotal?: number | string | null;
          };
          const amount = Number(
            raw.total ?? raw.totalAmount ?? raw.grandTotal ?? raw.netAmount ?? raw.subtotal ?? 0,
          );
          const metaParts = [
            raw.invoiceNo || raw.billNo || "Recorded purchase",
            raw.purchasedAt ? formatDate(raw.purchasedAt) : null,
          ].filter(Boolean);
          return {
            label: raw.supplierName || raw.vendorName || `Purchase #${idx + 1}`,
            sub: metaParts.join(" · "),
            amount: money(amount, currency),
          };
        }),
      };
    }
    if (activeMetric === "stock") {
      return {
        title: "Stock Value Breakdown",
        total: money(leftMetrics.stockAssets, currency),
        href: "/stock",
        linkLabel: "Open Stock",
        items: leftMetrics.stockItems.map((item) => ({
          label: item.name,
          sub: item.group || "Stock / Inventory Asset",
          amount: money(Number(item.balance ?? 0), currency),
        })),
      };
    }
    if (activeMetric === "cashBank") {
      return {
        title: "Cash & Bank Accounts",
        total: money(leftMetrics.cashBank, currency),
        href: "/accounting",
        linkLabel: "Open Accounting",
        items: leftMetrics.cashBankItems.map((item) => ({
          label: item.name,
          sub: item.group || "Cash / Bank Ledger",
          amount: money(Number(item.balance ?? 0), currency),
        })),
      };
    }
    return {
      title: "Expenses Breakdown",
      total: money(leftMetrics.totalExpenses, currency),
      href: "/accounting",
      linkLabel: "Open Expense Ledger",
      items: leftMetrics.expenseItems.map((item) => ({
        label: item.name,
        sub: item.group || "Expense Ledger",
        amount: money(Number(item.balance ?? 0), currency),
      })),
    };
  }, [activeMetric, leftMetrics, currency, bills.data?.length, totals.billed, purchasesQuery.data]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-2 px-3 py-2">
      {/* Compact Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 pb-1.5">
        <div>
          <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
            Clinic department
          </p>
          <h1 className="font-display text-lg font-bold tracking-tight text-foreground">Bills</h1>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {!canAct
            ? "Read-only view: invoices issued, received amounts, and dues."
            : canEditPosted
              ? "Invoices issued, received amounts, and dues (Admin/Owner can edit or remove posted entries)."
              : "Invoices issued, received amounts, and dues (posted entries cannot be edited or deleted by Staff)."}
        </p>
      </div>

      {/* Two-Column Grid */}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-12">
        {/* Sticky Left Column */}
        <aside className="space-y-2 lg:sticky lg:top-3 lg:col-span-4">
          <div className="rounded-xl border border-border bg-card p-2.5 shadow-2xs">
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                Clinic Sales & Purchase
              </span>
              <Link
                to="/sales-purchase"
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-primary hover:underline"
              >
                Open <ArrowUpRight className="size-3" />
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setActiveMetric("sales")}
                className="rounded-lg border border-sky-200/80 bg-sky-50/60 p-2 text-left transition hover:bg-sky-100/60"
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Clinic Sales</span>
                  <TrendingUp className="size-3.5 text-sky-700" />
                </div>
                <p className="font-display mt-1 text-sm font-bold tabular-nums text-sky-700">
                  {money(leftMetrics.clinicSales, currency)}
                </p>
              </button>

              <button
                type="button"
                onClick={() => setActiveMetric("purchase")}
                className="rounded-lg border border-indigo-200/80 bg-indigo-50/60 p-2 text-left transition hover:bg-indigo-100/60"
              >
                <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>Purchase</span>
                  <ShoppingBag className="size-3.5 text-indigo-700" />
                </div>
                <p className="font-display mt-1 text-sm font-bold tabular-nums text-indigo-700">
                  {money(leftMetrics.purchaseTotal, currency)}
                </p>
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-2.5 shadow-2xs">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-bold tracking-wider text-muted-foreground uppercase">
                Stock & Accounting
              </span>
              <div className="flex items-center gap-2 text-[11px] font-semibold">
                <Link to="/stock" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                  Stock <ArrowUpRight className="size-3" />
                </Link>
                <Link to="/accounting" className="inline-flex items-center gap-0.5 text-primary hover:underline">
                  Books <ArrowUpRight className="size-3" />
                </Link>
              </div>
            </div>

            <div className="divide-y divide-border/60 text-xs">
              <button
                type="button"
                onClick={() => setActiveMetric("stock")}
                className="flex w-full items-center justify-between py-1.5 text-left hover:bg-muted/40"
              >
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Boxes className="size-3.5 text-amber-700" />
                  Stock Value
                </span>
                <span className="font-display font-bold tabular-nums text-foreground">
                  {money(leftMetrics.stockAssets, currency)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveMetric("cashBank")}
                className="flex w-full items-center justify-between py-1.5 text-left hover:bg-muted/40"
              >
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Wallet className="size-3.5 text-emerald-700" />
                  Cash–Bank
                </span>
                <span className="font-display font-bold tabular-nums text-emerald-700">
                  {money(leftMetrics.cashBank, currency)}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveMetric("expenses")}
                className="flex w-full items-center justify-between py-1.5 text-left hover:bg-muted/40"
              >
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Calculator className="size-3.5 text-rose-700" />
                  Total Expenses
                </span>
                <span className="font-display font-bold tabular-nums text-rose-700">
                  {money(leftMetrics.totalExpenses, currency)}
                </span>
              </button>
            </div>
          </div>
        </aside>

        {/* Right Column: Bills */}
        <section className="space-y-2 lg:col-span-8">
          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  Billed
                </span>
                <span className="grid size-6 place-items-center rounded-md bg-sky-100 text-sky-700">
                  <ReceiptText className="size-3.5" />
                </span>
              </div>
              <p className="font-display mt-0.5 text-base font-bold tabular-nums text-foreground">
                {money(totals.billed, currency)}
              </p>
              <p className="text-[11px] text-muted-foreground">{bills.data?.length ?? 0} bills</p>
            </div>

            <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  Received
                </span>
                <span className="grid size-6 place-items-center rounded-md bg-emerald-100 text-emerald-700">
                  <Wallet className="size-3.5" />
                </span>
              </div>
              <p className="font-display mt-0.5 text-base font-bold tabular-nums text-emerald-700">
                {money(totals.received, currency)}
              </p>
              <p className="text-[11px] text-muted-foreground">Collected</p>
            </div>

            <div className="rounded-xl border border-border bg-card px-3 py-2 shadow-2xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  Due
                </span>
                <span className="grid size-6 place-items-center rounded-md bg-rose-100 text-rose-700">
                  <Wallet className="size-3.5" />
                </span>
              </div>
              <p className="font-display mt-0.5 text-base font-bold tabular-nums text-rose-700">
                {money(totals.due, currency)}
              </p>
              <p className="text-[11px] text-muted-foreground">Pending</p>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative sm:flex-1">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search bill no., patient name or ID…"
                className="h-8 rounded-lg bg-card pl-8 text-xs"
                aria-label="Search bills"
              />
            </div>
            <div className="flex shrink-0 gap-1">
              {(
                [
                  { v: "all", l: "All bills" },
                  { v: "due", l: "With dues" },
                  { v: "paid", l: "Settled" },
                ] as const
              ).map((f) => (
                <button
                  key={f.v}
                  type="button"
                  onClick={() => setFilter(f.v)}
                  aria-pressed={filter === f.v}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-[11px] font-semibold transition",
                    filter === f.v
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                  )}
                >
                  {f.l}
                </button>
              ))}
            </div>
          </div>

          {bills.isLoading && <SkeletonList rows={6} />}
          {bills.isError && <ErrorState message={bills.error.message} onRetry={() => bills.refetch()} />}

          {bills.data && rows.length === 0 && (
            <EmptyState
              icon={<ReceiptText className="size-5" />}
              title={bills.data.length === 0 ? "No bills yet" : "No bills match this filter"}
              body={
                bills.data.length === 0
                  ? "A bill is created automatically when you discharge a patient from IPD."
                  : "Try clearing the search or switching the filter."
              }
            />
          )}

          {rows.length > 0 && (
            <div className="space-y-1">
              {rows.map((b) => {
                const status = billStatus(b.total, b.paid);
                const sm = BILL_STATUS_META[status];
                return (
                  <Link
                    key={b.id}
                    to={`/patients/${b.patientId}/bill/${b.id}`}
                    className="group flex items-center gap-2.5 rounded-xl border border-border bg-card px-2.5 py-1.5 shadow-2xs transition hover:border-primary/40 hover:bg-muted/30"
                  >
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                      <ReceiptText className="size-3.5" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate font-display text-[13px] leading-tight font-bold text-foreground">
                          {b.patientName}
                        </p>
                        <Pill tone={sm.tone} className="px-1.5 py-0 text-[10px] font-semibold">
                          {sm.label}
                        </Pill>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] leading-none text-muted-foreground">
                        {b.billNo} · {b.patientCode}
                        {b.days > 0 && ` · ${b.days}d`} · {formatDate(b.issuedAt)}
                      </p>
                    </div>

                    <div className="shrink-0 text-right leading-tight">
                      <p className="font-display text-[13px] font-bold tabular-nums text-foreground">
                        {money(b.total, currency)}
                      </p>
                      <p
                        className={cn(
                          "text-[11px] font-semibold tabular-nums",
                          b.due > 0 ? "text-rose-600" : "text-emerald-600",
                        )}
                      >
                        {b.due > 0 ? `${money(b.due, currency)} due` : "Settled"}
                      </p>
                    </div>

                    <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-foreground" />
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Drill-Down Sheet */}
      {drillDownDetails && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
          onClick={() => setActiveMetric(null)}
        >
          <div
            className="flex h-full w-full max-w-md flex-col border-l border-border bg-card p-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-border pb-3">
              <div>
                <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  Metric Drill-Down
                </p>
                <h2 className="font-display text-lg font-bold text-foreground">
                  {drillDownDetails.title}
                </h2>
                <p className="font-display mt-0.5 text-xl font-bold tabular-nums text-primary">
                  {drillDownDetails.total}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveMetric(null)}
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
                aria-label="Close drill-down sheet"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="mt-3 flex-1 space-y-2 overflow-y-auto">
              {drillDownDetails.items.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                  No matching ledger items found for this summary.
                </p>
              ) : (
                drillDownDetails.items.map((entry, idx) => (
                  <div
                    key={`${entry.label}-${idx}`}
                    className="flex items-center justify-between rounded-xl border border-border/70 bg-background/60 px-3 py-2"
                  >
                    <div className="min-w-0 pr-2">
                      <p className="truncate text-xs font-semibold text-foreground">{entry.label}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{entry.sub}</p>
                    </div>
                    <span className="font-display shrink-0 text-xs font-bold tabular-nums text-foreground">
                      {entry.amount}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
              <button
                type="button"
                onClick={() => setActiveMetric(null)}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
              >
                Close
              </button>
              <Link
                to={drillDownDetails.href}
                onClick={() => setActiveMetric(null)}
                className="inline-flex items-center gap-1 rounded-lg bg-primary px-3.5 py-1.5 text-xs font-semibold text-primary-foreground"
              >
                {drillDownDetails.linkLabel} <ArrowUpRight className="size-3.5" />
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}