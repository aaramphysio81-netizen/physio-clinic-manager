// File: lib/opdPackageCompletion.ts
import {
  computePackageServiceDays,
  parsePackageDaysFromName,
  todayISO,
} from "@shared/clinic";

export type PackageCompletionStatus =
  | "active"
  | "expiring"
  | "awaiting_opd_bill"
  | "completed";

export type EvaluatedPackage = {
  key: string;
  name: string;
  lastVisitAt: string | null;
  totalDays: number;
  daysCompleted: number;
  daysRemaining: number;
  allDaysCompleted: boolean;
  opdCompletedBillClicked: boolean;
  isCompleted: boolean;
  awaitingOpdBill: boolean;
  percent: number;
  status: PackageCompletionStatus;
};

export type EvaluatedPackageSummary = {
  items: EvaluatedPackage[];
  incompleteItems: EvaluatedPackage[];
  hasIncompletePackage: boolean;
};

function toDateOnly(value: unknown): string | null {
  if (!value) return null;
  try {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value.toISOString().slice(0, 10);
    }
    const str = String(value).trim();
    if (!str) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      return str.slice(0, 10);
    }
    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  } catch {
    // ignore malformed date values
  }
  return null;
}

function isOpdBillRecord(bill: Record<string, any>): boolean {
  if (!bill || typeof bill !== "object") return false;
  const hasRef = Boolean(
    bill.id ?? bill.billId ?? bill.billNo ?? bill.billNumber ?? bill.issuedAt,
  );
  if (!hasRef) return false;

  const kind = String(bill.billType ?? bill.type ?? bill.category ?? "")
    .trim()
    .toLowerCase();
  if (kind === "ipd") return false;
  if (kind === "opd" || kind === "package") return true;
  return !bill.admissionId;
}

function hasOpdCompletionOrBillClick(params: {
  pkg: Record<string, any>;
  opdBills: Array<Record<string, any>>;
  allPackagesCount: number;
  pkgStartDateStr: string | null;
  flags?: {
    opdCompleted?: boolean;
    opdBilled?: boolean;
    packageCompleted?: boolean;
    stage?: string;
  };
}): boolean {
  const { pkg, opdBills, allPackagesCount, pkgStartDateStr, flags } = params;

  // 1. Package-level explicit completion or billing markers
  if (
    Boolean(
      pkg.opdCompleted ||
        pkg.opdBilled ||
        pkg.packageCompleted ||
        pkg.billId ||
        pkg.billedAt ||
        pkg.completedAt,
    )
  ) {
    return true;
  }

  const pkgId = pkg.id ?? pkg.packageId;
  if (opdBills.length === 0) return false;

  // 2. Direct link between an OPD bill and this specific package
  const matchedByPackageId = opdBills.some(
    (bill) =>
      pkgId != null &&
      bill.packageId != null &&
      String(bill.packageId) === String(pkgId),
  );
  if (matchedByPackageId) {
    return true;
  }

  // 3. Fallback when there is only 1 package and 1 OPD bill without a packageId
  if (
    allPackagesCount === 1 &&
    opdBills.length === 1 &&
    opdBills[0].packageId == null &&
    Boolean(flags?.opdCompleted || flags?.opdBilled || flags?.packageCompleted)
  ) {
    const billDateStr = toDateOnly(
      opdBills[0].issuedAt ?? opdBills[0].billedAt ?? opdBills[0].createdAt,
    );
    if (!pkgStartDateStr || !billDateStr || billDateStr >= pkgStartDateStr) {
      return true;
    }
  }

  return false;
}

