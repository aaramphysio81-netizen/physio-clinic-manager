import { useMemo, useState } from "react";
import { Link } from "wouter";
import { CalendarDays, ReceiptText, Search, Trash2, X } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { NepaliCalendarDateInput } from "@/components/clinic/NepaliCalendarDateInput";
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { formatDate, money } from "@shared/clinic";

export default function Billing() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const isOwner = user?.role === "owner";
  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [deletingBillId, setDeletingBillId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<{ type: "success" | "error"; message: string } | null>(
    null,
  );

  const bills = trpc.bills.list.useQuery();
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settings.data?.currency ?? "NPR";
  const deleteBillMutation = trpc.bills.delete.useMutation({
    onSuccess: async (result) => {
      setDeletingBillId(null);
      setDeleteNotice({
        type: "success",
        message: `Clinic bill ${result.billNo} deleted. Any payments were retained as patient advances.`,
      });
      await utils.invalidate();
    },
    onError: (error) => {
      setDeletingBillId(null);
      setDeleteNotice({ type: "error", message: error.message });
    },
  });

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (bills.data ?? []).filter((bill) => {
      const issuedDate = bill.issuedAt.slice(0, 10);
      return (
        (!query || bill.billNo.toLowerCase().includes(query)) &&
        (!startDate || issuedDate >= startDate) &&
        (!endDate || issuedDate <= endDate)
      );
    });
  }, [bills.data, search, startDate, endDate]);
  const totalAmount = rows.reduce((total, bill) => total + bill.total, 0);

  function deleteClinicBill(bill: (typeof rows)[number]) {
    if (!isOwner || deleteBillMutation.isPending) return;
    const confirmed = window.confirm(
      `Delete clinic bill ${bill.billNo} for ${bill.patientName}? Any recorded payments will remain as patient advances, and linked OPD services will become unbilled again.`,
    );
    if (!confirmed) return;

    setDeleteNotice(null);
    setDeletingBillId(bill.id);
    deleteBillMutation.mutate({ id: bill.id });
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-2 px-3 pt-1 pb-3 sm:px-5">
      <header className="flex flex-col gap-2 border-b border-border/70 pb-2 md:flex-row md:items-end md:justify-between">
        <div className="shrink-0">
          <p className="text-[9px] font-bold tracking-widest text-muted-foreground uppercase">
            Clinic department
          </p>
          <h1 className="font-display text-lg leading-tight font-bold tracking-tight text-foreground">
            Bills
          </h1>
        </div>

        <div className="grid w-full grid-cols-2 items-end gap-1.5 md:w-auto md:grid-cols-[10rem_12rem_12rem_auto]">
          <label className="relative col-span-2 block min-w-0 md:col-span-1">
            <span className="sr-only">Search by bill number</span>
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              placeholder="Search bill no."
              className="h-8 rounded-lg bg-card pl-8 text-[0.68rem]"
              aria-label="Search by bill number"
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
              ariaLabel="Bills issued from date"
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
              ariaLabel="Bills issued to date"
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
              aria-label="Clear bill search and date range"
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
        {bills.isLoading && <div className="p-3"><SkeletonList rows={6} /></div>}
        {bills.isError && (
          <div className="p-4">
            <ErrorState message={bills.error.message} onRetry={() => bills.refetch()} />
          </div>
        )}

        {bills.data && (
          rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
              <span className="grid size-10 place-items-center rounded-xl bg-primary/10 text-primary">
                <ReceiptText className="size-5" />
              </span>
              <p className="text-sm font-semibold text-foreground">
                {bills.data.length === 0 ? "No bills yet" : "No bills match your filters"}
              </p>
              <p className="text-xs text-muted-foreground">
                {bills.data.length === 0
                  ? "Bills will appear here when they are issued."
                  : "Try another bill number or date range."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className={`w-full ${isOwner ? "min-w-[620px]" : "min-w-[580px]"} border-collapse text-left`}>
                <thead>
                  <tr className="bg-muted/35 text-[10px] font-semibold text-muted-foreground">
                    <th scope="col" className="px-3 py-2">Date issued</th>
                    <th scope="col" className="px-3 py-2">Bill no.</th>
                    <th scope="col" className="px-3 py-2">Patient name</th>
                    <th scope="col" className="px-3 py-2 text-right">Amount</th>
                    <th scope="col" className="px-3 py-2 text-center">Status</th>
                    {isOwner && <th scope="col" className="px-3 py-2 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {rows.map((bill) => {
                    const isPaid = bill.due <= 0;
                    return (
                      <tr key={bill.id} className="transition-colors hover:bg-muted/25">
                        <td className="whitespace-nowrap px-3 py-2.5 text-[0.68rem] text-muted-foreground">
                          {formatDate(bill.issuedAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <Link
                            to={`/patients/${bill.patientId}/bill/${bill.id}`}
                            className="font-mono text-[0.68rem] font-semibold text-primary hover:underline"
                          >
                            {bill.billNo}
                          </Link>
                        </td>
                        <td className="max-w-[24rem] truncate px-3 py-2.5 text-[0.68rem] font-medium text-foreground">
                          {bill.patientName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-[0.68rem] font-bold tabular-nums text-foreground">
                          {money(bill.total, currency)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span
                            className={cn(
                              "inline-flex min-w-14 justify-center rounded-full px-2 py-0.5 text-[9px] font-semibold",
                              isPaid
                                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                                : "bg-rose-50 text-rose-700 ring-1 ring-rose-200",
                            )}
                          >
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
                              aria-label={`Delete clinic bill ${bill.billNo}`}
                              title="Delete clinic bill"
                              disabled={deleteBillMutation.isPending}
                              onClick={() => deleteClinicBill(bill)}
                            >
                              <Trash2 className={`size-3.5 ${deletingBillId === bill.id ? "animate-pulse" : ""}`} />
                            </Button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {bills.data && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-primary/15 bg-primary/5 px-3 py-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold text-muted-foreground">Total bill amount</p>
            <p className="text-[9px] text-muted-foreground">
              {rows.length} {rows.length === 1 ? "bill" : "bills"} shown
            </p>
          </div>
          <p className="whitespace-nowrap text-sm font-bold tabular-nums text-foreground">
            {money(totalAmount, currency)}
          </p>
        </div>
      )}
    </div>
  );
}
