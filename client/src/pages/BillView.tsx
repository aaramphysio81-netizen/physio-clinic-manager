import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, CheckCircle2, Loader2, Printer, Trash2, Wallet, X } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import { VISITOR_FOOD_TAG } from "@/components/clinic/actions";
import {
  BILL_STATUS_META,
  PAYMENT_LABEL,
  billStatus,
  formatDate,
  formatDateTime,
  money,
  round2,
  type PaymentMethod,
} from "@shared/clinic";

type BillOpdItem = {
  id: string;
  itemType: string;
  itemName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

type ParsedServiceDetail = {
  name: string;
  times: number;
  amountLabel?: string;
};

function parseServicesFromText(rawText?: string | null): ParsedServiceDetail[] {
  if (!rawText) return [];
  const match = rawText.match(/Services:\s*([^\n·]+(?:\s*·\s*[^·\n]+)*)/i);
  const sourceSegment = match ? match[1] : rawText;

  const results: ParsedServiceDetail[] = [];
  const parts = sourceSegment.split(/,\s*(?=[A-Za-z0-9\u0900-\u097F])/);
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const itemMatch = trimmed.match(/^(.+?)\s*[×x]\s*(\d+)(?:\s*\(([^)]+)\))?$/i);
    if (itemMatch) {
      results.push({
        name: itemMatch[1].trim(),
        times: Math.max(1, Number(itemMatch[2]) || 1),
        amountLabel: itemMatch[3]?.trim(),
      });
    }
  }
  return results;
}

function mergeDuplicateItems(items: BillOpdItem[]): BillOpdItem[] {
  const merged = new Map<string, BillOpdItem>();
  for (const item of items) {
    const cleanName = item.itemName.trim() || "Service";
    const key = `${item.itemType}::${cleanName.toLowerCase()}`;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const lineTotal = round2(Number(item.lineTotal) || 0);
    const unitPrice = Number(item.unitPrice) || 0;

    const existing = merged.get(key);
    if (existing) {
      const nextQty = existing.quantity + qty;
      const nextTotal = round2(existing.lineTotal + lineTotal);
      merged.set(key, {
        ...existing,
        itemName: cleanName,
        quantity: nextQty,
        lineTotal: nextTotal,
        unitPrice: nextQty > 0 ? round2(nextTotal / nextQty) : unitPrice,
      });
    } else {
      merged.set(key, {
        ...item,
        itemName: cleanName,
        quantity: qty,
        unitPrice,
        lineTotal,
      });
    }
  }
  return [...merged.values()];
}

type ReceiptDialogProps = {
  open: boolean;
  onClose: () => void;
  billId: string;
  billNo: string;
  due: number;
  currency: string;
  onDone?: () => void;
};

