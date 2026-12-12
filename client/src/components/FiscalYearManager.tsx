import React, { useEffect, useMemo, useState } from "react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { bsToAd, money } from "@shared/clinic";

type FiscalYearItem = {
  code: string;
  label?: string;
  startBs?: string;
  startDateAd?: string;
  endDateAd?: string | null;
  status?: "open" | "closed" | string;
  rolledOverFrom?: string | null;
  rolledOverAt?: string | null;
  notes?: string | null;
  isActive?: boolean;
};

type RolloverAccountSummary = {
  ledgerId: string;
  name: string;
  type: string;
  closingBalance: number;
};

type ResetAccountSummary = {
  ledgerId: string;
  name: string;
  type: string;
  previousTotal: number;
};

type RolloverPreviewData = {
  sourceFiscalYear: string;
  targetFiscalYear: string;
  targetStartBs?: string;
  startDateAd?: string;
  alreadyExists?: boolean;
  carriedAssets?: RolloverAccountSummary[];
  carriedLiabilitiesAndEquity?: RolloverAccountSummary[];
  netProfitOrLoss?: number;
  resetToNilAccounts?: ResetAccountSummary[];
  operationalCarryover?: {
    openPatientDuesCount?: number;
    openPatientDuesTotal?: number;
    activeStockItemsCount?: number;
    stockValueTotal?: number;
  };
};

function isAdminOrOwnerRole(role?: string | null): boolean {
  if (!role) return false;
  const normalized = role.trim().toLowerCase();
  return normalized === "owner" || normalized === "admin";
}

function defaultShrawan1AdForFy(fyCode: string): string {
  const startBsYear = Number(fyCode.split("/")[0]);
  if (!Number.isFinite(startBsYear) || startBsYear < 2000) {
    return new Date().toISOString().slice(0, 10);
  }
  return bsToAd(startBsYear, 4, 1) ?? `${startBsYear - 57}-07-17`;
}

function nextFyCodeFrom(currentCode: string): string {
  const parts = currentCode.split("/");
  const startYr = Number(parts[0]);
  const endYr = Number(parts[1]);
  if (Number.isFinite(startYr) && Number.isFinite(endYr)) {
    return `${startYr + 1}/${String(endYr + 1).padStart(2, "0")}`;
  }
  return "2084/85";
}

