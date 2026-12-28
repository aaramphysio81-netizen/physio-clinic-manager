import { useMemo, useState } from "react";
import { CalendarDays, Search, Trash2, X } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NepaliCalendarDateInput } from "@/components/clinic/NepaliCalendarDateInput";
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { formatNepaliDate, money } from "@shared/clinic";

export default function SalesInvoices() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const isOwner = user?.role === "owner";
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<{ type: "success" | "error"; message: string } | null>(
    null,
  );
  const invoicesQuery = trpc.salesPurchase.listSales.useQuery();
  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency ?? "NPR";
  const filteredInvoices = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (invoicesQuery.data ?? []).filter((invoice) => {
      const invoiceDate = String(invoice.soldAt ?? "").slice(0, 10);
      return (
        (!query ||
          `${invoice.salesNo} ${invoice.customerName} ${invoice.customerPhone ?? ""}`
            .toLowerCase()
            .includes(query)) &&
        (!startDate || invoiceDate >= startDate) &&
        (!endDate || invoiceDate <= endDate)
      );
    });
  }, [invoicesQuery.data, search, startDate, endDate]);
  const totalInvoices = invoicesQuery.data?.length ?? 0;
  const filteredInvoiceTotal = useMemo(
    () => filteredInvoices.reduce((sum, invoice) => sum + Number(invoice.total || 0), 0),
    [filteredInvoices],
  );
  const deleteInvoiceMutation = trpc.salesPurchase.deleteSalesBill.useMutation({
    onSuccess: async (result) => {
      setDeletingInvoiceId(null);
      setDeleteNotice({
        type: "success",
        message: `Sales invoice ${result.salesNo} deleted and its stock/accounting effects reversed.`,
      });
      await utils.invalidate();
    },
    onError: (error) => {
      setDeletingInvoiceId(null);
      setDeleteNotice({ type: "error", message: error.message });
    },
  });

  function deleteSalesInvoice(invoice: NonNullable<typeof invoicesQuery.data>[number]) {
    if (!isOwner || deleteInvoiceMutation.isPending) return;
    const confirmed = window.confirm(
      `Delete sales invoice ${invoice.salesNo} for ${invoice.customerName}? Stock and accounting effects will be reversed. Invoices with returns cannot be deleted.`,
    );
    if (!confirmed) return;

    setDeleteNotice(null);
    setDeletingInvoiceId(invoice.id);
    deleteInvoiceMutation.mutate({ salesId: invoice.id });
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-3">
      <header className="flex flex-col gap-2 border-b border-border/70 pb-2 md:flex-row md:items-end md:justify-between">
        <div className="shrink-0">
          <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
            Sales
          </p>
          <h1 className="font-display text-lg leading-tight font-bold tracking-tight">
            Sales Invoices
          </h1>
          <p className="mt-0.5 text-[10px] text-muted-foreground">
            {filteredInvoices.length} of {totalInvoices} invoices · Bill total:{" "}
            {money(filteredInvoiceTotal, currency)}
          </p>
        </div>
        <div className="grid w-full grid-cols-2 items-end gap-1.5 md:w-auto md:grid-cols-[minmax(11rem,15rem)_minmax(10rem,12rem)_minmax(10rem,12rem)_auto]">
          <label className="relative col-span-2 block min-w-0 md:col-span-1">
            <span className="sr-only">Search sales invoices</span>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="Search invoice no. or customer"
              className="h-8 rounded-lg bg-card pl-8 text-[0.68rem]"
              aria-label="Search invoice number or customer"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-0.5 flex items-center gap-1 text-[9px] font-semibold text-muted-foreground">
              <CalendarDays className="size-3" /> From (BS)
            </span>
            <NepaliCalendarDateInput
              value={startDate}
              onChange={setStartDate}
              max={endDate || undefined}
              allowEmpty
              ariaLabel="Sales invoices from date"
              className="min-w-0"
            />
          </label>
          <label className="block min-w-0">
            <span className="mb-0.5 block text-[9px] font-semibold text-muted-foreground">
              To (BS)
            </span>
            <NepaliCalendarDateInput
              value={endDate}
              onChange={setEndDate}
              min={startDate || undefined}
              allowEmpty
              align="end"
              ariaLabel="Sales invoices to date"
              className="min-w-0"
            />
          </label>
          {(search || startDate || endDate) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setStartDate("");
                setEndDate("");
              }}
              className="col-span-2 inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-border bg-card px-2 text-[10px] font-semibold text-muted-foreground transition-colors hover:text-foreground md:col-span-1"
              aria-label="Clear sales invoice search and date range"
            >
              <X className="size-3" />
              Clear
            </button>
          )}
        </div>
      </header>

      {deleteNotice && (
        <p
          role={deleteNotice.type === "error" ? "alert" : "status"}
          className={`rounded-lg border px-3 py-2 text-xs ${
            deleteNotice.type === "error"
              ? "border-destructive/30 bg-destructive/5 text-destructive"
              : "border-emerald-500/25 bg-emerald-500/5 text-emerald-700"
          }`}
        >
          {deleteNotice.message}
        </p>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
        {invoicesQuery.isLoading && <div className="p-3"><SkeletonList rows={6} /></div>}
        {invoicesQuery.isError && (
          <div className="p-4">
            <ErrorState message={invoicesQuery.error.message} onRetry={() => invoicesQuery.refetch()} />
          </div>
        )}
        {invoicesQuery.data && (
          <div className="overflow-x-auto">
            <table className={`w-full ${isOwner ? "min-w-[660px]" : "min-w-[620px]"} border-collapse text-left`}>
              <thead>
                <tr className="bg-muted/35 text-[10px] font-semibold text-muted-foreground">
                  <th scope="col" className="px-3 py-2">Date</th>
                  <th scope="col" className="px-3 py-2">Invoice no.</th>
                  <th scope="col" className="px-3 py-2">Patient / customer</th>
                  <th scope="col" className="px-3 py-2 text-right">Amount</th>
                  <th scope="col" className="px-3 py-2 text-center">Status</th>
                  {isOwner && <th scope="col" className="px-3 py-2 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filteredInvoices.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 6 : 5}
                      className="px-3 py-10 text-center text-xs text-muted-foreground"
                    >
                      {totalInvoices === 0
                        ? "No sales invoices yet."
                        : "No sales invoices match your filters."}
                    </td>
                  </tr>
                ) : (
                  filteredInvoices.map((invoice) => {
                    const isPaid = invoice.dueAmount <= 0;
                    return (
                      <tr key={invoice.id} className="hover:bg-muted/20">
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">
                          {formatNepaliDate(invoice.soldAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-semibold">
                          {invoice.salesNo}
                        </td>
                        <td className="max-w-[24rem] truncate px-3 py-2.5 text-xs font-medium">
                          {invoice.customerName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-bold tabular-nums">
                          {money(invoice.total, currency)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                            isPaid ? "bg-emerald-500/15 text-emerald-700" : "bg-rose-500/10 text-rose-700"
                          }`}>
                            {isPaid ? "Paid" : "Unpaid"}
                          </span>
                        </td>
                        {isOwner && (
                          <td className="px-3 py-2.5 text-right">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`Delete sales invoice ${invoice.salesNo}`}
                              title="Delete sales invoice"
                              disabled={deleteInvoiceMutation.isPending}
                              onClick={() => deleteSalesInvoice(invoice)}
                            >
                              <Trash2
                                className={`size-3.5 ${
                                  deletingInvoiceId === invoice.id ? "animate-pulse" : ""
                                }`}
                              />
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {invoicesQuery.data && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold text-muted-foreground">Total bill amount</p>
            <p className="text-[9px] text-muted-foreground">
              {filteredInvoices.length}{" "}
              {filteredInvoices.length === 1 ? "invoice" : "invoices"} shown
            </p>
          </div>
          <p className="whitespace-nowrap text-sm font-bold tabular-nums text-foreground">
            {money(filteredInvoiceTotal, currency)}
          </p>
        </div>
      )}
    </div>
  );
}
