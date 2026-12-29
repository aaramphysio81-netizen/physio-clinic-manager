// File: shared/clinic.ts
// Shared clinic domain logic — used by BOTH the server (bill calculation on
// discharge) and the client (live previews, badges, formatting). Keeping the
// money math in one place is what stops the printed bill from drifting away
// from what the dashboard shows.

export const STAGES = ["registered", "opd", "ipd", "discharged"] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_META: Record<
  Stage,
  { label: string; short: string; hint: string; tone: string; dot: string }
> = {
  registered: {
    label: "Registered",
    short: "Registered",
    hint: "New patients waiting to be sent to OPD or IPD",
    tone: "bg-sky-50 text-sky-700 ring-sky-200",
    dot: "bg-sky-500",
  },
  opd: {
    label: "OPD · In treatment",
    short: "OPD",
    hint: "Patients receiving immediate treatment",
    tone: "bg-teal-50 text-teal-700 ring-teal-200",
    dot: "bg-teal-500",
  },
  ipd: {
    label: "IPD · Admitted",
    short: "IPD",
    hint: "Admitted in-patients, days counted live",
    tone: "bg-amber-50 text-amber-700 ring-amber-200",
    dot: "bg-amber-500",
  },
  discharged: {
    label: "Discharged",
    short: "Discharged",
    hint: "Treatment finished, bill issued",
    tone: "bg-rose-50 text-rose-700 ring-rose-200",
    dot: "bg-rose-500",
  },
};

export const PAYMENT_METHODS = ["cash", "card", "upi", "bank", "other"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cash: "Cash",
  card: "Card",
  upi: "UPI / QR",
  bank: "Bank transfer",
  other: "Other",
};

export const EXPENSE_CATEGORIES = [
  "Rent",
  "Salaries",
  "Utilities",
  "Medical supplies",
  "Equipment",
  "Maintenance",
  "Marketing",
  "Transport",
  "Other",
] as const;

function safeNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

export function round2(n: number): number {
  const v = safeNum(n, 0);
  // Binary floats make 1.005 * 100 land on 100.49999999999999, which rounds
  // DOWN and loses a paisa. Nudging by a relative epsilon before rounding is
  // what makes half-up behave the way a cashier expects.
  const scaled = v * 100;
  const nudged = scaled + (scaled >= 0 ? 1e-9 : -1e-9);
  return Math.round(nudged) / 100;
}

const MS_PER_DAY = 86_400_000;

