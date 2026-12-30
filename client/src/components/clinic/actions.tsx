import { useEffect, useMemo, useState } from "react";
import {
  BadgeIndianRupee,
  BedDouble,
  CalendarDays,
  Check,
  Loader2,
  Plus,
  ReceiptText,
  Settings2,
  Stethoscope,
  Trash2,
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
  formatPackageSessionName as formatPackageNameWithSessions,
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
  allowEmpty = false,
  ariaLabel = "Nepali date",
}: {
  value: string;
  onChange: (adIso: string) => void;
  min?: string;
  max?: string;
  className?: string;
  allowEmpty?: boolean;
  ariaLabel?: string;
}) {
  const fallbackBs = adToBs(todayISO()) ?? { year: 2083, month: 8, day: 20 };
  const currentBs = (value ? adToBs(value) : null) ?? fallbackBs;
  const monthDays = BS_MONTH_DAYS[currentBs.year]?.[currentBs.month - 1] ?? 30;
  const isEmpty = allowEmpty && !value;
  const [draftBs, setDraftBs] = useState({ year: "", month: "", day: "" });

  useEffect(() => {
    if (isEmpty) {
      setDraftBs({ year: "", month: "", day: "" });
    }
  }, [isEmpty]);

  function commit(year: number, month: number, day: number) {
    if (
      !Number.isInteger(year) ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      !Number.isInteger(day) ||
      day < 1
    ) {
      return;
    }
    const maxForMonth = BS_MONTH_DAYS[year]?.[month - 1] ?? 30;
    const safeDay = Math.min(Math.max(1, day), maxForMonth);
    let ad = bsToAd(year, month, safeDay);
    if (!ad) return;
    if (min && ad < min) ad = min;
    if (max && ad > max) ad = max;
    onChange(ad);
  }

  function updateEmptyDate(part: "year" | "month" | "day", nextValue: string) {
    const next = { ...draftBs, [part]: nextValue };
    setDraftBs(next);
    if (next.year && next.month && next.day) {
      commit(Number(next.year), Number(next.month), Number(next.day));
    }
  }

  const emptyDateMonthDays =
    draftBs.year && draftBs.month
      ? BS_MONTH_DAYS[Number(draftBs.year)]?.[Number(draftBs.month) - 1] ?? 30
      : 32;
  const displayedMonthDays = isEmpty ? emptyDateMonthDays : monthDays;

  return (
    <div className={cn("grid grid-cols-12 gap-1.5", className)}>
      <select
        aria-label={`${ariaLabel} year (BS)`}
        value={isEmpty ? draftBs.year : currentBs.year}
        onChange={(e) =>
          isEmpty
            ? updateEmptyDate("year", e.target.value)
            : commit(Number(e.target.value), currentBs.month, currentBs.day)
        }
        className="col-span-4 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {isEmpty && <option value="">Year</option>}
        {BS_YEARS.map((y) => (
          <option key={y} value={y}>
            {y} BS
          </option>
        ))}
      </select>

      <select
        aria-label={`${ariaLabel} month (BS)`}
        value={isEmpty ? draftBs.month : currentBs.month}
        onChange={(e) =>
          isEmpty
            ? updateEmptyDate("month", e.target.value)
            : commit(currentBs.year, Number(e.target.value), currentBs.day)
        }
        className="col-span-5 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {isEmpty && <option value="">Month</option>}
        {BS_MONTHS_EN.map((mName, idx) => (
          <option key={mName} value={idx + 1}>
            {mName}
          </option>
        ))}
      </select>

      <select
        aria-label={`${ariaLabel} day (BS)`}
        value={isEmpty ? draftBs.day : Math.min(currentBs.day, monthDays)}
        onChange={(e) =>
          isEmpty
            ? updateEmptyDate("day", e.target.value)
            : commit(currentBs.year, currentBs.month, Number(e.target.value))
        }
        className="col-span-3 h-9 rounded-md border bg-background px-2 text-xs font-medium"
      >
        {isEmpty && <option value="">Day</option>}
        {Array.from({ length: displayedMonthDays }, (_, i) => i + 1).map((d) => (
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
    if (typeof window === "undefined") return DEFAULT_ROOM_OPTIONS;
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
    if (typeof window === "undefined") return;
    window.localStorage.setItem(ROOM_OPTIONS_STORAGE_KEY, JSON.stringify(options));
  } catch {
    // ignore storage errors
  }
}

function extractPackageSessions(
  pkg?: Record<string, unknown> | null,
  fallbackSessions?: number | null,
): number | null {
  if (pkg) {
    const rawSessions = Number(
      pkg.totalSessions ??
        pkg.sessionsIncluded ??
        pkg.sessions ??
        pkg.totalDays ??
        pkg.days ??
        pkg.durationDays ??
        pkg.packageDays ??
        0,
    );
    if (Number.isFinite(rawSessions) && rawSessions > 0) {
      return Math.floor(rawSessions);
    }

    const nameText = String(pkg.name ?? pkg.packageName ?? pkg.label ?? "");
    const match = nameText.match(/\b(\d+)\s*[\s-]*(?:sessions?|days?)\b/i);
    if (match && Number(match[1]) > 0) {
      return Math.floor(Number(match[1]));
    }
    if (/\bsingle\s*session\b/i.test(nameText)) {
      return 1;
    }
  }

  if (
    typeof fallbackSessions === "number" &&
    Number.isFinite(fallbackSessions) &&
    fallbackSessions > 0
  ) {
    return Math.floor(fallbackSessions);
  }

  return null;
}

function isPackageLabel(text?: string | null): boolean {
  if (!text) return false;
  return /\b(\d+[\s-]*(?:days?|sessions?)|package|single\s*session)\b/i.test(text);
}

// ── Per-Patient Fixed Service Rates (until completion) ───────────────────────

const PATIENT_SERVICE_RATES_KEY = "clinic_patient_service_rates_v1";

type PatientServiceRateMap = Record<string, Record<string, number>>; // [patientId][serviceId] -> rate

function loadPatientFixedRates(patientId: string): Record<string, number> {
  try {
    if (typeof window === "undefined") return {};
    const raw = window.localStorage.getItem(PATIENT_SERVICE_RATES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PatientServiceRateMap;
    return parsed?.[patientId] && typeof parsed[patientId] === "object" ? parsed[patientId] : {};
  } catch {
    return {};
  }
}

function savePatientFixedRate(patientId: string, serviceId: string, rate: number) {
  try {
    if (typeof window === "undefined") return;
    const raw = window.localStorage.getItem(PATIENT_SERVICE_RATES_KEY);
    const parsed: PatientServiceRateMap = raw ? (JSON.parse(raw) as PatientServiceRateMap) : {};
    const currentForPatient = parsed[patientId] ?? {};
    parsed[patientId] = {
      ...currentForPatient,
      [serviceId]: round2(Math.max(0, rate)),
    };
    window.localStorage.setItem(PATIENT_SERVICE_RATES_KEY, JSON.stringify(parsed));
  } catch {
    // ignore storage errors
  }
}

export function clearPatientFixedRates(patientId: string) {
  try {
    if (typeof window === "undefined") return;
    const raw = window.localStorage.getItem(PATIENT_SERVICE_RATES_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as PatientServiceRateMap;
    if (parsed[patientId]) {
      delete parsed[patientId];
      window.localStorage.setItem(PATIENT_SERVICE_RATES_KEY, JSON.stringify(parsed));
    }
  } catch {
    // ignore storage errors
  }
}

// ── Shared OPD Package Completion Check ──────────────────────────────────────

function evaluatePatientOpdPackageState(
  patientData: Record<string, unknown> | undefined,
  unbilledItems: Array<Record<string, unknown>> = [],
) {
  const pkgList = (patientData?.opdPackages ?? []) as Array<Record<string, unknown>>;
  const visitList = (patientData?.opdVisits ?? []) as Array<Record<string, unknown>>;
  const patientRecord = (patientData?.patient ?? {}) as Record<string, unknown>;

  const activePackage = getPatientPackageStatus(
    pkgList as Parameters<typeof getPatientPackageStatus>[0],
    visitList as Parameters<typeof getPatientPackageStatus>[1],
    patientRecord.registeredAt as string | undefined,
  );

  const hasPkgRecord = pkgList.length > 0 || Boolean(activePackage.activePackageName);
  const hasVisitPkgText = visitList.some((v) =>
    isPackageLabel(
      `${String(v.packageName ?? "")} ${String(v.treatmentNotes ?? "")} ${String(v.notes ?? "")}`,
    ),
  );
  const hasUnbilledPkg = unbilledItems.some(
    (item) => item.itemType === "package" || isPackageLabel(String(item.itemName ?? "")),
  );

  const hasOpdPackage = hasPkgRecord || hasVisitPkgText || hasUnbilledPkg;

  const activePkg =
    pkgList.find(
      (pkg) =>
        String(pkg.packageId ?? pkg.id ?? "") === String(activePackage.activePackageId ?? ""),
    ) ?? pkgList[pkgList.length - 1] ?? null;
  const resolvedPkgSessions = extractPackageSessions(
    activePkg,
    Number(activePackage.totalSessions ?? 0) > 0 ? Number(activePackage.totalSessions) : null,
  );

  const totalSessions = Number(activePackage.totalSessions ?? resolvedPkgSessions ?? 0);

  const completedSessions = Math.max(
    Number(activePackage.completedSessions ?? 0),
    Number(activePkg?.sessionsCompleted ?? 0),
  );
  const isPackageCompleted = !activePackage.hasIncompletePackage;

  const rawCandidate =
    activePackage.activePackageName ||
    String(activePkg?.name ?? activePkg?.packageName ?? "") ||
    String(visitList.find((v) => Boolean(v.packageName))?.packageName ?? "") ||
    "Package name";

  const pkgTotalSessions = Math.max(1, totalSessions || resolvedPkgSessions || 1);
  const pkgDoneSessions = Math.max(
    0,
    Math.min(pkgTotalSessions, completedSessions || 0),
  );

  return {
    activePackage,
    hasOpdPackage,
    hasSessionPackage: hasPkgRecord || hasVisitPkgText || hasUnbilledPkg,
    isPackageCompleted,
    hasIncompletePackage: hasPkgRecord && !isPackageCompleted,
    packageLineLabel: formatPackageNameWithSessions(
      rawCandidate,
      totalSessions > 0 ? totalSessions : resolvedPkgSessions,
    ),
    pkgTotalSessions,
    pkgDoneSessions,
  };
}

// ── OPD Package Selection + Daily Services (OPD & IPD) ───────────────────────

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
  const isOpdPackageBlocked = Boolean(isAdmitted);
  const effectivePackageMode = Boolean(selectPackageFirst) && !isOpdPackageBlocked;

  const packagesQuery = trpc.opd.listPackages.useQuery(undefined, {
    enabled: open && effectivePackageMode,
  });
  const patientQuery = trpc.patients.get.useQuery(
    { id: patientId },
    { enabled: open && !effectivePackageMode },
  );
  const servicesQuery = trpc.opd.listServices.useQuery(undefined, {
    enabled: open && !effectivePackageMode,
  });

  const [selectedPackageId, setSelectedPackageId] = useState("");
  const [serviceState, setServiceState] = useState<ServiceTimesState>({});
  const [timesDrafts, setTimesDrafts] = useState<Record<string, string>>({});
  const [fixedRates, setFixedRates] = useState<Record<string, number>>({});
  const [rateDrafts, setRateDrafts] = useState<Record<string, string>>({});
  const [serviceSearch, setServiceSearch] = useState("");
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [notes, setNotes] = useState("");
  const [entryDate, setEntryDate] = useState(todayISO());
  const [error, setError] = useState<string | null>(null);

  const packages = useMemo(
    () => (packagesQuery.data ?? []) as Array<Record<string, unknown>>,
    [packagesQuery.data],
  );

  const selectedPackage = useMemo(
    () =>
      isOpdPackageBlocked
        ? null
        : packages.find((pkg) => String(pkg.id) === selectedPackageId) ?? null,
    [packages, selectedPackageId, isOpdPackageBlocked],
  );
  const packageSessionState = useMemo(
    () =>
      evaluatePatientOpdPackageState(
        patientQuery.data as unknown as Record<string, unknown> | undefined,
      ),
    [patientQuery.data],
  );
  const isCompletingPackageSession =
    !isOpdPackageBlocked && !effectivePackageMode && packageSessionState.hasIncompletePackage;
  const currentSessionNumber = packageSessionState.pkgDoneSessions + 1;
  const totalPackageSessions = packageSessionState.pkgTotalSessions;
  const packageStateUnavailable =
    !effectivePackageMode && !isOpdPackageBlocked && (patientQuery.isLoading || patientQuery.isError);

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
    setServiceState({});
    setTimesDrafts({});
    setFixedRates(loadPatientFixedRates(patientId));
    setRateDrafts({});
    setServiceSearch("");
    setSelectedOnly(false);
    setNotes("");
    setEntryDate(todayISO());
  }, [open, patientId]);

  useEffect(() => {
    if (isOpdPackageBlocked && selectedPackageId) {
      setSelectedPackageId("");
    }
  }, [isOpdPackageBlocked, selectedPackageId]);

  function handlePackageChange(pkgId: string) {
    if (isOpdPackageBlocked) {
      setSelectedPackageId("");
      setError("OPD package registration is disabled while the patient is admitted in IPD.");
      return;
    }
    setError(null);
    setSelectedPackageId(pkgId);
  }

  function getEffectiveServiceRate(serviceId: string, defaultRate: number): number {
    if (Object.prototype.hasOwnProperty.call(fixedRates, serviceId)) {
      return round2(Math.max(0, Number(fixedRates[serviceId]) || 0));
    }
    return round2(Math.max(0, Number(defaultRate) || 0));
  }

  function getEffectiveServiceTimes(serviceId: string): number {
    const draft = timesDrafts[serviceId];
    if (draft !== undefined) {
      const parsed = Math.floor(Number(draft));
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
    const raw = Number(serviceState[serviceId]?.times);
    return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
  }

  function toggleService(serviceId: string, defaultRate: number) {
    setError(null);
    const currentRate = getEffectiveServiceRate(serviceId, defaultRate);
    setFixedRates((prev) => {
      if (Object.prototype.hasOwnProperty.call(prev, serviceId)) return prev;
      const next = { ...prev, [serviceId]: currentRate };
      savePatientFixedRate(patientId, serviceId, currentRate);
      return next;
    });
    setServiceState((prev) => {
      const current = prev[serviceId];
      const nextChecked = !current?.checked;
      const resolvedTimes =
        current?.times && current.times >= 1 ? Math.floor(current.times) : 1;
      return {
        ...prev,
        [serviceId]: {
          checked: nextChecked,
          times: resolvedTimes,
        },
      };
    });
    setTimesDrafts((prev) => {
      const next = { ...prev };
      delete next[serviceId];
      return next;
    });
  }

  function updateServiceRate(serviceId: string, rawValue: string) {
    setError(null);
    setRateDrafts((prev) => ({ ...prev, [serviceId]: rawValue }));
    if (rawValue.trim() === "") return;
    const parsedRate = Math.max(0, Number(rawValue));
    if (!Number.isFinite(parsedRate)) return;
    const rounded = round2(parsedRate);
    setFixedRates((prev) => ({
      ...prev,
      [serviceId]: rounded,
    }));
    savePatientFixedRate(patientId, serviceId, rounded);
    setServiceState((prev) => {
      const current = prev[serviceId];
      return {
        ...prev,
        [serviceId]: {
          checked: true,
          times: current?.times && current.times >= 1 ? Math.floor(current.times) : 1,
        },
      };
    });
  }

  function handleRateBlur(serviceId: string, defaultRate: number) {
    const draft = rateDrafts[serviceId];
    if (draft !== undefined && draft.trim() === "") {
      const fallback = getEffectiveServiceRate(serviceId, defaultRate);
      setFixedRates((prev) => ({ ...prev, [serviceId]: fallback }));
      savePatientFixedRate(patientId, serviceId, fallback);
    }
    setRateDrafts((prev) => {
      const next = { ...prev };
      delete next[serviceId];
      return next;
    });
  }

  function updateServiceTimes(serviceId: string, rawValue: string) {
    setError(null);
    setTimesDrafts((prev) => ({ ...prev, [serviceId]: rawValue }));

    if (rawValue.trim() === "") {
      setServiceState((prev) => ({
        ...prev,
        [serviceId]: {
          checked: true,
          times: prev[serviceId]?.times && prev[serviceId].times >= 1 ? prev[serviceId].times : 1,
        },
      }));
      return;
    }

    const parsed = Math.floor(Number(rawValue));
    if (!Number.isFinite(parsed)) return;

    setServiceState((prev) => ({
      ...prev,
      [serviceId]: {
        checked: true,
        times: parsed >= 1 ? parsed : 1,
      },
    }));
  }

  function handleTimesBlur(serviceId: string) {
    const draft = timesDrafts[serviceId];
    const parsed = draft !== undefined ? Math.floor(Number(draft)) : NaN;
    const committedTimes = Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;

    setServiceState((prev) => ({
      ...prev,
      [serviceId]: {
        checked: prev[serviceId]?.checked ?? true,
        times: committedTimes,
      },
    }));
    setTimesDrafts((prev) => {
      const next = { ...prev };
      delete next[serviceId];
      return next;
    });
  }

  const selectedEntries = useMemo(
    () =>
      services
        .filter((svc) => serviceState[svc.id]?.checked)
        .map((svc) => {
          const rate = getEffectiveServiceRate(svc.id, Number(svc.rate) || 0);
          const times = getEffectiveServiceTimes(svc.id);
          const lineTotal = round2(rate * times);
          return {
            id: svc.id,
            name: svc.name,
            rate,
            times,
            lineTotal,
          };
        }),
    [services, serviceState, fixedRates, timesDrafts],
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
      setServiceState({});
      setTimesDrafts({});
      setRateDrafts({});
      setServiceSearch("");
      setSelectedOnly(false);
      setNotes("");
      setError(null);
      onDone?.();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const formattedSelectedPkgLabel =
    !isOpdPackageBlocked && selectedPackage
      ? formatPackageNameWithSessions(
          String(selectedPackage.name ?? selectedPackage.packageName ?? ""),
          extractPackageSessions(selectedPackage, null),
        )
      : "No package selected";

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        effectivePackageMode
          ? "Select OPD package"
          : isCompletingPackageSession
            ? "Complete OPD session"
            : "Daily services & treatment"
      }
      description={
        effectivePackageMode
          ? `${patientName} · record package name only (not charged as a service)`
          : isCompletingPackageSession
            ? `${patientName} · complete session ${currentSessionNumber} of ${totalPackageSessions}`
            : isAdmitted
              ? `${patientName} · admitted in IPD (OPD package disabled; stays in IPD until Discharge)`
              : `${patientName} · select daily services used today`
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
            disabled={
              send.isPending ||
              packageStateUnavailable ||
              (effectivePackageMode && !selectedPackageId)
            }
            onClick={() => {
              setError(null);
              if (isOpdPackageBlocked && selectPackageFirst) {
                setError(
                  "OPD package registration is disabled while the patient is admitted in IPD.",
                );
                return;
              }
              if (effectivePackageMode) {
                if (!selectedPackageId) {
                  setError("Please select an OPD package before saving.");
                  return;
                }
                const pkgLabel = formatPackageNameWithSessions(
                  String(selectedPackage?.name ?? selectedPackage?.packageName ?? ""),
                  extractPackageSessions(selectedPackage, null),
                );
                const combinedNotes = [notes.trim(), `Package: ${pkgLabel}`]
                  .filter(Boolean)
                  .join(" · ");

                send.mutate({
                  patientId,
                  packageId: selectedPackageId,
                  packageName: pkgLabel,
                  serviceIds: [],
                  fee: 0,
                  treatmentNotes: combinedNotes || null,
                  issueBillImmediately: false,
                  keepInIpd: false,
                  entryDate,
                } as Parameters<typeof send.mutate>[0]);
                return;
              }

              const timesSummary = selectedEntries
                .map(
                  (entry) =>
                    `${entry.name} ×${entry.times} @ ${money(entry.rate, currency)} (${money(entry.lineTotal, currency)})`,
                )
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
                packageName: null,
                completeSession: isCompletingPackageSession,
                serviceIds: selectedServiceIds,
                serviceRates: Object.fromEntries(
                  selectedEntries.map((entry) => [entry.id, entry.rate]),
                ),
                items: selectedEntries.map((entry) => ({
                  serviceId: entry.id,
                  name: entry.name,
                  rate: entry.rate,
                  quantity: entry.times,
                  lineTotal: entry.lineTotal,
                })),
                fee: selectedServicesTotal,
                treatmentNotes: combinedNotes || null,
                issueBillImmediately: false,
                keepInIpd: Boolean(isAdmitted),
                entryDate,
              } as Parameters<typeof send.mutate>[0]);
            }}
          >
            {send.isPending ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Stethoscope className="size-3.5" />
            )}
            {effectivePackageMode
              ? "Save OPD package"
              : isCompletingPackageSession
                ? `Complete session ${currentSessionNumber}`
                : packageStateUnavailable
                  ? "Loading package status…"
                : "Save daily services"}
          </Button>
        </div>
      }
    >
      {effectivePackageMode ? (
        <div className="space-y-3 text-xs">
          <Field
            label="OPD package name"
            htmlFor="opd-package-select"
            hint="Treated as package name only (not a service charge); patient cannot be admitted to IPD until this package is completed."
          >
            <select
              id="opd-package-select"
              value={selectedPackageId}
              onChange={(e) => handlePackageChange(e.target.value)}
              disabled={packagesQuery.isLoading || isOpdPackageBlocked}
              className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50"
            >
              <option value="">
                {packagesQuery.isLoading ? "Loading OPD packages..." : "Select an OPD package…"}
              </option>
              {packages.map((pkg) => (
                <option key={String(pkg.id)} value={String(pkg.id)}>
                  {formatPackageNameWithSessions(
                    String(pkg.name ?? pkg.packageName ?? ""),
                    extractPackageSessions(pkg, null),
                  )}
                </option>
              ))}
            </select>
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
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-foreground">{formattedSelectedPkgLabel}</span>
              <span className="text-[10.5px] font-medium text-muted-foreground">
                Package name only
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
          {patientQuery.isError && (
            <p className="rounded-lg bg-destructive/10 px-2.5 py-1.5 text-[11px] font-medium text-destructive">
              Could not load package status: {patientQuery.error.message}
            </p>
          )}
          {isOpdPackageBlocked && (
            <div className="rounded-lg border border-amber-300/70 bg-amber-50/80 px-2.5 py-2 text-[11px] text-amber-950">
              <p className="font-semibold">OPD package registration disabled in IPD</p>
              <p className="mt-0.5 text-[10.5px] text-amber-800">
                Patient is currently admitted in IPD. OPD packages cannot be registered while
                admitted; you can still add individual daily services below.
              </p>
            </div>
          )}

          {isCompletingPackageSession && (
            <Field
              label="Completion / entry date (BS)"
              htmlFor="opd-session-entry-date"
              hint="Defaults to today. This date is saved as the OPD entry date."
            >
              <NepaliDateInput
                value={entryDate}
                onChange={setEntryDate}
              />
            </Field>
          )}

          <Field
            label={
              isCompletingPackageSession
                ? "Services used in this session (bed charge excluded)"
                : "Daily services used (bed charge excluded)"
            }
            htmlFor="opd-extra-services"
            hint={
              isAdmitted
                ? "Patient remains admitted in IPD until Discharge is clicked. Edited rates stay fixed for this patient until completion."
                : "Edited rates stay fixed for this patient until completion."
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
              className="max-h-48 space-y-1.5 overflow-y-auto rounded-lg border border-border bg-secondary/30 p-1.5"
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
                  const times = getEffectiveServiceTimes(svc.id);
                  const timesInputValue =
                    timesDrafts[svc.id] !== undefined ? timesDrafts[svc.id] : String(times);
                  const defaultRate = Number(svc.rate) || 0;
                  const rate = getEffectiveServiceRate(svc.id, defaultRate);
                  const isRateFixed = Object.prototype.hasOwnProperty.call(fixedRates, svc.id);
                  const lineTotal = round2(rate * times);
                  const rateInputValue =
                    rateDrafts[svc.id] !== undefined ? rateDrafts[svc.id] : String(rate);

                  return (
                    <div
                      key={svc.id}
                      className={cn(
                        "flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-[11px] transition",
                        checked ? "bg-background ring-1 ring-primary/25" : "hover:bg-background/80",
                      )}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleService(svc.id, defaultRate)}
                          className="size-3.5 shrink-0 rounded border-input"
                        />
                        <span
                          className="break-words text-[11px] leading-snug font-medium text-foreground"
                          title={svc.name}
                        >
                          {svc.name}
                        </span>
                        {isRateFixed && (
                          <span className="shrink-0 rounded bg-primary/10 px-1 py-0.5 text-[8.5px] font-semibold text-primary">
                            Fixed
                          </span>
                        )}
                      </label>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <Input
                          type="number"
                          min={1}
                          step={1}
                          inputMode="numeric"
                          aria-label={`Times for ${svc.name}`}
                          title="Times"
                          value={timesInputValue}
                          onChange={(e) => updateServiceTimes(svc.id, e.target.value)}
                          onBlur={() => handleTimesBlur(svc.id)}
                          className="h-6 w-11 px-1 text-center text-[10.5px] font-semibold tabular-nums"
                        />

                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          inputMode="decimal"
                          aria-label={`Rate for ${svc.name}`}
                          title="Rate"
                          value={rateInputValue}
                          onChange={(e) => updateServiceRate(svc.id, e.target.value)}
                          onBlur={() => handleRateBlur(svc.id, defaultRate)}
                          className="h-6 w-14 px-1.5 text-right text-[10.5px] font-semibold tabular-nums"
                        />

                        <div className="w-[74px] text-right leading-tight tabular-nums">
                          <div className="text-[10.5px] font-semibold text-foreground">
                            +{money(lineTotal, currency)}
                          </div>
                          <div className="text-[9px] text-muted-foreground">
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
            label={isCompletingPackageSession ? "Treatment given this session" : "Treatment given today"}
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

// ── Completed OPD & Bill (single session allowed even if date not completed)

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
  const [customServiceRate, setCustomServiceRate] = useState("");
  const [packageAmountInput, setPackageAmountInput] = useState("0");
  const [otherCharges, setOtherCharges] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const rawUnbilledItems = unbilledQuery.data ?? [];

  const serviceUnbilledItems = useMemo(
    () =>
      rawUnbilledItems.filter(
        (item) => item.itemType !== "package" && !isPackageLabel(String(item.itemName ?? "")),
      ),
    [rawUnbilledItems],
  );

  const services = useMemo(
    () =>
      (servicesQuery.data ?? []).filter(
        (svc) => !/\b(bed|room\s*charge|ward\s*charge|ipd\s*room)\b/i.test(svc.name),
      ),
    [servicesQuery.data],
  );

  function handleSelectServiceForBill(serviceId: string) {
    setError(null);
    setAddServiceId(serviceId);
    if (!serviceId) {
      setCustomServiceRate("");
      return;
    }
    const fixedForPatient = loadPatientFixedRates(patientId);
    if (Object.prototype.hasOwnProperty.call(fixedForPatient, serviceId)) {
      setCustomServiceRate(String(Number(fixedForPatient[serviceId]) || 0));
      return;
    }
    const found = services.find((svc) => svc.id === serviceId);
    const defaultRate = Number(found?.rate ?? 0);
    setCustomServiceRate(String(Number.isFinite(defaultRate) ? defaultRate : 0));
  }

  const startedAt = useMemo(() => {
    const visits = (patientQuery.data?.opdVisits ?? []) as Array<Record<string, unknown>>;
    const visitDates = visits
      .map((v) => String(v.visitedAt ?? v.createdAt ?? v.date ?? "").slice(0, 10))
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (visitDates.length > 0) return visitDates[0];
    const reg = String(patientQuery.data?.patient?.registeredAt ?? "").slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(reg) ? reg : null;
  }, [patientQuery.data]);

  const opdDays = startedAt ? billingDays(startedAt, completedAt) : 0;

  const pkgEvaluation = useMemo(
    () =>
      evaluatePatientOpdPackageState(
        patientQuery.data as unknown as Record<string, unknown> | undefined,
        rawUnbilledItems as unknown as Array<Record<string, unknown>>,
      ),
    [patientQuery.data, rawUnbilledItems],
  );

  const {
    hasOpdPackage,
    hasSessionPackage,
    isPackageCompleted,
    packageLineLabel,
    pkgTotalSessions,
    pkgDoneSessions,
  } = pkgEvaluation;

  const isEarlyStopIncompletePackage = hasSessionPackage && !isPackageCompleted;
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

  const serviceUnbilledTotal = useMemo(
    () =>
      round2(
        serviceUnbilledItems.reduce((sum, item) => sum + (Number(item.lineTotal) || 0), 0),
      ),
    [serviceUnbilledItems],
  );

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCompletedAt(todayISO());
    setPackageAmountInput("0");
    setOtherCharges("0");
    setDiscount("0");
    setNotes("");
    setAddServiceId("");
    setCustomServiceRate("");
  }, [open, patientId]);

  const addItem = trpc.opd.addItem.useMutation({
    onSuccess: async () => {
      setAddServiceId("");
      setCustomServiceRate("");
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
      clearPatientFixedRates(patientId);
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

  const servicesOnlyFee =
    serviceUnbilledItems.length > 0 ? serviceUnbilledTotal : round2(currentOpdFee);
  const packageAmountNum = hasOpdPackage ? Math.max(0, Number(packageAmountInput) || 0) : 0;
  const otherChargesNum = Math.max(0, Number(otherCharges) || 0);
  const discountNum = Math.max(0, Number(discount) || 0);

  const totals = calcBill({
    days: 0,
    ratePerDay: 0,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: servicesOnlyFee,
    otherCharges: round2(otherChargesNum + packageAmountNum),
    discount: discountNum,
  });

  const advanceDeducted = round2(Math.min(totals.total, availableAdvanceTotal));
  const netPayable = dueOf(totals.total, advanceDeducted);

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
                  "Package sessions are not completed. Only the owner can issue a bill when a patient stops early.",
                );
                return;
              }
              if (totals.total <= 0) {
                setError("Cannot issue a bill with zero total value.");
                return;
              }
              setError(null);
              const packageNote = hasOpdPackage
                ? `${packageLineLabel}: ${money(packageAmountNum, currency)}`
                : "";
              const mergedNotes = [notes.trim(), packageNote].filter(Boolean).join(" · ");

              createBill.mutate({
                patientId,
                opdFee: servicesOnlyFee,
                packageName: hasOpdPackage ? packageLineLabel : null,
                packageAmount: packageAmountNum,
                otherCharges: otherChargesNum,
                discount: discountNum,
                notes: mergedNotes || null,
              } as Parameters<typeof createBill.mutate>[0]);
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
              {packageLineLabel} incomplete ({pkgDoneSessions}/{pkgTotalSessions} sessions completed)
            </p>
            <p className="mt-0.5 text-[11px] text-amber-800">
              {staffBlockedForEarlyStop
                ? "Patient stopped before completing all package sessions. Only the owner can issue a bill."
                : "Package ended early before all sessions were completed."}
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

        {hasOpdPackage && (
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] text-muted-foreground">OPD Package</p>
                <p className="truncate text-xs font-semibold text-foreground">{packageLineLabel}</p>
              </div>
              <div className="w-28 shrink-0">
                <label
                  htmlFor="opd-bill-package-amount"
                  className="mb-1 block text-right text-[10px] text-muted-foreground"
                >
                  Package ({currency})
                </label>
                <Input
                  id="opd-bill-package-amount"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={packageAmountInput}
                  onChange={(e) => setPackageAmountInput(e.target.value)}
                  disabled={staffBlockedForEarlyStop}
                  className="h-8 text-right text-xs font-semibold tabular-nums"
                />
              </div>
            </div>
          </div>
        )}

        <div className="space-y-2 rounded-xl border border-border bg-secondary/30 p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold">OPD services & items used</p>
            <span className="text-xs font-bold tabular-nums">
              {money(servicesOnlyFee, currency)}
            </span>
          </div>
          {services.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <select
                value={addServiceId}
                onChange={(e) => handleSelectServiceForBill(e.target.value)}
                disabled={staffBlockedForEarlyStop}
                className="h-9 min-w-[160px] flex-1 rounded-lg border border-input bg-background px-2.5 text-xs"
              >
                <option value="">Select service to include…</option>
                {services.map((svc) => (
                  <option key={svc.id} value={svc.id}>
                    {svc.name} ({money(Number(svc.rate), currency)})
                  </option>
                ))}
              </select>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                aria-label="Service rate"
                placeholder="Rate"
                value={customServiceRate}
                onChange={(e) => setCustomServiceRate(e.target.value)}
                disabled={!addServiceId || staffBlockedForEarlyStop}
                className="h-9 w-28 text-xs tabular-nums"
              />
              <Button
                type="button"
                size="sm"
                disabled={!addServiceId || addItem.isPending || staffBlockedForEarlyStop}
                onClick={() => {
                  if (!addServiceId) return;
                  const parsedRate = Math.max(0, Number(customServiceRate) || 0);
                  addItem.mutate({
                    patientId,
                    itemType: "service",
                    serviceId: addServiceId,
                    quantity: 1,
                    rate: parsedRate,
                    unitPrice: parsedRate,
                  } as Parameters<typeof addItem.mutate>[0]);
                }}
              >
                <Plus className="size-3.5" /> Add
              </Button>
            </div>
          )}

          {serviceUnbilledItems.length > 0 && (
            <ul className="space-y-1 border-t border-border/60 pt-2 text-xs">
              {serviceUnbilledItems.map((item) => (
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
                          } as unknown as Parameters<typeof deleteItemMutation.mutate>[0])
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
            {hasOpdPackage && (
              <div className="flex justify-between gap-2">
                <dt className="text-muted-foreground">{packageLineLabel}</dt>
                <dd className="font-medium tabular-nums">
                  {money(packageAmountNum, currency)}
                </dd>
              </div>
            )}
            {serviceUnbilledItems.length > 0 ? (
              serviceUnbilledItems.map((item) => (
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
              servicesOnlyFee > 0 && (
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Logged OPD services / fee</dt>
                  <dd className="font-medium tabular-nums">
                    {money(servicesOnlyFee, currency)}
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

// ── IPD admission (blocked while patient has an incomplete OPD package) ──────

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
  const patientQuery = trpc.patients.get.useQuery({ id: patientId }, { enabled: open });
  const unbilledQuery = trpc.opd.listUnbilledItems.useQuery({ patientId }, { enabled: open });

  const [roomOptions, setRoomOptions] = useState<RoomTypeOption[]>(() => loadRoomOptions());
  const [selectedRoomId, setSelectedRoomId] = useState<string>(() => loadRoomOptions()[0]?.id ?? "");
  const [manageRoomsOpen, setManageRoomsOpen] = useState(false);
  const [newRoomLabel, setNewRoomLabel] = useState("");

  const [food, setFood] = useState<"with" | "without">("without");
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
    setBed("");
    setNotes("");
    setManageRoomsOpen(false);
  }, [open, patientId]);

  const pkgEvaluation = useMemo(
    () =>
      evaluatePatientOpdPackageState(
        patientQuery.data as unknown as Record<string, unknown> | undefined,
        (unbilledQuery.data ?? []) as unknown as Array<Record<string, unknown>>,
      ),
    [patientQuery.data, unbilledQuery.data],
  );

  const isCheckingPackage = patientQuery.isLoading || unbilledQuery.isLoading;
  const blockedByIncompleteOpdPackage = !isCheckingPackage && pkgEvaluation.hasIncompletePackage;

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
            disabled={admit.isPending || isCheckingPackage || blockedByIncompleteOpdPackage}
            onClick={() => {
              if (blockedByIncompleteOpdPackage) {
                setError(
                  `Cannot transfer to IPD admission until OPD package (${pkgEvaluation.packageLineLabel}) is completed.`,
                );
                return;
              }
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

              admit.mutate({
                patientId,
                admittedAt,
                roomType,
                ratePerDay: 0,
                foodIncluded: food === "with",
                foodRatePerDay: 0,
                visitorFood: false,
                bedWard: finalBedWard,
                admittingNotes: baseNotes || null,
              } as Parameters<typeof admit.mutate>[0]);
            }}
          >
            {admit.isPending || isCheckingPackage ? (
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
        {blockedByIncompleteOpdPackage && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
            <p className="font-semibold">
              Transfer to IPD blocked · Active OPD package not completed
            </p>
            <p className="mt-0.5 text-[11px]">
              <strong>{patientName}</strong> is currently registered under{" "}
              <strong>{pkgEvaluation.packageLineLabel}</strong> (
              {pkgEvaluation.pkgDoneSessions}/{pkgEvaluation.pkgTotalSessions} sessions completed).
              Complete
              the OPD package and issue the OPD bill before admitting to IPD.
            </p>
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <BedDouble className="size-3.5 text-muted-foreground" /> Room option
            </label>
            {canManageRoomOptions && (
              <button
                type="button"
                disabled={blockedByIncompleteOpdPackage}
                onClick={() => setManageRoomsOpen((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-lg bg-secondary px-2.5 py-1 text-xs font-semibold text-foreground transition hover:bg-secondary/80 disabled:opacity-50"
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
                  disabled={blockedByIncompleteOpdPackage}
                  onClick={() => setSelectedRoomId(option.id)}
                  className={cn(
                    "flex flex-col justify-between rounded-xl border p-2.5 text-left transition disabled:opacity-50",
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

          {canManageRoomOptions && manageRoomsOpen && !blockedByIncompleteOpdPackage && (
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
            onChange={(v) => setFood(v)}
            options={[
              { value: "without", label: "Without food", hint: "Room only" },
              { value: "with", label: "With food", hint: "Room + meals" },
            ]}
          />
        </Field>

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
            disabled={blockedByIncompleteOpdPackage}
            placeholder="e.g. Bed 3 · Physio ward"
          />
        </Field>

        <Field label="Admitting notes" htmlFor="adm-notes" hint="Diagnosis, precautions, plan.">
          <Textarea
            id="adm-notes"
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={blockedByIncompleteOpdPackage}
            placeholder="e.g. Post-op knee, NWB, daily ROM"
          />
        </Field>

        <div className="rounded-xl border bg-secondary/50 p-3 text-xs text-muted-foreground">
          Selected: <strong className="text-foreground">{selectedRoom?.label ?? "Room"}</strong> ·{" "}
          <strong className="text-foreground">
            {food === "with" ? "With food" : "Without food"}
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
  foodIncluded: _foodIncluded,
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

  const unbilledItems = useMemo(
    () =>
      (unbilledQuery.data ?? []).filter(
        (item) => item.itemType !== "package" && !isPackageLabel(String(item.itemName ?? "")),
      ),
    [unbilledQuery.data],
  );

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
      clearPatientFixedRates(patientId);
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
              if (totals.total <= 0) {
                setError("Cannot issue a bill with zero total value.");
                return;
              }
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