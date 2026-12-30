// File: src/lib/visitWiseHistory.ts
import { formatDate, money } from "@shared/clinic";
import { evaluateOpdPackageCompletion } from "@/lib/opdPackageCompletion";

export const VISITOR_FOOD_MARKER = "[VISITOR_FOOD]";

export type VisitCycleKind = "opd" | "ipd" | "general";

export type VisitDetailEntry = {
  label: string;
  meta?: string;
  amount?: number;
  date?: unknown;
};

export type VisitPackageSummary = {
  name: string;
  sessionsCompleted: number;
  totalSessions: number;
  sessionsRemaining: number;
  statusText: string;
  isCompleted: boolean;
};

export type VisitBillSummary = {
  id?: string;
  billNo: string;
  total: number;
  issuedAt: unknown;
};

export type VisitReceiptSummary = {
  id?: string;
  amount: number;
  method: string;
  note?: string;
  receivedAt: unknown;
};

export type VisitAdmissionSummary = {
  roomLabel: string;
  days: number;
  ratePerDay: number;
  foodIncluded: boolean;
  foodRatePerDay: number;
  notes: string;
};

export type VisitHistoryGroup = {
  visitNumber: number;
  kind: VisitCycleKind;
  startAt: unknown;
  endAt: unknown | null;
  statusLabel: string;
  details: string[];
  packages: VisitPackageSummary[];
  sessions: VisitDetailEntry[];
  bills: VisitBillSummary[];
  receipts: VisitReceiptSummary[];
  admissionInfo?: VisitAdmissionSummary;
  visitBilledTotal: number;
  visitReceivedTotal: number;
};

export type BuildVisitWiseHistoryInput = {
  patient?: Record<string, any> | null;
  opdVisits?: Array<Record<string, any>> | null;
  packagesList?: Array<Record<string, any>> | null;
  admissionsList?: Array<Record<string, any>> | null;
  billsList?: Array<Record<string, any>> | null;
  receiptsList?: Array<Record<string, any>> | null;
  currency?: string;
};

function safeArray<T = Record<string, any>>(val: unknown): T[] {
  return Array.isArray(val) ? (val as T[]) : [];
}

function resolveDateValue(...candidates: unknown[]): unknown {
  for (const c of candidates) {
    if (c === null || c === undefined || c === "") continue;
    if (c instanceof Date && !Number.isNaN(c.getTime())) return c;
    const str = String(c).trim();
    if (!str) continue;
    const ms = new Date(str).getTime();
    if (Number.isFinite(ms)) return c;
  }
  return null;
}

function safeFormatDate(val: unknown): string {
  if (!val) return "—";
  try {
    return formatDate(val as any);
  } catch {
    return String(val);
  }
}

function toTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  const ms = new Date(String(value)).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

function estimateAdmissionDays(admittedAt: unknown, dischargedAt?: unknown): number {
  const startMs = toTimestampMs(admittedAt);
  if (!startMs) return 1;
  const endMs = dischargedAt ? toTimestampMs(dischargedAt) : Date.now();
  const effectiveEnd = endMs > startMs ? endMs : startMs;
  return Math.max(1, Math.ceil((effectiveEnd - startMs) / (1000 * 60 * 60 * 24)));
}

function normalizeDedupKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(additional service|services?|package|session|opd|ipd|status)\b[:\s-]*/g, "")
    .replace(/[·|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesKnownPackageName(text: string, knownNames: Set<string>): boolean {
  const lower = text.toLowerCase();
  for (const name of knownNames) {
    if (name && lower.includes(name)) return true;
  }
  return false;
}

export function buildVisitWiseHistory({
  patient,
  opdVisits,
  packagesList,
  admissionsList,
  billsList,
  receiptsList,
  currency = "NPR",
}: BuildVisitWiseHistoryInput): VisitHistoryGroup[] {
  const patientObj = patient && typeof patient === "object" ? patient : {};
  const visits = safeArray(opdVisits ?? patientObj.opdVisits ?? patientObj.visits);
  const pkgs = safeArray(packagesList ?? patientObj.opdPackages ?? patientObj.packages);
  const admissions = safeArray(admissionsList ?? patientObj.admissions);
  const bills = safeArray(billsList ?? patientObj.bills);
  const receipts = safeArray(receiptsList ?? patientObj.receipts);

  const packageEval = evaluateOpdPackageCompletion({
    packagesList: pkgs,
    visitsList: visits,
    billsList: bills,
    fallbackStartDate: patientObj.registeredAt,
    flags: {
      opdCompleted: Boolean(patientObj.opdCompleted),
      opdBilled: Boolean(patientObj.opdBilled),
      packageCompleted: Boolean(patientObj.packageCompleted),
      stage: String(patientObj.stage ?? ""),
    },
  });

  const opdBills = bills.filter((b) => {
    if (!b || typeof b !== "object") return false;
    const kind = String(b.billType ?? b.type ?? b.category ?? "")
      .trim()
      .toLowerCase();
    if (kind === "ipd") return false;
    if (kind === "opd" || kind === "package") return true;
    return !b.admissionId;
  });

  const ipdBills = bills.filter((b) => {
    if (!b || typeof b !== "object") return false;
    const kind = String(b.billType ?? b.type ?? b.category ?? "")
      .trim()
      .toLowerCase();
    return kind === "ipd" || Boolean(b.admissionId);
  });

  const sortedVisits = [...visits].sort(
    (a, b) =>
      toTimestampMs(
        resolveDateValue(a?.visitDate, a?.visitedAt, a?.date, a?.performedAt, a?.createdAt),
      ) -
      toTimestampMs(
        resolveDateValue(b?.visitDate, b?.visitedAt, b?.date, b?.performedAt, b?.createdAt),
      ),
  );

  const sortedAdmissions = [...admissions].sort(
    (a, b) =>
      toTimestampMs(resolveDateValue(a?.admittedAt, a?.createdAt)) -
      toTimestampMs(resolveDateValue(b?.admittedAt, b?.createdAt)),
  );

  const groups: VisitHistoryGroup[] = [];
  let visitCounter = 0;

  // Cycle 1: Registration -> OPD package / visits -> OPD package completion (all days + OPD bill)
  if (sortedVisits.length > 0 || packageEval.items.length > 0 || opdBills.length > 0) {
    visitCounter += 1;
    const firstVisit = sortedVisits[0];
    const lastVisit = sortedVisits[sortedVisits.length - 1];
    const latestOpdBill = [...opdBills].sort(
      (a, b) =>
        toTimestampMs(resolveDateValue(b?.issuedAt, b?.createdAt)) -
        toTimestampMs(resolveDateValue(a?.issuedAt, a?.createdAt)),
    )[0];

    const startAt = resolveDateValue(
      patientObj.registeredAt,
      firstVisit?.visitDate,
      firstVisit?.visitedAt,
      firstVisit?.date,
      firstVisit?.performedAt,
      firstVisit?.createdAt,
    );

    const isCompleted =
      packageEval.items.length > 0
        ? !packageEval.hasIncompletePackage
        : Boolean(latestOpdBill);

    const endAt = isCompleted
      ? resolveDateValue(
          latestOpdBill?.issuedAt,
          latestOpdBill?.createdAt,
          lastVisit?.visitDate,
          lastVisit?.visitedAt,
          lastVisit?.createdAt,
        )
      : null;

    const details: string[] = [];
    const seenKeys = new Set<string>();
    const evaluatedPkgNames = new Set<string>();

    const pushUnique = (rawLine: string | null | undefined) => {
      const clean = String(rawLine ?? "").trim();
      if (!clean) return;
      const key = normalizeDedupKey(clean);
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      details.push(clean);
    };

    const mappedPackages: VisitPackageSummary[] = [];
    for (const pkg of packageEval.items) {
      const pkgName = String(pkg.name ?? "").trim();
      if (pkgName) {
        evaluatedPkgNames.add(pkgName.toLowerCase());
      }
      const pkgDate = resolveDateValue(pkg.lastVisitAt, startAt);
      const statusText = pkg.isCompleted
        ? "Completed"
        : pkg.awaitingOpdBill
          ? "Pending OPD bill"
          : `${pkg.sessionsRemaining} sessions left`;
      const datePrefix = pkgDate ? `${safeFormatDate(pkgDate)} · ` : "";
      pushUnique(
        `${datePrefix}${pkgName}: ${pkg.sessionsCompleted}/${pkg.totalSessions} sessions (${statusText})`,
      );
      mappedPackages.push({
        name: pkgName,
        sessionsCompleted: Number(pkg.sessionsCompleted ?? 0),
        totalSessions: Number(pkg.totalSessions ?? 0),
        sessionsRemaining: Number(pkg.sessionsRemaining ?? 0),
        statusText,
        isCompleted: Boolean(pkg.isCompleted),
      });
    }

    const mappedSessions: VisitDetailEntry[] = [];
    for (const v of sortedVisits) {
      if (!v || typeof v !== "object") continue;
      const pkgName = v.packageName ? String(v.packageName).trim() : "";
      const isAlreadyShownAsPackage =
        Boolean(pkgName) && evaluatedPkgNames.has(pkgName.toLowerCase());

      const rawSvc = Array.isArray(v.serviceNames)
        ? v.serviceNames
            .map((s: unknown) => String(s).trim())
            .filter(Boolean)
            .filter((s: string) => !matchesKnownPackageName(s, evaluatedPkgNames))
        : [];
      const extraSvc = pkgName
        ? rawSvc.filter((s: string) => s.toLowerCase() !== pkgName.toLowerCase())
        : rawSvc;

      const fee = Number(v.fee ?? v.amount ?? v.charge ?? v.total ?? 0);
      const rawNote = String(v.treatmentNotes ?? v.notes ?? v.remarks ?? v.treatment ?? "").trim();
      const note =
        rawNote && matchesKnownPackageName(rawNote, evaluatedPkgNames) ? "" : rawNote;
      const vDate = resolveDateValue(
        v.visitAt,
        v.visitDate,
        v.visitedAt,
        v.date,
        v.performedAt,
        v.createdAt,
      );

      if (isAlreadyShownAsPackage && extraSvc.length === 0 && fee <= 0 && !note) {
        continue;
      }

      const mainLabel =
        extraSvc.length > 0
          ? extraSvc.join(", ")
          : !isAlreadyShownAsPackage && pkgName
            ? pkgName
            : "OPD session";

      const parts = [
        vDate ? safeFormatDate(vDate) : null,
        mainLabel,
        fee > 0 ? money(fee, currency) : null,
        note || null,
      ].filter(Boolean);

      pushUnique(parts.join(" · "));
      mappedSessions.push({
        label: mainLabel,
        meta: note || undefined,
        amount: fee > 0 ? fee : undefined,
        date: vDate,
      });
    }

    const mappedBills: VisitBillSummary[] = [];
    for (const b of opdBills) {
      const bNo = String(b.billNo ?? b.billNumber ?? "Bill");
      const total = Number(b.total ?? 0);
      const bDate = resolveDateValue(b.issuedAt, b.createdAt);
      pushUnique(
        `${bDate ? `${safeFormatDate(bDate)} · ` : ""}${bNo}: ${money(total, currency)}`,
      );
      mappedBills.push({
        id: b.id ? String(b.id) : undefined,
        billNo: bNo,
        total,
        issuedAt: bDate,
      });
    }

    groups.push({
      visitNumber: visitCounter,
      kind: "opd",
      startAt,
      endAt,
      statusLabel: isCompleted ? "Completed" : "Open",
      details,
      packages: mappedPackages,
      sessions: mappedSessions,
      bills: mappedBills,
      receipts: [],
      visitBilledTotal: mappedBills.reduce((sum, item) => sum + item.total, 0),
      visitReceivedTotal: 0,
    });
  }

  // Subsequent cycles: Each IPD admission starts at admit and completes at discharge
  for (const adm of sortedAdmissions) {
    if (!adm || typeof adm !== "object") continue;
    visitCounter += 1;
    const startAt = resolveDateValue(adm.admittedAt, adm.createdAt, patientObj.registeredAt);
    const dischargeDate = resolveDateValue(adm.dischargedAt);
    const isDischarged = Boolean(dischargeDate);
    const endAt = isDischarged ? dischargeDate : null;

    const details: string[] = [];
    const seenKeys = new Set<string>();
    const pushUnique = (rawLine: string | null | undefined) => {
      const clean = String(rawLine ?? "").trim();
      if (!clean) return;
      const key = normalizeDedupKey(clean);
      if (!key || seenKeys.has(key)) return;
      seenKeys.add(key);
      details.push(clean);
    };

    const roomLabel = String(adm.bedWard || adm.roomName || adm.ward || "IPD Room");
    const stayDays = Number(adm.days ?? estimateAdmissionDays(startAt, endAt));
    pushUnique(
      `${startAt ? `${safeFormatDate(startAt)} · ` : ""}${roomLabel} · ${stayDays} ${stayDays === 1 ? "day" : "days"}`,
    );

    const ratePerDay = Number(adm.ratePerDay ?? 0);
    const foodIncluded = Boolean(adm.foodIncluded);
    const foodRatePerDay = Number(adm.foodRatePerDay ?? 0);

    if (ratePerDay > 0) {
      pushUnique(`Room: ${money(ratePerDay, currency)}/day`);
    }
    if (foodIncluded) {
      pushUnique(`Food: ${money(foodRatePerDay, currency)}/day`);
    }

    const admNote = String(adm.admittingNotes ?? adm.notes ?? "")
      .replace(VISITOR_FOOD_MARKER, "")
      .trim();
    if (admNote) {
      pushUnique(admNote);
    }

    const matchedBill = ipdBills.find((b) => (adm.id ? b.admissionId === adm.id : true));
    const mappedIpdBills: VisitBillSummary[] = [];
    if (matchedBill) {
      const bNo = String(matchedBill.billNo ?? matchedBill.billNumber ?? "Bill");
      const total = Number(matchedBill.total ?? 0);
      const bDate = resolveDateValue(matchedBill.issuedAt, matchedBill.createdAt, dischargeDate);
      pushUnique(
        `${bDate ? `${safeFormatDate(bDate)} · ` : ""}${bNo}: ${money(total, currency)}`,
      );
      mappedIpdBills.push({
        id: matchedBill.id ? String(matchedBill.id) : undefined,
        billNo: bNo,
        total,
        issuedAt: bDate,
      });
    }

    groups.push({
      visitNumber: visitCounter,
      kind: "ipd",
      startAt,
      endAt,
      statusLabel: isDischarged ? "Discharged" : "Admitted",
      details,
      packages: [],
      sessions: [],
      bills: mappedIpdBills,
      receipts: [],
      admissionInfo: {
        roomLabel,
        days: stayDays,
        ratePerDay,
        foodIncluded,
        foodRatePerDay,
        notes: admNote,
      },
      visitBilledTotal: mappedIpdBills.reduce((sum, item) => sum + item.total, 0),
      visitReceivedTotal: 0,
    });
  }

  // Fallback cycle when patient only has registration or standalone bills
  if (groups.length === 0 && (patientObj.registeredAt || bills.length > 0)) {
    visitCounter += 1;
    const details: string[] = [];
    const mappedFallbackBills: VisitBillSummary[] = [];
    for (const b of bills) {
      const bNo = String(b.billNo ?? b.billNumber ?? "Bill");
      const total = Number(b.total ?? 0);
      const bDate = resolveDateValue(b.issuedAt, b.createdAt);
      details.push(`${bDate ? `${safeFormatDate(bDate)} · ` : ""}${bNo}: ${money(total, currency)}`);
      mappedFallbackBills.push({
        id: b.id ? String(b.id) : undefined,
        billNo: bNo,
        total,
        issuedAt: bDate,
      });
    }
    groups.push({
      visitNumber: visitCounter,
      kind: "general",
      startAt: resolveDateValue(patientObj.registeredAt),
      endAt: null,
      statusLabel: "Open",
      details,
      packages: [],
      sessions: [],
      bills: mappedFallbackBills,
      receipts: [],
      visitBilledTotal: mappedFallbackBills.reduce((sum, item) => sum + item.total, 0),
      visitReceivedTotal: 0,
    });
  }

  // Attach each receipt once with its date inside its matching visit window
  for (const r of receipts) {
    if (!r || typeof r !== "object") continue;
    const rDate = resolveDateValue(r.receivedAt, r.createdAt);
    const rMs = toTimestampMs(rDate);
    const amount = Number(r.amount ?? 0);
    const method = String(r.method ?? "cash");
    const note = r.reference ?? r.notes ? String(r.reference ?? r.notes) : undefined;

    const target =
      groups.find((g) => {
        const sMs = toTimestampMs(g.startAt);
        const eMs = g.endAt ? toTimestampMs(g.endAt) : Number.MAX_SAFE_INTEGER;
        return rMs >= sMs && rMs <= eMs;
      }) ?? groups[0];

    if (target) {
      const refText = note ? ` · ${note}` : "";
      const datePart = rDate ? `${safeFormatDate(rDate)} · ` : "";
      const line = `${datePart}Receipt: ${money(amount, currency)} (${method}${refText})`;
      const lineKey = normalizeDedupKey(line);
      if (!target.details.some((d) => normalizeDedupKey(d) === lineKey)) {
        target.details.push(line);
      }
      target.receipts.push({
        id: r.id ? String(r.id) : undefined,
        amount,
        method,
        note,
        receivedAt: rDate,
      });
      target.visitReceivedTotal += amount;
    }
  }

  return [...groups].reverse();
}