// File: src/pages/ClinicBoard.tsx
import { useMemo, useState, useTransition } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowRight,
  BarChart3,
  BedDouble,
  CheckCircle2,
  ClipboardList,
  PackageCheck,
  PackagePlus,
  Plus,
  ReceiptText,
  Search,
  Stethoscope,
  UserPlus,
  Utensils,
  Wallet,
  X,
} from "lucide-react";
import { trpc } from "@/_core/trpc";
import { useAuth } from "@/_core/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ErrorState, PageHeader, Pill, SkeletonList } from "@/components/clinic/ui";
import { AdmitDialog, DischargeDialog, OpdDialog } from "@/components/clinic/actions";
import { evaluateOpdPackageCompletion } from "@/lib/opdPackageCompletion";
import { buildRegisterPackageHref } from "@/lib/patientLinks";
import {
  STAGE_META,
  STAGES,
  computeInclusivePackageDays as computeSharedInclusivePackageDays,
  formatNepaliDate,
  money,
  todayISO,
  type Stage,
} from "@shared/clinic";
import { canEditPostedEntries, canPerformActivity } from "@shared/constants";
import type { PatientRow } from "../../../server/db";

type DialogState =
  | { kind: "opd"; patient: PatientRow }
  | { kind: "admit"; patient: PatientRow }
  | { kind: "discharge"; patient: PatientRow }
  | null;

type DashboardTab = "board" | "report";
type ReportPeriod = "today" | "month" | "all";
type PackageFilter = "all" | "active" | "expiring" | "completed";

type PackageReportRow = {
  patientId: string;
  patientName: string;
  patientCode: string;
  phone?: string | null;
  packageName: string;
  daysCompleted: number;
  totalDays: number;
  daysRemaining: number;
  status: "active" | "expiring" | "awaiting_opd_bill" | "completed" | string;
  lastVisitAt?: string | null;
  opdCompleted?: boolean;
  opdBilled?: boolean;
  packageCompleted?: boolean;
  billId?: string | null;
};

type ServiceBreakdownItem = {
  key: string;
  name: string;
  amount: number;
  count: number;
  isConsultation?: boolean;
};

type ClinicSummaryData = {
  period: ReportPeriod;
  incomeSources: {
    opd: number;
    serviceBreakdown?: ServiceBreakdownItem[];
    package: number;
    food: number;
    room?: number;
    otherCharges?: number;
    other: number;
    grossTotal: number;
    discountsTotal: number;
    netBilledTotal: number;
    receiptsCollected: number;
    billCount: number;
  };
  ipdOccupancy: {
    acWithFood: number;
    acWithoutFood: number;
    nonAcWithFood: number;
    nonAcWithoutFood: number;
    acTotal: number;
    nonAcTotal: number;
    withFoodTotal: number;
    withoutFoodTotal: number;
    totalOccupied: number;
    rooms: {
      admissionId: string;
      patientId: string;
      patientCode: string;
      patientName: string;
      bedWard: string;
      roomType: "ac" | "non_ac";
      foodIncluded: boolean;
      admittedAt: string;
      days: number;
    }[];
  };
};

type BoardDataWithOpdIds = {
  stages?: Partial<Record<Stage, PatientRow[]>>;
  stats?: {
    registeredToday?: number;
    opdToday?: number;
    admittedToday?: number;
    dischargedToday?: number;
    activeIpd?: number;
    totalPatients?: number;
    totalSales?: number;
    netBilledTotal?: number;
    totalBilled?: number;
    totalDue?: number;
    receivedToday?: number;
  };
  opdTodayPatientIds?: string[];
  todayOpdActivitiesCount?: number;
};

const PENDING_STAGE_KEY = "__clinic_selected_stage__";

export function setPendingPatientStage(stage: Stage | "all") {
  (window as unknown as Record<string, unknown>)[PENDING_STAGE_KEY] = stage;
  try {
    window.sessionStorage.setItem(PENDING_STAGE_KEY, stage);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent("clinic:stage-change", { detail: stage }));
}

function getStageMeta(stage: string | null | undefined) {
  if (stage && stage in STAGE_META) {
    return STAGE_META[stage as Stage];
  }
  return STAGE_META.registered;
}

function hasIncompleteOpdPackageForPatient(patient: Record<string, any>): boolean {
  const packagesList = (patient.opdPackages ?? patient.packages ?? []) as Array<
    Record<string, any>
  >;
  const visitsList = (patient.opdVisits ?? patient.visits ?? []) as Array<
    Record<string, any>
  >;
  const billsList = (patient.bills ?? []) as Array<Record<string, any>>;

  const evalSummary = evaluateOpdPackageCompletion({
    packagesList,
    visitsList,
    billsList,
    fallbackStartDate: patient.registeredAt,
    flags: {
      opdCompleted: Boolean(patient.opdCompleted),
      opdBilled: Boolean(patient.opdBilled),
      packageCompleted: Boolean(patient.packageCompleted),
      stage: String(patient.stage ?? ""),
    },
  });

  return evalSummary.hasIncompletePackage;
}

function computeInclusivePackageDays(
  row: Pick<PackageReportRow, "totalDays" | "daysCompleted" | "status" | "lastVisitAt">,
  todayStr: string,
) {
  const totalDays = Math.max(1, Number(row.totalDays ?? 0));
  const baseCompleted = Math.min(totalDays, Math.max(0, Number(row.daysCompleted ?? 0)));

  if (!row.lastVisitAt) {
    const { daysCompleted, daysRemaining, status } = computeSharedInclusivePackageDays({
      totalDays,
      baseCompleted,
      startDate: null,
      todayStr,
    });
    return { daysCompleted, daysRemaining, status };
  }

  return computeSharedInclusivePackageDays({
    totalDays,
    baseCompleted,
    startDate: row.lastVisitAt,
    todayStr,
  });
}

