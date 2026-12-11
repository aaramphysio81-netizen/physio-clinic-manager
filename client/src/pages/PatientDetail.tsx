import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useParams, useRoute } from "wouter";
import {
  ArrowLeft,
  CalendarDays,
  Clock,
  FileText,
  Loader2,
  Plus,
  ReceiptText,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { EmptyState, ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import {
  AdmitDialog,
  CompleteOpdDialog,
  DischargeDialog,
  OpdDialog,
  VISITOR_FOOD_TAG,
} from "@/components/clinic/actions";
import {
  PAYMENT_LABEL,
  STAGE_META,
  formatDate,
  formatDateTime,
  getPatientPackageStatus,
  money,
  round2,
  todayISO,
  type PaymentMethod,
  type Stage,
} from "@shared/clinic";
import { canEditPostedEntries, canPerformActivity } from "@shared/constants";

type DialogState =
  | { kind: "opd" }
  | { kind: "complete_opd" }
  | { kind: "admit" }
  | { kind: "discharge" }
  | { kind: "receipt"; billId?: string; billNo?: string; defaultAmount?: number }
  | null;

function PatientReceiptModal({
  open,
  onClose,
  patientId,
  patientName,
  billId,
  billNo,
  defaultAmount,
  currency,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  billId?: string;
  billNo?: string;
  defaultAmount?: number;
  currency: string;
  onDone: () => void;
}) {
  const utils = trpc.useUtils();
  const [amount, setAmount] = useState(
    defaultAmount && defaultAmount > 0 ? String(defaultAmount) : "",
  );
  const [method, setMethod] = useState<PaymentMethod>("cash");
  const [reference, setReference] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAmount(defaultAmount && defaultAmount > 0 ? String(defaultAmount) : "");
      setMethod("cash");
      setReference("");
      setErrorMsg(null);
    }
  }, [open, defaultAmount, billId]);

  const handleReceiptSuccess = async () => {
    await Promise.all([
      utils.patients.get.invalidate({ id: patientId }),
      utils.patients.list.invalidate(),
      utils.bills.list.invalidate(),
      utils.dashboard.clinic.invalidate(),
      utils.accounting.overview.invalidate(),
      utils.accounting.journal.invalidate(),
      utils.accounting.trial.invalidate(),
      ...(billId ? [utils.bills.get.invalidate({ id: billId })] : []),
    ]);
    onDone();
    onClose();
  };

  const addReceipt = trpc.bills.addReceipt.useMutation({
    onSuccess: handleReceiptSuccess,
    onError: (err) => {
      setErrorMsg(err.message);
    },
  });

  const addAdvanceReceipt = trpc.bills.addAdvanceReceipt.useMutation({
    onSuccess: handleReceiptSuccess,
    onError: (err) => {
      setErrorMsg(err.message);
    },
  });

  const isSaving = addReceipt.isPending || addAdvanceReceipt.isPending;

  if (!open) return null;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setErrorMsg("Enter a valid receipt amount greater than 0.");
      return;
    }

    const trimmedRef = reference.trim() || undefined;

    if (billId) {
      addReceipt.mutate({
        billId,
        amount: parsed,
        method,
        reference: trimmedRef,
        notes: trimmedRef,
        receivedAt: todayISO(),
      });
    } else {
      addAdvanceReceipt.mutate({
        patientId,
        amount: parsed,
        method,
        reference: trimmedRef,
        notes: trimmedRef,
        receivedAt: todayISO(),
      });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border bg-card p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b pb-3">
          <div>
            <h3 className="font-display text-base font-bold">
              {billNo ? `Record receipt · ${billNo}` : "Record advance receipt"}
            </h3>
            <p className="text-xs text-muted-foreground">{patientName}</p>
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
              placeholder="0.00"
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
              placeholder="e.g., Cash / eSewa / Khalti voucher"
            />
          </div>

          {errorMsg && <p className="text-xs font-medium text-rose-600">{errorMsg}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={isSaving}>
              {isSaving && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Save receipt
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

function computeLiveDays(admittedAt: string | null | undefined): number {
  if (!admittedAt) return 1;
  const start = new Date(admittedAt);
  if (Number.isNaN(start.getTime())) return 1;
  const diffMs = Date.now() - start.getTime();
  return Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60 * 24)));
}

