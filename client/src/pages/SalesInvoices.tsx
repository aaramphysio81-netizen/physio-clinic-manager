import { useState } from "react";
import { Trash2 } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { formatNepaliDate, money } from "@shared/clinic";

export default function SalesInvoices() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const isOwner = user?.role === "owner";
  const [deletingInvoiceId, setDeletingInvoiceId] = useState<string | null>(null);
  const [deleteNotice, setDeleteNotice] = useState<{ type: "success" | "error"; message: string } | null>(
    null,
  );
  const invoicesQuery = trpc.salesPurchase.listSales.useQuery();
  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency ?? "NPR";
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
      <header className="border-b border-border/70 pb-3">
        <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
          Sales
        </p>
        <h1 className="font-display text-xl font-bold tracking-tight">Sales Invoices</h1>
        <p className="mt-1 text-xs text-muted-foreground">
          Stock sales invoices with issue date, patient or customer, amount, and payment status.
        </p>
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
                {invoicesQuery.data.length === 0 ? (
                  <tr>
                    <td
                      colSpan={isOwner ? 6 : 5}
                      className="px-3 py-10 text-center text-xs text-muted-foreground"
                    >
                      No sales invoices yet.
                    </td>
                  </tr>
                ) : (
                  invoicesQuery.data.map((invoice) => {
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
    </div>
  );
}