function toDayUtcMs(isoOrDate: unknown): number | null {
  if (!isoOrDate) return null;
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return null;
    return Date.UTC(isoOrDate.getFullYear(), isoOrDate.getMonth(), isoOrDate.getDate());
  }
  const trimmed = String(isoOrDate).trim();
  if (!trimmed) return null;
  const ymdMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (ymdMatch) {
    return Date.UTC(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Days charged for an admission, from the admission date to the discharge date.
 * Calendar days (not 24-hour blocks), minimum 1 — a patient admitted and
 * discharged the same day is charged one day, which is how clinics bill it.
 */
export function billingDays(admittedAt: string, dischargedAt: string): number {
  const a = toDayUtcMs(admittedAt);
  const d = toDayUtcMs(dischargedAt);
  if (a === null || d === null) return 1;
  return Math.max(1, Math.round((d - a) / MS_PER_DAY));
}

export type BillInput = {
  days: number;
  ratePerDay: number;
  foodIncluded: boolean;
  foodRatePerDay: number;
  opdFee: number;
  otherCharges: number;
  discount: number;
};

export type BillTotals = {
  roomTotal: number;
  foodTotal: number;
  subtotal: number;
  total: number;
};

/** Room + food + OPD + other, minus discount. Never negative. */
export function calcBill(input: BillInput): BillTotals {
  const days = Math.max(0, safeNum(input.days, 0));
  const ratePerDay = Math.max(0, safeNum(input.ratePerDay, 0));
  const foodRatePerDay = Math.max(0, safeNum(input.foodRatePerDay, 0));
  const opdFee = Math.max(0, safeNum(input.opdFee, 0));
  const otherCharges = Math.max(0, safeNum(input.otherCharges, 0));
  const discount = Math.max(0, safeNum(input.discount, 0));

  const roomTotal = round2(days * ratePerDay);
  const foodTotal = input.foodIncluded ? round2(days * foodRatePerDay) : 0;
  const subtotal = round2(roomTotal + foodTotal + opdFee + otherCharges);
  const total = round2(Math.max(0, subtotal - discount));
  return { roomTotal, foodTotal, subtotal, total };
}

/** Money left after the receipts recorded against a bill. */
export function dueOf(total: number, paid: number): number {
  const cleanTotal = Math.max(0, round2(safeNum(total, 0)));
  const cleanPaid = Math.max(0, round2(safeNum(paid, 0)));
  return round2(Math.max(0, cleanTotal - cleanPaid));
}

export type BillStatus = "paid" | "partial" | "unpaid";

export function billStatus(total: number, paid: number): BillStatus {
  const t = Math.max(0, round2(safeNum(total, 0)));
  const p = Math.max(0, round2(safeNum(paid, 0)));
  if (t <= 0) return "paid";
  if (p >= t - 0.005) return "paid";
  if (p > 0) return "partial";
  return "unpaid";
}

export const BILL_STATUS_META: Record<BillStatus, { label: string; tone: string }> = {
  paid: { label: "Paid", tone: "bg-emerald-50 text-emerald-700 ring-emerald-200" },
  partial: { label: "Part paid", tone: "bg-amber-50 text-amber-700 ring-amber-200" },
  unpaid: { label: "Unpaid", tone: "bg-rose-50 text-rose-700 ring-rose-200" },
};

const SYMBOL: Record<string, string> = {
  NPR: "Rs.",
  INR: "₹",
  USD: "$",
  EUR: "€",
  GBP: "£",
  AED: "AED ",
  PKR: "Rs.",
  BDT: "৳",
  LKR: "Rs.",
};

export function money(amount: number, currency = "NPR"): string {
  const n = round2(safeNum(amount, 0));
  const symbol = SYMBOL[currency] ?? `${currency} `;
  const abs = Math.abs(n);
  const fixed =
    abs < 1 && abs !== 0
      ? abs.toFixed(2)
      : abs.toLocaleString("en-US", { maximumFractionDigits: 2 });
  return `${n < 0 ? "-" : ""}${symbol}${fixed}`;
}

export function todayISO(d = new Date()): string {
  const validDate = d instanceof Date && !Number.isNaN(d.getTime()) ? d : new Date();
  const y = validDate.getFullYear();
  const m = String(validDate.getMonth() + 1).padStart(2, "0");
  const day = String(validDate.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ── Nepali (Bikram Sambat / BS) date helpers ──────────────────────────────

export const BS_MONTH_DAYS: Record<
  number,
  readonly [number, number, number, number, number, number, number, number, number, number, number, number]
> = {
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

export const BS_YEARS = Object.keys(BS_MONTH_DAYS).map(Number);

export const BS_MONTHS_EN = [
  "Baisakh",
  "Jestha",
  "Ashadh",
  "Shrawan",
  "Bhadra",
  "Ashwin",
  "Kartik",
  "Mangsir",
  "Poush",
  "Magh",
  "Falgun",
  "Chaitra",
] as const;

export const BS_MONTHS_NE = [
  "बैशाख",
  "जेठ",
  "असार",
  "साउन",
  "भदौ",
  "असोज",
  "कार्तिक",
  "मंसिर",
  "पुष",
  "माघ",
  "फागुन",
  "चैत",
] as const;

const NEPALI_DIGITS = ["०", "१", "२", "३", "४", "५", "६", "७", "८", "९"];
const ANCHOR_BS_YEAR = 2080;
const ANCHOR_AD_UTC_MS = Date.UTC(2023, 3, 14);

function parseAdToUtcMidnightMs(input: string | Date): number | null {
  return toDayUtcMs(input);
}

export function adToBs(input: string | Date) {
  const targetMs = parseAdToUtcMidnightMs(input);
  if (targetMs === null) return null;

  let diffDays = Math.floor((targetMs - ANCHOR_AD_UTC_MS) / MS_PER_DAY);
  let year = ANCHOR_BS_YEAR;

  if (diffDays >= 0) {
    diffDays = Math.max(0, diffDays - 1);
    while (BS_MONTH_DAYS[year]) {
      const daysInYear = BS_MONTH_DAYS[year].reduce((a, b) => a + b, 0);
      if (diffDays < daysInYear) break;
      diffDays -= daysInYear;
      year += 1;
    }
    const months = BS_MONTH_DAYS[year];
    if (!months) return null;

    let monthIndex = 0;
    while (monthIndex < 11 && diffDays >= months[monthIndex]) {
      diffDays -= months[monthIndex];
      monthIndex += 1;
    }

    return {
      year,
      month: monthIndex + 1,
      day: diffDays + 1,
      monthNameEn: BS_MONTHS_EN[monthIndex],
      monthNameNe: BS_MONTHS_NE[monthIndex],
    };
  }

  let remaining = Math.abs(diffDays);
  while (remaining > 0) {
    year -= 1;
    const months = BS_MONTH_DAYS[year];
    if (!months) return null;
    const daysInYear = months.reduce((a, b) => a + b, 0);
    if (remaining <= daysInYear) {
      let dayFromEnd = remaining;
      for (let m = 11; m >= 0; m -= 1) {
        if (dayFromEnd <= months[m]) {
          return {
            year,
            month: m + 1,
            day: months[m] - dayFromEnd + 1,
            monthNameEn: BS_MONTHS_EN[m],
            monthNameNe: BS_MONTHS_NE[m],
          };
        }
        dayFromEnd -= months[m];
      }
    }
    remaining -= daysInYear;
  }

  return null;
}

/** Convert a Bikram Sambat (BS) date to an AD ISO string `YYYY-MM-DD`. */
export function bsToAd(year: number, month: number, day: number): string | null {
  const targetMonths = BS_MONTH_DAYS[year];
  if (!targetMonths || month < 1 || month > 12) return null;
  const maxDay = targetMonths[month - 1];
  const clampedDay = Math.min(Math.max(1, Math.floor(safeNum(day, 1))), maxDay);

  let diffDays = 0;
  if (year >= ANCHOR_BS_YEAR) {
    for (let y = ANCHOR_BS_YEAR; y < year; y += 1) {
      const m = BS_MONTH_DAYS[y];
      if (!m) return null;
      diffDays += m.reduce((a, b) => a + b, 0);
    }
  } else {
    for (let y = year; y < ANCHOR_BS_YEAR; y += 1) {
      const m = BS_MONTH_DAYS[y];
      if (!m) return null;
      diffDays -= m.reduce((a, b) => a + b, 0);
    }
  }

  for (let i = 0; i < month - 1; i += 1) {
    diffDays += targetMonths[i];
  }
  diffDays += clampedDay - 1;
  if (year >= ANCHOR_BS_YEAR) {
    diffDays += 1;
  }

  const adDate = new Date(ANCHOR_AD_UTC_MS + diffDays * MS_PER_DAY);
  const y = adDate.getUTCFullYear();
  const m = String(adDate.getUTCMonth() + 1).padStart(2, "0");
  const d = String(adDate.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Convert a BS date range into inclusive AD start/end ISO strings (`YYYY-MM-DD`). */
export function bsRangeToAd(
  start: { year: number; month: number; day: number },
  end: { year: number; month: number; day: number },
): { fromAd: string | null; toAd: string | null } {
  return {
    fromAd: bsToAd(start.year, start.month, start.day),
    toAd: bsToAd(end.year, end.month, end.day),
  };
}

/** Returns the 1 Shrawan (month 4, day 1) AD start date for a BS fiscal year code like "2084/85". */
export function fiscalYearStartAd(fyCode: string, fallbackAd = todayISO()): string {
  const bsStartYear = Number(String(fyCode).split("/")[0]);
  if (!Number.isFinite(bsStartYear)) return fallbackAd;
  return bsToAd(bsStartYear, 4, 1) ?? `${bsStartYear - 57}-07-17`;
}

export function toNepaliDigits(value: string | number): string {
  return String(value).replace(/\d/g, (d) => NEPALI_DIGITS[Number(d)] ?? d);
}

export function formatNepaliDate(
  input: string | Date | null | undefined,
  opts: { script?: "en" | "ne"; withBsSuffix?: boolean } = {},
): string {
  if (!input) return "—";
  const bs = adToBs(input);
  if (!bs) return typeof input === "string" ? input : "—";

  if (opts.script === "ne") {
    const base = `${toNepaliDigits(bs.day)} ${bs.monthNameNe} ${toNepaliDigits(bs.year)}`;
    return opts.withBsSuffix ? `${base} वि.सं.` : base;
  }

  const base = `${String(bs.day).padStart(2, "0")} ${bs.monthNameEn} ${bs.year}`;
  return opts.withBsSuffix ? `${base} BS` : base;
}

/** Formats any date across the clinic in Nepali Calendar (BS), e.g. `20 Mangsir 2083`. */
export function formatDate(value: unknown): string {
  if (!value) return "—";
  if (typeof value === "string" || value instanceof Date) {
    return formatNepaliDate(value);
  }
  return "—";
}

/** Formats date + time in Nepali Calendar (BS), e.g. `20 Mangsir 2083 · 09:55`. */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value) : value;
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return "—";
  const bs = adToBs(d);
  const datePart = bs
    ? `${String(bs.day).padStart(2, "0")} ${bs.monthNameEn} ${bs.year}`
    : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  const timePart = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return `${datePart} · ${timePart}`;
}

/** Whole days from an admission date until today (live day counter). */
export function liveDays(admittedAt: string): number {
  return billingDays(admittedAt, todayISO());
}

// ── OPD Package Progress & Lock Rules ─────────────────────────────────────

export type ActivePackageStatus = {
  hasIncompletePackage: boolean;
  activePackageId: string | null;
  activePackageName: string | null;
  completedSessions: number;
  totalSessions: number;
  remainingSessions: number;
};

export function parsePackageSessionsFromName(name: string): number {
  const match = String(name || "").match(/(\d+)\s*[- ]?\s*(?:sessions?|days?|d)\b/i);
  return match ? Number(match[1]) : 0;
}

export function formatPackageSessionName(name?: string | null, sessions?: number | null): string {
  const rawName = String(name ?? "").trim();
  const inlineCount = parsePackageSessionsFromName(rawName);
  const sessionCount =
    typeof sessions === "number" && Number.isFinite(sessions) && sessions > 0
      ? Math.floor(sessions)
      : inlineCount > 0
        ? inlineCount
        : /\bsingle\s*session\b/i.test(rawName)
          ? 1
          : null;
  const baseName =
    rawName
      .replace(/\s*[-–—·|]*\s*\d+\s*[- ]*(?:sessions?|days?|d)\b/gi, "")
      .replace(/\s*\(\s*\d+\s*[- ]*(?:sessions?|days?|d)\s*\)/gi, "")
      .trim() || "Package name";

  return sessionCount
    ? `${baseName} - ${sessionCount} ${sessionCount === 1 ? "session" : "sessions"}`
    : baseName;
}

/** Counts completed OPD sessions, independent of the dates they occurred on. */
export function computePackageSessions({
  totalSessions,
  baseCompleted = 0,
  completedSessionCount,
}: {
  totalSessions: number;
  baseCompleted?: number;
  completedSessionCount?: number;
}): {
  sessionsCompleted: number;
  sessionsRemaining: number;
  isCompleted: boolean;
  status: "active" | "expiring" | "completed";
} {
  const safeBase = Math.max(0, safeNum(baseCompleted, 0));
  const safeTotal = totalSessions > 0 ? totalSessions : Math.max(1, safeBase || 1);
  const sessionsCompleted = Math.min(
    safeTotal,
    Math.max(safeBase, Math.max(0, safeNum(completedSessionCount ?? safeBase, 0))),
  );
  const sessionsRemaining = Math.max(0, safeTotal - sessionsCompleted);
  const isCompleted = sessionsRemaining === 0;
  const status = isCompleted
    ? "completed"
    : sessionsRemaining <= 2
      ? "expiring"
      : "active";

  return { sessionsCompleted, sessionsRemaining, isCompleted, status };
}

/**
 * Checks whether a patient currently has an incomplete OPD package.
 * - Blocks assigning another package while `hasIncompletePackage` is true.
 * - Blocks issuing a bill for the package until `remainingSessions === 0`.
 */
export function getPatientPackageStatus(
  packages: Array<Record<string, any>>,
  opdVisits: Array<Record<string, any>> = [],
  fallbackStartDate?: unknown,
  _todayStr: string = todayISO(),
): ActivePackageStatus {
  for (let idx = 0; idx < packages.length; idx += 1) {
    const pkg = packages[idx];
    const pkgName = String(pkg.packageName ?? pkg.name ?? "OPD Package");
    const totalSessions = safeNum(
      pkg.sessionsIncluded ??
        pkg.totalSessions ??
        pkg.daysIncluded ??
        pkg.days ??
        pkg.totalDays ??
        parsePackageSessionsFromName(pkgName),
      0,
    );
    const completedRaw =
      pkg.sessionsCompleted ??
      pkg.completedSessions ??
      pkg.completedDays ??
      pkg.daysCompleted ??
      pkg.usedSessions ??
      pkg.usedDays ??
      0;
    const baseCompleted =
      completedRaw != null ? safeNum(completedRaw, 0) : 0;
    const startDate =
      pkg.startedAt ??
      pkg.startDate ??
      pkg.lastVisitAt ??
      pkg.createdAt ??
      (idx === 0 ? opdVisits[0]?.visitDate : undefined) ??
      fallbackStartDate;

    const packageId = pkg.packageId ?? pkg.id;
    const startMs = toDayUtcMs(startDate);
    const completedSessionCount = new Set(
      opdVisits
        .filter((visit) => {
          if (visit.sessionNumber != null) {
            return packageId != null && String(visit.packageId ?? "") === String(packageId);
          }
          if (
            visit.packageId != null ||
            !Boolean(visit.hasServices ?? visit.servicesSelected)
          ) {
            return false;
          }
          const visitMs = toDayUtcMs(visit.visitAt ?? visit.visitDate);
          return visitMs !== null && (startMs === null || visitMs >= startMs);
        })
        .map((visit, visitIndex) => String(visit.id ?? `visit-${visitIndex}`)),
    ).size;
    const progress = computePackageSessions({
      totalSessions,
      baseCompleted,
      completedSessionCount,
    });

    if (!progress.isCompleted) {
      return {
        hasIncompletePackage: true,
        activePackageId: (pkg.packageId ?? pkg.id) != null ? String(pkg.packageId ?? pkg.id) : null,
        activePackageName: pkgName,
        completedSessions: progress.sessionsCompleted,
        totalSessions:
          totalSessions > 0 ? totalSessions : Math.max(1, progress.sessionsCompleted),
        remainingSessions: progress.sessionsRemaining,
      };
    }
  }

  return {
    hasIncompletePackage: false,
    activePackageId: null,
    activePackageName: null,
    completedSessions: 0,
    totalSessions: 0,
    remainingSessions: 0,
  };
}