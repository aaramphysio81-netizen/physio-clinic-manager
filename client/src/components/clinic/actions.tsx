import { useEffect, useMemo, useState } from "react";
import {
  BadgeIndianRupee,
  BedDouble,
  CalendarDays,
  Check,
  CheckCircle2,
  Loader2,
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
  BS_MONTH_DAYS,
  BS_YEARS,
  adToBs,
  billingDays,
  bsToAd,
  calcBill,
  dueOf,
  formatDate,
  getPatientPackageStatus,
  money,
  round2,
  todayISO,
} from "@shared/clinic";

// ── Inline Nepali (BS) Date Picker ───────────────────────────────────────────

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
  const monthDays = BS_MONTH_DAYS[currentBs.year]?.[currentBs.month - 1] ?? 30;

  function commit(year: number, month: number, day: number) {
    const maxForMonth = BS_MONTH_DAYS[year]?.[month - 1] ?? 30;
    const safeDay = Math.min(Math.max(1, day), maxForMonth);
    let ad = bsToAd(year, month, safeDay);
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
        {BS_YEARS.map((y) => (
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
  ratePerDay?: number;
};

const ROOM_OPTIONS_STORAGE_KEY = "clinic_ipd_room_options_v1";
export const VISITOR_FOOD_TAG = "[VISITOR_FOOD]";

const DEFAULT_ROOM_OPTIONS: RoomTypeOption[] = [
  { id: "room-with-ac", label: "Room with AC" },
  { id: "room-without-ac", label: "Room with non AC" },
  { id: "ac-attach-bathroom", label: "AC with attach bathroom" },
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

function isMultiDayPackageLabel(text?: string | null): boolean {
  if (!text) return false;
  return /\b(7[\s-]*day|15[\s-]*day|30[\s-]*day|package)\b/i.test(text);
}

// ── OPD Package Selection + Daily Services ─────────────────────────────────

type ServiceTimesState = Record<string, { checked: boolean; times: number }>;

export function OpdDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  isAdmitted = false,
  selectPackageFirst = false,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  isAdmitted?: boolean;
  selectPackageFirst?: boolean;
  onDone?: () => void;
}) {
  const utils = trpc.useUtils();
  const packagesQuery = trpc.opd.listPackages.useQuery(undefined, {
    enabled: open && selectPackageFirst,
  });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, {
    enabled: open && !selectPackageFirst,
  });

  const [selectedPackageId, setSelectedPackageId] = useState("");
  const [packageFee, setPackageFee] = useState("0");

  const [serviceState, setServiceState] = useState<ServiceTimesState>({});
  const [serviceSearch, setServiceSearch] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const packages = useMemo(
    () => (packagesQuery.data ?? []) as Array<Record<string, any>>,
    [packagesQuery.data],
  );

  const selectedPackage = useMemo(
    () => packages.find((pkg) => String(pkg.id) === selectedPackageId) ?? null,
    [packages, selectedPackageId],
  );

  const services = useMemo(
    () =>
      (servicesQuery.data ?? []).filter(
        (svc) => !/\b(bed|room\s*charge|ward\s*charge|ipd\s*room)\b/i.test(svc.name),
      ),
    [servicesQuery.data],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSelectedPackageId("");
    setPackageFee("0");
    setServiceState({});
    setServiceSearch("");
    setSelectedOnly(false);
    setNotes("");
  }, [open, patientId, selectPackageFirst]);

  function handlePackageChange(pkgId: string) {
    setError(null);
    setSelectedPackageId(pkgId);
    const found = packages.find((pkg) => String(pkg.id) === pkgId);
    if (found) {
      const price = Number(found.price ?? found.fee ?? found.rate ?? 0);
      setPackageFee(String(Number.isFinite(price) ? price : 0));
    } else {
      setPackageFee("0");
    }
  }

  function toggleService(serviceId: string) {
    setError(null);
    setServiceState((prev) => {
      const current = prev[serviceId];
      const nextChecked = !current?.checked;
      return {
        ...prev,
        [serviceId]: {
          checked: nextChecked,
          times: current?.times && current.times >= 1 ? current.times : 1,
        },
      };
    });
  }

  function updateServiceTimes(serviceId: string, rawValue: string) {
    setError(null);
    const parsed = Math.max(1, Math.floor(Number(rawValue) || 1));
    setServiceState((prev) => ({
      ...prev,
      [serviceId]: {
        checked: true,
        times: parsed,
      },
    }));
  }

  const selectedEntries = useMemo(
    () =>
      services
        .filter((svc) => serviceState[svc.id]?.checked)
        .map((svc) => {
          const rate = Number(svc.rate) || 0;
          const times = Math.max(1, Math.floor(Number(serviceState[svc.id]?.times) || 1));
          const lineTotal = round2(rate * times);
          return {
            id: svc.id,
            name: svc.name,
            rate,
            times,
            lineTotal,
          };
        }),
    [services, serviceState],
  );

  const visibleServices = useMemo(() => {
    const query = serviceSearch.trim().toLowerCase();
    return services.filter((svc) => {
      if (selectedOnly && !serviceState[svc.id]?.checked) return false;
      if (query && !svc.name.toLowerCase().includes(query)) return false;
      return true;
    });
  }, [services, serviceSearch, selectedOnly, serviceState]);

  const selectedServiceIds = useMemo(
    () => selectedEntries.map((entry) => entry.id),
    [selectedEntries],
  );

  const totalTimesCount = useMemo(
    () => selectedEntries.reduce((sum, entry) => sum + entry.times, 0),
    [selectedEntries],
  );

  const selectedServicesTotal = useMemo(
    () => round2(selectedEntries.reduce((sum, entry) => sum + entry.lineTotal, 0)),
    [selectedEntries],
  );

  const send = trpc.opd.send.useMutation({
    onSuccess: async () => {
      await Promise.all([
        utils.patients.list.invalidate(),
        utils.patients.get.invalidate({ id: patientId }),
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.dashboard.clinic.invalidate(),
        utils.reports.packages.invalidate(),
      ]);
      setSelectedPackageId("");
      setPackageFee("0");
      setServiceState({});
      setServiceSearch("");
      setSelectedOnly(false);
      setNotes("");
      setError(null);
      onDone?.();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const parsedPackageFee = Math.max(0, Number(packageFee) || 0);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={selectPackageFirst ? "Select OPD package" : "Daily services & treatment"}
      description={
        selectPackageFirst
          ? `${patientName} · choose an OPD package and save before adding daily services`
          : isAdmitted
            ? `${patientName} · stays in IPD until Discharge is clicked`
            : `${patientName} · select daily services & times (bed charge excluded)`
      }
      footer={
        <div className="flex gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 flex-1 text-xs"
            onClick={onClose}
            disabled={send.isPending}
          >
            Cancel
          </Button>
          <Button
            size="sm"
            className="h-8 flex-[1.4] text-xs"
            disabled={send.isPending || (selectPackageFirst && !selectedPackageId)}
            onClick={() => {
              setError(null);
              if (selectPackageFirst) {
                if (!selectedPackageId) {
                  setError("Please select an OPD package before saving.");
                  return;
                }
                const pkgName = String(selectedPackage?.name ?? "OPD Package");
                const combinedNotes = [
                  notes.trim(),
                  `Package: ${pkgName}`,
                ]
                  .filter(Boolean)
                  .join(" · ");

                send.mutate({
                  patientId,
                  packageId: selectedPackageId,
                  serviceIds: [],
                  fee: parsedPackageFee,
                  treatmentNotes: combinedNotes || null,
                  issueBillImmediately: false,
                  keepInIpd: Boolean(isAdmitted),
                } as Parameters<typeof send.mutate>[0]);
                return;
              }

              const timesSummary = selectedEntries
                .map((entry) => `${entry.name} ×${entry.times} (${money(entry.lineTotal, currency)})`)
                .join(", ");
              const combinedNotes = [
                notes.trim(),
                timesSummary ? `Services: ${timesSummary}` : "",
              ]
                .filter(Boolean)
                .join(" · ");

              send.mutate({
                patientId,
                packageId: null,
                serviceIds: selectedServiceIds,
                fee: 0,
                treatmentNotes: combinedNotes || null,
                issueBillImmediately: false,
                keepInIpd: Boolean(isAdmitted),
              } as Parameters<typeof send.mutate>[0]);
            }}
          >
            {send.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Stethoscope className="size-3.5" />
            )}
            {selectPackageFirst ? "Save OPD package" : "Save daily services"}
          </Button>
        </div>
      }
    >
      {selectPackageFirst ? (
        <div className="space-y-3 text-xs">
          <Field
            label="OPD package"
            htmlFor="opd-package-select"
            hint="Select the OPD package to start OPD for this patient."
          >
            <select
              id="opd-package-select"
              value={selectedPackageId}
              onChange={(e) => handlePackageChange(e.target.value)}
              disabled={packagesQuery.isLoading}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs font-medium"
            >
              <option value="">
                {packagesQuery.isLoading ? "Loading OPD packages..." : "Select an OPD package…"}
              </option>
              {packages.map((pkg) => {
                const price = Number(pkg.price ?? pkg.fee ?? pkg.rate ?? 0);
                const sessions = pkg.sessionsIncluded ?? pkg.sessions ?? pkg.days;
                return (
                  <option key={String(pkg.id)} value={String(pkg.id)}>
                    {pkg.name}
                    {sessions ? ` (${sessions} sessions)` : ""} · {money(price, currency)}
                  </option>
                );
              })}
            </select>
          </Field>

          <Field
            label="Package fee"
            htmlFor="opd-package-fee"
            hint={`Amount in ${currency} (auto-filled from package, editable).`}
          >
            <Input
              id="opd-package-fee"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={packageFee}
              onChange={(e) => setPackageFee(e.target.value)}
              className="h-8 text-xs tabular-nums"
            />
          </Field>

          <Field
            label="Clinical / package note"
            htmlFor="opd-package-notes"
            hint="Optional initial note."
          >
            <Textarea
              id="opd-package-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Initial OPD package started"
              className="text-[11px]"
            />
          </Field>

          <div className="rounded-lg border bg-secondary/50 px-2.5 py-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-foreground">
                {selectedPackage ? String(selectedPackage.name) : "No package selected"}
              </span>
              <span className="font-display text-sm font-bold tabular-nums">
                {money(parsedPackageFee, currency)}
              </span>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive">
              {error}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-2 text-xs">
          <Field
            label="Daily services used & times (bed charge excluded)"
            htmlFor="opd-extra-services"
            hint={
              isAdmitted
                ? "Patient remains admitted in IPD until Discharge is clicked."
                : "Search services, toggle Selected only, and set Times per service."
            }
          >
            <div className="mb-1.5 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Input
                  type="text"
                  value={serviceSearch}
                  onChange={(e) => setServiceSearch(e.target.value)}
                  placeholder="Search service..."
                  aria-label="Search daily services"
                  className="h-7 pr-6 text-[11px]"
                />
                {serviceSearch && (
                  <button
                    type="button"
                    onClick={() => setServiceSearch("")}
                    aria-label="Clear service search"
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 text-[11px] text-muted-foreground hover:text-foreground"
                  >
                    ×
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setSelectedOnly((prev) => !prev)}
                className={cn(
                  "h-7 shrink-0 rounded-md border px-2 text-[11px] font-medium transition",
                  selectedOnly
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:bg-secondary/70",
                )}
              >
                Selected only ({selectedEntries.length})
              </button>
            </div>

            <div
              id="opd-extra-services"
              className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-border bg-secondary/30 p-1.5"
            >
              {visibleServices.length === 0 ? (
                <p className="py-2 text-center text-[11px] text-muted-foreground">
                  {services.length === 0
                    ? "No services created yet. Add services like Ortho or Sports in OPD settings."
                    : selectedOnly
                      ? "No selected services match your filter."
                      : `No services found for "${serviceSearch.trim()}".`}
                </p>
              ) : (
                visibleServices.map((svc) => {
                  const entry = serviceState[svc.id];
                  const checked = Boolean(entry?.checked);
                  const times = Math.max(1, Math.floor(Number(entry?.times) || 1));
                  const rate = Number(svc.rate) || 0;
                  const lineTotal = round2(rate * times);

                  return (
                    <div
                      key={svc.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md px-2 py-1 text-[11px] transition",
                        checked ? "bg-background ring-1 ring-primary/25" : "hover:bg-background/80",
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleService(svc.id)}
                          className="size-3.5 shrink-0 rounded border-input"
                        />
                        <span className="truncate font-medium" title={svc.name}>
                          {svc.name}
                        </span>
                      </label>

                      <div className="flex shrink-0 items-center gap-2">
                        <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                          <span>Times</span>
                          <Input
                            type="number"
                            min={1}
                            step={1}
                            inputMode="numeric"
                            aria-label={`Times for ${svc.name}`}
                            value={times}
                            onChange={(e) => updateServiceTimes(svc.id, e.target.value)}
                            className="h-6 w-12 px-1 text-center text-[11px] font-semibold tabular-nums"
                          />
                        </label>

                        <div className="w-20 text-right leading-tight tabular-nums">
                          <div className="text-[11px] font-semibold text-foreground">
                            +{money(lineTotal, currency)}
                          </div>
                          <div className="text-[9.5px] text-muted-foreground">
                            {money(rate, currency)} × {times}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </Field>

          <Field
            label="Treatment given today"
            htmlFor="opd-notes"
            hint="Modality, exercises, manual therapy…"
          >
            <Textarea
              id="opd-notes"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Ultrasound to right shoulder, shoulder mobility exercises ×3"
              className="text-[11px]"
            />
          </Field>

          <div className="rounded-lg border bg-secondary/50 px-2.5 py-1.5 text-[11px]">
            <div className="flex items-baseline justify-between">
              <span className="font-semibold text-foreground">
                Selected ({selectedEntries.length}) · {totalTimesCount} times
              </span>
              <span className="font-display text-sm font-bold tabular-nums">
                {money(selectedServicesTotal, currency)}
              </span>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

// ── Completed OPD & Bill (IPD invoice layout without bed charge) ─────────────

export function CompleteOpdDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  currentOpdFee = 0,
  isOwner = false,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  patientId: string;
  patientName: string;
  currency: string;
  currentOpdFee?: number;
  isOwner?: boolean;
  onDone?: (billId: string) => void;
}) {
  const utils = trpc.useUtils();
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery({ patientId }, { enabled: open });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, { enabled: open });
  const patientQuery = trpc.patients.get.useQuery({ id: patientId }, { enabled: open });

  const [completedAt, setCompletedAt] = useState(todayISO());
  const [addServiceId, setAddServiceId] = useState("");
  const [otherCharges, setOtherCharges] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const unbilledItems = unbilledQuery.data ?? [];
  const services = useMemo(
    () =>
      (servicesQuery.data ?? []).filter(
        (svc) => !/\b(bed|room\s*charge|ward\s*charge|ipd\s*room)\b/i.test(svc.name),
      ),
    [servicesQuery.data],
  );

  const startedAt = useMemo(() => {
    const visits = (patientQuery.data?.opdVisits ?? []) as Array<Record<string, any>>;
    const visitDates = visits
      .map((v) => String(v.visitedAt ?? v.createdAt ?? v.date ?? "").slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (visitDates.length > 0) return visitDates[0];
    const reg = String(patientQuery.data?.patient?.registeredAt ?? "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(reg) ? reg : null;
  }, [patientQuery.data]);

  const opdDays = startedAt ? billingDays(startedAt, completedAt) : 0;

  const activePackage = useMemo(
    () =>
      getPatientPackageStatus(
        patientQuery.data?.opdPackages ?? [],
        patientQuery.data?.opdVisits ?? [],
        patientQuery.data?.patient?.registeredAt,
      ),
    [patientQuery.data],
  );

  const hasMultiDayPackage = useMemo(() => {
    const pkgList = (patientQuery.data?.opdPackages ?? []) as Array<Record<string, any>>;
    const visitList = (patientQuery.data?.opdVisits ?? []) as Array<Record<string, any>>;
    const hasPkgDays = pkgList.some((pkg) => {
      const daysCount = Number(
        pkg.days ?? pkg.totalDays ?? pkg.sessionsIncluded ?? pkg.sessions ?? 0,
      );
      return daysCount >= 7 || isMultiDayPackageLabel(String(pkg.name ?? pkg.packageName ?? ""));
    });
    const hasVisitPkgText = visitList.some((v) =>
      isMultiDayPackageLabel(
        `${String(v.packageName ?? "")} ${String(v.treatmentNotes ?? "")} ${String(v.notes ?? "")}`,
      ),
    );
    const hasUnbilledPkg = unbilledItems.some(
      (item) =>
        item.itemType === "package" || isMultiDayPackageLabel(String(item.itemName ?? "")),
    );
    return (
      hasPkgDays ||
      hasVisitPkgText ||
      hasUnbilledPkg ||
      Number(activePackage.totalDays ?? 0) >= 7
    );
  }, [patientQuery.data, unbilledItems, activePackage.totalDays]);

  const isPackageCompleted = useMemo(() => {
    if (!hasMultiDayPackage) return true;
    const totalDays = Number(activePackage.totalDays ?? 0);
    const completedDays = Number(activePackage.completedDays ?? 0);
    const remainingDays = Number(activePackage.remainingDays ?? 0);
    if (totalDays > 0) {
      return remainingDays <= 0 && completedDays >= totalDays;
    }
    return !activePackage.hasIncompletePackage;
  }, [hasMultiDayPackage, activePackage]);

  const isEarlyStopIncompletePackage = hasMultiDayPackage && !isPackageCompleted;
  const staffBlockedForEarlyStop = isEarlyStopIncompletePackage && !isOwner;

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

  const unbilledItemsTotal = useMemo(
    () => round2(unbilledItems.reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0)),
    [unbilledItems],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCompletedAt(todayISO());
    setOtherCharges("0");
    setDiscount("0");
    setNotes("");
    setAddServiceId("");
  }, [open, patientId]);

  const addItem = trpc.opd.addItem.useMutation({
    onSuccess: async () => {
      setAddServiceId("");
      await utils.opd.listUnbilledItems.invalidate({ patientId });
    },
    onError: (e) => setError(e.message),
  });

  const opdRouter = trpc.opd as unknown as {
    deleteItem?: {
      useMutation: typeof trpc.opd.addItem.useMutation;
    };
    removeItem?: {
      useMutation: typeof trpc.opd.addItem.useMutation;
    };
  };

  const deleteItemMutation = (opdRouter.deleteItem ?? opdRouter.removeItem)?.useMutation({
    onSuccess: async () => {
      setError(null);
      await Promise.all([
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.patients.get.invalidate({ id: patientId }),
      ]);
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

  const effectiveOpdFee =
    unbilledItems.length > 0 ? unbilledItemsTotal : round2(currentOpdFee);
  const otherChargesNum = Math.max(0, Number(otherCharges) || 0);
  const discountNum = Math.max(0, Number(discount) || 0);

  // Room / bed charge is intentionally excluded (0) for OPD invoices.
  const totals = calcBill({
    days: 0,
    ratePerDay: 0,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: effectiveOpdFee,
    otherCharges: otherChargesNum,
    discount: discountNum,
  });

  const advanceDeducted = round2(Math.min(totals.total, availableAdvanceTotal));
  const netPayable = dueOf(totals.total, advanceDeducted);

  const pkgTotalDays = Math.max(1, Number(activePackage.totalDays) || 7);
  const pkgDoneDays = Math.max(0, Math.min(pkgTotalDays, Number(activePackage.completedDays) || 0));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Completed OPD — Issue bill"
      description={`${patientName} · OPD invoice & services breakdown (bed charge excluded)`}
      footer={
        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose} disabled={createBill.isPending}>
            Cancel
          </Button>
          <Button
            className="flex-[1.5]"
            disabled={createBill.isPending || staffBlockedForEarlyStop}
            onClick={() => {
              if (staffBlockedForEarlyStop) {
                setError(
                  "Package days are not completed. Only the owner can issue a bill when a patient stops early.",
                );
                return;
              }
              setError(null);
              createBill.mutate({
                patientId,
                opdFee: effectiveOpdFee,
                otherCharges: otherChargesNum,
                discount: discountNum,
                notes: notes.trim() || null,
              });
            }}
          >
            {createBill.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ReceiptText className="size-4" />
            )}
            Issue OPD bill
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {isEarlyStopIncompletePackage && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 text-xs text-amber-950">
            <p className="font-semibold">
              {activePackage.activePackageName ?? "OPD Package"} incomplete ({pkgDoneDays}/
              {pkgTotalDays} days completed)
            </p>
            <p className="mt-0.5 text-[11px] text-amber-800">
              {staffBlockedForEarlyStop
                ? "Patient stopped before completing all package days. Only the owner can issue a bill."
                : "Package ended early before all days were completed."}
            </p>
          </div>
        )}

        {startedAt ? (
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border bg-secondary/50 p-3">
              <p className="text-caption">OPD started</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
                <CalendarDays className="size-3.5 text-muted-foreground" />
                {formatDate(startedAt)}
              </p>
            </div>
            <div className="rounded-xl border bg-primary/5 p-3">
              <p className="text-caption">OPD duration</p>
              <p className="font-display mt-0.5 text-lg leading-none font-bold text-primary">
                {opdDays} day{opdDays === 1 ? "" : "s"}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border bg-muted/40 p-3 text-xs text-muted-foreground">
            OPD invoice · bed charge is not applicable for OPD.
          </p>
        )}

        <Field
          label="Billing / completion date (BS)"
          htmlFor="opd-complete-date"
          hint="Nepali calendar date · changing this automatically updates OPD duration."
        >
          <NepaliDateInput
            value={completedAt}
            min={startedAt ?? undefined}
            max={todayISO()}
            onChange={(nextAd) => setCompletedAt(nextAd)}
          />
        </Field>

        <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">OPD services & items used</p>
            <span className="text-xs font-bold tabular-nums">
              {money(effectiveOpdFee, currency)}
            </span>
          </div>
          {services.length > 0 && (
            <div className="flex gap-2">
              <select
                value={addServiceId}
                onChange={(e) => setAddServiceId(e.target.value)}
                disabled={staffBlockedForEarlyStop}
                className="h-9 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="">Select service to include…</option>
                {services.map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name} ({money(Number(svc.rate), currency)})
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                disabled={!addServiceId || addItem.isPending || staffBlockedForEarlyStop}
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
          )}

          {unbilledItems.length > 0 && (
            <ul className="space-y-1 border-t border-border/60 pt-2 text-xs">
              {unbilledItems.map((item) => (
                <li key={item.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {item.itemName} ×{item.quantity}
                  </span>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-medium tabular-nums">
                      {money(Number(item.lineTotal), currency)}
                    </span>
                    {isOwner && deleteItemMutation && (
                      <button
                        type="button"
                        onClick={() =>
                          deleteItemMutation.mutate({
                            id: item.id,
                            itemId: item.id,
                            patientId,
                            itemName: item.itemName,
                          } as Parameters<typeof deleteItemMutation.mutate>[0])
                        }
                        disabled={deleteItemMutation.isPending}
                        aria-label={`Delete ${item.itemName}`}
                        title={`Delete ${item.itemName}`}
                        className="rounded p-1 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-50"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Field
            label="Other services charges"
            htmlFor="opd-bill-other"
            hint={`Total additional charges (${currency})`}
          >
            <Input
              id="opd-bill-other"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={otherCharges}
              onChange={(e) => setOtherCharges(e.target.value)}
              disabled={staffBlockedForEarlyStop}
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
              disabled={staffBlockedForEarlyStop}
            />
          </Field>
        </div>

        <Field label="Bill note" htmlFor="opd-bill-notes" hint="Shown on the printed OPD invoice.">
          <Textarea
            id="opd-bill-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional summary of OPD treatment & services"
            disabled={staffBlockedForEarlyStop}
          />
        </Field>

        <div className="rounded-xl border bg-card p-3.5">
          <p className="text-caption mb-2.5 flex items-center gap-1.5">
            <BadgeIndianRupee className="size-3.5" /> OPD Bill invoice preview
          </p>
          <dl className="space-y-1.5 text-xs">
            {unbilledItems.length > 0 ? (
              unbilledItems.map((item) => (
                <div key={item.id} className="flex justify-between">
                  <dt className="text-muted-foreground">
                    {item.itemName} ×{item.quantity}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {money(Number(item.lineTotal), currency)}
                  </dd>
                </div>
              ))
            ) : (
              effectiveOpdFee > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Logged OPD services / fee</dt>
                  <dd className="font-medium tabular-nums">
                    {money(effectiveOpdFee, currency)}
                  </dd>
                </div>
              )
            )}
            {otherChargesNum > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Other services charges</dt>
                <dd className="font-medium tabular-nums">
                  {money(otherChargesNum, currency)}
                </dd>
              </div>
            )}
            {discountNum > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Discount</dt>
                <dd className="font-medium tabular-nums">−{money(discountNum, currency)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border/60 pt-1.5">
              <dt className="text-muted-foreground">Gross bill total</dt>
              <dd className="font-semibold tabular-nums">{money(totals.total, currency)}</dd>
            </div>
            {advanceDeducted > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Advance</dt>
                <dd className="font-semibold tabular-nums">
                  −{money(advanceDeducted, currency)}
                </dd>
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

// ── IPD admission (room + with/without food only; charges entered at discharge)

export function AdmitDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency: _currency,
  defaultRateWithFood: _defaultRateWithFood,
  defaultRateWithoutFood: _defaultRateWithoutFood,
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

  const [food, setFood] = useState<"with" | "without">("without");
  const [visitorFood, setVisitorFood] = useState(false);
  const [admittedAt, setAdmittedAt] = useState(todayISO());
  const [bed, setBed] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    persistRoomOptions(roomOptions);
  }, [roomOptions]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setAdmittedAt(todayISO());
    setFood("without");
    setVisitorFood(false);
    setBed("");
    setNotes("");
    setManageRoomsOpen(false);
  }, [open, patientId]);

  const selectedRoom = useMemo(
    () => roomOptions.find((r) => r.id === selectedRoomId) ?? roomOptions[0] ?? null,
    [roomOptions, selectedRoomId],
  );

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
    };
    const next = [...roomOptions, created];
    setRoomOptions(next);
    setSelectedRoomId(created.id);
    setNewRoomLabel("");
  }

  function handleRemoveRoomOption(id: string) {
    if (roomOptions.length <= 1) return;
    const next = roomOptions.filter((r) => r.id !== id);
    setRoomOptions(next);
    if (selectedRoomId === id && next[0]) {
      setSelectedRoomId(next[0].id);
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
      setVisitorFood(false);
      setBed("");
      setNotes("");
      setError(null);
      onDone?.();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const days = billingDays(admittedAt, todayISO());

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Admit to IPD"
      description={`${patientName} · select room & food option (charges set at discharge)`}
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
                  ? [baseNotes, "Food: Patient + Visitor", VISITOR_FOOD_TAG]
                      .filter(Boolean)
                      .join(" · ")
                  : baseNotes || null;

              admit.mutate({
                patientId,
                admittedAt,
                roomType,
                ratePerDay: 0,
                foodIncluded: food === "with",
                foodRatePerDay: 0,
                visitorFood: food === "with" && visitorFood,
                bedWard: finalBedWard,
                admittingNotes: finalNotes,
              } as Parameters<typeof admit.mutate>[0]);
            }}
          >
            {admit.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Check className="size-4" />
            )}
            Save admission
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
                  onClick={() => setSelectedRoomId(option.id)}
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
                  <span className="mt-1 text-[11px] font-medium text-muted-foreground">
                    Room rate set at discharge
                  </span>
                </button>
              );
            })}
          </div>

          {canManageRoomOptions && manageRoomsOpen && (
            <div className="space-y-3 rounded-xl border border-dashed border-border bg-secondary/30 p-3">
              <p className="text-xs font-semibold text-foreground">Add new room option</p>
              <div className="flex gap-2">
                <Input
                  value={newRoomLabel}
                  onChange={(e) => setNewRoomLabel(e.target.value)}
                  placeholder="e.g. AC with attach bathroom"
                  className="h-9 flex-1 rounded-lg bg-background text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={handleAddRoomOption}
                  className="h-9 rounded-lg px-3 text-xs"
                >
                  <Plus className="size-3.5" /> Add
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
                    <span className="font-medium">{opt.label}</span>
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

        <Field
          label="Food facility"
          hint="Choose whether food is included or not. Rates are entered at discharge."
        >
          <Segmented
            value={food}
            onChange={(v) => {
              setFood(v);
              if (v === "without") {
                setVisitorFood(false);
              }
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
              <UtensilsCrossed className="size-3.5" /> Food option selected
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
                  Food rate for patient and visitor will be entered when issuing the bill.
                </span>
              </span>
            </label>
          </div>
        )}

        <Field
          label="Admission date (BS)"
          htmlFor="adm-date"
          hint={`Nepali calendar date · Day count starts at day ${days} today.`}
        >
          <NepaliDateInput
            value={admittedAt}
            max={todayISO()}
            onChange={(nextAd) => setAdmittedAt(nextAd)}
          />
        </Field>

        <Field label="Bed / ward" htmlFor="adm-bed" hint="Optional — helps locate the patient.">
          <Input
            id="adm-bed"
            value={bed}
            onChange={(e) => setBed(e.target.value)}
            placeholder="e.g. Bed 3 · Physio ward"
          />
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

        <div className="rounded-xl border bg-secondary/50 p-3 text-xs text-muted-foreground">
          Selected: <strong className="text-foreground">{selectedRoom?.label ?? "Room"}</strong> ·{" "}
          <strong className="text-foreground">
            {food === "with"
              ? visitorFood
                ? "With food (Patient + Visitor)"
                : "With food"
              : "Without food"}
          </strong>
          . Bed rate and daily service charges are entered at discharge.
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

// ── Discharge & Issue Bill (auto days, room rate & service charges input here)

export function DischargeDialog({
  open,
  onClose,
  patientId,
  patientName,
  currency,
  admittedAt,
  ratePerDay,
  foodIncluded,
  foodRatePerDay: _foodRatePerDay,
  visitorFood: _visitorFoodProp,
  admittingNotes: _admittingNotes,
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
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery({ patientId }, { enabled: open });
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, { enabled: open });

  const [dischargedAt, setDischargedAt] = useState(todayISO());
  const [roomRateInput, setRoomRateInput] = useState(
    ratePerDay && ratePerDay > 0 ? String(ratePerDay) : "",
  );
  const [addServiceId, setAddServiceId] = useState("");
  const [other, setOther] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setDischargedAt(todayISO());
      setRoomRateInput(ratePerDay && ratePerDay > 0 ? String(ratePerDay) : "");
      setOther("0");
      setDiscount("0");
      setNotes("");
      setAddServiceId("");
    }
  }, [open, patientId, ratePerDay]);

  const unbilledItems = unbilledQuery.data ?? [];
  const services = useMemo(
    () =>
      (servicesQuery.data ?? []).filter(
        (svc) => !/\b(bed|room\s*charge|ward\s*charge|ipd\s*room)\b/i.test(svc.name),
      ),
    [servicesQuery.data],
  );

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

  const days = admittedAt ? billingDays(admittedAt, dischargedAt) : 0;
  const effectiveRoomRate = Math.max(0, Number(roomRateInput) || 0);
  const extraServicesCharges = Math.max(0, Number(other) || 0);
  const discountNum = Math.max(0, Number(discount) || 0);

  const totals = calcBill({
    days,
    ratePerDay: effectiveRoomRate,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: opdTotal ?? 0,
    otherCharges: extraServicesCharges,
    discount: discountNum,
  });

  const advanceDeducted = round2(Math.min(totals.total, availableAdvanceTotal));
  const netPayable = dueOf(totals.total, advanceDeducted);

  const addItem = trpc.opd.addItem.useMutation({
    onSuccess: async () => {
      setAddServiceId("");
      await Promise.all([
        utils.opd.listUnbilledItems.invalidate({ patientId }),
        utils.patients.get.invalidate({ id: patientId }),
      ]);
    },
    onError: (e) => setError(e.message),
  });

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
      description={`${patientName} · enter bed rate and service charges for ${days} day${days === 1 ? "" : "s"}`}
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
              discharge.mutate({
                patientId,
                dischargedAt,
                ratePerDay: effectiveRoomRate,
                otherCharges: extraServicesCharges,
                discount: discountNum,
                visitorFood: false,
                foodRatePerDay: 0,
                notes: notes.trim() || null,
              } as Parameters<typeof discharge.mutate>[0]);
            }}
          >
            {discharge.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <ReceiptText className="size-4" />
            )}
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
              <p className="text-caption">Bed days (automatic)</p>
              <p className="font-display mt-0.5 text-lg leading-none font-bold text-primary">
                {days} day{days === 1 ? "" : "s"}
              </p>
            </div>
          </div>
        ) : (
          <p className="rounded-xl border bg-muted/40 p-3 text-xs text-muted-foreground">
            No active admission — this will bill the logged services only.
          </p>
        )}

        <Field
          label="Discharge date (BS)"
          htmlFor="dc-date"
          hint="Nepali calendar date · changing this automatically recalculates bed days."
        >
          <NepaliDateInput
            value={dischargedAt}
            min={admittedAt ?? undefined}
            max={todayISO()}
            onChange={(nextAd) => setDischargedAt(nextAd)}
          />
        </Field>

        {admittedAt && (
          <Field
            label="Room / bed rate per day"
            htmlFor="dc-room-rate"
            hint={`Multiplied by ${days} day${days === 1 ? "" : "s"} in ${currency}.`}
          >
            <Input
              id="dc-room-rate"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={roomRateInput}
              onChange={(e) => setRoomRateInput(e.target.value)}
              placeholder="Enter room rate / day"
            />
          </Field>
        )}

        <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
          <p className="text-xs font-semibold">Services used by patient</p>
          {services.length > 0 && (
            <div className="flex gap-2">
              <select
                value={addServiceId}
                onChange={(e) => setAddServiceId(e.target.value)}
                className="h-9 flex-1 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="">Select service to include…</option>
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
          )}

          {unbilledItems.length > 0 && (
            <ul className="space-y-1 border-t border-border/60 pt-2 text-xs">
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
          <Field
            label="Other services charges"
            htmlFor="dc-other"
            hint={`Total charges for services used (${currency})`}
          >
            <Input
              id="dc-other"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={other}
              onChange={(e) => setOther(e.target.value)}
            />
          </Field>
          <Field label="Discount" htmlFor="dc-disc" hint={currency}>
            <Input
              id="dc-disc"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              value={discount}
              onChange={(e) => setDiscount(e.target.value)}
            />
          </Field>
        </div>

        <Field label="Bill note" htmlFor="dc-notes" hint="Shown on the printed bill.">
          <Textarea
            id="dc-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional"
          />
        </Field>

        <div className="rounded-xl border bg-card p-3.5">
          <p className="text-caption mb-2.5 flex items-center gap-1.5">
            <BadgeIndianRupee className="size-3.5" /> Bill preview
          </p>
          <dl className="space-y-1.5 text-xs">
            {admittedAt && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">
                  Room / bed ({days} × {money(effectiveRoomRate, currency)})
                </dt>
                <dd className="font-medium tabular-nums">{money(totals.roomTotal, currency)}</dd>
              </div>
            )}
            {(opdTotal ?? 0) > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Logged services / visits</dt>
                <dd className="font-medium tabular-nums">{money(opdTotal ?? 0, currency)}</dd>
              </div>
            )}
            {extraServicesCharges > 0 && (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Other services charges</dt>
                <dd className="font-medium tabular-nums">{money(extraServicesCharges, currency)}</dd>
              </div>
            )}
            {discountNum > 0 && (
              <div className="flex justify-between text-emerald-700">
                <dt>Discount</dt>
                <dd className="font-medium tabular-nums">−{money(discountNum, currency)}</dd>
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