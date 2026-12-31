import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation, useParams, useRoute } from "wouter";
import {
  CalendarDays,
  Clock,
  FileText,
  Loader2,
  PackageCheck,
  PackagePlus,
  Pencil,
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
import { EmptyState, ErrorState, Pill, SkeletonList } from "@/components/clinic/ui";
import {
  AdmitDialog,
  CompleteOpdDialog,
  DischargeDialog,
  OpdDialog,
  VISITOR_FOOD_TAG,
} from "@/components/clinic/actions";
import { evaluateOpdPackageCompletion } from "@/lib/opdPackageCompletion";
import { buildVisitWiseHistory, type VisitHistoryGroup } from "@/lib/visitWiseHistory";
import {
  PAYMENT_LABEL,
  STAGE_META,
  formatDate,
  getPatientPackageStatus,
  money,
  round2,
  todayISO,
  type PaymentMethod,
  type Stage,
} from "@shared/clinic";
import { isCashBankSubgroup } from "@shared/accounting";
import { canEditPostedEntries, canPerformActivity } from "@shared/constants";

type DialogState =
  | { kind: "opd"; selectPackageFirst?: boolean }
  | { kind: "complete_opd" }
  | { kind: "admit" }
  | { kind: "discharge" }
  | { kind: "edit_patient" }
  | { kind: "receipt"; billId?: string; billNo?: string; defaultAmount?: number }
  | null;

type EditablePatientFields = {
  fullName: string;
  age?: number | null;
  sex?: string | null;
  phone?: string | null;
  address?: string | null;
};

function isSafeNonPopupReturnPath(candidate: string | null | undefined): string | null {
  if (!candidate) return null;
  const trimmed = candidate.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return null;
  if (/\/register-package(?:\/|\?|$)/.test(trimmed)) return null;
  return trimmed;
}

function VisitDetailModal({
  visit,
  patientId,
  patientName,
  currency,
  onClose,
}: {
  visit: VisitHistoryGroup | null;
  patientId: string;
  patientName: string;
  currency: string;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!visit) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [visit, onClose]);

  if (!visit) return null;

  const billed = Number(visit.visitBilledTotal ?? 0);
  const received = Number(visit.visitReceivedTotal ?? 0);
  const due = Math.max(0, billed - received);
  const packages = Array.isArray(visit.packages) ? visit.packages : [];
  const sessions = Array.isArray(visit.sessions) ? visit.sessions : [];
  const bills = Array.isArray(visit.bills) ? visit.bills : [];
  const receipts = Array.isArray(visit.receipts) ? visit.receipts : [];
  const details = Array.isArray(visit.details) ? visit.details : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Visit-${visit.visitNumber} details`}
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-lg overflow-hidden rounded-2xl border bg-card shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-2 border-b px-4 py-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-display text-sm font-bold sm:text-base">
                Visit-{visit.visitNumber}
              </h3>
              <Pill
                tone={
                  visit.statusLabel === "Completed" || visit.statusLabel === "Discharged"
                    ? "success"
                    : "warning"
                }
                className="px-1.5 py-0 text-[0.6rem]"
              >
                {visit.statusLabel}
              </Pill>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {patientName} · Start: {visit.startAt ? formatDate(visit.startAt) : "—"} · End:{" "}
              {visit.endAt ? formatDate(visit.endAt) : "In progress"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close visit details"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="max-h-[62vh] space-y-3 overflow-y-auto px-4 py-3 text-xs">
          <div className="grid grid-cols-3 divide-x divide-border rounded-xl border bg-secondary/20 text-center">
            <div className="px-2 py-1.5">
              <p className="text-[0.6rem] font-bold tracking-wider text-muted-foreground uppercase">
                Visit billed
              </p>
              <p className="mt-0.5 font-bold tabular-nums">{money(billed, currency)}</p>
            </div>
            <div className="px-2 py-1.5">
              <p className="text-[0.6rem] font-bold tracking-wider text-muted-foreground uppercase">
                Visit received
              </p>
              <p className="mt-0.5 font-bold text-emerald-700 tabular-nums">
                {money(received, currency)}
              </p>
            </div>
            <div className="px-2 py-1.5">
              <p className="text-[0.6rem] font-bold tracking-wider text-muted-foreground uppercase">
                Visit due
              </p>
              <p className="mt-0.5 font-bold text-rose-600 tabular-nums">
                {money(due, currency)}
              </p>
            </div>
          </div>

          {packages.length > 0 && (
            <div className="space-y-1">
              <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                Packages
              </p>
              {packages.map((pkg, idx) => (
                <div
                  key={`${pkg.name}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-secondary/15 px-2.5 py-1.5"
                >
                  <div>
                    <p className="font-semibold">{pkg.name}</p>
                    <p className="text-[0.68rem] text-muted-foreground">
                      {pkg.sessionsCompleted} / {pkg.totalSessions} sessions ·{" "}
                      {pkg.sessionsRemaining === 0
                        ? "0 sessions left"
                        : `${pkg.sessionsRemaining} ${pkg.sessionsRemaining === 1 ? "session" : "sessions"} left`}
                    </p>
                  </div>
                  <Pill
                    tone={pkg.isCompleted ? "success" : "warning"}
                    className="px-1.5 py-0 text-[0.58rem]"
                  >
                    {pkg.statusText}
                  </Pill>
                </div>
              ))}
            </div>
          )}

          {visit.admissionInfo && (
            <div className="space-y-1 rounded-lg border bg-secondary/15 px-2.5 py-2">
              <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                IPD stay
              </p>
              <p className="font-semibold">
                {visit.admissionInfo.roomLabel} · {visit.admissionInfo.days}{" "}
                {visit.admissionInfo.days === 1 ? "day" : "days"}
              </p>
              <p className="text-[0.68rem] text-muted-foreground">
                Room: {money(visit.admissionInfo.ratePerDay, currency)}/day
                {visit.admissionInfo.foodIncluded
                  ? ` · Food: ${money(visit.admissionInfo.foodRatePerDay, currency)}/day`
                  : ""}
              </p>
              {visit.admissionInfo.notes && (
                <p className="text-[0.68rem] text-foreground/85">{visit.admissionInfo.notes}</p>
              )}
            </div>
          )}

          {sessions.length > 0 && (
            <div className="space-y-1">
              <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                OPD visits & services
              </p>
              {sessions.map((s, idx) => (
                <div
                  key={idx}
                  className="flex items-start justify-between gap-2 rounded-lg border bg-secondary/15 px-2.5 py-1.5"
                >
                  <div>
                    <p className="font-semibold">{s.label}</p>
                    <p className="text-[0.68rem] text-muted-foreground">
                      {s.date ? formatDate(s.date) : ""}
                      {s.date && s.meta ? " · " : ""}
                      {s.meta ?? ""}
                    </p>
                  </div>
                  {s.amount != null && s.amount > 0 && (
                    <span className="font-semibold tabular-nums">
                      {money(s.amount, currency)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {bills.length > 0 && (
            <div className="space-y-1">
              <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                Bills
              </p>
              {bills.map((b, idx) => (
                <div
                  key={`${b.billNo}-${idx}`}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-secondary/15 px-2.5 py-1.5"
                >
                  <div>
                    <p className="font-semibold">
                      {b.billNo} · {money(b.total, currency)}
                    </p>
                    <p className="text-[0.68rem] text-muted-foreground">
                      {b.issuedAt ? formatDate(b.issuedAt) : ""}
                    </p>
                  </div>
                  {b.id && (
                    <Button asChild size="sm" variant="outline" className="h-6 px-2 text-[0.62rem]">
                      <Link to={`/patients/${patientId}/bill/${b.id}`} onClick={onClose}>
                        View bill
                      </Link>
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}

          {receipts.length > 0 && (
            <div className="space-y-1">
              <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                Receipts
              </p>
              {receipts.map((r, idx) => (
                <div
                  key={r.id ?? idx}
                  className="flex items-center justify-between gap-2 rounded-lg border bg-secondary/15 px-2.5 py-1.5"
                >
                  <div>
                    <p className="font-semibold">
                      {money(r.amount, currency)} ({r.method})
                    </p>
                    <p className="text-[0.68rem] text-muted-foreground">
                      {r.receivedAt ? formatDate(r.receivedAt) : ""}
                      {r.receivedAt && r.note ? " · " : ""}
                      {r.note ?? ""}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {packages.length === 0 &&
            !visit.admissionInfo &&
            sessions.length === 0 &&
            bills.length === 0 &&
            receipts.length === 0 &&
            details.length > 0 && (
              <div className="space-y-1">
                <p className="text-[0.65rem] font-bold tracking-wider text-muted-foreground uppercase">
                  Recorded entries
                </p>
                <ul className="space-y-1 rounded-lg border bg-secondary/15 px-3 py-2">
                  {details.map((line, idx) => (
                    <li key={idx} className="text-foreground/90">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            )}

          {details.length === 0 && (
            <p className="py-4 text-center text-muted-foreground">
              No additional entries recorded in this visit.
            </p>
          )}
        </div>

        <div className="flex justify-end border-t bg-muted/30 px-4 py-2">
          <Button type="button" size="sm" className="h-7 rounded-lg text-xs" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  );
}

function EditPatientModal({
  open,
  onClose,
  patientId,
  initialData,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  initialData: EditablePatientFields;
  onDone: () => void;
}) {
  const utils = trpc.useUtils();
  const [fullName, setFullName] = useState(initialData.fullName);
  const [age, setAge] = useState(
    initialData.age != null && Number.isFinite(Number(initialData.age))
      ? String(initialData.age)
      : "",
  );
  const [sex, setSex] = useState(initialData.sex ?? "");
  const [phone, setPhone] = useState(initialData.phone ?? "");
  const [address, setAddress] = useState(initialData.address ?? "");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setFullName(initialData.fullName);
      setAge(
        initialData.age != null && Number.isFinite(Number(initialData.age))
          ? String(initialData.age)
          : "",
      );
      setSex(initialData.sex ?? "");
      setPhone(initialData.phone ?? "");
      setAddress(initialData.address ?? "");
      setErrorMsg(null);
    }
  }, [open, initialData]);

  const updatePatient = trpc.patients.update.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.get.invalidate({ id: patientId }),
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
      ]);
      onDone();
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
    const trimmedName = fullName.trim();
    if (!trimmedName) {
      setErrorMsg("Patient name is required.");
      return;
    }

    const parsedAge =
      age.trim() === "" ? null : Number.isFinite(Number(age)) ? Number(age) : NaN;
    if (parsedAge !== null && (!Number.isFinite(parsedAge) || parsedAge < 0 || parsedAge > 150)) {
      setErrorMsg("Enter a valid age between 0 and 150.");
      return;
    }

    updatePatient.mutate({
      id: patientId,
      fullName: trimmedName,
      age: parsedAge,
      sex: sex.trim() || null,
      phone: phone.trim() || null,
      address: address.trim() || null,
    });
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
            <h3 className="font-display text-base font-bold">Edit patient</h3>
            <p className="text-xs text-muted-foreground">Update demographics and contact details</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close edit patient dialog"
            className="rounded-lg p-1 text-muted-foreground hover:bg-secondary"
          >
            <X className="size-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-semibold">Full name</label>
            <Input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Patient full name"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-semibold">Age (years)</label>
              <Input
                type="number"
                min="0"
                max="150"
                value={age}
                onChange={(e) => setAge(e.target.value)}
                placeholder="e.g., 45"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Sex</label>
              <select
                value={sex}
                onChange={(e) => setSex(e.target.value)}
                className="h-9 w-full rounded-md border bg-background px-3 text-sm"
              >
                <option value="">Not specified</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Phone</label>
            <Input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Contact number"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold">Address</label>
            <Input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="City / ward / locality"
            />
          </div>

          {errorMsg && <p className="text-xs font-medium text-rose-600">{errorMsg}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onClose}
              disabled={updatePatient.isPending}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={updatePatient.isPending}>
              {updatePatient.isPending && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
              Save changes
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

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
  const [accountLedgerId, setAccountLedgerId] = useState<string | null>(null);
  const [reference, setReference] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const ledgersQuery = trpc.accounting.ledgers.useQuery();
  const receiptLedgers = useMemo(
    () =>
      (ledgersQuery.data ?? []).filter(
        (ledger) =>
          !ledger.isBlocked &&
          !ledger.isSystem &&
          ledger.type === "asset" &&
          isCashBankSubgroup(ledger.subgroup),
      ),
    [ledgersQuery.data],
  );

  useEffect(() => {
    if (open) {
      setAmount(defaultAmount && defaultAmount > 0 ? String(defaultAmount) : "");
      setMethod("cash");
      setAccountLedgerId(null);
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
        accountLedgerId,
        notes: trimmedRef,
        receivedAt: todayISO(),
      });
    } else {
      addAdvanceReceipt.mutate({
        patientId,
        amount: parsed,
        method,
        accountLedgerId,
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
              value={accountLedgerId ? `ledger:${accountLedgerId}` : method}
              onChange={(e) => {
                const value = e.target.value;
                if (value.startsWith("ledger:")) {
                  setAccountLedgerId(value.slice("ledger:".length));
                  setMethod("bank");
                } else {
                  setAccountLedgerId(null);
                  setMethod(value as PaymentMethod);
                }
              }}
              className="h-9 w-full rounded-md border bg-background px-3 text-sm"
            >
              {Object.entries(PAYMENT_LABEL)
                .filter(([key]) => key !== "upi")
                .map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              {receiptLedgers.map((ledger) => (
                <option key={ledger.id} value={`ledger:${ledger.id}`}>
                  {ledger.name}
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
  return /\b(7[\s-]*(?:day|session)|15[\s-]*(?:day|session)|30[\s-]*(?:day|session)|package)\b/i.test(input);
}

export default function PatientDetail({
  patientIdProp,
  autoOpenPackage = false,
}: {
  patientIdProp?: string;
  autoOpenPackage?: boolean;
}) {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);
  const canEditPosted = canEditPostedEntries(user?.role);
  const isOwner = user?.role === "owner";

  const paramsFromHook = useParams<{ id?: string }>();
  const [, paramsFromRoute] = useRoute("/patients/:id");
  const [, paramsFromPackageRoute] = useRoute("/patients/:id/register-package");
  const [location, navigate] = useLocation();
  const utils = trpc.useUtils();

  const rawLocationParts = location.split("?");
  const searchStr =
    (typeof window !== "undefined" && window.location.search) ||
    (rawLocationParts[1] ? `?${rawLocationParts[1]}` : "");
  const searchParams = new URLSearchParams(searchStr);
  const explicitReturnTo = isSafeNonPopupReturnPath(searchParams.get("returnTo"));
  const queryNameFallback = searchParams.get("name")?.trim() || "";

  const isRegisterPackageRoute =
    Boolean(autoOpenPackage) ||
    Boolean(paramsFromPackageRoute) ||
    /\/patients\/[^/]+\/register-package(?:\/|$)/.test(rawLocationParts[0]);

  const pathMatch = rawLocationParts[0].match(/^\/patients\/([^/]+)(?:\/register-package)?$/);
  const patientId = (
    patientIdProp ||
    paramsFromPackageRoute?.id ||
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
  const [selectedVisit, setSelectedVisit] = useState<VisitHistoryGroup | null>(null);
  const [dismissedPackageRoute, setDismissedPackageRoute] = useState(false);

  useEffect(() => {
    setDismissedPackageRoute(false);
    setDialog(null);
    setSelectedVisit(null);
  }, [rawLocationParts[0], searchStr, autoOpenPackage]);

  const deletePatient = trpc.patients.delete.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.dashboard.clinic.invalidate(),
        utils.bills.list.invalidate(),
        utils.accounting.overview.invalidate(),
        utils.accounting.ledgers.invalidate(),
      ]);
      navigate("/patients");
    },
    onError: (error) => window.alert(error.message),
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
  const billsForPkg = (rawData?.bills ?? patientEntity?.bills ?? []) as Array<Record<string, any>>;
  const receiptsList = (rawData?.receipts ?? patientEntity?.receipts ?? []) as Array<
    Record<string, any>
  >;
  const admissionsList = (rawData?.admissions ?? patientEntity?.admissions ?? []) as Array<
    Record<string, any>
  >;
  const currency = settings.data?.currency ?? "NPR";

  const pkgStatus = useMemo(
    () =>
      getPatientPackageStatus(
        packagesList,
        visitsForPkg,
        patientEntity?.registeredAt,
      ),
    [packagesList, visitsForPkg, patientEntity?.registeredAt],
  );

  const packageEval = useMemo(
    () =>
      evaluateOpdPackageCompletion({
        packagesList,
        visitsList: visitsForPkg,
        billsList: billsForPkg,
        fallbackStartDate: patientEntity?.registeredAt,
        flags: {
          opdCompleted: Boolean(patientEntity?.opdCompleted ?? rawData?.opdCompleted),
          opdBilled: Boolean(patientEntity?.opdBilled ?? rawData?.opdBilled),
          packageCompleted: Boolean(
            patientEntity?.packageCompleted ?? rawData?.packageCompleted,
          ),
          stage: String(patientEntity?.stage ?? rawData?.stage ?? ""),
        },
      }),
    [packagesList, visitsForPkg, billsForPkg, patientEntity, rawData],
  );

  const visitWiseHistory = useMemo(
    () =>
      buildVisitWiseHistory({
        patient: patientEntity ?? rawData,
        opdVisits: visitsForPkg,
        packagesList,
        admissionsList,
        billsList: billsForPkg,
        receiptsList,
        currency,
      }),
    [
      patientEntity,
      rawData,
      visitsForPkg,
      packagesList,
      admissionsList,
      billsForPkg,
      receiptsList,
      currency,
    ],
  );

  // Completed only when all package sessions are done and the OPD bill has been issued.
  const hasIncompleteOpdPackage = packageEval.hasIncompletePackage;

  const hasOpdPackage = useMemo(() => {
    const fromPackages = packagesList.length > 0 || Boolean(pkgStatus.activePackageName);
    const fromVisits = visitsForPkg.some((v) =>
      isMultiDayPackageText(
        `${String(v.packageName ?? "")} ${String(v.treatmentNotes ?? "")} ${String(v.notes ?? "")}`,
      ),
    );
    const fromUnbilled = unbilledList.some(
      (item) =>
        item.itemType === "package" || isMultiDayPackageText(String(item.itemName ?? "")),
    );
    return fromPackages || fromVisits || fromUnbilled;
  }, [packagesList.length, pkgStatus.activePackageName, visitsForPkg, unbilledList]);

  const resolvedIdForBack = String(patientEntity?.id ?? patientId);
  const resolvedNameForBack = String(
    patientEntity?.fullName ?? patientEntity?.name ?? queryNameFallback ?? "",
  ).trim();
  const registerPackageUrl = `/patients/${resolvedIdForBack}/register-package${
    resolvedNameForBack ? `?name=${encodeURIComponent(resolvedNameForBack)}` : ""
  }`;

  const preStageRaw = String(patientEntity?.stage ?? rawData?.stage ?? "registered");
  const preActiveFromList =
    admissionsList.find((a) => !a.dischargedAt) ?? admissionsList[0] ?? null;
  const preAdmission = (rawData?.admission ??
    rawData?.activeAdmission ??
    rawData?.currentAdmission ??
    patientEntity?.admission ??
    preActiveFromList) as Record<string, any> | null;
  const isAdmittedOrIpd =
    preStageRaw.trim().toLowerCase() === "ipd" ||
    Boolean(preAdmission && (preStageRaw === "ipd" || !preAdmission.dischargedAt));

  const shouldBlockNewOpdPackage = hasIncompleteOpdPackage && !isAdmittedOrIpd;
  const shouldBlockAdmitIpd = hasIncompleteOpdPackage;

  function exitTransientPackageRoute() {
    setDismissedPackageRoute(true);
    if (
      typeof window !== "undefined" &&
      resolvedIdForBack &&
      /\/patients\/[^/]+\/register-package(?:\/|$)/.test(window.location.pathname)
    ) {
      const cleanPatientUrl = `/patients/${resolvedIdForBack}`;
      window.history.replaceState(null, "", cleanPatientUrl);
      navigate(cleanPatientUrl);
    }
  }

  useEffect(() => {
    if (isRegisterPackageRoute && shouldBlockNewOpdPackage && resolvedIdForBack) {
      setDismissedPackageRoute(true);
      setDialog(null);
      if (
        typeof window !== "undefined" &&
        /\/patients\/[^/]+\/register-package(?:\/|$)/.test(window.location.pathname)
      ) {
        const cleanPatientUrl = `/patients/${resolvedIdForBack}`;
        window.history.replaceState(null, "", cleanPatientUrl);
        navigate(cleanPatientUrl);
      }
    }
  }, [isRegisterPackageRoute, shouldBlockNewOpdPackage, resolvedIdForBack, navigate]);

  const effectiveDialog: DialogState = useMemo(() => {
    const candidate =
      dialog ??
      (isRegisterPackageRoute && canAct && !dismissedPackageRoute
        ? { kind: "opd" as const, selectPackageFirst: !isAdmittedOrIpd }
        : null);

    if (candidate?.kind === "opd" && candidate.selectPackageFirst && shouldBlockNewOpdPackage) {
      return null;
    }
    if (candidate?.kind === "admit" && shouldBlockAdmitIpd) {
      return null;
    }
    return candidate;
  }, [
    dialog,
    isRegisterPackageRoute,
    canAct,
    dismissedPackageRoute,
    isAdmittedOrIpd,
    shouldBlockNewOpdPackage,
    shouldBlockAdmitIpd,
  ]);

  const editInitialData = useMemo<EditablePatientFields>(
    () => ({
      fullName: String(
        patientEntity?.fullName ?? patientEntity?.name ?? queryNameFallback ?? "Unnamed patient",
      ),
      age: patientEntity?.age ?? null,
      sex: patientEntity?.sex ?? null,
      phone: patientEntity?.phone ?? null,
      address: patientEntity?.address ?? null,
    }),
    [
      patientEntity?.fullName,
      patientEntity?.name,
      patientEntity?.age,
      patientEntity?.sex,
      patientEntity?.phone,
      patientEntity?.address,
      queryNameFallback,
    ],
  );

  function handleBackNavigation() {
    if (explicitReturnTo) {
      navigate(explicitReturnTo);
      return;
    }
    navigate("/patients");
  }

  function handleNewOpdIpdPackage() {
    if (!resolvedIdForBack) return;
    if (shouldBlockNewOpdPackage) return;
    setDismissedPackageRoute(false);
    setDialog({ kind: "opd", selectPackageFirst: !isAdmittedOrIpd });
    if (!isAdmittedOrIpd && typeof window !== "undefined") {
      window.history.replaceState(null, "", registerPackageUrl);
    }
  }

  function handleAdmitIpd() {
    if (shouldBlockAdmitIpd) return;
    setDialog({ kind: "admit" });
  }

  function handleCloseOpdDialog() {
    const wasPackageMode = Boolean(
      (effectiveDialog?.kind === "opd" && effectiveDialog.selectPackageFirst) ||
        isRegisterPackageRoute ||
        autoOpenPackage,
    );
    setDialog(null);
    if (wasPackageMode) {
      exitTransientPackageRoute();
    }
  }

  function handleSavedOpdDialog() {
    const wasPackageMode = Boolean(
      (effectiveDialog?.kind === "opd" && effectiveDialog.selectPackageFirst) ||
        isRegisterPackageRoute ||
        autoOpenPackage,
    );
    refreshPatient();
    setDialog(null);
    if (wasPackageMode) {
      exitTransientPackageRoute();
    }
  }

  if (!patientId) {
    return (
      <div className="mx-auto max-w-[1520px] space-y-2 p-3">
        <EmptyState
          title="Patient not found"
          body="Missing patient identifier. Open a patient record from the clinic board or patients list."
        />
        <div className="flex justify-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to="/patients">Patients list</Link>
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
          <Button type="button" variant="outline" size="sm" onClick={handleBackNavigation}>
            Patients list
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
          <Button type="button" variant="outline" size="sm" onClick={handleBackNavigation}>
            Patients list
          </Button>
          <Button asChild variant="ghost" size="sm">
            <Link to="/clinic">Clinic board</Link>
          </Button>
        </div>
      </div>
    );
  }

  const resolvedId = String(patient.id ?? patientId);
  const fullName = String(patient.fullName ?? patient.name ?? queryNameFallback ?? "Unnamed patient");
  const code = String(patient.code ?? "");
  const stageRaw = String(patient.stage ?? raw?.stage ?? "registered");
  const stage: Stage = stageRaw in STAGE_META ? (stageRaw as Stage) : "registered";
  const stageMeta = STAGE_META[stage];
  const showStageBadge = stage !== "discharged";

  const activeFromList =
    admissionsList.find((a) => !a.dischargedAt) ?? admissionsList[0] ?? null;
  const admission = (raw?.admission ??
    raw?.activeAdmission ??
    raw?.currentAdmission ??
    patient.admission ??
    activeFromList) as Record<string, any> | null;

  const hasAdmission = Boolean(admission && (stage === "ipd" || !admission.dischargedAt));
  const canShowCompleteOpdBill = canAct && stage === "opd" && !hasAdmission;

  const bills = billsForPkg;
  const receipts = receiptsList;
  const opdVisits = visitsForPkg;
  const opdFeeTotal = Number(raw?.opdFeeTotal ?? patient.opdFeeTotal ?? 0);

  const hasOpdServicesOrVisits =
    unbilledList.length > 0 ||
    opdVisits.length > 0 ||
    hasOpdPackage ||
    opdFeeTotal > 0;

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
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {canAct && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={shouldBlockNewOpdPackage}
              className="h-6 gap-1 px-2 text-[0.68rem] disabled:cursor-not-allowed disabled:opacity-50"
              onClick={handleNewOpdIpdPackage}
            >
              <PackagePlus className="size-3" /> New OPD Package
            </Button>
          )}
          {canAct && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[0.68rem]"
              onClick={() => setDialog({ kind: "edit_patient" })}
            >
              <Pencil className="size-3" /> Edit patient
            </Button>
          )}
          {canAct && stage !== "discharged" && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[0.68rem]"
              onClick={() => setDialog({ kind: "opd", selectPackageFirst: false })}
            >
              <Plus className="size-3" /> {stage === "registered" ? "OPD" : "Add services"}
            </Button>
          )}
          {canAct && !hasAdmission && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={shouldBlockAdmitIpd}
              title={
                shouldBlockAdmitIpd
                  ? "Complete the OPD package and issue OPD bill before admitting to IPD"
                  : "Admit IPD"
              }
              className="h-6 gap-1 px-2 text-[0.68rem] disabled:cursor-not-allowed disabled:opacity-50"
              onClick={handleAdmitIpd}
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
                if (
                  window.confirm(
                    `Delete ${fullName}${code ? ` (${code})` : ""} and matching customer ledgers? Deletion is blocked if linked clinical or financial history exists.`,
                  )
                ) {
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
                {showStageBadge && (
                  <Pill tone={stageMeta.tone} className="px-1.5 py-0 text-[0.6rem]">
                    {stageMeta.label}
                  </Pill>
                )}
                {canShowCompleteOpdBill && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={
                      !hasOpdServicesOrVisits || (pkgStatus.hasIncompletePackage && !isOwner)
                    }
                    title={
                      !hasOpdServicesOrVisits
                        ? "Add an OPD visit, package, or service first"
                        : pkgStatus.hasIncompletePackage && !isOwner
                          ? "Complete all package sessions before issuing the OPD bill"
                          : "OPD completed / Issue bill"
                    }
                    className="h-6 gap-1 rounded-md bg-teal-700 px-2 text-[0.64rem] font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                    onClick={() => setDialog({ kind: "complete_opd" })}
                  >
                    <ReceiptText className="size-3" /> OPD completed / Issue bill
                  </Button>
                )}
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

          {packageEval.items.length > 0 && (
            <section className="card-soft rounded-xl border bg-card px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-1.5 font-display text-[clamp(0.76rem,0.2vw+0.7rem,0.86rem)] font-bold">
                  <PackageCheck className="size-3.5 text-muted-foreground" /> OPD packages
                </h2>
                <span className="text-[0.6rem] text-muted-foreground">
                  Completed only after all sessions & OPD bill issued
                </span>
              </div>

              <div className="mt-1.5 space-y-1.5">
                {packageEval.items.map((pkg) => (
                  <div
                    key={pkg.key}
                    className="rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-1.5 text-[0.64rem]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-bold text-foreground">{pkg.name}</span>
                      <Pill
                        tone={
                          pkg.isCompleted
                            ? "success"
                            : pkg.awaitingOpdBill || pkg.status === "expiring"
                              ? "warning"
                              : "info"
                        }
                        className="px-1.5 py-0 text-[0.55rem]"
                      >
                        {pkg.isCompleted
                          ? "Completed"
                          : pkg.awaitingOpdBill
                            ? "Pending OPD bill"
                            : pkg.status === "expiring"
                              ? "Expiring"
                              : "In progress"}
                      </Pill>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2 text-[0.6rem] tabular-nums">
                      <span className="text-muted-foreground">
                        {pkg.sessionsCompleted} / {pkg.totalSessions} sessions completed
                      </span>
                      <span className="font-semibold text-foreground">
                        {pkg.allSessionsCompleted
                          ? "0 sessions remaining"
                          : pkg.sessionsRemaining === 1
                            ? "1 session remaining"
                            : `${pkg.sessionsRemaining} sessions remaining`}
                      </span>
                    </div>
                  </div>
                ))}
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
                <Clock className="size-3.5 text-muted-foreground" /> History ({visitWiseHistory.length})
              </h2>
              <span className="text-[0.6rem] text-muted-foreground">
                Click a visit for details · newest first
              </span>
            </div>

            {visitWiseHistory.length === 0 ? (
              <p className="mt-1 text-[0.66rem] text-muted-foreground">No history yet.</p>
            ) : (
              <div className="mt-1.5 space-y-1.5">
                {visitWiseHistory.map((visit) => (
                  <button
                    key={`visit-${visit.visitNumber}`}
                    type="button"
                    onClick={() => setSelectedVisit(visit)}
                    className="w-full rounded-lg border border-border/70 bg-secondary/20 px-2.5 py-1.5 text-left text-[0.64rem] transition hover:border-primary/40 hover:bg-secondary/35 focus:ring-2 focus:ring-primary/30 focus:outline-none"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-foreground">
                          Visit-{visit.visitNumber}
                        </span>
                        <Pill
                          tone={
                            visit.statusLabel === "Completed" ||
                            visit.statusLabel === "Discharged"
                              ? "success"
                              : "warning"
                          }
                          className="px-1.5 py-0 text-[0.55rem]"
                        >
                          {visit.statusLabel}
                        </Pill>
                        <span className="text-[0.58rem] font-medium text-teal-700 underline">
                          Details
                        </span>
                      </div>
                      <span className="text-[0.58rem] text-muted-foreground tabular-nums">
                        Start: {visit.startAt ? formatDate(visit.startAt) : "—"} · End:{" "}
                        {visit.endAt ? formatDate(visit.endAt) : "In progress"}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      <VisitDetailModal
        visit={selectedVisit}
        patientId={resolvedId}
        patientName={fullName}
        currency={currency}
        onClose={() => setSelectedVisit(null)}
      />

      {canAct && effectiveDialog?.kind === "edit_patient" && (
        <EditPatientModal
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          initialData={editInitialData}
          onDone={refreshPatient}
        />
      )}
      {canAct && effectiveDialog?.kind === "opd" && (
        <OpdDialog
          open
          onClose={handleCloseOpdDialog}
          patientId={resolvedId}
          patientName={fullName}
          currency={currency}
          isAdmitted={hasAdmission || stage === "ipd"}
          selectPackageFirst={
            !(hasAdmission || stage === "ipd") &&
            !shouldBlockNewOpdPackage &&
            (effectiveDialog.selectPackageFirst ??
              (stage === "registered" || isRegisterPackageRoute || autoOpenPackage))
          }
          onDone={handleSavedOpdDialog}
        />
      )}
      {canShowCompleteOpdBill && effectiveDialog?.kind === "complete_opd" && (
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
      {canAct && !shouldBlockAdmitIpd && effectiveDialog?.kind === "admit" && (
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
      {canAct && effectiveDialog?.kind === "discharge" && (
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
      {canAct && effectiveDialog?.kind === "receipt" && (
        <PatientReceiptModal
          open
          onClose={() => setDialog(null)}
          patientId={resolvedId}
          patientName={fullName}
          billId={effectiveDialog.billId}
          billNo={effectiveDialog.billNo}
          defaultAmount={effectiveDialog.defaultAmount}
          currency={currency}
          onDone={refreshPatient}
        />
      )}
    </div>
  );
}