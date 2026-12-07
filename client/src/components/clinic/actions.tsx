import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BadgeIndianRupee,
  BedDouble,
  CalendarDays,
  Check,
  CheckCircle2,
  Loader2,
  Package,
  Plus,
  ReceiptText,
  Settings2,
  Stethoscope,
  Trash2,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { Field, Segmented } from "./ui";
import { Textarea } from "./form";
import { Modal } from "./Modal";
import {
  BS_MONTHS_EN,
  adToBs,
  billingDays,
  calcBill,
  dueOf,
  formatDate,
  getPatientPackageStatus,
  money,
  round2,
  todayISO,
} from "@shared/clinic";

// ── Inline Nepali (BS) Date Picker ───────────────────────────────────────────

const BS_CALENDAR_DAYS: Record<number, readonly number[]> = {
  2078: [31, 31, 31, 32, 31, 31, 30, 29, 30, 29, 30, 30],
  2079: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2080: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2081: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2082: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2083: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2084: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
  2085: [31, 31, 32, 31, 31, 31, 30, 29, 30, 29, 30, 30],
  2086: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2087: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 30],
  2088: [31, 32, 31, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2089: [31, 31, 32, 32, 31, 30, 30, 29, 30, 29, 30, 30],
  2090: [31, 32, 31, 32, 31, 30, 30, 30, 29, 29, 30, 31],
};

const BS_YEAR_OPTIONS = Object.keys(BS_CALENDAR_DAYS).map(Number);

function convertBsToAdIso(year: number, month: number, day: number): string | null {
  const targetMonths = BS_CALENDAR_DAYS[year];
  if (!targetMonths || month < 1 || month > 12) return null;
  const maxDay = targetMonths[month - 1] ?? 30;
  const clampedDay = Math.min(Math.max(1, Math.floor(day)), maxDay);

  let diffDays = 0;
  if (year >= 2080) {
    for (let y = 2080; y < year; y += 1) {
      const m = BS_CALENDAR_DAYS[y];
      if (!m) return null;
      diffDays += m.reduce((a, b) => a + b, 0);
    }
  } else {
    for (let y = year; y < 2080; y += 1) {
      const m = BS_CALENDAR_DAYS[y];
      if (!m) return null;
      diffDays -= m.reduce((a, b) => a + b, 0);
    }
  }

  for (let i = 0; i < month - 1; i += 1) {
    diffDays += targetMonths[i] ?? 30;
  }
  diffDays += clampedDay - 1;

  const anchorMs = Date.UTC(2023, 3, 14);
  const adDate = new Date(anchorMs + diffDays * 86_400_000);
  const y = adDate.getUTCFullYear();
  const m = String(adDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(adDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function NepaliDateInput({
  value,
  onChange,
  min,
  max,
  className,
}: {
  value: string;
  onChange: (adIso: string) => void;
  min?: string;
  max?: string;
  className?: string;
}) {
  const fallbackBs = adToBs(todayISO()) ?? { year: 2083, month: 8, day: 20 };
  const currentBs = (value ? adToBs(value) : null) ?? fallbackBs;
  const monthDays = BS_CALENDAR_DAYS[currentBs.year]?.[currentBs.month - 1] ?? 30;

  function commit(year: number, month: number, day: number) {
    const maxForMonth = BS_CALENDAR_DAYS[year]?.[month - 1] ?? 30;
    const safeDay = Math.min(Math.max(1, day), maxForMonth);
    let ad = convertBsToAdIso(year, month, safeDay);
    if (!ad) return;
    if (min && ad < min) ad = min;
    if (max && ad > max) ad = max;
    onChange(ad);
  }

  return (
    <div className={cn("grid grid-cols-12 gap-1.5", className)}>
      <select
        aria-label="Nepali Year (BS)"
        value={currentBs.year}
        onChange={(e) => commit(Number(e.target.value), currentBs.month, currentBs.day)}
        className="col-span-4 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {BS_YEAR_OPTIONS.map((y) => (
          <option key={y} value={y}>
            {y} BS
          </option>
        ))}
      </select>

      <select
        aria-label="Nepali Month (BS)"
        value={currentBs.month}
        onChange={(e) => commit(currentBs.year, Number(e.target.value), currentBs.day)}
        className="col-span-5 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {BS_MONTHS_EN.map((mName, idx) => (
          <option key={mName} value={idx + 1}>
            {mName}
          </option>
        ))}
      </select>

      <select
        aria-label="Nepali Day (BS)"
        value={Math.min(currentBs.day, monthDays)}
        onChange={(e) => commit(currentBs.year, currentBs.month, Number(e.target.value))}
        className="col-span-3 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {Array.from({ length: monthDays }, (_, i) => i + 1).map((d) => (
          <option key={d} value={d}>
            {String(d).padStart(2, "0")}
          </option>
        ))}
      </select>
    </div>
  );
}

// ── Room Options (IPD) ───────────────────────────────────────────────────────

export type RoomTypeOption = {
  id: string;
  label: string;
  ratePerDay: number;
};

const ROOM_OPTIONS_STORAGE_KEY = "clinic_ipd_room_options_v1";
export const VISITOR_FOOD_TAG = "[VISITOR_FOOD]";

