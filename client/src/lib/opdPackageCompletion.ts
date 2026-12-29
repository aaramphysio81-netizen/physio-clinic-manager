// File: lib/opdPackageCompletion.ts
import {
  computePackageSessions,
  parsePackageSessionsFromName,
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
  totalSessions: number;
  sessionsCompleted: number;
  sessionsRemaining: number;
  allSessionsCompleted: boolean;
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
    const opdBills = billsList.filter(isOpdBillRecord);

    const items: EvaluatedPackage[] = validPackages.map((pkg, idx) => {
      const name =
        String(pkg.packageName ?? pkg.name ?? pkg.title ?? "OPD Package").trim() ||
        "OPD Package";

      const rawTotal = Number(
        pkg.totalSessions ??
          pkg.sessionsIncluded ??
          pkg.daysIncluded ??
          pkg.days ??
          pkg.totalDays ??
          parsePackageSessionsFromName(name) ??
          1,
      );
      const totalSessions = Math.max(
        1,
        Math.floor(Number.isFinite(rawTotal) && rawTotal > 0 ? rawTotal : 1),
      );

      const rawCompleted =
        pkg.sessionsCompleted ??
        pkg.completedSessions ??
        pkg.daysCompleted ??
        pkg.completedDays ??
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

      const pkgId = pkg.packageId ?? pkg.id ?? pkg.key;
      const startMs = startDate ? new Date(String(startDate)).getTime() : null;
      const completedSessionCount = new Set(
        visitsList
          .filter((visit) => {
            if (visit.sessionNumber != null) {
              return pkgId != null && String(visit.packageId ?? "") === String(pkgId);
            }
            if (
              visit.packageId != null ||
              !Boolean(visit.hasServices ?? visit.servicesSelected)
            ) {
              return false;
            }
            const visitDate = new Date(
              String(visit.visitAt ?? visit.visitDate ?? ""),
            ).getTime();
            return (
              Number.isFinite(visitDate) &&
              (startMs === null || !Number.isFinite(startMs) || visitDate >= startMs)
            );
          })
          .map((visit, visitIndex) => String(visit.id ?? `visit-${visitIndex}`)),
      ).size;
      const computed = computePackageSessions({
        totalSessions,
        baseCompleted,
        completedSessionCount,
      });

      const sessionsCompleted = Math.min(
        totalSessions,
        Math.max(0, Number(computed.sessionsCompleted ?? 0)),
      );
      const sessionsRemaining = Math.max(0, totalSessions - sessionsCompleted);
      const allSessionsCompleted =
        sessionsRemaining === 0 && sessionsCompleted >= totalSessions;

      const pkgStartDateStr = toDateOnly(startDate);
      const opdCompletedBillClicked = hasOpdCompletionOrBillClick({
        pkg,
        opdBills,
        allPackagesCount: validPackages.length,
        pkgStartDateStr,
        flags: safeParams.flags,
      });

      // Strictly completed only when all package sessions are complete and the OPD bill is issued.
      const isCompleted = allSessionsCompleted && opdCompletedBillClicked;
      const awaitingOpdBill = allSessionsCompleted && !opdCompletedBillClicked;

      const percent = allSessionsCompleted
        ? 100
        : Math.min(
            100,
            Math.max(0, Math.round((sessionsCompleted / totalSessions) * 100)),
          );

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
        totalSessions,
        sessionsCompleted,
        sessionsRemaining,
        allSessionsCompleted,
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