export function computeInclusivePackageDaysForPatient(
  pkg: {
    totalDays?: number | null;
    daysCompleted?: number | null;
    status?: string | null;
    lastVisitAt?: string | null;
  },
  todayStr: string = todayISO(),
) {
  return computeInclusivePackageDays(
    {
      totalDays: pkg.totalDays ?? 7,
      daysCompleted: pkg.daysCompleted ?? 0,
      status: pkg.status ?? "active",
      lastVisitAt: pkg.lastVisitAt ?? null,
    },
    todayStr,
  );
}

function isSameLocalDayAsToday(isoOrDate: unknown, todayStr: string): boolean {
  if (!isoOrDate) return false;
  if (typeof isoOrDate === "string") {
    const dateOnly = isoOrDate.trim().match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnly) return dateOnly[1] === todayStr;
  }
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(String(isoOrDate));
  if (Number.isNaN(d.getTime())) return false;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}` === todayStr;
}

function CompactAppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-background text-foreground [font-size:clamp(13px,0.22vw+12.2px,15px)]">
      <div className="mx-auto w-full max-w-[1440px] px-2.5 py-2 sm:px-4 sm:py-2.5 lg:px-5 lg:py-3">
        <div className="[&>div]:min-h-0 [&>header]:h-11 [&>header]:py-1.5 [&_main]:p-0 [&_main]:pt-2">
          {children}
        </div>
      </div>
    </div>
  );
}

function PackageSessionTracker({
  patientsById,
}: {
  patientsById: Map<string, PatientRow>;
}) {
  const packagesQuery = trpc.reports.packages.useQuery(undefined, {
    staleTime: 30_000,
  });
  const [statusFilter, setStatusFilter] = useState<PackageFilter>("all");
  const [pkgSearch, setPkgSearch] = useState("");
  const [, startFilterTransition] = useTransition();

  const handleStatusFilter = (nextFilter: PackageFilter) => {
    startFilterTransition(() => {
      setStatusFilter(nextFilter);
    });
  };

  const normalizedRows = useMemo(() => {
    const rawRows = (packagesQuery.data ?? []) as PackageReportRow[];
    const today = todayISO();

    return rawRows.map((row) => {
      const patientRecord = (patientsById.get(row.patientId) ?? {}) as Record<string, any>;
      const billsList = (patientRecord.bills ?? []) as Array<Record<string, any>>;
      const visitsList = (patientRecord.opdVisits ?? patientRecord.visits ?? []) as Array<
        Record<string, any>
      >;

      const evalResult = evaluateOpdPackageCompletion({
        packagesList: [
          {
            packageName: row.packageName,
            totalDays: row.totalDays,
            daysCompleted: row.daysCompleted,
            lastVisitAt: row.lastVisitAt,
            opdCompleted: row.opdCompleted,
            opdBilled: row.opdBilled,
            packageCompleted: row.packageCompleted,
            billId: row.billId,
          },
        ],
        visitsList,
        billsList,
        fallbackStartDate: row.lastVisitAt ?? patientRecord.registeredAt,
        flags: {
          opdCompleted: Boolean(row.opdCompleted ?? patientRecord.opdCompleted),
          opdBilled: Boolean(row.opdBilled ?? patientRecord.opdBilled),
          packageCompleted: Boolean(row.packageCompleted ?? patientRecord.packageCompleted),
          stage: String(patientRecord.stage ?? ""),
        },
        todayStr: today,
      });

      const evaluated = evalResult.items[0];
      if (!evaluated) {
        const fallback = computeInclusivePackageDays(row, today);
        return {
          ...row,
          daysCompleted: fallback.daysCompleted,
          daysRemaining: fallback.daysRemaining,
          status: fallback.status === "completed" ? "awaiting_opd_bill" : fallback.status,
          awaitingOpdBill: fallback.status === "completed",
        };
      }

      return {
        ...row,
        daysCompleted: evaluated.daysCompleted,
        daysRemaining: evaluated.daysRemaining,
        status: evaluated.status,
        awaitingOpdBill: evaluated.awaitingOpdBill,
      };
    });
  }, [packagesQuery.data, patientsById]);

  const stats = useMemo(() => {
    const activeRows = normalizedRows.filter((r) => r.status !== "completed");
    const activeCount = activeRows.length;
    const expiringCount = normalizedRows.filter(
      (r) => r.status === "expiring" || r.status === "awaiting_opd_bill",
    ).length;
    const completedCount = normalizedRows.filter((r) => r.status === "completed").length;
    const maxRemainingDays =
      activeRows.length > 0 ? Math.max(...activeRows.map((r) => r.daysRemaining)) : 0;
    const sumPatientDaysRemaining = activeRows.reduce((sum, r) => sum + r.daysRemaining, 0);
    return {
      activeCount,
      expiringCount,
      completedCount,
      maxRemainingDays,
      sumPatientDaysRemaining,
    };
  }, [normalizedRows]);

  const filteredRows = useMemo(() => {
    const term = pkgSearch.trim().toLowerCase();
    return normalizedRows.filter((row) => {
      if (statusFilter === "active") {
        if (row.status === "completed") return false;
      } else if (statusFilter === "expiring") {
        if (row.status !== "expiring" && row.status !== "awaiting_opd_bill") return false;
      } else if (statusFilter !== "all" && row.status !== statusFilter) {
        return false;
      }

      if (!term) return true;
      return (
        row.patientName.toLowerCase().includes(term) ||
        row.patientCode.toLowerCase().includes(term) ||
        row.packageName.toLowerCase().includes(term) ||
        (row.phone ?? "").toLowerCase().includes(term)
      );
    });
  }, [normalizedRows, statusFilter, pkgSearch]);

  return (
    <section
      aria-label="Package session tracker"
      className="card-soft space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-1.5">
            <PackageCheck className="size-4 text-primary" />
            <h2 className="font-display text-sm font-bold sm:text-base">Package session tracker</h2>
          </div>
          <p className="text-xs text-muted-foreground">
            Shows each patient on a package, sessions/days completed, and days remaining. Completed only after all days &amp; OPD bill issued.
          </p>
        </div>

        <div className="flex flex-wrap gap-1">
          {(
            [
              ["all", "All"],
              ["active", "Active"],
              ["expiring", "Expiring / Pending bill"],
              ["completed", "Completed"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => handleStatusFilter(key)}
              aria-pressed={statusFilter === key}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                statusFilter === key
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-muted/25 px-3 py-2">
          <p className="text-[0.65rem] font-semibold text-muted-foreground">Patients on package</p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">{stats.activeCount}</p>
        </div>
        <div className="rounded-lg border border-border bg-muted/25 px-3 py-2">
          <p className="text-[0.65rem] font-semibold text-muted-foreground">Days remaining (max)</p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">{stats.maxRemainingDays}d</p>
          <p className="mt-0.5 text-[0.62rem] text-muted-foreground tabular-nums">
            {stats.sumPatientDaysRemaining} patient-days sum
          </p>
        </div>
        <div className="rounded-lg border border-border bg-muted/25 px-3 py-2">
          <p className="text-[0.65rem] font-semibold text-muted-foreground">
            Expiring / pending bill
          </p>
          <p className="mt-0.5 text-sm font-bold tabular-nums text-amber-700">{stats.expiringCount}</p>
        </div>
        <div className="rounded-lg border border-border bg-muted/25 px-3 py-2">
          <p className="text-[0.65rem] font-semibold text-muted-foreground">Completed packages</p>
          <p className="mt-0.5 text-sm font-bold tabular-nums">{stats.completedCount}</p>
        </div>
      </div>

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={pkgSearch}
          onChange={(e) => setPkgSearch(e.target.value)}
          placeholder="Filter package report by patient, ID, phone, or package…"
          className="h-8 rounded-lg pl-8 text-xs"
          aria-label="Filter package session tracker"
        />
        {pkgSearch.trim().length > 0 && (
          <button
            type="button"
            onClick={() => setPkgSearch("")}
            className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            aria-label="Clear package filter"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {packagesQuery.isLoading && <SkeletonList rows={2} />}
      {packagesQuery.isError && (
        <ErrorState message={packagesQuery.error.message} onRetry={() => packagesQuery.refetch()} />
      )}

      {!packagesQuery.isLoading && !packagesQuery.isError && filteredRows.length === 0 && (
        <div className="rounded-lg border border-dashed border-border py-6 text-center text-xs text-muted-foreground">
          No package sessions match the current filter.
        </div>
      )}

      {!packagesQuery.isLoading && !packagesQuery.isError && filteredRows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                <th className="py-1.5 pr-3">Patient</th>
                <th className="py-1.5 pr-3">Package</th>
                <th className="py-1.5 pr-3">Days completed</th>
                <th className="py-1.5 pr-3">Days remaining</th>
                <th className="py-1.5 pr-3">Status</th>
                <th className="py-1.5">Last visit</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={`${row.patientId}-${row.packageName}`} className="border-b border-border/40">
                  <td className="py-2 pr-3">
                    <Link
                      to={`/patients/${row.patientId}`}
                      className="font-semibold text-foreground hover:text-primary hover:underline"
                    >
                      {row.patientName}
                    </Link>
                    <p className="text-[0.65rem] text-muted-foreground">
                      {row.patientCode}
                      {row.phone ? ` · ${row.phone}` : ""}
                    </p>
                  </td>
                  <td className="py-2 pr-3 font-medium">{row.packageName}</td>
                  <td className="py-2 pr-3 tabular-nums">
                    <span className="font-semibold">{row.daysCompleted}</span> / {row.totalDays} days
                  </td>
                  <td className="py-2 pr-3 tabular-nums">
                    <span
                      className={cn(
                        "font-semibold",
                        row.daysRemaining === 0
                          ? "text-muted-foreground"
                          : row.daysRemaining <= 2
                            ? "text-amber-700"
                            : "text-emerald-700",
                      )}
                    >
                      {row.daysRemaining} {row.daysRemaining === 1 ? "day" : "days"} left
                    </span>
                  </td>
                  <td className="py-2 pr-3">
                    <Pill
                      tone={
                        row.status === "completed"
                          ? "bg-muted text-muted-foreground ring-border"
                          : row.status === "awaiting_opd_bill" || row.status === "expiring"
                            ? "bg-amber-100 text-amber-700 ring-amber-200"
                            : "bg-emerald-100 text-emerald-700 ring-emerald-200"
                      }
                    >
                      {row.status === "completed"
                        ? "Completed"
                        : row.status === "awaiting_opd_bill"
                          ? "Pending OPD bill"
                          : row.status === "expiring"
                            ? "Expiring soon"
                            : "Active"}
                    </Pill>
                  </td>
                  <td className="py-2 whitespace-nowrap text-muted-foreground">
                    {row.lastVisitAt ? formatNepaliDate(row.lastVisitAt) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ClinicReportTab({ currency }: { currency: string }) {
  const [period, setPeriod] = useState<ReportPeriod>("month");
  const [, startPeriodTransition] = useTransition();
  const summaryQuery = trpc.reports.clinicSummary.useQuery(
    { period },
    { staleTime: 30_000 },
  );
  const data = summaryQuery.data as ClinicSummaryData | undefined;

  const handlePeriodChange = (nextPeriod: ReportPeriod) => {
    startPeriodTransition(() => {
      setPeriod(nextPeriod);
    });
  };

  const incomeItems = useMemo(() => {
    const inc = data?.incomeSources;
    if (!inc) return [];

    const services = inc.serviceBreakdown ?? [];
    const pkg = Number(inc.package ?? 0);
    const food = Number(inc.food ?? 0);
    const room = Number(inc.room ?? 0);
    const otherCharges = Number(inc.otherCharges ?? inc.other ?? 0);
    const fallbackOpd = Number(inc.opd ?? 0);

    const gross = Math.max(
      0,
      Number(inc.grossTotal ?? fallbackOpd + pkg + food + room + otherCharges),
    );
    const pct = (val: number) => (gross > 0 ? `${Math.round((val / gross) * 100)}%` : "0%");

    const cards: {
      key: string;
      label: string;
      subtitle: string;
      amount: number;
      share: string;
      tone: string;
    }[] = [];

    if (services.length > 0) {
      for (const svc of services) {
        cards.push({
          key: `svc-${svc.key}`,
          label: svc.name,
          subtitle: svc.isConsultation
            ? "OPD consultation & visit fees"
            : svc.count > 0
              ? `${svc.count} ${svc.count === 1 ? "session" : "sessions"} billed (OPD & Package)`
              : "Clinical service charges",
          amount: svc.amount,
          share: pct(svc.amount),
          tone: svc.isConsultation
            ? "bg-cyan-100 text-cyan-800"
            : "bg-teal-100 text-teal-800",
        });
      }
    } else if (fallbackOpd > 0) {
      cards.push({
        key: "opd",
        label: "OPD Consultation",
        subtitle: "OPD consultation & visit fees",
        amount: fallbackOpd,
        share: pct(fallbackOpd),
        tone: "bg-cyan-100 text-cyan-800",
      });
    }

    cards.push({
      key: "package",
      label: "Package income",
      subtitle: "Multi-session therapy packages",
      amount: pkg,
      share: pct(pkg),
      tone: "bg-sky-100 text-sky-800",
    });

    cards.push({
      key: "food",
      label: "Food income",
      subtitle: "IPD patient & visitor food charges",
      amount: food,
      share: pct(food),
      tone: "bg-amber-100 text-amber-800",
    });

    if (room > 0 || otherCharges > 0) {
      if (room > 0) {
        cards.push({
          key: "room",
          label: "IPD Room income",
          subtitle: "Inpatient bed & ward stay charges",
          amount: room,
          share: pct(room),
          tone: "bg-indigo-100 text-indigo-800",
        });
      }
      if (otherCharges > 0) {
        cards.push({
          key: "other",
          label: "Other charges",
          subtitle: "Miscellaneous billed items",
          amount: otherCharges,
          share: pct(otherCharges),
          tone: "bg-violet-100 text-violet-800",
        });
      }
    } else {
      cards.push({
        key: "other",
        label: "Room & other income",
        subtitle: "IPD room & miscellaneous items",
        amount: 0,
        share: "0%",
        tone: "bg-violet-100 text-violet-800",
      });
    }

    return cards;
  }, [data]);

  const occ = data?.ipdOccupancy;

  return (
    <div className="space-y-3">
      <div className="card-soft flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
        <div>
          <h2 className="font-display text-sm font-bold sm:text-base">
            Clinic financial &amp; IPD report
          </h2>
          <p className="text-xs text-muted-foreground">
            Separate revenue by each clinical service, package, food, room &amp; consultation plus live IPD occupancy.
          </p>
        </div>

        <div className="flex flex-wrap gap-1" role="group" aria-label="Report period">
          {(
            [
              ["today", "Today"],
              ["month", "This month"],
              ["all", "All time"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => handlePeriodChange(key)}
              aria-pressed={period === key}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors",
                period === key
                  ? "bg-primary text-primary-foreground"
                  : "border border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {summaryQuery.isLoading && <SkeletonList rows={3} />}
      {summaryQuery.isError && (
        <ErrorState message={summaryQuery.error.message} onRetry={() => summaryQuery.refetch()} />
      )}

      {!summaryQuery.isLoading && !summaryQuery.isError && data && (
        <>
          <section
            aria-label="Income by source"
            className="card-soft space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <BarChart3 className="size-4 text-primary" />
                <h3 className="font-display text-sm font-bold">Income by source</h3>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground tabular-nums">
                <span>
                  Gross billed:{" "}
                  <strong className="text-foreground">
                    {money(data.incomeSources.grossTotal, currency)}
                  </strong>
                </span>
                <span>
                  Net billed:{" "}
                  <strong className="text-foreground">
                    {money(data.incomeSources.netBilledTotal, currency)}
                  </strong>
                </span>
                <span>
                  Collected:{" "}
                  <strong className="text-emerald-700">
                    {money(data.incomeSources.receiptsCollected, currency)}
                  </strong>
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {incomeItems.map((item) => (
                <div
                  key={item.key}
                  className="rounded-xl border border-border bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-bold text-foreground">{item.label}</span>
                    <span
                      className={cn(
                        "shrink-0 rounded-md px-1.5 py-0.5 text-[0.65rem] font-semibold",
                        item.tone,
                      )}
                    >
                      {item.share}
                    </span>
                  </div>
                  <p className="mt-1.5 font-display text-base font-bold tabular-nums text-foreground">
                    {money(item.amount, currency)}
                  </p>
                  <p className="mt-0.5 text-[0.68rem] text-muted-foreground">{item.subtitle}</p>
                </div>
              ))}
            </div>
          </section>

          <section
            aria-label="IPD room occupancy report"
            className="card-soft space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <BedDouble className="size-4 text-amber-700" />
                <h3 className="font-display text-sm font-bold">
                  IPD room occupancy (AC / Non-AC &amp; Food status)
                </h3>
              </div>
              <Pill tone="bg-amber-100 text-amber-800 ring-amber-200">
                {occ?.totalOccupied ?? 0} active occupied
              </Pill>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                    <th className="py-2 pr-3">Room type</th>
                    <th className="py-2 pr-3">With food</th>
                    <th className="py-2 pr-3">Without food</th>
                    <th className="py-2">Total occupied</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 tabular-nums">
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-foreground">AC Room</td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <Utensils className="size-3" /> {occ?.acWithFood ?? 0}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-medium">{occ?.acWithoutFood ?? 0}</td>
                    <td className="py-2.5 font-bold">{occ?.acTotal ?? 0}</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 pr-3 font-semibold text-foreground">Non-AC Room</td>
                    <td className="py-2.5 pr-3">
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <Utensils className="size-3" /> {occ?.nonAcWithFood ?? 0}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-medium">{occ?.nonAcWithoutFood ?? 0}</td>
                    <td className="py-2.5 font-bold">{occ?.nonAcTotal ?? 0}</td>
                  </tr>
                  <tr className="bg-muted/25 font-bold">
                    <td className="py-2 pr-3">Total IPD occupancy</td>
                    <td className="py-2 pr-3 text-emerald-700">{occ?.withFoodTotal ?? 0}</td>
                    <td className="py-2 pr-3">{occ?.withoutFoodTotal ?? 0}</td>
                    <td className="py-2">{occ?.totalOccupied ?? 0}</td>
                  </tr>
                </tbody>
              </table>
            </div>

            {occ && occ.rooms.length > 0 && (
              <div className="overflow-x-auto border-t border-border/60 pt-2.5">
                <p className="mb-1.5 text-[0.68rem] font-bold tracking-wide text-muted-foreground uppercase">
                  Currently occupied IPD rooms
                </p>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-border text-left text-[0.65rem] font-bold tracking-wide text-muted-foreground uppercase">
                      <th className="py-1.5 pr-3">Patient</th>
                      <th className="py-1.5 pr-3">Room / Bed</th>
                      <th className="py-1.5 pr-3">AC / Non-AC</th>
                      <th className="py-1.5 pr-3">Food</th>
                      <th className="py-1.5">Stay</th>
                    </tr>
                  </thead>
                  <tbody>
                    {occ.rooms.map((r) => (
                      <tr key={r.admissionId} className="border-b border-border/40">
                        <td className="py-1.5 pr-3">
                          <Link
                            to={`/patients/${r.patientId}`}
                            className="font-semibold hover:text-primary hover:underline"
                          >
                            {r.patientName}
                          </Link>
                          <span className="ml-1.5 text-[0.65rem] text-muted-foreground">
                            ({r.patientCode})
                          </span>
                        </td>
                        <td className="py-1.5 pr-3">{r.bedWard}</td>
                        <td className="py-1.5 pr-3">
                          <Pill
                            tone={
                              r.roomType === "ac"
                                ? "bg-sky-100 text-sky-800 ring-sky-200"
                                : "bg-muted text-muted-foreground ring-border"
                            }
                          >
                            {r.roomType === "ac" ? "AC" : "Non-AC"}
                          </Pill>
                        </td>
                        <td className="py-1.5 pr-3">
                          <Pill
                            tone={
                              r.foodIncluded
                                ? "bg-emerald-100 text-emerald-800 ring-emerald-200"
                                : "bg-muted text-muted-foreground ring-border"
                            }
                          >
                            {r.foodIncluded ? "With food" : "Without food"}
                          </Pill>
                        </td>
                        <td className="py-1.5 tabular-nums text-muted-foreground">
                          {r.days} {r.days === 1 ? "day" : "days"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

export default function ClinicBoard() {
  const { user } = useAuth();
  const canAct = canPerformActivity(user?.role);
  const canEditPosted = canEditPostedEntries(user?.role);

  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const [, startTabTransition] = useTransition();

  const board = trpc.dashboard.clinic.useQuery(undefined, { staleTime: 30_000 });
  const patientsFallback = trpc.patients.list.useQuery(undefined, {
    enabled: !board.data?.stages,
    staleTime: 30_000,
  });
  const settings = trpc.settings.get.useQuery(undefined, { staleTime: 5 * 60_000 });
  const [activeTab, setActiveTab] = useState<DashboardTab>("board");
  const [dialog, setDialog] = useState<DialogState>(null);
  const [query, setQuery] = useState("");
  const [duesModalOpen, setDuesModalOpen] = useState(false);

  const handleTabChange = (nextTab: DashboardTab) => {
    startTabTransition(() => {
      setActiveTab(nextTab);
    });
  };

  const currency = settings.data?.currency ?? "NPR";
  const settingsRecord = (settings.data ?? {}) as Record<string, unknown>;
  const defaultRateWithFood = Number(settingsRecord.ipdRateWithFood ?? 1500) || 1500;
  const defaultRateWithoutFood = Number(settingsRecord.ipdRateWithoutFood ?? 1000) || 1000;

  const boardData = board.data as BoardDataWithOpdIds | undefined;
  const stats = boardData?.stats;

  const stagesMap = useMemo<Record<Stage, PatientRow[]>>(() => {
    const rawStages = boardData?.stages;
    if (rawStages) {
      return {
        registered: rawStages.registered ?? [],
        opd: rawStages.opd ?? [],
        ipd: rawStages.ipd ?? [],
        discharged: rawStages.discharged ?? [],
      };
    }

    const fallbackList = (patientsFallback.data ?? []) as PatientRow[];
    const grouped: Record<Stage, PatientRow[]> = {
      registered: [],
      opd: [],
      ipd: [],
      discharged: [],
    };
    for (const p of fallbackList) {
      const st = (p.stage in grouped ? p.stage : "registered") as Stage;
      grouped[st].push(p);
    }
    return grouped;
  }, [boardData, patientsFallback.data]);

  const allPatients = useMemo(() => {
    const seen = new Map<string, PatientRow>();
    for (const stage of STAGES) {
      for (const p of stagesMap[stage] ?? []) {
        if (!seen.has(p.id)) seen.set(p.id, p);
      }
    }
    return Array.from(seen.values());
  }, [stagesMap]);

  const patientsById = useMemo(
    () => new Map(allPatients.map((p) => [p.id, p])),
    [allPatients],
  );

  const counts = useMemo(() => {
    const today = todayISO();

    const registeredTodayMatches = allPatients.filter((p) =>
      isSameLocalDayAsToday(p.registeredAt, today),
    );

    const opdIds = boardData?.opdTodayPatientIds;
    const uniqueOpdIds = Array.isArray(opdIds) ? Array.from(new Set(opdIds)) : [];
    const opdTodayMatches =
      uniqueOpdIds.length > 0
        ? uniqueOpdIds.map((id) => patientsById.get(id)).filter((p): p is PatientRow => Boolean(p))
        : (stagesMap.opd ?? []).filter((p) => isSameLocalDayAsToday(p.updatedAt, today));

    const opdTodayPatientsCount =
      typeof stats?.opdToday === "number"
        ? stats.opdToday
        : uniqueOpdIds.length > 0
          ? uniqueOpdIds.length
          : opdTodayMatches.length > 0
            ? opdTodayMatches.length
            : stagesMap.opd.length;

    const opdVisitsTodayCount =
      typeof boardData?.todayOpdActivitiesCount === "number"
        ? boardData.todayOpdActivitiesCount
        : opdTodayPatientsCount;

    const ipdPatients = stagesMap.ipd ?? [];
    const dischargedPatients = stagesMap.discharged ?? [];
    const duePatients = allPatients
      .filter((p) => Number(p.due ?? 0) > 0)
      .sort((a, b) => Number(b.due ?? 0) - Number(a.due ?? 0));

    const totalSalesValue = Number(
      stats?.totalSales ?? stats?.netBilledTotal ?? stats?.totalBilled ?? 0,
    );

    return {
      registeredTodayCount: stats?.registeredToday ?? registeredTodayMatches.length,
      opdTodayCount: opdTodayPatientsCount,
      opdVisitsTodayCount,
      admittedNowCount: stats?.activeIpd ?? ipdPatients.length,
      dischargedCount: dischargedPatients.length,
      totalSales: totalSalesValue,
      duePatients,
      ipdPatients,
    };
  }, [boardData, stagesMap, allPatients, patientsById, stats]);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return allPatients.filter(
      (p) =>
        p.fullName.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.phone ?? "").toLowerCase().includes(q),
    );
  }, [allPatients, query]);

  function openStagePatients(stage: Stage) {
    setPendingPatientStage(stage);
    navigate(`/patients?stage=${stage}`);
  }

  function refresh() {
    utils.dashboard.clinic.invalidate();
    utils.patients.list.invalidate();
    utils.reports.packages.invalidate();
    utils.reports.clinicSummary.invalidate();
  }

  return (
    <CompactAppShell>
      <div className="space-y-2 text-[clamp(0.75rem,0.18vw+0.7rem,0.84rem)] sm:space-y-2.5">
        <div className="[&>div]:mb-0 [&>div]:pb-0 [&_h1]:text-[clamp(1rem,0.8vw+0.72rem,1.25rem)] [&_h1]:leading-tight [&_p]:text-[clamp(0.68rem,0.16vw+0.64rem,0.75rem)]">
          <PageHeader
            eyebrow="Clinic department"
            title="Patient board"
            subtitle={
              !canAct
                ? "Read-only view: click any box to open only that stage's patient list."
                : canEditPosted
                  ? "Click any box to open only that stage's patient list (Admin/Owner can edit or remove posted entries)."
                  : "Click any box to open only that stage's patient list (posted entries cannot be edited or deleted by Staff)."
            }
            action={
              canAct ? (
                <Button asChild size="sm" className="h-7 rounded-lg px-2.5 text-[0.68rem]">
                  <Link to="/patients/new">
                    <Plus className="size-3.5" /> Register patient
                  </Link>
                </Button>
              ) : undefined
            }
          />
        </div>

        <div className="flex items-center gap-1.5 border-b border-border pb-1.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "board"}
            onClick={() => handleTabChange("board")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[0.68rem] font-semibold transition-colors",
              activeTab === "board"
                ? "bg-primary text-primary-foreground"
                : "border border-border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <ClipboardList className="size-3.5" /> Board
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "report"}
            onClick={() => handleTabChange("report")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[0.68rem] font-semibold transition-colors",
              activeTab === "report"
                ? "bg-primary text-primary-foreground"
                : "border border-border bg-card text-muted-foreground hover:text-foreground",
            )}
          >
            <BarChart3 className="size-3.5" /> Report
          </button>
        </div>

        {activeTab === "report" ? (
          <ClinicReportTab currency={currency} />
        ) : (
          <>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6 sm:gap-2">
              <button
                type="button"
                onClick={() => openStagePatients("registered")}
                className="card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-sky-300 focus:outline-none focus:ring-2 focus:ring-sky-500/40 sm:p-2.5"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                      Registered today
                    </p>
                    <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                      {counts.registeredTodayCount}
                    </p>
                    <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                      {stats?.totalPatients ?? allPatients.length} patients in total
                    </p>
                  </div>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-sky-100 text-sky-700">
                    <UserPlus className="size-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-border/60 pt-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-sky-700">
                  <span>Registered list ({stagesMap.registered.length})</span>
                  <ArrowRight className="size-3 shrink-0" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => openStagePatients("opd")}
                className="card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-teal-300 focus:outline-none focus:ring-2 focus:ring-teal-500/40 sm:p-2.5"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                      In OPD today
                    </p>
                    <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                      {counts.opdTodayCount}
                    </p>
                    <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                      {counts.opdVisitsTodayCount}{" "}
                      {counts.opdVisitsTodayCount === 1 ? "activity" : "activities"} logged today
                    </p>
                  </div>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-teal-100 text-teal-700">
                    <Stethoscope className="size-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-border/60 pt-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-teal-700">
                  <span>OPD list ({stagesMap.opd.length})</span>
                  <ArrowRight className="size-3 shrink-0" />
                </div>
              </button>

              <div className="card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-amber-300 sm:p-2.5">
                <button
                  type="button"
                  onClick={() => openStagePatients("ipd")}
                  className="block w-full text-left focus:outline-none"
                >
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0">
                      <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                        Admitted now
                      </p>
                      <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                        {counts.admittedNowCount}
                      </p>
                      <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                        {stats?.admittedToday ?? 0} admitted today
                      </p>
                    </div>
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700">
                      <BedDouble className="size-3.5" />
                    </span>
                  </div>
                </button>

                <div className="mt-1.5 flex items-center justify-between gap-1.5 border-t border-border/60 pt-1">
                  <button
                    type="button"
                    onClick={() => openStagePatients("ipd")}
                    className="flex items-center gap-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-amber-700 hover:underline"
                  >
                    <span>IPD list ({stagesMap.ipd.length})</span>
                    <ArrowRight className="size-3 shrink-0" />
                  </button>
                  {canAct && counts.ipdPatients[0] && (
                    <button
                      type="button"
                      onClick={() => setDialog({ kind: "discharge", patient: counts.ipdPatients[0] })}
                      className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-1.5 py-0.5 text-[0.65rem] font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <ReceiptText className="size-3" /> Discharge
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => openStagePatients("discharged")}
                className="card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-emerald-300 focus:outline-none focus:ring-2 focus:ring-emerald-500/40 sm:p-2.5"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                      Discharged
                    </p>
                    <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                      {counts.dischargedCount}
                    </p>
                    <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                      {stats?.dischargedToday ?? 0} discharged today
                    </p>
                  </div>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700">
                    <CheckCircle2 className="size-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-border/60 pt-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-emerald-700">
                  <span>Discharged list ({stagesMap.discharged.length})</span>
                  <ArrowRight className="size-3 shrink-0" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigate("/billing")}
                className="card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-indigo-300 focus:outline-none focus:ring-2 focus:ring-indigo-500/40 sm:p-2.5"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                      Total sales
                    </p>
                    <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                      {money(counts.totalSales, currency)}
                    </p>
                    <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                      {money(stats?.receivedToday ?? 0, currency)} received today
                    </p>
                  </div>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700">
                    <ReceiptText className="size-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-border/60 pt-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-indigo-700">
                  <span>View billing</span>
                  <ArrowRight className="size-3 shrink-0" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => setDuesModalOpen(true)}
                className="col-span-2 card-soft flex flex-col justify-between bg-card p-2 text-left transition-colors hover:border-rose-300 focus:outline-none focus:ring-2 focus:ring-rose-500/40 sm:col-span-1 sm:p-2.5"
              >
                <div className="flex items-start justify-between gap-1.5">
                  <div className="min-w-0">
                    <p className="truncate text-[clamp(0.56rem,0.16vw+0.51rem,0.62rem)] font-bold tracking-wider text-muted-foreground uppercase">
                      Outstanding dues
                    </p>
                    <p className="mt-0.5 font-display text-[clamp(1rem,0.8vw+0.72rem,1.3rem)] leading-none font-bold tracking-tight text-foreground">
                      {money(stats?.totalDue ?? 0, currency)}
                    </p>
                    <p className="mt-0.5 truncate text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] text-muted-foreground">
                      {money(stats?.receivedToday ?? 0, currency)} received today
                    </p>
                  </div>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-rose-100 text-rose-700">
                    <Wallet className="size-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between border-t border-border/60 pt-1 text-[clamp(0.58rem,0.16vw+0.53rem,0.66rem)] font-semibold text-rose-700">
                  <span>View dues ({counts.duePatients.length})</span>
                  <ArrowRight className="size-3 shrink-0" />
                </div>
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by name, patient ID or phone…"
                className="h-9 rounded-lg pl-8 text-xs sm:text-sm"
                aria-label="Search patients"
              />
              {query.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {query.trim().length > 0 && (
              <div className="card-soft divide-y divide-border rounded-xl border border-border bg-card">
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-muted-foreground">
                    No matching patients found.
                  </div>
                ) : (
                  searchResults.map((p) => {
                    const meta = getStageMeta(p.stage);
                    const record = p as Record<string, any>;
                    const hasIncompletePkg = hasIncompleteOpdPackageForPatient(record);
                    const blockNewOpdPkg = hasIncompletePkg && p.stage !== "ipd";
                    const blockAdmitIpd = hasIncompletePkg;
                    const pkgHref = buildRegisterPackageHref({
                      patientId: p.id,
                      patientName: p.fullName,
                      returnTo: "/clinic",
                    });
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
                      >
                        <Link to={`/patients/${p.id}`} className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-display text-xs font-bold sm:text-sm">
                              {p.fullName}
                            </span>
                            <Pill tone={meta.tone} className="text-[0.65rem]">
                              {meta.short}
                            </Pill>
                          </div>
                          <p className="text-[0.7rem] text-muted-foreground">{p.code}</p>
                        </Link>
                        {canAct && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Button
                              asChild={!blockNewOpdPkg}
                              disabled={blockNewOpdPkg}
                              size="sm"
                              variant="outline"
                              title={
                                blockNewOpdPkg
                                  ? "Complete all days and issue OPD bill before registering a new package"
                                  : "Package"
                              }
                              className="h-7 rounded-lg px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {blockNewOpdPkg ? (
                                <span className="inline-flex items-center">
                                  <PackagePlus className="mr-1 size-3" /> Package
                                </span>
                              ) : (
                                <Link to={pkgHref}>
                                  <PackagePlus className="mr-1 size-3" /> Package
                                </Link>
                              )}
                            </Button>
                            {p.stage !== "discharged" && (
                              <Button
                                size="sm"
                                variant="outline"
                                className="h-7 rounded-lg px-2 text-xs"
                                onClick={() => setDialog({ kind: "opd", patient: p })}
                              >
                                OPD
                              </Button>
                            )}
                            {p.stage === "opd" && (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={blockAdmitIpd}
                                title={
                                  blockAdmitIpd
                                    ? "Complete the OPD package and issue OPD bill before admitting to IPD"
                                    : "Admit"
                                }
                                className="h-7 rounded-lg px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                                onClick={() => {
                                  if (!blockAdmitIpd) {
                                    setDialog({ kind: "admit", patient: p });
                                  }
                                }}
                              >
                                Admit
                              </Button>
                            )}
                            {p.stage === "ipd" && (
                              <Button
                                size="sm"
                                className="h-7 rounded-lg bg-rose-600 px-2 text-xs text-white hover:bg-rose-700"
                                onClick={() => setDialog({ kind: "discharge", patient: p })}
                              >
                                Discharge
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {board.isLoading && <SkeletonList rows={2} />}
            {board.isError && (
              <ErrorState message={board.error.message} onRetry={() => board.refetch()} />
            )}

            <PackageSessionTracker patientsById={patientsById} />
          </>
        )}

        {duesModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Outstanding dues patients"
            onClick={() => setDuesModalOpen(false)}
          >
            <div
              className="max-h-[85vh] w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-card shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <div>
                  <h2 className="font-display text-sm font-bold sm:text-base">Outstanding dues</h2>
                  <p className="text-xs text-muted-foreground">
                    Total due: {money(stats?.totalDue ?? 0, currency)} across{" "}
                    {counts.duePatients.length}{" "}
                    {counts.duePatients.length === 1 ? "patient" : "patients"}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="size-7 rounded-lg p-0"
                  onClick={() => setDuesModalOpen(false)}
                  aria-label="Close dues modal"
                >
                  <X className="size-4" />
                </Button>
              </div>

              <div className="max-h-[60vh] divide-y divide-border overflow-y-auto px-4 py-1">
                {counts.duePatients.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted-foreground">
                    No patients currently have outstanding dues.
                  </div>
                ) : (
                  counts.duePatients.map((p) => {
                    const meta = getStageMeta(p.stage);
                    const record = p as Record<string, any>;
                    const hasIncompletePkg = hasIncompleteOpdPackageForPatient(record);
                    const blockNewOpdPkg = hasIncompletePkg && p.stage !== "ipd";
                    const pkgHref = buildRegisterPackageHref({
                      patientId: p.id,
                      patientName: p.fullName,
                      returnTo: "/clinic",
                    });
                    return (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-2"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate font-display text-xs font-bold sm:text-sm">
                              {p.fullName}
                            </p>
                            <Pill tone={meta.tone} className="text-[0.65rem]">
                              {meta.short}
                            </Pill>
                          </div>
                          <p className="mt-0.5 text-[0.7rem] text-muted-foreground">
                            {p.code}
                            {p.phone ? ` · ${p.phone}` : ""}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-rose-600">
                            {money(Number(p.due ?? 0), currency)}
                          </span>
                          {canAct && (
                            <Button
                              asChild={!blockNewOpdPkg}
                              disabled={blockNewOpdPkg}
                              size="sm"
                              variant="ghost"
                              title={
                                blockNewOpdPkg
                                  ? "Complete all days and issue OPD bill before registering a new package"
                                  : "Package"
                              }
                              className="h-7 rounded-lg px-2 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              {blockNewOpdPkg ? (
                                <span>Package</span>
                              ) : (
                                <Link to={pkgHref} onClick={() => setDuesModalOpen(false)}>
                                  Package
                                </Link>
                              )}
                            </Button>
                          )}
                          <Button asChild size="sm" variant="outline" className="h-7 rounded-lg px-2 text-xs">
                            <Link
                              to={
                                p.lastBillId
                                  ? `/patients/${p.id}/bill/${p.lastBillId}`
                                  : `/patients/${p.id}`
                              }
                              onClick={() => setDuesModalOpen(false)}
                            >
                              {p.lastBillId ? "View bill" : "Open patient"}
                            </Link>
                          </Button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between border-t border-border bg-muted/30 px-4 py-2">
                <Button asChild variant="ghost" size="sm" className="h-7 rounded-lg text-xs">
                  <Link to="/billing" onClick={() => setDuesModalOpen(false)}>
                    Open Billing page
                  </Link>
                </Button>
                <Button size="sm" className="h-7 rounded-lg text-xs" onClick={() => setDuesModalOpen(false)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        )}

        {canAct && dialog?.kind === "opd" && (
          <OpdDialog
            open
            onClose={() => setDialog(null)}
            patientId={dialog.patient.id}
            patientName={dialog.patient.fullName}
            currency={currency}
            onDone={refresh}
          />
        )}
        {canAct && dialog?.kind === "admit" && (
          <AdmitDialog
            open
            onClose={() => setDialog(null)}
            patientId={dialog.patient.id}
            patientName={dialog.patient.fullName}
            currency={currency}
            defaultRateWithFood={defaultRateWithFood}
            defaultRateWithoutFood={defaultRateWithoutFood}
            onDone={refresh}
          />
        )}
        {canAct && dialog?.kind === "discharge" && (
          <DischargeDialog
            open
            onClose={() => setDialog(null)}
            patientId={dialog.patient.id}
            patientName={dialog.patient.fullName}
            currency={currency}
            admittedAt={dialog.patient.admission?.admittedAt ?? null}
            ratePerDay={dialog.patient.admission?.ratePerDay ?? 0}
            foodIncluded={dialog.patient.admission?.foodIncluded ?? false}
            foodRatePerDay={dialog.patient.admission?.foodRatePerDay ?? 0}
            opdTotal={dialog.patient.opdFeeTotal}
            onDone={(billId) => {
              refresh();
              navigate(`/patients/${dialog.patient.id}/bill/${billId}`);
            }}
          />
        )}
      </div>
    </CompactAppShell>
  );
}