const DEFAULT_ROOM_OPTIONS: RoomTypeOption[] = [
  { id: "room-with-ac", label: "Room with AC", ratePerDay: 0 },
  { id: "room-without-ac", label: "Room with non AC", ratePerDay: 0 },
  { id: "ac-attach-bathroom", label: "AC with attach bathroom", ratePerDay: 0 },
];

function inferRoomCategory(option?: RoomTypeOption | null): "ac" | "non_ac" {
  if (!option) return "non_ac";
  const text = `${option.id} ${option.label}`.toLowerCase();
  if (/\bnon[\s_-]?ac\b|\bwithout[\s_-]?ac\b/.test(text)) {
    return "non_ac";
  }
  if (/\bac\b/.test(text)) {
    return "ac";
  }
  return "non_ac";
}

function loadRoomOptions(): RoomTypeOption[] {
  try {
    const raw = window.localStorage.getItem(ROOM_OPTIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter(
          (item): item is RoomTypeOption =>
            Boolean(item) && typeof item.id === "string" && typeof item.label === "string",
        );
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_ROOM_OPTIONS;
}

function persistRoomOptions(options: RoomTypeOption[]) {
  try {
    window.localStorage.setItem(ROOM_OPTIONS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // ignore storage errors
  }
}

// ── OPD ─────────────────────────────────────────────────────────────────────

export function OpdDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  onDone?: () => void;
}) {
  const utils = trpc.useUtils();
  const packagesQuery = trpc.opd.listPackages.useQuery(undefined, { enabled: open });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, { enabled: open });
  const patientQuery = trpc.patients.get.useQuery({ id: patientId }, { enabled: open });

  const [packageId, setPackageId] = useState("");
  const [fee, setFee] = useState("0");
  const [selectedServiceIds, setSelectedServiceIds] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const packages = packagesQuery.data ?? [];
  const services = servicesQuery.data ?? [];

  const activePackage = useMemo(
    () =>
      getPatientPackageStatus(
        patientQuery.data?.opdPackages ?? [],
        patientQuery.data?.opdVisits ?? [],
        patientQuery.data?.patient?.registeredAt,
      ),
    [patientQuery.data],
  );

  const selectedPkg = useMemo(
    () => packages.find((p) => p.id === packageId) ?? null,
    [packages, packageId],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (activePackage.hasIncompletePackage) {
      setPackageId("");
      setFee("0");
    }
  }, [open, activePackage.hasIncompletePackage]);

  function resetForm() {
    setPackageId("");
    setFee("0");
    setSelectedServiceIds([]);
    setNotes("");
    setError(null);
  }

  function handlePackageChange(nextPackageId: string) {
    if (activePackage.hasIncompletePackage && nextPackageId) {
      setError(
        `Cannot assign another package while "${activePackage.activePackageName ?? "OPD Package"}" is still in progress (${activePackage.remainingDays} days remaining).`,
      );
      return;
    }
    setError(null);
    setPackageId(nextPackageId);
    const pkg = packages.find((p) => p.id === nextPackageId);
    if (pkg) {
      setFee(String(Number(pkg.price) || 0));
    }
  }

  function toggleService(serviceId: string) {
    setSelectedServiceIds((prev) =>
      prev.includes(serviceId) ? prev.filter((id) => id !== serviceId) : [...prev, serviceId],
    );
  }

  const extraServicesTotal = useMemo(
    () =>
      selectedServiceIds.reduce((sum, id) => {
        const svc = services.find((s) => s.id === id);
        return sum + (svc ? Number(svc.rate) || 0 : 0);
      }, 0),
    [selectedServiceIds, services],
  );

  const sessionFeeNum = Number(fee) || 0;
  const totalPreview = sessionFeeNum + extraServicesTotal;

  const send = trpc.opd.send.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.patients.get.invalidate({ id: patientId }),
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.dashboard.clinic.invalidate(),
      ]);
      resetForm();
      onDone?.();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Send to OPD"
      description={`${patientName} · immediate treatment`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={send.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.4]"
            disabled={send.isPending}
            onClick={() => {
              setError(null);
              send.mutate({
                patientId,
                packageId: activePackage.hasIncompletePackage ? null : packageId || null,
                serviceIds: selectedServiceIds,
                fee: sessionFeeNum,
                treatmentNotes: notes.trim() || null,
                issueBillImmediately: false,
              });
            }}
          >
            {send.isPending ? <Loader2 className="size-4 animate-spin" /> : <Stethoscope className="size-4" />}
            Start OPD
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {activePackage.hasIncompletePackage && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Active package in progress: {activePackage.activePackageName ?? "OPD Package"} (
                {activePackage.completedDays}/{activePackage.totalDays} days completed ·{" "}
                {activePackage.remainingDays} days remaining)
              </p>
              <p className="mt-0.5 text-[11px] text-amber-800">
                New package assignment is locked until this package finishes. You can still log OPD
                visits and add extra services.
              </p>
            </div>
          </div>
        )}

        <Field
          label="OPD package"
          htmlFor="opd-package"
          hint={
            activePackage.hasIncompletePackage
              ? "Locked while an existing package is incomplete."
              : "Choose a package (e.g. 7-day / 15-day) or leave as single session."
          }
        >
          <div className="relative">
            <select
              id="opd-package"
              value={packageId}
              disabled={activePackage.hasIncompletePackage}
              onChange={(e) => handlePackageChange(e.target.value)}
              className="h-10 w-full rounded-xl border border-input bg-background px-3 text-sm disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">Single session / No package</option>
              {packages.map((pkg) => (
                <option key={pkg.id} value={pkg.id}>
                  {pkg.name} ({pkg.sessionsIncluded} sessions) — {money(Number(pkg.price), currency)}
                </option>
              ))}
            </select>
          </div>
          {selectedPkg && !activePackage.hasIncompletePackage && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
              <Package className="size-3.5 shrink-0" />
              {selectedPkg.sessionsIncluded} sessions included
              {selectedPkg.description ? ` · ${selectedPkg.description}` : ""}
            </p>
          )}
        </Field>

        <Field
          label="OPD / session fee"
          htmlFor="opd-fee"
          hint={`Session or package fee. Leave 0 if free. In ${currency}.`}
        >
          <Input
            id="opd-fee"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={fee}
            onChange={(e) => setFee(e.target.value)}
          />
        </Field>

        <Field
          label="Extra services (charged separately)"
          htmlFor="opd-extra-services"
          hint="Optional add-ons like Ortho, Sports, TENS, or Ultrasound billed on top of the session fee."
        >
          <div
            id="opd-extra-services"
            className="max-h-40 space-y-1.5 overflow-y-auto rounded-xl border border-border bg-secondary/30 p-2.5"
          >
            {services.length === 0 ? (
              <p className="py-2 text-center text-xs text-muted-foreground">
                No extra services created yet. Add services like Ortho or Sports in OPD settings.
              </p>
            ) : (
              services.map((svc) => {
                const checked = selectedServiceIds.includes(svc.id);
                return (
                  <label
                    key={svc.id}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-background"
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleService(svc.id)}
                        className="size-4 rounded border-input"
                      />
                      <span className="font-medium">{svc.name}</span>
                    </span>
                    <span className="font-semibold tabular-nums text-muted-foreground">
                      +{money(Number(svc.rate), currency)}
                    </span>
                  </label>
                );
              })
            )}
          </div>
        </Field>

        <Field
          label="Treatment given"
          htmlFor="opd-notes"
          hint="What you did this visit — modality, exercises, manual therapy…"
        >
          <Textarea
            id="opd-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Ultrasound to right shoulder, shoulder mobility exercises ×3"
          />
        </Field>

        <div className="rounded-xl border bg-secondary/50 p-3 text-xs">
          <div className="flex justify-between text-muted-foreground">
            <span>Session / package fee</span>
            <span className="font-medium tabular-nums">{money(sessionFeeNum, currency)}</span>
          </div>
          <div className="mt-1 flex justify-between text-muted-foreground">
            <span>Extra services ({selectedServiceIds.length})</span>
            <span className="font-medium tabular-nums">+{money(extraServicesTotal, currency)}</span>
          </div>
          <div className="mt-2 flex items-baseline justify-between border-t pt-2">
            <span className="font-semibold text-foreground">Estimated OPD charge</span>
            <span className="font-display text-base font-bold tabular-nums">
              {money(totalPreview, currency)}
            </span>
          </div>
        </div>

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

