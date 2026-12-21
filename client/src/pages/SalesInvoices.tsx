import { trpc } from "@/_core/trpc";
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { formatNepaliDate, money } from "@shared/clinic";

export default function SalesInvoices() {
  const invoicesQuery = trpc.salesPurchase.listSales.useQuery();
  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency ?? "NPR";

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

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
        {invoicesQuery.isLoading && <div className="p-3"><SkeletonList rows={6} /></div>}
        {invoicesQuery.isError && (
          <div className="p-4">
            <ErrorState message={invoicesQuery.error.message} onRetry={() => invoicesQuery.refetch()} />
          </div>
        )}
        {invoicesQuery.data && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left">
              <thead>
                <tr className="bg-muted/35 text-[10px] font-semibold text-muted-foreground">
                  <th scope="col" className="px-3 py-2">Date</th>
                  <th scope="col" className="px-3 py-2">Invoice no.</th>
                  <th scope="col" className="px-3 py-2">Patient / customer</th>
                  <th scope="col" className="px-3 py-2 text-right">Amount</th>
                  <th scope="col" className="px-3 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {invoicesQuery.data.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-3 py-10 text-center text-xs text-muted-foreground">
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