export function ReceiptDialog({
  open,
  onClose,
  billId,
  billNo,
  due,
  currency,
  onDone,
}: ReceiptDialogProps) {
  const utils = trpc.useUtils();
  const [amount, setAmount] = useState(String(Math.max(0, due)));
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAmount(String(Math.max(0, due)));
      setMethod("cash");
      setReference("");
      setErrorMsg(null);
    }
  }, [open, due]);

  const addReceipt = trpc.bills.addReceipt.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bills.get.invalidate({ id: billId }),
        utils.bills.list.invalidate(),
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.expenses.summary.invalidate(),
      ]);
      onDone?.();
      onClose();
    },
    onError: (err) => {
      setErrorMsg(err.message);
    },
  });

  if (!open) return null;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setErrorMsg("Enter a valid receipt amount greater than 0.");
      return;
    }

    addReceipt.mutate({
      billId,
      amount: parsedAmount,
      method,
      reference: reference.trim() || undefined,
    });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl border bg-card p-5 shadow-xl">
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h3 className="font-display text-base font-bold">Record receipt</h3>
            <p className="text-xs text-muted-foreground">
              Bill {billNo} · Balance due: {money(due, currency)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close receipt dialog"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold">Amount ({currency})</label>
            <Input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Payment method</label>
            <select
              value={method}
              onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            >
              {Object.entries(PAYMENT_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Reference / Note (optional)</label>
            <Input
              type="text"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              placeholder="e.g., eSewa / Khalti / Cash voucher #12"
            />
          </div>

          {errorMsg && <p className="text-xs font-medium text-rose-600">{errorMsg}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={addReceipt.isPending}>
              {addReceipt.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Save receipt
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function BillView() {
  const params = useParams<{ id: string; billId: string }>();
  const utils = trpc.useUtils();
  const bill = trpc.bills.get.useQuery({ id: params.billId });
  const [receiptOpen, setReceiptOpen] = useState(false);

  const removeReceipt = trpc.bills.removeReceipt.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.bills.get.invalidate({ id: params.billId }),
        utils.patients.get.invalidate({ id: params.id }),
        utils.patients.list.invalidate(),
        utils.bills.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.expenses.summary.invalidate(),
      ]);
    },
  });

  const parsedFallbackServices = useMemo(() => {
    if (!bill.data) return [];
    const dataAny = bill.data as Record<string, any>;
    const b = dataAny.bill ?? {};
    const visits = Array.isArray(dataAny.opdVisits) ? dataAny.opdVisits : [];
    const visitNotes = visits
      .map((v: Record<string, any>) => String(v?.treatmentNotes ?? v?.notes ?? ""))
      .join("\n");
    const combinedText = [b?.notes, visitNotes].filter(Boolean).join("\n");
    return parseServicesFromText(combinedText);
  }, [bill.data]);

  if (bill.isLoading) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <SkeletonList rows={4} />
      </div>
    );
  }
  if (bill.isError || !bill.data) {
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        <ErrorState
          message={bill.error?.message ?? "Bill not found."}
          onRetry={() => bill.refetch()}
        />
        <Button asChild variant="outline" className="rounded-xl">
          <Link to="/billing">
            <ArrowLeft className="size-4" /> All bills
          </Link>
        </Button>
      </div>
    );
  }

  const { bill: b, patient, receipts, paid, due, settings } = bill.data;
  const currency = settings?.currency ?? "NPR";
  const clinicName = settings?.clinicName ?? "Physio Clinic";
  const status = billStatus(b.total, paid);
  const sm = BILL_STATUS_META[status];
  const subtotal = b.roomTotal + b.foodTotal + b.opdFee + b.otherCharges;

  const hasVisitorFood = b.foodTotal > 0 && Boolean(b.notes?.includes(VISITOR_FOOD_TAG));
  const perPersonFoodRate = hasVisitorFood ? round2(b.foodRatePerDay / 2) : b.foodRatePerDay;
  const patientFoodTotal = hasVisitorFood ? round2(b.foodTotal / 2) : b.foodTotal;
  const visitorFoodTotal = hasVisitorFood ? round2(b.foodTotal - patientFoodTotal) : 0;
  const cleanBillNotes = b.notes ? b.notes.replace(VISITOR_FOOD_TAG, "").trim() : "";

  const billAny = b as typeof b & {
    opdItems?: BillOpdItem[];
    items?: BillOpdItem[];
  };
  const opdItems = Array.isArray(billAny.opdItems)
    ? billAny.opdItems
    : Array.isArray(billAny.items)
      ? billAny.items
      : [];
  const packageItems = mergeDuplicateItems(opdItems.filter((i) => i.itemType === "package"));
  const serviceItems = mergeDuplicateItems(opdItems.filter((i) => i.itemType !== "package"));
  const accountedOpdItemsTotal = opdItems.reduce((sum, i) => sum + (Number(i.lineTotal) || 0), 0);
  const remainingOpdFee = Math.max(0, (Number(b.opdFee) || 0) - accountedOpdItemsTotal);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Toolbar — hidden when printing */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="rounded-lg text-xs">
          <Link to={`/patients/${params.id}`}>
            <ArrowLeft className="size-3.5" /> Back to patient
          </Link>
        </Button>
        <div className="flex gap-1.5">
          {due > 0 && (
            <Button size="sm" className="rounded-lg text-xs" onClick={() => setReceiptOpen(true)}>
              <Wallet className="size-3.5" /> Record receipt
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="rounded-lg text-xs"
            onClick={() => window.print()}
          >
            <Printer className="size-3.5" /> Print / PDF
          </Button>
        </div>
      </div>

      {/* ── The bill sheet ───────────────────────────────────────────── */}
      <article className="print-sheet card-soft overflow-hidden">
        <header className="border-b border-border/70 bg-primary/5 px-5 py-5 sm:px-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-xl leading-tight font-bold tracking-tight">
                {clinicName}
              </h1>
              <p className="mt-0.5 text-xs font-medium text-muted-foreground">
                Physiotherapy · Invoice
              </p>
            </div>
            <div className="text-right">
              <p className="font-display text-sm font-bold tracking-tight">{b.billNo}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(b.issuedAt)}</p>
              <Pill tone={sm.tone} className="mt-1.5">
                {sm.label}
              </Pill>
            </div>
          </div>
        </header>

        <div className="grid gap-4 border-b border-border/70 px-5 py-4 sm:grid-cols-2 sm:px-7">
          <div>
            <p className="text-caption mb-1">Billed to</p>
            <p className="font-display text-sm font-bold tracking-tight">
              {patient?.fullName ?? "—"}
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {patient?.code}
              {patient?.age != null && ` · ${patient.age}y`}
              {patient?.sex && ` · ${patient.sex}`}
            </p>
            {patient?.phone && (
              <p className="mt-0.5 text-xs text-muted-foreground">{patient.phone}</p>
            )}
            {patient?.address && (
              <p className="mt-0.5 text-xs text-muted-foreground">{patient.address}</p>
            )}
          </div>
          <div className="sm:text-right">
            <p className="text-caption mb-1">Stay / Bill details</p>
            {b.days > 0 ? (
              <>
                <p className="text-sm font-semibold">
                  {b.days} day{b.days === 1 ? "" : "s"} admitted
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {money(b.ratePerDay, currency)}/day room
                  {b.foodTotal > 0 &&
                    (hasVisitorFood
                      ? ` · ${money(perPersonFoodRate, currency)}/day food × 2 (patient & visitor)`
                      : ` · ${money(b.foodRatePerDay, currency)}/day food`)}
                </p>
              </>
            ) : (
              <p className="text-sm font-semibold">
                {packageItems.length > 0
                  ? `OPD · ${packageItems.map((p) => p.itemName).join(", ")}`
                  : "OPD only"}
              </p>
            )}
            <p className="mt-0.5 text-xs text-muted-foreground">
              Bill type: <span className="uppercase">{b.billType || "opd"}</span> · Issued{" "}
              {formatDateTime(b.issuedAt)}
            </p>
          </div>
        </div>

        {/* Line items */}
        <div className="px-5 py-4 sm:px-7">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/70 text-left">
                <th className="pb-2 text-caption font-semibold">Description</th>
                <th className="pb-2 text-right text-caption font-semibold">Qty</th>
                <th className="pb-2 text-right text-caption font-semibold">Rate</th>
                <th className="pb-2 text-right text-caption font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {b.days > 0 && (
                <tr>
                  <td className="py-2.5">Room / bed charges</td>
                  <td className="py-2.5 text-right tabular-nums">{b.days}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(b.ratePerDay, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(b.roomTotal, currency)}
                  </td>
                </tr>
              )}
              {b.foodTotal > 0 && (
                <tr>
                  <td className="py-2.5">
                    {hasVisitorFood ? "Food facility (patient)" : "Food facility"}
                  </td>
                  <td className="py-2.5 text-right tabular-nums">{b.days}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(perPersonFoodRate, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(patientFoodTotal, currency)}
                  </td>
                </tr>
              )}
              {hasVisitorFood && visitorFoodTotal > 0 && (
                <tr>
                  <td className="py-2.5">Food for visitor</td>
                  <td className="py-2.5 text-right tabular-nums">{b.days}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(perPersonFoodRate, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(visitorFoodTotal, currency)}
                  </td>
                </tr>
              )}
              {packageItems.map((pkg) => (
                <tr key={pkg.id}>
                  <td className="py-2.5">{pkg.itemName}</td>
                  <td className="py-2.5 text-right tabular-nums">{pkg.quantity}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(pkg.unitPrice, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(pkg.lineTotal, currency)}
                  </td>
                </tr>
              ))}
              {serviceItems.map((svc) => (
                <tr key={svc.id}>
                  <td className="py-2.5">{svc.itemName}</td>
                  <td className="py-2.5 text-right tabular-nums">{svc.quantity}</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(svc.unitPrice, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(svc.lineTotal, currency)}
                  </td>
                </tr>
              ))}
              {remainingOpdFee > 0 && (
                <tr>
                  <td className="py-2.5">
                    <div>OPD / treatment visits</div>
                    {serviceItems.length === 0 && parsedFallbackServices.length > 0 && (
                      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                        {parsedFallbackServices.map((item, idx) => (
                          <li key={`${item.name}-${idx}`}>
                            • {item.name} ×{item.times}
                            {item.amountLabel ? ` (${item.amountLabel})` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="py-2.5 align-top text-right tabular-nums">1</td>
                  <td className="py-2.5 align-top text-right tabular-nums">
                    {money(remainingOpdFee, currency)}
                  </td>
                  <td className="py-2.5 align-top text-right font-semibold tabular-nums">
                    {money(remainingOpdFee, currency)}
                  </td>
                </tr>
              )}
              {b.otherCharges > 0 && (
                <tr>
                  <td className="py-2.5">Other charges</td>
                  <td className="py-2.5 text-right tabular-nums">1</td>
                  <td className="py-2.5 text-right tabular-nums">
                    {money(b.otherCharges, currency)}
                  </td>
                  <td className="py-2.5 text-right font-semibold tabular-nums">
                    {money(b.otherCharges, currency)}
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {/* Full bill summary breakdown */}
          <div className="mt-4 ml-auto max-w-xs space-y-1.5 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{money(subtotal, currency)}</span>
            </div>
            {b.opdFee > 0 && (
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>OPD charges total</span>
                <span className="tabular-nums">{money(b.opdFee, currency)}</span>
              </div>
            )}
            {b.discount > 0 && (
              <div className="flex justify-between text-emerald-700">
                <span>Discount</span>
                <span className="tabular-nums">−{money(b.discount, currency)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-border pt-2">
              <span className="font-display font-bold">Total bill</span>
              <span className="font-display text-lg font-bold tabular-nums">
                {money(b.total, currency)}
              </span>
            </div>
            <div className="flex justify-between text-emerald-700">
              <span>Received</span>
              <span className="tabular-nums">{money(paid, currency)}</span>
            </div>
            <div
              className={cn(
                "flex items-baseline justify-between rounded-lg px-2.5 py-1.5",
                due > 0 ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700",
              )}
            >
              <span className="font-display font-bold">Balance due</span>
              <span className="font-display text-base font-bold tabular-nums">
                {money(due, currency)}
              </span>
            </div>
          </div>

          {cleanBillNotes && (
            <p className="mt-4 rounded-lg bg-muted/40 px-3 py-2 text-xs whitespace-pre-line text-foreground/75">
              {cleanBillNotes}
            </p>
          )}
        </div>

        <footer className="border-t border-border/70 px-5 py-3 text-center text-[0.68rem] text-muted-foreground sm:px-7">
          Thank you. This is a computer-generated invoice from {clinicName}.
        </footer>
      </article>

      {/* ── Receipts ─────────────────────────────────────────────────── */}
      <section className="no-print card-soft overflow-hidden">
        <header className="flex items-center justify-between gap-2 border-b border-border/70 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-section">Receipts</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {receipts.length === 0
                ? "No payments recorded yet"
                : `${receipts.length} payment${receipts.length === 1 ? "" : "s"} · ${money(paid, currency)} received`}
            </p>
          </div>
          {due > 0 && (
            <Button size="sm" className="rounded-lg text-xs" onClick={() => setReceiptOpen(true)}>
              <Wallet className="size-3.5" /> Add
            </Button>
          )}
        </header>
        <div className="p-4 sm:p-5">
          {receipts.length === 0 ? (
            <p className="rounded-xl border border-dashed bg-muted/30 px-4 py-6 text-center text-xs text-muted-foreground">
              Record a payment here and the due balance updates everywhere — the patient card, the
              bills list and the accounting summary.
            </p>
          ) : (
            <ul className="divide-y divide-border/60">
              {receipts.map((r) => (
                <li key={r.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="size-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold tabular-nums">
                      {money(r.amount, currency)}
                    </p>
                    <p className="text-[0.68rem] text-muted-foreground">
                      {PAYMENT_LABEL[r.method as PaymentMethod] ?? r.method}
                      {r.reference && ` · ${r.reference}`} · {formatDateTime(r.receivedAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeReceipt.mutate({ id: r.id })}
                    disabled={removeReceipt.isPending}
                    aria-label="Delete receipt"
                    className="grid size-8 place-items-center rounded-lg text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                  >
                    {removeReceipt.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="size-3.5" />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {receiptOpen && (
        <ReceiptDialog
          open
          onClose={() => setReceiptOpen(false)}
          billId={b.id}
          billNo={b.billNo}
          due={due}
          currency={currency}
          onDone={() => {
            utils.bills.get.invalidate({ id: params.billId });
            utils.patients.get.invalidate({ id: params.id });
          }}
        />
      )}
    </div>
  );
}