// ── Completed OPD & Bill ────────────────────────────────────────────────────

export function CompleteOpdDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  currentOpdFee = 0,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  currentOpdFee?: number;
  onDone?: (billId: string) => void;
}) {
  const utils = trpc.useUtils();
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery({ patientId }, { enabled: open });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, { enabled: open });
  const patientQuery = trpc.patients.get.useQuery({ id: patientId }, { enabled: open });

  const [sessionFee, setSessionFee] = useState(String(currentOpdFee));
  const [addServiceId, setAddServiceId] = useState("");
  const [otherCharges, setOtherCharges] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const unbilledItems = unbilledQuery.data ?? [];
  const services = servicesQuery.data ?? [];

  const activePackage = useMemo(
    () =>
      getPatientPackageStatus(
        patientQuery.data?.opdPackages ?? [],
        patientQuery.data?.opdVisits ?? [],
        patientQuery.data?.patient?.registeredAt,
      ),
    [patientQuery.data],
  );

  const hasUnbilledPackageItems = useMemo(
    () => unbilledItems.some((item) => item.itemType === "package"),
    [unbilledItems],
  );

  const packageBillingBlocked = activePackage.hasIncompletePackage && hasUnbilledPackageItems;

  const advanceReceipts = useMemo(() => {
    const list = (patientQuery.data?.receipts ?? []).filter(
      (r) => Boolean((r as { isAdvance?: boolean }).isAdvance) || !r.billId,
    );
    return [...list].sort(
      (a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime(),
    );
  }, [patientQuery.data?.receipts]);

  const availableAdvanceTotal = useMemo(
    () => round2(advanceReceipts.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)),
    [advanceReceipts],
  );

  const unbilledPackageOrVisitTotal = useMemo(
    () =>
      unbilledItems
        .filter((item) => item.itemType !== "service")
        .reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0),
    [unbilledItems],
  );

  const unbilledExtraServicesTotal = useMemo(
    () =>
      unbilledItems
        .filter((item) => item.itemType === "service")
        .reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0),
    [unbilledItems],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    const initialBase = unbilledPackageOrVisitTotal > 0 ? unbilledPackageOrVisitTotal : currentOpdFee || 0;
    setSessionFee(String(initialBase));
  }, [open, currentOpdFee, unbilledPackageOrVisitTotal]);

  const addItem = trpc.opd.addItem.useMutation({
    onSuccess: async () => {
      setAddServiceId("");
      await utils.opd.listUnbilledItems.invalidate({ patientId });
    },
    onError: (e) => setError(e.message),
  });

  const createBill = trpc.bills.createOpdBill.useMutation({
    onSuccess: async (res) => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.patients.get.invalidate({ id: patientId }),
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.dashboard.clinic.invalidate(),
        utils.bills.list.invalidate(),
        utils.expenses.summary.invalidate(),
      ]);
      if (res?.billId) {
        onDone?.(res.billId);
      }
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const baseFee = Number(sessionFee) || 0;
  const effectiveOpdFee = baseFee + unbilledExtraServicesTotal;

  const totals = calcBill({
    days: 0,
    ratePerDay: 0,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: effectiveOpdFee,
    otherCharges: Number(otherCharges) || 0,
    discount: Number(discount) || 0,
  });

  const advanceDeducted = round2(Math.min(totals.total, availableAdvanceTotal));
  const netPayable = dueOf(totals.total, advanceDeducted);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Completed OPD — Issue bill"
      description={`${patientName} · combine OPD session fee with extra services`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={createBill.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={createBill.isPending || packageBillingBlocked}
            onClick={() => {
              if (packageBillingBlocked) {
                setError(
                  `Cannot issue package bill until "${activePackage.activePackageName ?? "OPD Package"}" is completed (${activePackage.remainingDays} days remaining).`,
                );
                return;
              }
              setError(null);
              createBill.mutate({
                patientId,
                opdFee: effectiveOpdFee,
                otherCharges: Number(otherCharges) || 0,
                discount: Number(discount) || 0,
                notes: notes.trim() || null,
              });
            }}
          >
            {createBill.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <CheckCircle2 className="size-4" />
            )}
            Issue OPD bill
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {packageBillingBlocked && (
          <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs text-amber-900">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Package billing locked: {activePackage.activePackageName ?? "OPD Package"} has{" "}
                {activePackage.remainingDays} day{activePackage.remainingDays === 1 ? "" : "s"}{" "}
                remaining ({activePackage.completedDays}/{activePackage.totalDays} days completed).
              </p>
              <p className="mt-0.5 text-[11px] text-amber-800">
                The package bill can only be issued once all package days are completed.
              </p>
            </div>
          </div>
        )}

        <Field
          label="OPD / session fee"
          htmlFor="complete-opd-fee"
          hint={`Base OPD visit or package fee in ${currency}.`}
        >
          <Input
            id="complete-opd-fee"
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            value={sessionFee}
            onChange={(e) => setSessionFee(e.target.value)}
          />
        </Field>

        <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
          <p className="text-xs font-semibold">Extra services (Ortho, Sports, modalities)</p>
          <div className="flex gap-2">
            <select
              value={addServiceId}
              onChange={(e) => setAddServiceId(e.target.value)}
              className="h-9 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs"
            >
              <option value="">Select extra service to add…</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name} ({money(Number(svc.rate), currency)})
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="sm"
              disabled={!addServiceId || addItem.isPending}
              onClick={() => {
                if (!addServiceId) return;
                addItem.mutate({
                  patientId,
                  itemType: "service",
                  serviceId: addServiceId,
                  quantity: 1,
                });
              }}
            >
              <Plus className="size-3.5" /> Add
            </Button>
          </div>

          {unbilledItems.length > 0 && (
            <ul className="mt-2 space-y-1 border-t border-border/60 pt-2 text-xs">
              {unbilledItems.map((item) => (
                <li key={item.id} className="flex justify-between">
                  <span>
                    {item.itemName} ×{item.quantity}
                  </span>
                  <span className="font-medium tabular-nums">
                    {money(Number(item.lineTotal), currency)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Other charges" htmlFor="opd-bill-other" hint={currency}>
            <Input
              id="opd-bill-other"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={otherCharges}
              onChange={(e) => setOtherCharges(e.target.value)}
            />
          </Field>
          <Field label="Discount" htmlFor="opd-bill-disc" hint={currency}>
            <Input
              id="opd-bill-disc"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Field>
        </div>

        <Field label="Bill note" htmlFor="opd-bill-notes" hint="Shown on the OPD invoice.">
          <Textarea
            id="opd-bill-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional summary of OPD treatment & extra services"
          />
        </Field>

        <div className="rounded-xl border bg-card p-3.5 text-xs">
          <p className="text-caption mb-2 flex items-center gap-1.5">
            <BadgeIndianRupee className="size-3.5" /> OPD Bill preview
          </p>
          <dl className="space-y-1.5">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Session / package fee</dt>
              <dd className="font-medium tabular-nums">{money(baseFee, currency)}</dd>
            </div>
            {unbilledExtraServicesTotal > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Extra OPD services</dt>
                <dd className="font-medium tabular-nums">+{money(unbilledExtraServicesTotal, currency)}</dd>
              </div>
            )}
            {(Number(otherCharges) || 0) > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Other charges</dt>
                <dd className="font-medium tabular-nums">{money(Number(otherCharges), currency)}</dd>
              </div>
            )}
            {(Number(discount) || 0) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Discount</dt>
                <dd className="font-medium tabular-nums">−{money(Number(discount), currency)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border/60 pt-1.5">
              <dt className="text-muted-foreground">Gross bill total</dt>
              <dd className="font-semibold tabular-nums">{money(totals.total, currency)}</dd>
            </div>
            {advanceDeducted > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Advance</dt>
                <dd className="font-semibold tabular-nums">−{money(advanceDeducted, currency)}</dd>
              </div>
            )}
            <div className="mt-1 flex items-baseline justify-between border-t pt-2">
              <dt className="text-sm font-semibold">Net payable / due</dt>
              <dd className="font-display text-lg font-bold tabular-nums">
                {money(netPayable, currency)}
              </dd>
            </div>
          </dl>
        </div>

        {error && (
          <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

// ── IPD admission ───────────────────────────────────────────────────────────

export function AdmitDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  defaultRateWithFood,
  defaultRateWithoutFood,
  canManageRoomOptions = true,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  defaultRateWithFood: number;
  defaultRateWithoutFood: number;
  canManageRoomOptions?: boolean;
  onDone?: () => void;
}) {
  const utils = trpc.useUtils();
  const [roomOptions, setRoomOptions] = useState<RoomTypeOption[]>(() => loadRoomOptions());
  const [selectedRoomId, setSelectedRoomId] = useState<string>(() => loadRoomOptions()[0]?.id ?? "");
  const [manageRoomsOpen, setManageRoomsOpen] = useState(false);
  const [newRoomLabel, setNewRoomLabel] = useState("");
  const [newRoomRate, setNewRoomRate] = useState("");

  const [food, setFood] = useState<"with" | "without">("without");
  const [visitorFood, setVisitorFood] = useState(false);
  const [admittedAt, setAdmittedAt] = useState(todayISO());
  const [rate, setRate] = useState("");
  const [foodRate, setFoodRate] = useState("");
  const [bed, setBed] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    persistRoomOptions(roomOptions);
  }, [roomOptions]);

  const selectedRoom = useMemo(
    () => roomOptions.find((r) => r.id === selectedRoomId) ?? roomOptions[0] ?? null,
    [roomOptions, selectedRoomId],
  );

  const suggestedRate =
    selectedRoom && selectedRoom.ratePerDay > 0
      ? selectedRoom.ratePerDay
      : food === "with"
        ? defaultRateWithFood
        : defaultRateWithoutFood;

  const rateValue = rate === "" ? (suggestedRate ? String(suggestedRate) : "") : rate;

  function handleSelectRoom(option: RoomTypeOption) {
    setSelectedRoomId(option.id);
    setRate(option.ratePerDay > 0 ? String(option.ratePerDay) : "");
  }

  function handleAddRoomOption() {
    const trimmed = newRoomLabel.trim();
    if (!trimmed) {
      setError("Enter a room option name (e.g. AC with attach bathroom).");
      return;
    }
    setError(null);
    const id = `${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
    const created: RoomTypeOption = {
      id,
      label: trimmed,
      ratePerDay: Math.max(0, Number(newRoomRate) || 0),
    };
    const next = [...roomOptions, created];
    setRoomOptions(next);
    setSelectedRoomId(created.id);
    setRate(created.ratePerDay > 0 ? String(created.ratePerDay) : "");
    setNewRoomLabel("");
    setNewRoomRate("");
  }

  function handleRemoveRoomOption(id: string) {
    if (roomOptions.length <= 1) return;
    const next = roomOptions.filter((r) => r.id !== id);
    setRoomOptions(next);
    if (selectedRoomId === id && next[0]) {
      setSelectedRoomId(next[0].id);
      setRate(next[0].ratePerDay > 0 ? String(next[0].ratePerDay) : "");
    }
  }

  const admit = trpc.ipd.admit.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.patients.get.invalidate({ id: patientId }),
        utils.dashboard.clinic.invalidate(),
        utils.reports.clinicSummary.invalidate(),
      ]);
      setRate("");
      setFoodRate("");
      setVisitorFood(false);
      setBed("");
      setNotes("");
      setError(null);
      onDone?.();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const singleFoodRate = food === "with" ? Number(foodRate) || 0 : 0;
  const effectiveFoodRatePerDay =
    food === "with" ? singleFoodRate * (visitorFood ? 2 : 1) : 0;

  const days = billingDays(admittedAt, todayISO());
  const preview = calcBill({
    days: 1,
    ratePerDay: Number(rateValue) || 0,
    foodIncluded: food === "with",
    foodRatePerDay: effectiveFoodRatePerDay,
    opdFee: 0,
    otherCharges: 0,
    discount: 0,
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Admit to IPD"
      description={`${patientName} · in-patient admission`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={admit.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.4]"
            disabled={admit.isPending}
            onClick={() => {
              setError(null);
              const roomType = inferRoomCategory(selectedRoom);
              const roomLabel = selectedRoom?.label ?? "";
              const finalBedWard = bed.trim()
                ? roomLabel && !bed.toLowerCase().includes(roomLabel.toLowerCase())
                  ? `${bed.trim()} (${roomLabel})`
                  : bed.trim()
                : roomLabel || null;
              const baseNotes = notes.trim()
                ? roomLabel && !notes.toLowerCase().includes(roomLabel.toLowerCase())
                  ? `Room: ${roomLabel} · ${notes.trim()}`
                  : notes.trim()
                : roomLabel
                  ? `Room: ${roomLabel}`
                  : "";
              const finalNotes =
                food === "with" && visitorFood
                  ? [baseNotes, "Food: Patient + Visitor (2 persons/day)", VISITOR_FOOD_TAG]
                      .filter(Boolean)
                      .join(" · ")
                  : baseNotes || null;

              admit.mutate({
                patientId,
                admittedAt,
                roomType,
                ratePerDay: Number(rateValue) || 0,
                foodIncluded: food === "with",
                foodRatePerDay: effectiveFoodRatePerDay,
                visitorFood: food === "with" && visitorFood,
                bedWard: finalBedWard,
                admittingNotes: finalNotes,
              } as Parameters<typeof admit.mutate>[0]);
            }}
          >
            {admit.isPending ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
            Admit patient
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BedDouble className="size-3.5 text-muted-foreground" /> Room option
            </label>
            {canManageRoomOptions && (
              <button
                type="button"
                onClick={() => setManageRoomsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg bg-secondary px-2.5 py-1 text-xs font-semibold text-foreground transition hover:bg-secondary/80"
              >
                <Settings2 className="size-3.5" />
                {manageRoomsOpen ? "Done managing" : "Create / manage options"}
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {roomOptions.map((option) => {
              const isSelected = selectedRoom?.id === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => handleSelectRoom(option)}
                  className={cn(
                    "flex flex-col justify-between rounded-xl border p-2.5 text-left transition",
                    isSelected
                      ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                      : "border-border bg-background hover:border-primary/40",
                  )}
                >
                  <span className="text-xs font-bold leading-snug text-foreground">
                    {option.label}
                  </span>
                  <span className="mt-1 text-[11px] font-medium tabular-nums text-muted-foreground">
                    {option.ratePerDay > 0 ? `${money(option.ratePerDay, currency)} / day` : "Custom rate"}
                  </span>
                </button>
              );
            })}
          </div>

          {canManageRoomOptions && manageRoomsOpen && (
            <div className="space-y-3 rounded-xl border border-dashed border-border bg-secondary/30 p-3">
              <p className="text-xs font-semibold text-foreground">
                Add new room option (Owner)
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <Input
                    value={newRoomLabel}
                    onChange={(e) => setNewRoomLabel(e.target.value)}
                    placeholder="e.g. AC with attach bathroom"
                    className="h-9 rounded-lg bg-background text-xs"
                  />
                </div>
                <div>
                  <Input
                    type="number"
                    min={0}
                    step="0.01"
                    value={newRoomRate}
                    onChange={(e) => setNewRoomRate(e.target.value)}
                    placeholder="Rate / day"
                    className="h-9 rounded-lg bg-background text-xs"
                  />
                </div>
              </div>
              <div className="flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  onClick={handleAddRoomOption}
                  className="h-8 rounded-lg px-3 text-xs"
                >
                  <Plus className="size-3.5" /> Add room option
                </Button>
              </div>

              <div className="space-y-1.5 border-t border-border/60 pt-2">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  Saved room options
                </p>
                {roomOptions.map((opt) => (
                  <div
                    key={opt.id}
                    className="flex items-center justify-between rounded-lg bg-background px-2.5 py-1.5 text-xs"
                  >
                    <span className="font-medium">
                      {opt.label}{" "}
                      <span className="text-muted-foreground">
                        ({money(opt.ratePerDay, currency)}/day)
                      </span>
                    </span>
                    {roomOptions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveRoomOption(opt.id)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-destructive hover:underline"
                      >
                        <Trash2 className="size-3" /> Delete
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <Field label="Food facility" hint="Billed per admitted day. Food can only be chosen at admission.">
          <Segmented
            value={food}
            onChange={(v) => {
              setFood(v);
              if (v === "without") {
                setVisitorFood(false);
              }
              setRate("");
            }}
            options={[
              { value: "without", label: "Without food", hint: "Room only" },
              { value: "with", label: "With food", hint: "Room + meals" },
            ]}
          />
        </Field>

        {food === "with" && (
          <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
              <UtensilsCrossed className="size-3.5" /> Food is charged per day, on top of the room rate
            </p>
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-amber-200/80 bg-background/90 p-2.5 text-xs transition hover:bg-background">
              <input
                type="checkbox"
                checked={visitorFood}
                onChange={(e) => setVisitorFood(e.target.checked)}
                className="mt-0.5 size-4 rounded border-input accent-primary"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-semibold text-foreground">
                  <Users className="size-3.5 text-amber-700" />
                  Visitor (guardian) also taking food
                </span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground">
                  Applies food rate for 2 persons/day ({money(singleFoodRate, currency)} patient +{" "}
                  {money(singleFoodRate, currency)} visitor ={" "}
                  <strong className="text-foreground">
                    {money(effectiveFoodRatePerDay, currency)}/day
                  </strong>
                  ) and lists &ldquo;Food for visitor&rdquo; separately on the bill.
                </span>
              </span>
            </label>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Room rate / day" htmlFor="adm-rate" hint={currency}>
            <Input
              id="adm-rate"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={rateValue}
              onChange={(e) => setRate(e.target.value)}
              placeholder="0"
            />
          </Field>
          <Field
            label="Food rate / day (per person)"
            htmlFor="adm-food"
            hint={
              food === "with"
                ? visitorFood
                  ? `2 persons = ${money(effectiveFoodRatePerDay, currency)}/day`
                  : currency
                : "Not applicable"
            }
          >
            <Input
              id="adm-food"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={foodRate}
              onChange={(e) => setFoodRate(e.target.value)}
              placeholder="0"
              disabled={food !== "with"}
            />
          </Field>
        </div>

        <Field
          label="Admission date (BS)"
          htmlFor="adm-date"
          hint={`Nepali calendar date · Today = day ${days}.`}
        >
          <NepaliDateInput
            value={admittedAt}
            max={todayISO()}
            onChange={(nextAd) => setAdmittedAt(nextAd)}
          />
        </Field>

        <Field label="Bed / ward" htmlFor="adm-bed" hint="Optional — helps the ward find the patient.">
          <Input id="adm-bed" value={bed} onChange={(e) => setBed(e.target.value)} placeholder="e.g. Bed 3 · Physio ward" />
        </Field>

        <Field label="Admitting notes" htmlFor="adm-notes" hint="Diagnosis, precautions, plan.">
          <Textarea
            id="adm-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Post-op knee, NWB, daily ROM"
          />
        </Field>

        <div className="rounded-xl border bg-secondary/50 p-3.5">
          <p className="text-caption mb-2">Charged per day</p>
          <div className="flex items-baseline justify-between">
            <span className="text-xs text-muted-foreground">
              {selectedRoom ? selectedRoom.label : "Room"}
              {food === "with" ? (visitorFood ? " + food (patient & visitor)" : " + food") : ""}
            </span>
            <span className="font-display text-lg font-bold">
              {money(preview.subtotal, currency)}
              <span className="text-xs font-medium text-muted-foreground"> / day</span>
            </span>
          </div>
        </div>

        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}

// ── Discharge ───────────────────────────────────────────────────────────────

export function DischargeDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  admittedAt,
  ratePerDay,
  foodIncluded,
  foodRatePerDay,
  visitorFood: visitorFoodProp,
  admittingNotes,
  opdTotal,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  admittedAt?: string | null;
  ratePerDay?: number;
  foodIncluded?: boolean;
  foodRatePerDay?: number;
  visitorFood?: boolean;
  admittingNotes?: string | null;
  opdTotal?: number;
  onDone?: (billId: string) => void;
}) {
  const utils = trpc.useUtils();
  const patientQuery = trpc.patients.get.useQuery({ id: patientId }, { enabled: open });

  const initialVisitorFood = useMemo(() => {
    if (typeof visitorFoodProp === "boolean") return visitorFoodProp;
    const raw = patientQuery.data as Record<string, any> | undefined;
    const adm = raw?.admission ?? raw?.patient?.admission;
    if (typeof adm?.visitorFood === "boolean") return adm.visitorFood;
    const noteText = String(admittingNotes ?? adm?.admittingNotes ?? "");
    return noteText.includes(VISITOR_FOOD_TAG);
  }, [visitorFoodProp, admittingNotes, patientQuery.data]);

  const [dischargedAt, setDischargedAt] = useState(todayISO());
  const [visitorFood, setVisitorFood] = useState<boolean>(initialVisitorFood);
  const [other, setOther] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setVisitorFood(initialVisitorFood);
    }
  }, [open, initialVisitorFood]);

  const advanceReceipts = useMemo(() => {
    const list = (patientQuery.data?.receipts ?? []).filter(
      (r) => Boolean((r as { isAdvance?: boolean }).isAdvance) || !r.billId,
    );
    return [...list].sort(
      (a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime(),
    );
  }, [patientQuery.data?.receipts]);

  const availableAdvanceTotal = useMemo(
    () => round2(advanceReceipts.reduce((sum, r) => sum + (Number(r.amount) || 0), 0)),
    [advanceReceipts],
  );

  const storedFoodRate = Number(foodRatePerDay) || 0;
  const perPersonFoodRate =
    initialVisitorFood && storedFoodRate > 0 ? round2(storedFoodRate / 2) : storedFoodRate;
  const activeFoodRatePerDay = foodIncluded
    ? round2(perPersonFoodRate * (visitorFood ? 2 : 1))
    : 0;

  const days = admittedAt ? billingDays(admittedAt, dischargedAt) : 0;
  const totals = calcBill({
    days,
    ratePerDay: ratePerDay ?? 0,
    foodIncluded: !!foodIncluded,
    foodRatePerDay: activeFoodRatePerDay,
    opdFee: opdTotal ?? 0,
    otherCharges: Number(other) || 0,
    discount: Number(discount) || 0,
  });

  const patientFoodTotal = foodIncluded ? round2(days * perPersonFoodRate) : 0;
  const visitorFoodTotal = foodIncluded && visitorFood ? round2(days * perPersonFoodRate) : 0;

  const advanceDeducted = round2(Math.min(totals.total, availableAdvanceTotal));
  const netPayable = dueOf(totals.total, advanceDeducted);

  const discharge = trpc.bills.discharge.useMutation({
    onSuccess: async (res) => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.patients.get.invalidate({ id: patientId }),
        utils.dashboard.clinic.invalidate(),
        utils.reports.clinicSummary.invalidate(),
        utils.bills.list.invalidate(),
        utils.expenses.summary.invalidate(),
      ]);
      onDone?.(res.billId);
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Discharge & issue bill"
      description={`${patientName} · the bill is created when you confirm`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={discharge.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={discharge.isPending}
            onClick={() => {
              setError(null);
              const trimmedNotes = notes.trim();
              const finalNotes =
                foodIncluded && visitorFood
                  ? [trimmedNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" ")
                  : trimmedNotes || null;

              discharge.mutate({
                patientId,
                dischargedAt,
                otherCharges: Number(other) || 0,
                discount: Number(discount) || 0,
                visitorFood: Boolean(foodIncluded && visitorFood),
                foodRatePerDay: activeFoodRatePerDay,
                notes: finalNotes,
              } as Parameters<typeof discharge.mutate>[0]);
            }}
          >
            {discharge.isPending ? <Loader2 className="size-4 animate-spin" /> : <ReceiptText className="size-4" />}
            Discharge & bill
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {admittedAt ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border bg-secondary/50 p-3">
              <p className="text-caption">Admitted</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
                <CalendarDays className="size-3.5 text-muted-foreground" />
                {formatDate(admittedAt)}
              </p>
            </div>
            <div className="rounded-xl border bg-primary/5 p-3">
              <p className="text-caption">Days charged</p>
              <p className="font-display mt-0.5 text-lg leading-none font-bold text-primary">
                {days} day{days === 1 ? "" : "s"}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border bg-muted/40 p-3 text-xs text-muted-foreground">
            No active admission — this will bill the OPD visits only.
          </p>
        )}

        <Field
          label="Discharge date (BS)"
          htmlFor="dc-date"
          hint="Nepali calendar date · changing this recalculates the days charged."
        >
          <NepaliDateInput
            value={dischargedAt}
            min={admittedAt ?? undefined}
            max={todayISO()}
            onChange={(nextAd) => setDischargedAt(nextAd)}
          />
        </Field>

        {foodIncluded && (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs transition hover:bg-amber-50">
            <input
              type="checkbox"
              checked={visitorFood}
              onChange={(e) => setVisitorFood(e.target.checked)}
              className="mt-0.5 size-4 rounded border-input accent-primary"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5 font-semibold text-amber-900">
                <Users className="size-3.5 text-amber-700" />
                Visitor (guardian) also took food
              </span>
              <span className="mt-0.5 block text-[11px] text-amber-800/90">
                Applies food rate ({money(perPersonFoodRate, currency)}/day) for 2 persons and
                shows &ldquo;Food for visitor&rdquo; separately on the bill.
              </span>
            </span>
          </label>
        )}

        <div className="grid grid-cols-2 gap-3">
          <Field label="Other charges" htmlFor="dc-other" hint={currency}>
            <Input id="dc-other" type="number" inputMode="decimal" min={0} step="0.01" value={other} onChange={(e) => setOther(e.target.value)} />
          </Field>
          <Field label="Discount" htmlFor="dc-disc" hint={currency}>
            <Input id="dc-disc" type="number" inputMode="decimal" min={0} step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </Field>
        </div>

        <Field label="Bill note" htmlFor="dc-notes" hint="Shown on the printed bill.">
          <Textarea id="dc-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </Field>

        <div className="rounded-xl border bg-card p-3.5">
          <p className="text-caption mb-2.5 flex items-center gap-1.5">
            <BadgeIndianRupee className="size-3.5" /> Bill preview
          </p>
          <dl className="space-y-1.5 text-xs">
            {admittedAt && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Room ({days} × {money(ratePerDay ?? 0, currency)})</dt>
                <dd className="font-medium tabular-nums">{money(totals.roomTotal, currency)}</dd>
              </div>
            )}
            {foodIncluded && patientFoodTotal > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  Food — patient ({days} × {money(perPersonFoodRate, currency)})
                </dt>
                <dd className="font-medium tabular-nums">{money(patientFoodTotal, currency)}</dd>
              </div>
            )}
            {foodIncluded && visitorFood && visitorFoodTotal > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  Food for visitor ({days} × {money(perPersonFoodRate, currency)})
                </dt>
                <dd className="font-medium tabular-nums">{money(visitorFoodTotal, currency)}</dd>
              </div>
            )}
            {(opdTotal ?? 0) > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">OPD visits</dt>
                <dd className="font-medium tabular-nums">{money(opdTotal ?? 0, currency)}</dd>
              </div>
            )}
            {(Number(other) || 0) > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Other charges</dt>
                <dd className="font-medium tabular-nums">{money(Number(other), currency)}</dd>
              </div>
            )}
            {(Number(discount) || 0) > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Discount</dt>
                <dd className="font-medium tabular-nums">−{money(Number(discount), currency)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border/60 pt-1.5">
              <dt className="text-muted-foreground">Gross bill total</dt>
              <dd className="font-semibold tabular-nums">{money(totals.total, currency)}</dd>
            </div>
            {advanceDeducted > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Advance</dt>
                <dd className="font-semibold tabular-nums">−{money(advanceDeducted, currency)}</dd>
              </div>
            )}
            <div className="mt-1 flex items-baseline justify-between border-t pt-2">
              <dt className="text-sm font-semibold">Net payable / due</dt>
              <dd className="font-display text-lg font-bold tabular-nums">{money(netPayable, currency)}</dd>
            </div>
          </dl>
        </div>

        {error && <p className="rounded-lg bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">{error}</p>}
      </div>
    </Modal>
  );
}