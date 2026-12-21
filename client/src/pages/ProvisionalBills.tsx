import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, FilePlus2, Layers2, Search, X } from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorState, SkeletonList } from "@/components/clinic/ui";
import { formatNepaliDate, money, todayISO } from "@shared/clinic";

type PaymentMethod = "cash" | "bank" | "credit";

function normalizePatientName(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

export default function ProvisionalBills() {
  const utils = trpc.useUtils();
  const provisionsQuery = trpc.salesPurchase.listProvisions.useQuery();
  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency ?? "NPR";
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [patientSearch, setPatientSearch] = useState("");
  const [selectedPatientKey, setSelectedPatientKey] = useState<string | null>(null);
  const [patientDropdownOpen, setPatientDropdownOpen] = useState(false);
  const [issuingId, setIssuingId] = useState<string | null>(null);
  const [consolidateOpen, setConsolidateOpen] = useState(false);
  const [soldAt, setSoldAt] = useState(todayISO);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("cash");
  const [notice, setNotice] = useState<{ type: "success" | "error"; message: string } | null>(
    null,
  );
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (consolidateOpen && !dialog.open) dialog.showModal();
    if (!consolidateOpen && dialog.open) dialog.close();
  }, [consolidateOpen]);

  const openBills = useMemo(
    () =>
      (provisionsQuery.data ?? []).filter(
        (bill) => bill.status === "open" && !bill.issuedSalesBillId,
      ),
    [provisionsQuery.data],
  );
  const patientOptions = useMemo(() => {
    const map = new Map<
      string,
      { key: string; name: string; code: string | null; phone: string | null; openCount: number; openTotal: number }
    >();
    for (const bill of provisionsQuery.data ?? []) {
      const key = bill.patientId || normalizePatientName(bill.customerName);
      if (!key) continue;
      const current = map.get(key);
      const isOpen = bill.status === "open" && !bill.issuedSalesBillId;
      if (current) {
        if (isOpen) {
          current.openCount += 1;
          current.openTotal += bill.total;
        }
      } else {
        map.set(key, {
          key,
          name: bill.customerName,
          code: bill.customerCode,
          phone: bill.customerPhone,
          openCount: isOpen ? 1 : 0,
          openTotal: isOpen ? bill.total : 0,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [provisionsQuery.data]);
  const matchingPatients = useMemo(() => {
    const query = patientSearch.trim().toLowerCase();
    return patientOptions
      .filter((patient) =>
        !query ||
        `${patient.name} ${patient.code ?? ""} ${patient.phone ?? ""}`.toLowerCase().includes(query),
      )
      .slice(0, 8);
  }, [patientOptions, patientSearch]);
  const visibleBills = useMemo(
    () =>
      (provisionsQuery.data ?? []).filter(
        (bill) =>
          !selectedPatientKey ||
          (bill.patientId || normalizePatientName(bill.customerName)) === selectedPatientKey,
      ),
    [provisionsQuery.data, selectedPatientKey],
  );
  const visibleOpenBills = visibleBills.filter(
    (bill) => bill.status === "open" && !bill.issuedSalesBillId,
  );
  const selectedBills = visibleOpenBills.filter((bill) => selectedIds.includes(bill.id));
  const selectedTotal = selectedBills.reduce((sum, bill) => sum + bill.total, 0);
  const allOpenSelected =
    visibleOpenBills.length > 0 && visibleOpenBills.every((bill) => selectedIds.includes(bill.id));

  const refreshLists = async () => {
    await Promise.all([
      utils.salesPurchase.listProvisions.invalidate(),
      utils.salesPurchase.listSales.invalidate(),
    ]);
  };

  const issueMutation = trpc.salesPurchase.issueSaleFromProvision.useMutation({
    onSuccess: async (_result, variables) => {
      await refreshLists();
      setIssuingId(null);
      setNotice({ type: "success", message: "Sales invoice issued from the provisional bill." });
      setSelectedIds((ids) => ids.filter((id) => id !== variables.provisionBillId));
    },
    onError: (error) => {
      setIssuingId(null);
      setNotice({ type: "error", message: error.message });
    },
  });

  const consolidateMutation = trpc.salesPurchase.consolidateBill.useMutation({
    onSuccess: async () => {
      await refreshLists();
      setSelectedIds([]);
      setConsolidateOpen(false);
      setNotice({ type: "success", message: "Selected provisional bills were consolidated and issued." });
    },
    onError: (error) => {
      setNotice({ type: "error", message: error.message });
    },
  });

  function toggleBill(id: string) {
    setSelectedIds((ids) => (ids.includes(id) ? ids.filter((selectedId) => selectedId !== id) : [...ids, id]));
  }

  function choosePatient(patient: (typeof patientOptions)[number]) {
    setSelectedPatientKey(patient.key);
    setPatientSearch(`${patient.code ? `${patient.code} · ` : ""}${patient.name}`);
    setPatientDropdownOpen(false);
    setNotice(null);
    setSelectedIds(
      openBills
        .filter((bill) => (bill.patientId || normalizePatientName(bill.customerName)) === patient.key)
        .map((bill) => bill.id),
    );
  }

  function clearPatient() {
    setPatientSearch("");
    setSelectedPatientKey(null);
    setPatientDropdownOpen(false);
    setSelectedIds([]);
  }

  function issueBill(bill: (typeof openBills)[number]) {
    setNotice(null);
    setIssuingId(bill.id);
    const method: PaymentMethod =
      bill.paymentMethod === "bank" || bill.paymentMethod === "credit"
        ? bill.paymentMethod
        : "cash";
    issueMutation.mutate({
      provisionBillId: bill.id,
      soldAt: todayISO(),
      paymentMethod: method,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  function openConsolidation() {
    setNotice(null);
    const customerNames = new Set(
      selectedBills.map((bill) => bill.customerName.trim().toLowerCase()),
    );
    if (selectedBills.length === 0) {
      setNotice({ type: "error", message: "Select at least one open provisional bill." });
      return;
    }
    if (customerNames.size !== 1 || customerNames.has("")) {
      setNotice({
        type: "error",
        message: "Consolidate open provisional bills for one patient or customer at a time.",
      });
      return;
    }
    if (selectedTotal <= 0) {
      setNotice({ type: "error", message: "The selected bills must have a total greater than zero." });
      return;
    }
    setSoldAt(todayISO());
    setPaymentMethod("cash");
    setConsolidateOpen(true);
  }

  function confirmConsolidation() {
    setNotice(null);
    consolidateMutation.mutate({
      provisionIds: selectedBills.map((bill) => bill.id),
      soldAt,
      paymentMethod,
      idempotencyKey: crypto.randomUUID(),
    });
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-3">
      <header className="flex flex-col gap-3 border-b border-border/70 pb-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
            Sales
          </p>
          <h1 className="font-display text-xl font-bold tracking-tight">Provisional Bills</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Search and select a patient to view all their provisional bills; open bills are selected
            for consolidation automatically.
          </p>
        </div>
        <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:flex-row sm:items-end">
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={patientSearch}
              onChange={(event) => {
                setPatientSearch(event.currentTarget.value);
                setSelectedPatientKey(null);
                setSelectedIds([]);
                setPatientDropdownOpen(true);
              }}
              onFocus={() => setPatientDropdownOpen(true)}
              onBlur={() => window.setTimeout(() => setPatientDropdownOpen(false), 120)}
              placeholder="Search patient name or code"
              className="h-8 rounded-lg bg-card pl-8 pr-8 text-[0.68rem]"
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={patientDropdownOpen}
              aria-controls="provisional-patient-options"
              aria-label="Search patients with provisional bills"
            />
            {patientSearch && (
              <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={clearPatient}
                className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label="Clear patient search"
              >
                <X className="size-3.5" />
              </button>
            )}
            {patientDropdownOpen && (
              <div
                id="provisional-patient-options"
                role="listbox"
                aria-label="Patients with provisional bills"
                className="absolute left-0 right-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
              >
                {matchingPatients.length === 0 ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">
                    No patients match this search.
                  </p>
                ) : (
                  matchingPatients.map((patient) => (
                    <button
                      key={patient.key}
                      type="button"
                      role="option"
                      aria-selected={selectedPatientKey === patient.key}
                      onClick={() => choosePatient(patient)}
                      className="flex w-full items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground"
                    >
                      <span className="min-w-0 truncate font-medium">
                        {patient.code ? `${patient.code} · ` : ""}
                        {patient.name}
                        {patient.phone ? ` · ${patient.phone}` : ""}
                      </span>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {patient.openCount} open · {money(patient.openTotal, currency)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </div>
          <Button
            type="button"
            size="sm"
            className="h-8 gap-1.5 text-xs"
            onClick={openConsolidation}
            disabled={selectedBills.length === 0 || consolidateMutation.isPending || issueMutation.isPending}
          >
            <Layers2 className="size-3.5" />
            Consolidate selected ({selectedBills.length})
          </Button>
        </div>
      </header>

      {notice && (
        <p
          role={notice.type === "error" ? "alert" : "status"}
          className={`rounded-lg border px-3 py-2 text-xs ${
            notice.type === "error"
              ? "border-destructive/30 bg-destructive/5 text-destructive"
              : "border-emerald-500/25 bg-emerald-500/5 text-emerald-700"
          }`}
        >
          {notice.message}
        </p>
      )}

      <section className="overflow-hidden rounded-xl border border-border bg-card shadow-2xs">
        {provisionsQuery.isLoading && <div className="p-3"><SkeletonList rows={6} /></div>}
        {provisionsQuery.isError && (
          <div className="p-4">
            <ErrorState message={provisionsQuery.error.message} onRetry={() => provisionsQuery.refetch()} />
          </div>
        )}
        {provisionsQuery.data && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left">
              <thead>
                <tr className="bg-muted/35 text-[10px] font-semibold text-muted-foreground">
                  <th scope="col" className="w-10 px-3 py-2">
                    <input
                      type="checkbox"
                      aria-label={
                        selectedPatientKey
                          ? "Select all open provisional bills for this patient"
                          : "Select all open provisional bills"
                      }
                      checked={allOpenSelected}
                      disabled={visibleOpenBills.length === 0}
                      onChange={() =>
                        setSelectedIds(allOpenSelected ? [] : visibleOpenBills.map((bill) => bill.id))
                      }
                      className="size-3.5 accent-primary"
                    />
                  </th>
                  <th scope="col" className="px-3 py-2">Date</th>
                  <th scope="col" className="px-3 py-2">Provisional bill no.</th>
                  <th scope="col" className="px-3 py-2">Patient / customer</th>
                  <th scope="col" className="px-3 py-2 text-right">Amount</th>
                  <th scope="col" className="px-3 py-2 text-center">Status</th>
                  <th scope="col" className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {visibleBills.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-3 py-10 text-center text-xs text-muted-foreground">
                      {selectedPatientKey
                        ? "No provisional bills found for this patient."
                        : "No provisional bills yet."}
                    </td>
                  </tr>
                ) : (
                  visibleBills.map((bill) => {
                    const isOpen = bill.status === "open" && !bill.issuedSalesBillId;
                    const isIssuing = issuingId === bill.id && issueMutation.isPending;
                    return (
                      <tr key={bill.id} className="hover:bg-muted/20">
                        <td className="px-3 py-2.5">
                          {isOpen ? (
                            <input
                              type="checkbox"
                              aria-label={`Select provisional bill ${bill.provisionNo}`}
                              checked={selectedIds.includes(bill.id)}
                              onChange={() => toggleBill(bill.id)}
                              className="size-3.5 accent-primary"
                            />
                          ) : <span className="text-xs text-muted-foreground">—</span>}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground">
                          {formatNepaliDate(bill.provisionedAt)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs font-semibold">
                          {bill.provisionNo}
                        </td>
                        <td className="max-w-[24rem] truncate px-3 py-2.5 text-xs font-medium">
                          {bill.customerName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-bold tabular-nums">
                          {money(bill.total, currency)}
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <span className={`rounded-full px-2 py-0.5 text-[9px] font-semibold ${
                            isOpen ? "bg-amber-500/15 text-amber-800" : "bg-emerald-500/15 text-emerald-700"
                          }`}>
                            {isOpen ? "Open" : "Issued"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          {isOpen ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-7 gap-1 px-2 text-[10px]"
                              disabled={isIssuing || issueMutation.isPending || consolidateMutation.isPending}
                              onClick={() => issueBill(bill)}
                            >
                              <FilePlus2 className="size-3" />
                              {isIssuing ? "Issuing…" : "Issue bill"}
                            </Button>
                          ) : (
                            <span className="text-[10px] text-muted-foreground">—</span>
                          )}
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

      <dialog
        ref={dialogRef}
        aria-labelledby="consolidate-provisional-title"
        className="w-[min(92vw,28rem)] rounded-xl border border-border bg-card p-0 text-foreground shadow-xl backdrop:bg-black/40"
        onCancel={(event) => {
          event.preventDefault();
          setConsolidateOpen(false);
        }}
      >
        <div className="space-y-4 p-4">
          <div>
            <h2 id="consolidate-provisional-title" className="font-display text-base font-bold">
              Consolidate provisional bills
            </h2>
            <p className="mt-1 text-xs text-muted-foreground">
              {selectedBills.length} bill{selectedBills.length === 1 ? "" : "s"} ·{" "}
              {selectedBills[0]?.customerName} · {money(selectedTotal, currency)}
            </p>
          </div>
          <label className="block space-y-1 text-xs font-medium">
            Invoice date
            <input
              type="date"
              value={soldAt}
              onChange={(event) => setSoldAt(event.currentTarget.value)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
            />
          </label>
          <label className="block space-y-1 text-xs font-medium">
            Payment method
            <select
              value={paymentMethod}
              onChange={(event) => setPaymentMethod(event.currentTarget.value as PaymentMethod)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="cash">Cash</option>
              <option value="bank">Bank / QR</option>
              <option value="credit">Credit</option>
            </select>
          </label>
          <p className="text-[10px] text-muted-foreground">
            Cash and bank invoices are marked paid in full. Credit carries forward payments already recorded on the provisional bills.
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConsolidateOpen(false)}
              disabled={consolidateMutation.isPending}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={confirmConsolidation}
              disabled={consolidateMutation.isPending || selectedBills.length === 0}
            >
              <ClipboardList className="mr-1 size-3.5" />
              {consolidateMutation.isPending ? "Issuing…" : "Consolidate and issue"}
            </Button>
          </div>
        </div>
      </dialog>
    </div>
  );
}