function isMultiDayPackageText(input?: string | null): boolean {
  if (!input) return false;
  return /\b(7[\s-]*day|15[\s-]*day|30[\s-]*day|package)\b/i.test(input);
}

export default function PatientDetail({ patientIdProp }: { patientIdProp?: string }) {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);
  const canEditPosted = canEditPostedEntries(user?.role);
  const isOwner = user?.role === "owner";

  const paramsFromHook = useParams<{ id?: string }>();
  const [, paramsFromRoute] = useRoute("/patients/:id");
  const [location, navigate] = useLocation();
  const utils = trpc.useUtils();

  const pathMatch = location.split("?")[0].match(/^\/patients\/([^/]+)$/);
  const patientId = (
    patientIdProp ||
    paramsFromHook?.id ||
    paramsFromRoute?.id ||
    pathMatch?.[1] ||
    ""
  ).trim();

  const patientQuery = trpc.patients.get.useQuery(
    { id: patientId },
    { enabled: Boolean(patientId) },
  );
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery(
    { patientId },
    { enabled: Boolean(patientId) },
  );
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });

  const [dialog, setDialog] = useState<DialogState>(null);

  const deletePatient = trpc.patients.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.bills.list.invalidate(),
        utils.accounting.overview.invalidate(),
      ]);
      navigate("/patients");
    },
  });

  const removeOpdItem = trpc.opd.removeItem.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.patients.get.invalidate({ id: patientId }),
        utils.dashboard.clinic.invalidate(),
        utils.patients.list.invalidate(),
        utils.reports.packages.invalidate(),
      ]);
    },
    onError: (err) => {
      window.alert(`Could not remove item: ${err.message}`);
    },
  });

  const ipdAdditionalServices = useMemo(() => {
    const items = (unbilledQuery.data ?? []) as Array<Record<string, any>>;
    return items.filter(
      (item) =>
        item.itemType === "service" ||
        (!item.itemType &&
          !/\b(bed|room\s*charge|ward\s*charge|ipd\s*room)\b/i.test(String(item.itemName ?? ""))),
    );
  }, [unbilledQuery.data]);

  const ipdAdditionalServicesTotal = useMemo(
    () =>
      round2(
        ipdAdditionalServices.reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0),
      ),
    [ipdAdditionalServices],
  );

  const rawData = patientQuery.data as Record<string, any> | undefined;
  const patientEntity = (rawData?.patient ?? rawData) as Record<string, any> | undefined;
  const visitsForPkg = (rawData?.opdVisits ??
    rawData?.visits ??
    patientEntity?.opdVisits ??
    []) as Array<Record<string, any>>;
  const packagesList = (rawData?.opdPackages ??
    rawData?.packages ??
    patientEntity?.opdPackages ??
    []) as Array<Record<string, any>>;
  const unbilledList = (unbilledQuery.data ?? []) as Array<Record<string, any>>;

  const pkgStatus = useMemo(
    () =>
      getPatientPackageStatus(
        packagesList,
        visitsForPkg,
        patientEntity?.registeredAt,
      ),
    [packagesList, visitsForPkg, patientEntity?.registeredAt],
  );

  const hasMultiDayOpdPackage = useMemo(() => {
    const fromPackages = packagesList.some((pkg) => {
      const daysCount = Number(
        pkg.days ?? pkg.totalDays ?? pkg.sessionsIncluded ?? pkg.sessions ?? 0,
      );
      return daysCount >= 7 || isMultiDayPackageText(String(pkg.name ?? pkg.packageName ?? ""));
    });
    const fromVisits = visitsForPkg.some((v) =>
      isMultiDayPackageText(
        `${String(v.packageName ?? "")} ${String(v.treatmentNotes ?? "")} ${String(v.notes ?? "")}`,
      ),
    );
    const fromUnbilled = unbilledList.some(
      (item) =>
        item.itemType === "package" || isMultiDayPackageText(String(item.itemName ?? "")),
    );
    return fromPackages || fromVisits || fromUnbilled || Number(pkgStatus.totalDays ?? 0) >= 7;
  }, [packagesList, visitsForPkg, unbilledList, pkgStatus.totalDays]);

  const isPackageCompleted = useMemo(() => {
    if (!hasMultiDayOpdPackage) return true;
    const totalDays = Number(pkgStatus.totalDays ?? 0);
    const completedDays = Number(pkgStatus.completedDays ?? 0);
    const remainingDays = Number(pkgStatus.remainingDays ?? 0);
    if (totalDays > 0) {
      return remainingDays <= 0 && completedDays >= totalDays;
    }
    return !pkgStatus.hasIncompletePackage;
  }, [hasMultiDayOpdPackage, pkgStatus]);

  const isIncompleteMultiDayPackage = hasMultiDayOpdPackage && !isPackageCompleted;

  if (!patientId) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-3">
        <EmptyState
          title="Patient not found"
          body="Missing patient identifier. Open a patient record from the clinic board or patients list."
        />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients">
              <ArrowLeft className="mr-1.5 size-3.5" /> Back to patients
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/clinic">Clinic board</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (patientQuery.isLoading) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-1.5 p-2">
        <SkeletonList rows={4} />
      </div>
    );
  }

  if (patientQuery.isError) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-2">
        <ErrorState message={patientQuery.error.message} onRetry={() => patientQuery.refetch()} />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients">
              <ArrowLeft className="mr-1.5 size-3.5" /> Back to patients
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/clinic">Clinic board</Link>
          </Button>
        </div>
      </div>
    );
  }

  const raw = rawData;
  const patient = patientEntity;

  if (!patient || (!patient.id && !patient.fullName && !raw?.bills)) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-2">
        <EmptyState title="Patient not found" body="This patient record may have been removed." />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients">
              <ArrowLeft className="mr-1.5 size-3.5" /> Back to patients
            </Link>
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/clinic">Clinic board</Link>
          </Button>
        </div>
      </div>
    );
  }

  const currency = settings.data?.currency ?? "NPR";
  const resolvedId = String(patient.id ?? patientId);
  const fullName = String(patient.fullName ?? patient.name ?? "Unnamed patient");
  const code = String(patient.code ?? "");
  const stageRaw = String(patient.stage ?? raw?.stage ?? "registered");
  const stage: Stage = stageRaw in STAGE_META ? (stageRaw as Stage) : "registered";
  const stageMeta = STAGE_META[stage];

  const admissionsList = (raw?.admissions ?? patient.admissions ?? []) as Array<Record<string, any>>;
  const activeFromList =
    admissionsList.find((a) => !a.dischargedAt) ?? admissionsList[0] ?? null;
  const admission = (raw?.admission ??
    raw?.activeAdmission ??
    raw?.currentAdmission ??
    patient.admission ??
    activeFromList) as Record<string, any> | null;

  const hasAdmission = Boolean(admission && (stage === "ipd" || !admission.dischargedAt));
  // Staff can issue bill once 7-day / multi-day package is completed;
  // if patient stops early before completing all days, only owner can issue bill.
  const canShowCompleteOpdBill =
    canAct && stage === "opd" && !hasAdmission && (!isIncompleteMultiDayPackage || isOwner);

  const bills = (raw?.bills ?? patient.bills ?? []) as Array<Record<string, any>>;
  const receipts = (raw?.receipts ?? patient.receipts ?? []) as Array<Record<string, any>>;
  const opdVisits = visitsForPkg;
  const opdFeeTotal = Number(raw?.opdFeeTotal ?? patient.opdFeeTotal ?? 0);

  const hasOpdServicesOrVisits =
    unbilledList.length > 0 ||
    opdVisits.some((v) => Number(v.fee ?? v.amount ?? v.charge ?? v.total ?? 0) > 0) ||
    opdFeeTotal > 0;

  const rawHistory = (raw?.history ??
    raw?.events ??
    raw?.timeline ??
    raw?.logs ??
    patient.history ??
    []) as Array<Record<string, any>>;

  const history =
    rawHistory.length > 0
      ? rawHistory
      : [
          ...receipts.map((r) => ({
            id: `receipt-${r.id}`,
            title: `Receipt recorded (${money(Number(r.amount ?? 0), currency)})`,
            subtitle: [r.method, r.reference].filter(Boolean).join(" · "),
            occurredAt: r.receivedAt ?? r.createdAt,
          })),
          ...bills.map((b) => ({
            id: `bill-${b.id}`,
            title: `Bill ${b.billNo ?? b.billNumber ?? ""} issued (${money(Number(b.total ?? 0), currency)})`,
            subtitle: b.billType ? String(b.billType).toUpperCase() : undefined,
            occurredAt: b.issuedAt ?? b.createdAt,
          })),
          ...opdVisits.map((v, idx) => {
            const visitDate =
              v.visitDate ?? v.visitedAt ?? v.date ?? v.performedAt ?? v.createdAt ?? patient.registeredAt;
            const visitCharge = Number(v.fee ?? v.amount ?? v.charge ?? v.total ?? 0);
            const rawSvcNames = Array.isArray(v.serviceNames)
              ? v.serviceNames.map((s: unknown) => String(s).trim()).filter(Boolean)
              : [];
            const filteredSvcNames = v.packageName
              ? rawSvcNames.filter(
                  (name: string) => name.toLowerCase() !== String(v.packageName).trim().toLowerCase(),
                )
              : rawSvcNames;
            const servicesSummary =
              filteredSvcNames.length > 0 ? `Services: ${filteredSvcNames.join(", ")}` : null;

            const subParts = [
              v.packageName ? `Package: ${v.packageName}` : null,
              servicesSummary,
              visitCharge > 0 ? money(visitCharge, currency) : null,
              v.treatmentNotes ?? v.notes ?? v.remarks ?? v.treatment ?? null,
            ].filter(Boolean);
            return {
              id: `opd-${v.id ?? idx}`,
              title: v.packageName
                ? `OPD visit · ${v.packageName}`
                : filteredSvcNames.length > 0
                  ? `OPD visit · ${filteredSvcNames.join(", ")}`
                  : "OPD visit logged",
              subtitle: subParts.join(" · ") || undefined,
              occurredAt: visitDate,
            };
          }),
          ...admissionsList.map((adm, idx) => ({
            id: `admit-${adm.id ?? idx}`,
            title: "Admitted to IPD",
            subtitle: adm.bedWard ? `Bed/ward: ${adm.bedWard}` : undefined,
            occurredAt: adm.admittedAt ?? adm.createdAt,
          })),
          ...(patient.registeredAt
            ? [
                {
                  id: `reg-${resolvedId}`,
                  title: "Patient registered",
                  subtitle: code || undefined,
                  occurredAt: patient.registeredAt,
                },
              ]
            : []),
        ].sort((a, b) => {
          const ta = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
          const tb = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
          return tb - ta;
        });

  const billsSum = bills.reduce((sum, b) => sum + Number(b.total ?? 0), 0);
  const receiptsSum = receipts.reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
  const billedTotal = Number(raw?.billedTotal ?? patient.billedTotal ?? billsSum);
  const receivedTotal = Number(raw?.receivedTotal ?? patient.receivedTotal ?? receiptsSum);
  const dueTotal = Number(raw?.due ?? patient.due ?? Math.max(0, billedTotal - receivedTotal));

  const advanceCount = receipts.filter((r) => !r.billId).length;
  const initials =
    fullName
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0] ?? "")
      .join("")
      .toUpperCase() || "PT";

  const admissionDays = admission
    ? Number(admission.days ?? computeLiveDays(admission.admittedAt))
    : 0;
  const admissionVisitorFood = Boolean(
    admission?.foodIncluded &&
      (admission?.visitorFood === true ||
        String(admission?.admittingNotes ?? "").includes(VISITOR_FOOD_TAG)),
  );
  const cleanedAdmittingNotes = String(admission?.admittingNotes ?? admission?.notes ?? "")
    .replace(VISITOR_FOOD_TAG, "")
    .replace(/\s*·\s*$/, "")
    .trim();

  function refreshPatient() {
    patientQuery.refetch();
    unbilledQuery.refetch();
    utils.dashboard.clinic.invalidate();
    utils.patients.list.invalidate();
    utils.reports.packages.invalidate();
  }

  return (
    <div className="mx-auto max-w-[1520px] space-y-1.5 px-2 py-1 text-[clamp(0.68rem,0.13vw+0.64rem,0.78rem)] sm:px-3 lg:min-h-[calc(100vh-4.5rem)]">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <Button asChild variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-[0.68rem]">
          <Link to="/patients">
            <ArrowLeft className="size-3" /> Back to patients
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-1">
          {canAct && stage !== "discharged" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[0.68rem]"
              onClick={() => setDialog({ kind: "opd" })}
            >
              <Plus className="size-3" /> {stage === "registered" ? "OPD" : "Add services"}
            </Button>
          )}
          {canAct && !hasAdmission && stage !== "discharged" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[0.68rem]"
              onClick={() => setDialog({ kind: "admit" })}
            >
              <Plus className="size-3" /> Admit IPD
            </Button>
          )}
          {canEditPosted && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={deletePatient.isPending}
              onClick={() => {
                if (window.confirm(`Delete ${fullName}${code ? ` (${code})` : ""}?`)) {
                  deletePatient.mutate({ id: resolvedId });
                }
              }}
              className="h-6 gap-1 px-2 text-[0.68rem] text-rose-600 hover:bg-rose-50 hover:text-rose-700"
            >
              <Trash2 className="size-3" /> Delete patient
            </Button>
          )}
        </div>
      </div>

      <section className="card-soft rounded-xl border bg-card px-3 py-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-secondary font-display text-[0.7rem] font-bold text-secondary-foreground">
              {initials}
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h1 className="truncate font-display text-[clamp(0.9rem,0.65vw+0.72rem,1.15rem)] leading-tight font-bold">
                  {fullName}
                </h1>
                <Pill tone={stageMeta.tone} className="px-1.5 py-0 text-[0.6rem]">
                  {stageMeta.label}
                </Pill>
              </div>
              <p className="truncate text-[clamp(0.6rem,0.11vw+0.56rem,0.68rem)] text-muted-foreground">
                {code ? `${code} · ` : ""}
                registered {formatDate(patient.registeredAt)}
                {patient.age != null ? ` · ${patient.age}y` : ""}
                {patient.sex ? ` · ${patient.sex}` : ""}
                {patient.phone ? ` · ${patient.phone}` : ""}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-3 divide-x divide-border rounded-lg border bg-secondary/25 text-center">
            <div className="px-2.5 py-0.5">
              <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                Billed
              </p>
              <p className="font-display text-[clamp(0.74rem,0.25vw+0.66rem,0.88rem)] font-bold tabular-nums">
                {money(billedTotal, currency)}
              </p>
            </div>
            <div className="px-2.5 py-0.5">
              <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                Received
              </p>
              <p className="font-display text-[clamp(0.74rem,0.25vw+0.66rem,0.88rem)] font-bold text-emerald-700 tabular-nums">
                {money(receivedTotal, currency)}
              </p>
              {canAct && (
                <button
                  type="button"
                  onClick={() => setDialog({ kind: "receipt" })}
                  className="mx-auto block text-[0.55rem] font-semibold text-teal-700 hover:underline"
                >
                  + Advance receipt
                </button>
              )}
            </div>
            <div className="px-2.5 py-0.5">
              <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                Due
              </p>
              <p className="font-display text-[clamp(0.74rem,0.25vw+0.66rem,0.88rem)] font-bold text-rose-600 tabular-nums">
                {money(dueTotal, currency)}
              </p>
            </div>
          </div>
        </div>
      </section>

      <div className="grid gap-1.5 lg:grid-cols-12">
        <div className="space-y-1.5 lg:col-span-6">
          {canShowCompleteOpdBill && (
            <section className="card-soft rounded-xl border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                    Complete OPD & issue bill
                  </h2>
                  <p className="text-[0.64rem] text-muted-foreground">
                    {!hasOpdServicesOrVisits
                      ? "Add at least one OPD service first to issue an OPD bill."
                      : isIncompleteMultiDayPackage
                        ? `Early discontinuation (${pkgStatus.completedDays}/${pkgStatus.totalDays} days completed) — owner billing`
                        : "Issue OPD bill with session/package fee and extra services"}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  disabled={!hasOpdServicesOrVisits}
                  title={
                    hasOpdServicesOrVisits
                      ? "Issue OPD bill"
                      : "Add at least one OPD service first"
                  }
                  className="h-7 gap-1.5 rounded-lg bg-teal-700 px-3 text-[0.68rem] font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={() => setDialog({ kind: "complete_opd" })}
                >
                  <ReceiptText className="size-3" /> Complete OPD & issue bill
                </Button>
              </div>
            </section>
          )}

          {canAct && hasAdmission && (
            <section className="card-soft rounded-xl border bg-card px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                    Next step
                  </h2>
                  <p className="text-[0.64rem] text-muted-foreground">
                    Admitted in IPD until Discharge is clicked; days counted live
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1.5 rounded-lg bg-rose-600 px-3 text-[0.68rem] font-semibold text-white hover:bg-rose-700"
                  onClick={() => setDialog({ kind: "discharge" })}
                >
                  <ReceiptText className="size-3" /> Discharge & issue bill
                </Button>
              </div>
            </section>
          )}

          <section className="card-soft rounded-xl border bg-card px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                Current admission
              </h2>
              <span className="text-[0.62rem] text-muted-foreground">
                Days are counted live until discharge.
              </span>
            </div>

            {hasAdmission && admission ? (
              <div className="mt-1.5 space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  <div className="rounded-lg border bg-primary/5 px-2 py-1">
                    <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                      Days so far
                    </p>
                    <p className="font-display text-[clamp(0.88rem,0.35vw+0.78rem,1.05rem)] font-bold text-primary">
                      {admissionDays}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-secondary/25 px-2 py-1">
                    <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                      Admitted
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-[0.68rem] font-bold">
                      <CalendarDays className="size-3 text-muted-foreground" />
                      {formatDate(admission.admittedAt)}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-secondary/25 px-2 py-1">
                    <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                      Room / day
                    </p>
                    <p className="mt-0.5 text-[0.68rem] font-bold tabular-nums">
                      {money(Number(admission.ratePerDay ?? 0), currency)}
                    </p>
                  </div>
                  <div className="rounded-lg border bg-secondary/25 px-2 py-1">
                    <p className="text-[0.55rem] font-bold tracking-wider text-muted-foreground uppercase">
                      Food
                    </p>
                    <p className="mt-0.5 text-[0.68rem] font-bold tabular-nums">
                      {admission.foodIncluded
                        ? money(Number(admission.foodRatePerDay ?? 0), currency)
                        : "None"}
                    </p>
                    {admissionVisitorFood && (
                      <p className="text-[0.56rem] font-semibold text-amber-700">
                        With visitor (2 persons)
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid gap-1.5 rounded-lg border bg-secondary/20 px-2.5 py-1.5 text-[0.65rem] sm:grid-cols-2">
                  <p className="truncate">
                    <span className="font-semibold text-muted-foreground">Bed / ward:</span>{" "}
                    <span className="font-semibold">
                      {admission.bedWard || admission.roomName || admission.ward || "—"}
                    </span>
                  </p>
                  <p className="truncate">
                    <span className="font-semibold text-muted-foreground">Notes:</span>{" "}
                    <span className="font-medium">
                      {cleanedAdmittingNotes || "—"}
                    </span>
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-secondary/25 px-2.5 py-1.5 text-[0.65rem]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      IPD daily services ({ipdAdditionalServices.length})
                    </span>
                    <span className="font-bold tabular-nums">
                      {money(ipdAdditionalServicesTotal, currency)}
                    </span>
                  </div>

                  {ipdAdditionalServices.length === 0 ? (
                    <p className="mt-0.5 text-[0.6rem] text-muted-foreground">
                      No additional services added during admission yet.
                    </p>
                  ) : (
                    <ul className="mt-1 space-y-0.5 border-t border-border/60 pt-1">
                      {ipdAdditionalServices.map((item, idx) => (
                        <li
                          key={String(item.id ?? idx)}
                          className="flex items-center justify-between gap-2 text-[0.62rem]"
                        >
                          <span className="truncate font-medium text-foreground">
                            {item.itemName} ×{Number(item.quantity ?? 1)}
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-semibold tabular-nums">
                              {money(Number(item.lineTotal ?? 0), currency)}
                            </span>
                            {isOwner && !item.billId && item.id && (
                              <button
                                type="button"
                                disabled={removeOpdItem.isPending}
                                onClick={() => removeOpdItem.mutate({ id: String(item.id) })}
                                className="text-[0.58rem] font-semibold text-rose-600 hover:underline disabled:opacity-50"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            ) : (
              <p className="mt-1 text-[0.68rem] text-muted-foreground">No active IPD admission.</p>
            )}
          </section>
        </div>

        <div className="space-y-1.5 lg:col-span-6">
          <section className="card-soft rounded-xl border bg-card px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-1.5 font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                  <Wallet className="size-3.5 text-muted-foreground" /> Advance receipts & bills
                </h2>
                <p className="text-[0.62rem] text-muted-foreground">
                  {advanceCount} advance receipts · {bills.length}{" "}
                  {bills.length === 1 ? "bill" : "bills"}
                </p>
              </div>
              {canAct && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-6 px-2 text-[0.62rem]"
                  onClick={() => setDialog({ kind: "receipt" })}
                >
                  + Record advance receipt
                </Button>
              )}
            </div>

            {bills.length === 0 ? (
              <p className="mt-1 text-[0.66rem] text-muted-foreground">No bills issued yet.</p>
            ) : (
              <div className="mt-1.5 space-y-1">
                {bills.map((b) => {
                  const total = Number(b.total ?? 0);
                  const billReceiptsPaid = receipts
                    .filter((r) => r.billId === b.id)
                    .reduce((sum, r) => sum + Number(r.amount ?? 0), 0);
                  const paid = Number(b.paidTotal ?? b.paid ?? billReceiptsPaid);
                  const due = Math.max(0, total - paid);
                  const billLabel = b.billNo ?? b.billNumber ?? "Invoice";
                  return (
                    <div
                      key={b.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-secondary/25 px-2.5 py-1.5 text-[0.66rem]"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold">{billLabel}</span>
                          <span className="text-[0.6rem] text-muted-foreground">
                            {formatDate(b.issuedAt)}
                          </span>
                          <Pill
                            tone={due <= 0 ? "success" : "warning"}
                            className="px-1.5 py-0 text-[0.56rem]"
                          >
                            {due <= 0 ? "Paid" : "Unpaid"}
                          </Pill>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 tabular-nums">
                          <span>
                            Total <strong>{money(total, currency)}</strong>
                          </span>
                          <span>
                            Received <strong>{money(paid, currency)}</strong>
                          </span>
                          <span>
                            Due <strong className="text-rose-600">{money(due, currency)}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button asChild size="sm" variant="outline" className="h-6 px-2 text-[0.62rem]">
                          <Link to={`/patients/${resolvedId}/bill/${b.id}`}>
                            <FileText className="mr-1 size-2.5" /> View bill
                          </Link>
                        </Button>
                        {canAct && due > 0 && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="h-6 px-2 text-[0.62rem]"
                            onClick={() =>
                              setDialog({
                                kind: "receipt",
                                billId: b.id,
                                billNo: billLabel,
                                defaultAmount: due,
                              })
                            }
                          >
                            Record receipt
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card-soft rounded-xl border bg-card px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                <Clock className="size-3.5 text-muted-foreground" /> History
              </h2>
              <span className="text-[0.6rem] text-muted-foreground">
                Everything that happened, newest first.
              </span>
            </div>

            {history.length === 0 ? (
              <p className="mt-1 text-[0.66rem] text-muted-foreground">No history yet.</p>
            ) : (
              <ol className="mt-1.5 space-y-1 text-[0.64rem]">
                {history.map((item, idx) => (
                  <li
                    key={item.id ?? idx}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-md px-2 py-1",
                      idx % 2 === 0 ? "bg-secondary/35" : "bg-transparent",
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <span className="font-bold">
                        {idx + 1}. {item.title}
                      </span>
                      {item.subtitle && (
                        <span className="ml-2 text-[0.6rem] text-muted-foreground">
                          {item.subtitle}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 text-[0.58rem] text-muted-foreground tabular-nums">
                      {formatDateTime(item.occurredAt)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      </div>

      {canAct && dialog?.kind === "opd" && (
        <OpdDialog
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          currency={currency}
          isAdmitted={hasAdmission}
          selectPackageFirst={stage === "registered"}
          onDone={refreshPatient}
        />
      )}
      {canShowCompleteOpdBill && dialog?.kind === "complete_opd" && (
        <CompleteOpdDialog
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          currency={currency}
          currentOpdFee={opdFeeTotal}
          isOwner={isOwner}
          onDone={(billId) => {
            refreshPatient();
            navigate(`/patients/${resolvedId}/bill/${billId}`);
          }}
        />
      )}
      {canAct && dialog?.kind === "admit" && (
        <AdmitDialog
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          currency={currency}
          defaultRateWithFood={Number(settings.data?.defaultRateWithFood ?? 0)}
          defaultRateWithoutFood={Number(settings.data?.defaultRateWithoutFood ?? 0)}
          canManageRoomOptions={isOwner}
          onDone={refreshPatient}
        />
      )}
      {canAct && dialog?.kind === "discharge" && (
        <DischargeDialog
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          currency={currency}
          admittedAt={admission?.admittedAt ?? null}
          ratePerDay={admission?.ratePerDay ?? 0}
          foodIncluded={admission?.foodIncluded ?? false}
          foodRatePerDay={admission?.foodRatePerDay ?? 0}
          visitorFood={admissionVisitorFood}
          admittingNotes={admission?.admittingNotes ?? null}
          opdTotal={round2(opdFeeTotal + ipdAdditionalServicesTotal)}
          onDone={(billId) => {
            refreshPatient();
            navigate(`/patients/${resolvedId}/bill/${billId}`);
          }}
        />
      )}
      {canAct && dialog?.kind === "receipt" && (
        <PatientReceiptModal
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          billId={dialog.billId}
          billNo={dialog.billNo}
          defaultAmount={dialog.defaultAmount}
          currency={currency}
          onDone={refreshPatient}
        />
      )}
    </div>
  );
}