export function evaluateOpdPackageCompletion(params?: {
  packagesList?: Array<Record<string, any>> | null;
  visitsList?: Array<Record<string, any>> | null;
  billsList?: Array<Record<string, any>> | null;
  fallbackStartDate?: unknown;
  flags?: {
    opdCompleted?: boolean;
    opdBilled?: boolean;
    packageCompleted?: boolean;
    stage?: string;
  };
  todayStr?: string;
}): EvaluatedPackageSummary {
  try {
    const safeParams = params ?? {};
    const validPackages = Array.isArray(safeParams.packagesList)
      ? safeParams.packagesList.filter(
          (pkg): pkg is Record<string, any> => Boolean(pkg && typeof pkg === "object"),
        )
      : [];
    const visitsList = Array.isArray(safeParams.visitsList) ? safeParams.visitsList : [];
    const billsList = Array.isArray(safeParams.billsList) ? safeParams.billsList : [];
    const todayStr = safeParams.todayStr || todayISO();

    const opdBills = billsList.filter(isOpdBillRecord);

    const items: EvaluatedPackage[] = validPackages.map((pkg, idx) => {
      const name =
        String(pkg.packageName ?? pkg.name ?? pkg.title ?? "OPD Package").trim() ||
        "OPD Package";

      const rawTotal = Number(
        pkg.totalDays ??
          pkg.sessionsIncluded ??
          pkg.totalSessions ??
          pkg.daysIncluded ??
          pkg.days ??
          parsePackageDaysFromName(name) ??
          1,
      );
      const totalDays = Math.max(
        1,
        Math.floor(Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 1),
      );

      const rawCompleted =
        pkg.daysCompleted ??
        pkg.completedDays ??
        pkg.sessionsCompleted ??
        pkg.completedSessions ??
        pkg.usedDays ??
        pkg.usedSessions;

      const baseCompleted =
        rawCompleted != null && Number.isFinite(Number(rawCompleted))
          ? Math.max(0, Math.floor(Number(rawCompleted)))
          : 0;

      const startDate =
        pkg.startDate ??
        pkg.startedAt ??
        pkg.lastVisitAt ??
        pkg.createdAt ??
        visitsList[0]?.visitAt ??
        visitsList[0]?.visitDate ??
        safeParams.fallbackStartDate ??
        null;

      const serviceVisitDataAvailable = visitsList.some(
        (visit) => "hasServices" in visit || "servicesSelected" in visit,
      );
      const serviceDates = serviceVisitDataAvailable
        ? visitsList
            .filter((visit) => Boolean(visit.hasServices ?? visit.servicesSelected))
            .map((visit) => visit.visitAt ?? visit.visitDate)
        : undefined;
      const computed = computePackageServiceDays({
        totalDays,
        baseCompleted,
        serviceDates,
        startDate,
        todayStr,
      });

      const daysCompleted = Math.min(
        totalDays,
        Math.max(0, Number(computed.daysCompleted ?? 0)),
      );
      const daysRemaining = Math.max(0, totalDays - daysCompleted);
      const allDaysCompleted = daysRemaining === 0 && daysCompleted >= totalDays;

      const pkgStartDateStr = toDateOnly(startDate);
      const opdCompletedBillClicked = hasOpdCompletionOrBillClick({
        pkg,
        opdBills,
        allPackagesCount: validPackages.length,
        pkgStartDateStr,
        flags: safeParams.flags,
      });

      // Strictly completed ONLY when all package days are completed AND OPD bill/completion is issued
      const isCompleted = allDaysCompleted && opdCompletedBillClicked;
      const awaitingOpdBill = allDaysCompleted && !opdCompletedBillClicked;

      const percent = allDaysCompleted
        ? 100
        : Math.min(100, Math.max(0, Math.round((daysCompleted / totalDays) * 100)));

      const status: PackageCompletionStatus = isCompleted
        ? "completed"
        : awaitingOpdBill
          ? "awaiting_opd_bill"
          : computed.status === "expiring"
            ? "expiring"
            : "active";

      return {
        key: String(pkg.id ?? pkg.packageId ?? `${name}-${idx}`),
        name,
        lastVisitAt: toDateOnly(startDate),
        totalDays,
        daysCompleted,
        daysRemaining,
        allDaysCompleted,
        opdCompletedBillClicked,
        isCompleted,
        awaitingOpdBill,
        percent,
        status,
      };
    });

    const incompleteItems = items.filter((item) => !item.isCompleted);

    return {
      items,
      incompleteItems,
      hasIncompletePackage: incompleteItems.length > 0,
    };
  } catch {
    return {
      items: [],
      incompleteItems: [],
      hasIncompletePackage: false,
    };
  }
}