export function FiscalYearManager({
  userRole,
  variant = "panel",
  allowRollover = true,
  onFiscalYearChanged,
}: {
  userRole?: string | null;
  variant?: "panel" | "inline";
  allowRollover?: boolean;
  onFiscalYearChanged?: (newFyCode: string) => void;
}) {
  const { user } = useAuth();
  const effectiveRole = userRole ?? user?.role ?? null;
  const canManageFy = isAdminOrOwnerRole(effectiveRole);
  const utils = trpc.useUtils();

  const { data: fyData, isLoading: isLoadingYears } = trpc.fiscalYear.list.useQuery();
  const settingsQuery = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const currency = settingsQuery.data?.currency ?? "NPR";

  const activeFiscalYear = fyData?.activeFiscalYear ?? "2083/84";
  const years = useMemo(
    () => ((fyData?.years ?? []) as FiscalYearItem[]),
    [fyData?.years],
  );

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [sourceFiscalYear, setSourceFiscalYear] = useState("2083/84");
  const [targetFiscalYear, setTargetFiscalYear] = useState("2084/85");
  const [startDateAd, setStartDateAd] = useState(() => defaultShrawan1AdForFy("2084/85"));
  const [closeNetProfitToEquity, setCloseNetProfitToEquity] = useState(true);
  const [carryReceivables, setCarryReceivables] = useState(true);
  const [carryStock, setCarryStock] = useState(true);
  const [switchActive, setSwitchActive] = useState(true);
  const [notes, setNotes] = useState(
    "New Bikram Sambat financial year starting 1 Shrawan 2084",
  );
  const [confirmText, setConfirmText] = useState("");
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!isModalOpen) {
      setSourceFiscalYear(activeFiscalYear || "2083/84");
      return;
    }
    const src = activeFiscalYear || "2083/84";
    const nextCode = nextFyCodeFrom(src);
    const bsStart = nextCode.split("/")[0] || "2084";
    setSourceFiscalYear(src);
    setTargetFiscalYear(nextCode);
    setStartDateAd(defaultShrawan1AdForFy(nextCode));
    setNotes(`New Bikram Sambat financial year starting 1 Shrawan ${bsStart}`);
    setConfirmText("");
    setFeedbackError(null);
    setFeedbackSuccess(null);
  }, [isModalOpen, activeFiscalYear]);

  const handleTargetFyChange = (nextVal: string) => {
    setTargetFiscalYear(nextVal);
    setFeedbackError(null);
    setFeedbackSuccess(null);
    const trimmed = nextVal.trim();
    if (/^\d{4}\/\d{2}$/.test(trimmed)) {
      setStartDateAd(defaultShrawan1AdForFy(trimmed));
      const bsStart = trimmed.split("/")[0];
      setNotes(`New Bikram Sambat financial year starting 1 Shrawan ${bsStart}`);
    }
  };

  const validTargetFormat = /^\d{4}\/\d{2}$/.test(targetFiscalYear.trim());
  const validSourceFormat = /^\d{4}\/\d{2}$/.test(sourceFiscalYear.trim());
  const validDateFormat = /^\d{4}-\d{2}-\d{2}$/.test(startDateAd.trim());

  const {
    data: previewRaw,
    isFetching: isLoadingPreview,
    error: previewError,
  } = trpc.fiscalYear.previewRollover.useQuery(
    {
      sourceFiscalYear: sourceFiscalYear.trim(),
      targetFiscalYear: targetFiscalYear.trim(),
      startDateAd: validDateFormat ? startDateAd.trim() : undefined,
      carryStock,
      carryReceivables,
      closeNetProfitToEquity,
    },
    {
      enabled:
        isModalOpen &&
        canManageFy &&
        validSourceFormat &&
        validTargetFormat &&
        sourceFiscalYear.trim() !== targetFiscalYear.trim(),
    },
  );

  const preview = previewRaw as RolloverPreviewData | undefined;

  const invalidateAllFiscalScopedQueries = async () => {
    await Promise.all([
      utils.fiscalYear.list.invalidate(),
      utils.accounting.overview.invalidate(),
      utils.accounting.ledgers.invalidate(),
      utils.accounting.balances.invalidate(),
      utils.accounting.trial.invalidate(),
      utils.accounting.journal.invalidate(),
      utils.expenses.summary.invalidate(),
      utils.expenses.list.invalidate(),
      utils.bills.list.invalidate(),
      utils.patients.list.invalidate(),
      utils.reports.packages.invalidate(),
      utils.reports.clinicSummary.invalidate(),
      utils.dashboard.clinic.invalidate(),
      utils.salesPurchase?.listSales?.invalidate?.() ?? Promise.resolve(),
      utils.salesPurchase?.listPurchases?.invalidate?.() ?? Promise.resolve(),
    ]);
  };

  const setActiveMutation = trpc.fiscalYear.setActive.useMutation({
    onSuccess: async (res) => {
      setFeedbackError(null);
      await invalidateAllFiscalScopedQueries();
      const updatedCode =
        (res as { activeFiscalYear?: string } | undefined)?.activeFiscalYear ?? activeFiscalYear;
      onFiscalYearChanged?.(updatedCode);
    },
    onError: (err) => {
      setFeedbackError(err.message || "Could not switch financial year.");
    },
  });

  const createAndTransferMutation = trpc.fiscalYear.createAndTransfer.useMutation({
    onSuccess: async (res) => {
      setFeedbackError(null);
      const resultObj = res as
        | {
            created?: { code?: string };
            targetFiscalYear?: string;
            activeFiscalYear?: string;
            postedEntryNo?: string | null;
          }
        | undefined;
      const createdCode =
        resultObj?.created?.code ??
        resultObj?.targetFiscalYear ??
        targetFiscalYear.trim();
      const voucherNote = resultObj?.postedEntryNo
        ? ` Journal entry ${resultObj.postedEntryNo} posted.`
        : "";
      setFeedbackSuccess(
        `Created FY ${createdCode} and carried forward opening balances. Income & Expenses start at ${money(0, currency)}.${voucherNote}`,
      );
      await invalidateAllFiscalScopedQueries();
      onFiscalYearChanged?.(resultObj?.activeFiscalYear ?? createdCode);
    },
    onError: (err) => {
      setFeedbackError(err.message || "Financial year rollover failed.");
    },
  });

  const carriedAssets = preview?.carriedAssets ?? [];
  const carriedLiabilitiesAndEquity = preview?.carriedLiabilitiesAndEquity ?? [];
  const resetToNilAccounts = preview?.resetToNilAccounts ?? [];

  const totalAssetsCarried = useMemo(() => {
    return carriedAssets.reduce((sum, item) => sum + Number(item.closingBalance || 0), 0);
  }, [carriedAssets]);

  const totalLiabilitiesEquityCarried = useMemo(() => {
    const base = carriedLiabilitiesAndEquity.reduce(
      (sum, item) => sum + Number(item.closingBalance || 0),
      0,
    );
    return closeNetProfitToEquity ? base + Number(preview?.netProfitOrLoss || 0) : base;
  }, [carriedLiabilitiesAndEquity, closeNetProfitToEquity, preview?.netProfitOrLoss]);

  const canSubmitRollover =
    canManageFy &&
    validSourceFormat &&
    validTargetFormat &&
    validDateFormat &&
    sourceFiscalYear.trim() !== targetFiscalYear.trim() &&
    !preview?.alreadyExists &&
    confirmText.trim().toUpperCase() === targetFiscalYear.trim().toUpperCase() &&
    !createAndTransferMutation.isPending;

  const handleSubmitRollover = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmitRollover) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);

    createAndTransferMutation.mutate({
      sourceFiscalYear: sourceFiscalYear.trim(),
      targetFiscalYear: targetFiscalYear.trim(),
      startDateAd: startDateAd.trim(),
      carryStock,
      carryReceivables,
      closeNetProfitToEquity,
      switchActive,
      notes: notes.trim() || null,
    });
  };

  const controlsBar = (
    <div className="inline-flex shrink-0 flex-nowrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 shadow-sm">
      <span className="text-[11px] font-medium whitespace-nowrap text-slate-500">FY (BS):</span>
      <select
        aria-label="Active Financial Year"
        disabled={isLoadingYears || setActiveMutation.isPending || !canManageFy}
        value={activeFiscalYear}
        onChange={(e) => setActiveMutation.mutate({ fiscalYear: e.target.value })}
        className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-slate-800 focus:border-emerald-500 focus:outline-none disabled:opacity-70"
      >
        {years.length > 0 ? (
          years.map((y) => (
            <option key={y.code} value={y.code}>
              FY {y.code}
              {y.status ? ` (${y.status})` : ""}
            </option>
          ))
        ) : (
          <option value={activeFiscalYear}>FY {activeFiscalYear}</option>
        )}
      </select>

      {canManageFy && allowRollover && (
        <button
          type="button"
          onClick={() => setIsModalOpen(true)}
          className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold whitespace-nowrap text-white transition hover:bg-emerald-700"
        >
          + New FY / Rollover
        </button>
      )}
    </div>
  );

  return (
    <>
      {variant === "panel" ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Financial Year &amp; Rollover (Bikram Sambat)
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Switch the active Bikram Sambat fiscal year or carry forward closing balances into a
                new Shrawan–Ashadh cycle (Admin/Owner only).
              </p>
            </div>
            {controlsBar}
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Current working fiscal year:{" "}
              <strong className="text-slate-900">FY {activeFiscalYear} BS</strong>
            </span>
            <span>
              {canManageFy
                ? `Rollover transfers Assets, Liabilities, Equity, dues, and stock while resetting Income & Expenses to ${money(0, currency)}.`
                : "Only an Owner or Admin can switch fiscal years or perform a year-end rollover."}
            </span>
          </div>

          {feedbackError && !isModalOpen && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {feedbackError}
            </div>
          )}
        </section>
      ) : (
        <div className="inline-flex flex-col">
          {controlsBar}
          {feedbackError && !isModalOpen && (
            <div className="mt-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] text-red-700">
              {feedbackError}
            </div>
          )}
        </div>
      )}

      {isModalOpen && canManageFy && allowRollover && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="fy-rollover-title"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <h2 id="fy-rollover-title" className="text-lg font-bold text-slate-900">
                  Create New Financial Year &amp; Transfer Data
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  Carry forward Assets, Liabilities, Equity, dues, and stock as opening balances
                  while starting all Income and Expense accounts fresh at {money(0, currency)}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSubmitRollover} className="mt-4 space-y-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Current / Source FY
                  </label>
                  <input
                    type="text"
                    value={sourceFiscalYear}
                    onChange={(e) => {
                      setSourceFiscalYear(e.target.value);
                      setFeedbackError(null);
                      setFeedbackSuccess(null);
                    }}
                    placeholder="2083/84"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    New Target FY (BS)
                  </label>
                  <input
                    type="text"
                    value={targetFiscalYear}
                    onChange={(e) => handleTargetFyChange(e.target.value)}
                    placeholder="2084/85"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  <span className="mt-1 block text-[11px] text-emerald-700">
                    BS Start: 1 Shrawan ({targetFiscalYear.split("/")[0] || "2084"}-04-01)
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700">
                    Rollover Date (AD)
                  </label>
                  <input
                    type="date"
                    value={startDateAd}
                    onChange={(e) => setStartDateAd(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">
                    Defaulted to 1 Shrawan cutover
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={closeNetProfitToEquity}
                    onChange={(e) => setCloseNetProfitToEquity(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  Transfer {sourceFiscalYear} Net Profit / Loss to Equity
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={carryReceivables}
                    onChange={(e) => setCarryReceivables(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  Keep unpaid dues &amp; receivables open
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={carryStock}
                    onChange={(e) => setCarryStock(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  Carry forward stock &amp; inventory items
                </label>

                <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                  <input
                    type="checkbox"
                    checked={switchActive}
                    onChange={(e) => setSwitchActive(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                  />
                  Switch active working year to {targetFiscalYear}
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Rollover Note (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {/* Rollover Preview Panel */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    Rollover Preview ({sourceFiscalYear} → {targetFiscalYear})
                  </h3>
                  {isLoadingPreview && (
                    <span className="text-xs text-slate-500">Calculating balances...</span>
                  )}
                </div>

                {previewError && (
                  <p className="mt-2 text-xs text-red-600">{previewError.message}</p>
                )}

                {preview?.alreadyExists && (
                  <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Financial year {targetFiscalYear} already exists. Select it from the dropdown
                    instead of rolling over again.
                  </div>
                )}

                {preview && !preview.alreadyExists && (
                  <div className="mt-3 space-y-3 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="rounded-lg bg-emerald-50/70 p-3">
                        <div className="text-[11px] font-medium text-emerald-800">
                          Assets Carried Forward
                        </div>
                        <div className="mt-1 text-sm font-bold text-emerald-950">
                          {money(totalAssetsCarried, currency)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-emerald-700">
                          {carriedAssets.length} asset ledger(s)
                        </div>
                      </div>

                      <div className="rounded-lg bg-sky-50/70 p-3">
                        <div className="text-[11px] font-medium text-sky-800">
                          Liabilities &amp; Equity
                        </div>
                        <div className="mt-1 text-sm font-bold text-sky-950">
                          {money(totalLiabilitiesEquityCarried, currency)}
                        </div>
                        <div className="mt-0.5 text-[11px] text-sky-700">
                          Net P&amp;L: {money(preview.netProfitOrLoss ?? 0, currency)}
                        </div>
                      </div>

                      <div className="rounded-lg bg-amber-50/70 p-3">
                        <div className="text-[11px] font-medium text-amber-800">
                          Income &amp; Expenses
                        </div>
                        <div className="mt-1 text-sm font-bold text-amber-950">
                          {money(0, currency)} (Nil)
                        </div>
                        <div className="mt-0.5 text-[11px] text-amber-700">
                          {resetToNilAccounts.length} P&amp;L ledger(s) reset to 0
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                      <span>
                        Open Dues Carried:{" "}
                        <strong className="text-slate-800">
                          {money(preview.operationalCarryover?.openPatientDuesTotal ?? 0, currency)}
                        </strong>{" "}
                        ({preview.operationalCarryover?.openPatientDuesCount ?? 0} accounts)
                      </span>
                      <span>
                        Stock Value Carried:{" "}
                        <strong className="text-slate-800">
                          {money(preview.operationalCarryover?.stockValueTotal ?? 0, currency)}
                        </strong>{" "}
                        ({preview.operationalCarryover?.activeStockItemsCount ?? 0} items)
                      </span>
                    </div>
                  </div>
                )}
              </div>

              {feedbackError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {feedbackError}
                </div>
              )}

              {feedbackSuccess && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  {feedbackSuccess}
                </div>
              )}

              <div className="flex flex-col justify-between gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-center">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-600">
                    Type <strong>{targetFiscalYear || "2084/85"}</strong> to confirm:
                  </label>
                  <input
                    type="text"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    placeholder={targetFiscalYear || "2084/85"}
                    className="w-28 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setIsModalOpen(false)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    {feedbackSuccess ? "Done" : "Cancel"}
                  </button>
                  <button
                    type="submit"
                    disabled={!canSubmitRollover}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    {createAndTransferMutation.isPending
                      ? "Transferring..."
                      : `Create FY ${targetFiscalYear || "2084/85"} & Transfer`}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}