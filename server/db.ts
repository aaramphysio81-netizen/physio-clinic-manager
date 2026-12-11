import crypto from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { atomic, db } from "./_core/db";
import {
  admissions,
  bills,
  expenses,
  journalEntries,
  journalLines,
  ledgers,
  opdPackages,
  opdPatientItems,
  opdServices,
  opdVisits,
  patients,
  purchaseBills,
  purchaseItems,
  receipts,
  salesBills,
  salesItems,
  settings,
  tradeItems,
} from "../drizzle/schema";
import {
  billingDays,
  calcBill,
  computeInclusivePackageDays,
  dueOf,
  parsePackageDaysFromName,
  round2,
  todayISO,
  type Stage,
} from "../shared/clinic";
import {
  accountingOverview,
  createLedger,
  createLiability,
  ledgerBalances,
  ledgerStatement,
  listLedgers,
  journal as journalQuery,
  postExpense,
  postInvoice,
  postPurchase,
  postReceipt,
  postSale,
  settleLiability,
  transferCashBank,
  trialBalance,
} from "./ledger";

export {
  accountingOverview,
  createLedger,
  createLiability,
  ledgerBalances,
  ledgerStatement,
  listLedgers,
  journalQuery,
  settleLiability,
  transferCashBank,
  trialBalance,
};

const VISITOR_FOOD_TAG = "[VISITOR_FOOD]";
const FY_STORE_MARKER_PREFIX = "<!--FY_STORE:";
const FY_STORE_MARKER_SUFFIX = ":FY_STORE-->";

const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const str = (n: number): string => (round2(n) || 0).toFixed(2);

const toIsoOrNow = (value: unknown): string => {
  if (!value) return new Date().toISOString();
  const parsed = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
};

const toLocalDateISO = (value: unknown): string | null => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
  }
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

async function deleteEntryFor(
  ownerId: string,
  sourceType: "invoice" | "receipt" | "expense" | "liability" | "transfer" | "opening",
  sourceId: string,
) {
  const rows = await db
    .select({ id: journalEntries.id })
    .from(journalEntries)
    .where(
      and(
        eq(journalEntries.ownerId, ownerId),
        eq(journalEntries.sourceType, sourceType),
        eq(journalEntries.sourceId, sourceId),
      ),
    );
  if (rows.length === 0) return;
  const ids = rows.map((r) => r.id);
  await db
    .delete(journalLines)
    .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids)));
  await db
    .delete(journalEntries)
    .where(and(eq(journalEntries.ownerId, ownerId), inArray(journalEntries.id, ids)));
}

export type FiscalYearRecord = {
  code: string;
  label: string;
  startBs: string;
  startDateAd: string;
  endDateAd: string | null;
  status: "open" | "closed";
  rolledOverFrom: string | null;
  rolledOverAt: string | null;
  notes: string | null;
};

type FiscalYearStore = {
  activeFiscalYear: string;
  years: FiscalYearRecord[];
};

function defaultShrawan1AdDate(fyCode: string): string {
  const bsStartYear = Number(fyCode.split("/")[0]);
  if (!Number.isFinite(bsStartYear) || bsStartYear < 2000) return todayISO();
  const adYear = bsStartYear - 57;
  return `${adYear}-07-17`;
}

function getActiveFyRecord(store: FiscalYearStore): FiscalYearRecord | undefined {
  return store.years.find((y) => y.code === store.activeFiscalYear) ?? store.years[0];
}

function extractFyStoreFromText(raw: string | null | undefined): FiscalYearStore | null {
  if (!raw) return null;
  const startIdx = raw.indexOf(FY_STORE_MARKER_PREFIX);
  const endIdx = raw.indexOf(FY_STORE_MARKER_SUFFIX);
  if (startIdx >= 0 && endIdx > startIdx) {
    const jsonStr = raw.slice(startIdx + FY_STORE_MARKER_PREFIX.length, endIdx);
    try {
      const parsed = JSON.parse(jsonStr) as FiscalYearStore;
      if (parsed && Array.isArray(parsed.years) && parsed.years.length > 0) {
        return parsed;
      }
    } catch {
      return null;
    }
  }
  return null;
}

function embedFyStoreInText(existing: string | null | undefined, store: FiscalYearStore): string {
  const cleaned = existing
    ? existing.replace(/<!--FY_STORE:[\s\S]*?:FY_STORE-->/g, "").trim()
    : "";
  const encoded = `${FY_STORE_MARKER_PREFIX}${JSON.stringify(store)}${FY_STORE_MARKER_SUFFIX}`;
  return cleaned ? `${cleaned}\n${encoded}` : encoded;
}

async function readFiscalYearStore(ownerId: string): Promise<FiscalYearStore> {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.ownerId, ownerId))
    .limit(1);

  const rowNotes = (row as { notes?: string | null } | undefined)?.notes;
  const parsed = extractFyStoreFromText(rowNotes);
  if (parsed) return parsed;

  const initialStore: FiscalYearStore = {
    activeFiscalYear: "2083/84",
    years: [
      {
        code: "2083/84",
        label: "FY 2083/84 BS",
        startBs: "2083-04-01",
        startDateAd: "2026-07-17",
        endDateAd: null,
        status: "open",
        rolledOverFrom: null,
        rolledOverAt: null,
        notes: "Initial running financial year",
      },
    ],
  };

  await writeFiscalYearStore(ownerId, initialStore);
  return initialStore;
}

async function writeFiscalYearStore(ownerId: string, store: FiscalYearStore) {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db
    .select()
    .from(settings)
    .where(eq(settings.ownerId, ownerId))
    .limit(1);

  const existingNotes = (row as { notes?: string | null } | undefined)?.notes;
  const nextNotes = embedFyStoreInText(existingNotes, store);

  await db
    .update(settings)
    .set({
      notes: nextNotes,
      updatedAt: new Date(),
    } as Partial<typeof settings.$inferInsert>)
    .where(eq(settings.ownerId, ownerId));
}

function classifyAccountNature(
  typeRaw: string,
): "asset" | "liability" | "equity" | "income" | "expense" {
  const t = typeRaw.trim().toLowerCase();
  if (
    t.includes("asset") ||
    t.includes("cash") ||
    t.includes("bank") ||
    t.includes("receivable") ||
    t.includes("stock") ||
    t.includes("inventory")
  ) {
    return "asset";
  }
  if (
    t.includes("liab") ||
    t.includes("payable") ||
    t.includes("loan") ||
    t.includes("creditor")
  ) {
    return "liability";
  }
  if (
    t.includes("equity") ||
    t.includes("capital") ||
    t.includes("reserve") ||
    t.includes("retained")
  ) {
    return "equity";
  }
  if (t.includes("income") || t.includes("revenue") || t.includes("sales")) {
    return "income";
  }
  return "expense";
}

export async function listFiscalYears(ownerId: string) {
  const store = await readFiscalYearStore(ownerId);
  return {
    activeFiscalYear: store.activeFiscalYear,
    activeRecord: getActiveFyRecord(store) ?? null,
    years: store.years.map((y) => ({
      ...y,
      isActive: y.code === store.activeFiscalYear,
    })),
  };
}

export async function setActiveFiscalYear(ownerId: string, fiscalYear: string) {
  const store = await readFiscalYearStore(ownerId);
  const exists = store.years.some((y) => y.code === fiscalYear);
  if (!exists) {
    throw new Error(`Financial year ${fiscalYear} has not been created yet.`);
  }
  store.activeFiscalYear = fiscalYear;
  await writeFiscalYearStore(ownerId, store);
  return listFiscalYears(ownerId);
}

export async function previewFiscalYearRollover(
  ownerId: string,
  input: {
    sourceFiscalYear: string;
    targetFiscalYear: string;
    startDateAd?: string;
    carryStock?: boolean;
    carryReceivables?: boolean;
    closeNetProfitToEquity?: boolean;
  },
) {
  const [store, trial, allPatients, items] = await Promise.all([
    readFiscalYearStore(ownerId),
    trialBalance(ownerId),
    listPatients(ownerId),
    listTradeItems(ownerId),
  ]);

  const targetStartBs = `${input.targetFiscalYear.split("/")[0]}-04-01`;
  const startDateAd = input.startDateAd || defaultShrawan1AdDate(input.targetFiscalYear);

  const carriedAssets: {
    ledgerId: string;
    name: string;
    type: string;
    closingBalance: number;
  }[] = [];
  const carriedLiabilitiesAndEquity: {
    ledgerId: string;
    name: string;
    type: string;
    closingBalance: number;
  }[] = [];
  const resetToNilAccounts: {
    ledgerId: string;
    name: string;
    type: string;
    previousTotal: number;
  }[] = [];

  let totalIncome = 0;
  let totalExpenses = 0;

  const rows = Array.isArray((trial as { rows?: unknown[] })?.rows)
    ? ((trial as { rows: Record<string, unknown>[] }).rows)
    : Array.isArray(trial)
      ? (trial as Record<string, unknown>[])
      : [];

  for (const r of rows) {
    const ledgerId = String(r.ledgerId ?? r.id ?? "");
    const name = String(r.name ?? r.ledgerName ?? "Ledger");
    const type = String(r.type ?? r.accountType ?? "");
    const debit = num((r.debit ?? r.totalDebit ?? 0) as string | number);
    const credit = num((r.credit ?? r.totalCredit ?? 0) as string | number);
    const nature = classifyAccountNature(type);

    if (nature === "asset") {
      const closing = round2(debit - credit);
      if (closing !== 0) {
        carriedAssets.push({ ledgerId, name, type, closingBalance: closing });
      }
    } else if (nature === "liability" || nature === "equity") {
      const closing = round2(credit - debit);
      if (closing !== 0) {
        carriedLiabilitiesAndEquity.push({ ledgerId, name, type, closingBalance: closing });
      }
    } else if (nature === "income") {
      const netInc = round2(credit - debit);
      totalIncome = round2(totalIncome + netInc);
      resetToNilAccounts.push({ ledgerId, name, type, previousTotal: netInc });
    } else {
      const netExp = round2(debit - credit);
      totalExpenses = round2(totalExpenses + netExp);
      resetToNilAccounts.push({ ledgerId, name, type, previousTotal: netExp });
    }
  }

  const netProfitOrLoss = round2(totalIncome - totalExpenses);
  const openPatientDuesCount = allPatients.filter((p) => p.due > 0).length;
  const openPatientDuesTotal = round2(allPatients.reduce((s, p) => s + p.due, 0));
  const stockValueTotal = round2(
    items.reduce((s, it) => s + it.stockQty * it.purchasePrice, 0),
  );

  return {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    targetStartBs,
    startDateAd,
    alreadyExists: store.years.some((y) => y.code === input.targetFiscalYear),
    carriedAssets,
    carriedLiabilitiesAndEquity,
    netProfitOrLoss,
    resetToNilAccounts,
    operationalCarryover: {
      openPatientDuesCount,
      openPatientDuesTotal: input.carryReceivables === false ? 0 : openPatientDuesTotal,
      activeStockItemsCount: items.length,
      stockValueTotal: input.carryStock === false ? 0 : stockValueTotal,
    },
  };
}

export async function createAndTransferFiscalYear(
  ownerId: string,
  input: {
    sourceFiscalYear: string;
    targetFiscalYear: string;
    startDateAd?: string;
    carryStock?: boolean;
    carryReceivables?: boolean;
    closeNetProfitToEquity?: boolean;
    switchActive?: boolean;
    notes?: string | null;
    actorId?: string;
  },
) {
  const store = await readFiscalYearStore(ownerId);
  if (store.years.some((y) => y.code === input.targetFiscalYear)) {
    throw new Error(
      `Financial year ${input.targetFiscalYear} already exists. Switch to it instead of rolling over twice.`,
    );
  }

  const preview = await previewFiscalYearRollover(ownerId, {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    startDateAd: input.startDateAd,
    carryStock: input.carryStock,
    carryReceivables: input.carryReceivables,
    closeNetProfitToEquity: input.closeNetProfitToEquity,
  });

  const startDateAd = preview.startDateAd;
  const sourceIdx = store.years.findIndex((y) => y.code === input.sourceFiscalYear);
  if (sourceIdx >= 0) {
    store.years[sourceIdx] = {
      ...store.years[sourceIdx],
      status: "closed",
      endDateAd: startDateAd,
    };
  }

  const existingLedgers = await listLedgers(ownerId);
  let equityLedger = existingLedgers.find((l) => {
    const t = String((l as { type?: string }).type ?? "").toLowerCase();
    const n = String((l as { name?: string }).name ?? "").toLowerCase();
    return t.includes("equity") || n.includes("capital") || n.includes("retained");
  });

  if (!equityLedger) {
    equityLedger = await createLedger(ownerId, {
      code: "3000",
      name: "Retained Earnings & Capital",
      type: "equity",
      group: "equity",
      notes: "Auto-created for Fiscal Year rollover closing transfer",
    });
  }

  const equityLedgerId = String((equityLedger as { id: string }).id);
  const allLedgerRows = await db
    .select({ id: ledgers.id })
    .from(ledgers)
    .where(eq(ledgers.ownerId, ownerId));
  const validLedgerIds = new Set(allLedgerRows.map((l) => l.id));

  const openingLines: {
    ledgerId: string;
    debit: string;
    credit: string;
    memo: string;
  }[] = [];

  for (const asset of preview.carriedAssets) {
    if (!validLedgerIds.has(asset.ledgerId)) continue;
    if (asset.closingBalance > 0) {
      openingLines.push({
        ledgerId: asset.ledgerId,
        debit: str(asset.closingBalance),
        credit: str(0),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`,
      });
    } else if (asset.closingBalance < 0) {
      openingLines.push({
        ledgerId: asset.ledgerId,
        debit: str(0),
        credit: str(Math.abs(asset.closingBalance)),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`,
      });
    }
  }

  let equityRolloverAdjusted = false;
  for (const liab of preview.carriedLiabilitiesAndEquity) {
    if (!validLedgerIds.has(liab.ledgerId)) continue;
    let amount = liab.closingBalance;
    if (
      liab.ledgerId === equityLedgerId &&
      (input.closeNetProfitToEquity ?? true) &&
      preview.netProfitOrLoss !== 0
    ) {
      amount = round2(amount + preview.netProfitOrLoss);
      equityRolloverAdjusted = true;
    }

    if (amount > 0) {
      openingLines.push({
        ledgerId: liab.ledgerId,
        debit: str(0),
        credit: str(amount),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`,
      });
    } else if (amount < 0) {
      openingLines.push({
        ledgerId: liab.ledgerId,
        debit: str(Math.abs(amount)),
        credit: str(0),
        memo: `Opening balance carried forward from FY ${input.sourceFiscalYear}`,
      });
    }
  }

  if (
    validLedgerIds.has(equityLedgerId) &&
    !equityRolloverAdjusted &&
    (input.closeNetProfitToEquity ?? true) &&
    preview.netProfitOrLoss !== 0
  ) {
    if (preview.netProfitOrLoss > 0) {
      openingLines.push({
        ledgerId: equityLedgerId,
        debit: str(0),
        credit: str(preview.netProfitOrLoss),
        memo: `Net profit transferred from FY ${input.sourceFiscalYear}`,
      });
    } else {
      openingLines.push({
        ledgerId: equityLedgerId,
        debit: str(Math.abs(preview.netProfitOrLoss)),
        credit: str(0),
        memo: `Net loss transferred from FY ${input.sourceFiscalYear}`,
      });
    }
  }

  const rolloverVoucherId = crypto.randomUUID();
  const entryId = crypto.randomUUID();
  const entryNo = `JV-FY${input.targetFiscalYear.replace(/[^0-9]/g, "").slice(0, 6)}`;

  if (openingLines.length > 0) {
    await atomic((d) => [
      d.insert(journalEntries).values({
        id: entryId,
        ownerId,
        entryNo,
        entryDate: startDateAd,
        sourceType: "opening",
        sourceId: rolloverVoucherId,
        description: `Opening balances carried forward from FY ${input.sourceFiscalYear} (1 Shrawan)`,
      }),
      d.insert(journalLines).values(
        openingLines.map((line) => ({
          ownerId,
          entryId,
          ledgerId: line.ledgerId,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo,
        })),
      ),
    ]);
  }

  const newRecord: FiscalYearRecord = {
    code: input.targetFiscalYear,
    label: `FY ${input.targetFiscalYear} BS`,
    startBs: preview.targetStartBs,
    startDateAd,
    endDateAd: null,
    status: "open",
    rolledOverFrom: input.sourceFiscalYear,
    rolledOverAt: new Date().toISOString(),
    notes: input.notes?.trim() || `Rolled over from FY ${input.sourceFiscalYear}`,
  };

  store.years.push(newRecord);
  if (input.switchActive ?? true) {
    store.activeFiscalYear = input.targetFiscalYear;
  }

  await writeFiscalYearStore(ownerId, store);

  return {
    ok: true,
    created: newRecord,
    activeFiscalYear: store.activeFiscalYear,
    postedEntryNo: openingLines.length > 0 ? entryNo : null,
    summary: {
      assetsCarriedCount: preview.carriedAssets.length,
      liabilitiesAndEquityCarriedCount: preview.carriedLiabilitiesAndEquity.length,
      netProfitOrLossTransferred: preview.netProfitOrLoss,
      incomeAndExpensesResetCount: preview.resetToNilAccounts.length,
      openPatientDuesCarried: preview.operationalCarryover.openPatientDuesTotal,
      stockValueCarried: preview.operationalCarryover.stockValueTotal,
    },
  };
}

async function getActiveFyWindow(ownerId: string): Promise<{
  activeCode: string;
  startDateAd: string;
  endDateAd: string | null;
}> {
  const store = await readFiscalYearStore(ownerId);
  const active = getActiveFyRecord(store);
  return {
    activeCode: store.activeFiscalYear,
    startDateAd: active?.startDateAd ?? "2026-07-17",
    endDateAd: active?.endDateAd ?? null,
  };
}

function isWithinFyWindow(
  dateIso: string | null,
  window: { startDateAd: string; endDateAd: string | null },
): boolean {
  if (!dateIso) return true;
  if (dateIso < window.startDateAd) return false;
  if (window.endDateAd && dateIso >= window.endDateAd) return false;
  return true;
}

async function getPatientPackageProgressList(
  ownerId: string,
  patientId: string,
  fallbackStartDate?: unknown,
) {
  const [pkgItemRows, pkgRows, visitRows] = await Promise.all([
    db
      .select()
      .from(opdPatientItems)
      .where(
        and(
          eq(opdPatientItems.ownerId, ownerId),
          eq(opdPatientItems.patientId, patientId),
          eq(opdPatientItems.itemType, "package"),
        ),
      )
      .orderBy(asc(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq(opdPackages.ownerId, ownerId)),
    db
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, patientId)))
      .orderBy(asc(opdVisits.visitAt)),
  ]);

  const pkgById = new Map(pkgRows.map((p) => [p.id, p]));
  const visitById = new Map(visitRows.map((v) => [v.id, v]));
  const todayStr = todayISO();

  const grouped = new Map<
    string,
    {
      itemIds: string[];
      unbilledItemIds: string[];
      unbilledAmount: number;
      packageId: string | null;
      packageName: string;
      totalDays: number;
      visitIds: string[];
      createdAt: Date | string;
    }
  >();

  for (const item of pkgItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : undefined;
    const baseName =
      (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions =
      pkg?.sessionsIncluded ?? parsePackageDaysFromName(item.itemName) ?? 1;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        itemIds: [item.id],
        unbilledItemIds: item.billId ? [] : [item.id],
        unbilledAmount: item.billId ? 0 : num(item.lineTotal),
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt,
      };
      grouped.set(key, entry);
    } else {
      entry.itemIds.push(item.id);
      if (num(item.unitPrice) > 0) {
        entry.totalDays += itemDays;
      }
      if (!item.billId) {
        entry.unbilledItemIds.push(item.id);
        entry.unbilledAmount = round2(entry.unbilledAmount + num(item.lineTotal));
      }
    }

    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }

  return [...grouped.values()].map((entry) => {
    const firstVisit =
      entry.visitIds.length > 0 ? visitById.get(entry.visitIds[0]) : visitRows[0];
    const startDate =
      firstVisit?.visitAt ?? entry.createdAt ?? fallbackStartDate ?? todayStr;
    const progress = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: entry.visitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr,
    });

    return {
      ...entry,
      ...progress,
    };
  });
}

async function assertCanAssignPackage(
  ownerId: string,
  patientId: string,
  targetPackageId: string,
  fallbackStartDate?: unknown,
) {
  const list = await getPatientPackageProgressList(ownerId, patientId, fallbackStartDate);
  const activeIncomplete = list.find((p) => !p.isCompleted);
  if (!activeIncomplete) return;

  const isSamePackage =
    Boolean(activeIncomplete.packageId) && activeIncomplete.packageId === targetPackageId;
  if (isSamePackage) {
    throw new Error(
      `Package "${activeIncomplete.packageName}" is already assigned and in progress (${activeIncomplete.daysCompleted}/${activeIncomplete.totalDays} days completed, ${activeIncomplete.daysRemaining} days remaining). Log a regular OPD visit/service instead of assigning the package again.`,
    );
  }

  throw new Error(
    `Cannot assign another package while "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.daysCompleted}/${activeIncomplete.totalDays} days completed, ${activeIncomplete.daysRemaining} days remaining). Complete the current package first; you can still add other OPD services.`,
  );
}

async function assertPackageBillingAllowed(
  ownerId: string,
  patientId: string,
  fallbackStartDate?: unknown,
) {
  const list = await getPatientPackageProgressList(ownerId, patientId, fallbackStartDate);
  const incompleteWithUnbilled = list.find(
    (p) => !p.isCompleted && p.unbilledItemIds.length > 0,
  );
  if (incompleteWithUnbilled) {
    throw new Error(
      `Cannot issue bill for package "${incompleteWithUnbilled.packageName}" until all ${incompleteWithUnbilled.totalDays} days are completed (${incompleteWithUnbilled.daysRemaining} days remaining). You can still issue a bill for other OPD services.`,
    );
  }
}

export async function getSettings(ownerId: string) {
  await db.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await db.select().from(settings).where(eq(settings.ownerId, ownerId)).limit(1);
  return row;
}

export async function saveSettings(
  ownerId: string,
  input: {
    clinicName: string;
    currency: string;
    defaultRateWithFood?: number;
    defaultRateWithoutFood?: number;
  },
) {
  const current = await getSettings(ownerId);
  const existingNotes = (current as { notes?: string | null } | undefined)?.notes;
  const fyStore = extractFyStoreFromText(existingNotes);
  const nextNotes = fyStore ? embedFyStoreInText(existingNotes, fyStore) : (existingNotes ?? null);

  const rateWithFood =
    input.defaultRateWithFood !== undefined
      ? input.defaultRateWithFood
      : num(current?.defaultRateWithFood);
  const rateWithoutFood =
    input.defaultRateWithoutFood !== undefined
      ? input.defaultRateWithoutFood
      : num(current?.defaultRateWithoutFood);

  await db
    .insert(settings)
    .values({
      ownerId,
      clinicName: input.clinicName,
      currency: input.currency,
      defaultRateWithFood: str(rateWithFood),
      defaultRateWithoutFood: str(rateWithoutFood),
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: settings.ownerId,
      set: {
        clinicName: input.clinicName,
        currency: input.currency,
        defaultRateWithFood: str(rateWithFood),
        defaultRateWithoutFood: str(rateWithoutFood),
        ...(nextNotes !== null ? ({ notes: nextNotes } as Record<string, unknown>) : {}),
        updatedAt: new Date(),
      },
    });
  return getSettings(ownerId);
}

export type PatientRow = {
  id: string;
  code: string;
  fullName: string;
  age: number | null;
  sex: string | null;
  phone: string | null;
  complaint: string | null;
  stage: Stage;
  registeredAt: string;
  updatedAt: string;
  admission: null | {
    id: string;
    admittedAt: string;
    roomType: "ac" | "non_ac";
    foodIncluded: boolean;
    visitorFood: boolean;
    ratePerDay: number;
    foodRatePerDay: number;
    bedWard: string | null;
    days: number;
  };
  billedTotal: number;
  paidTotal: number;
  due: number;
  lastBillId: string | null;
  opdFeeTotal: number;
};

function resolveAdmissionRoomType(
  roomType?: string | null,
  bedWard?: string | null,
): "ac" | "non_ac" {
  const normalized = (roomType ?? "").trim().toLowerCase();
  if (normalized === "ac" || normalized === "a/c" || normalized === "air conditioned") {
    return "ac";
  }
  if (normalized === "non_ac" || normalized === "non-ac" || normalized === "non ac") {
    return "non_ac";
  }
  const ward = (bedWard ?? "").toLowerCase();
  if (/\bnon[-\s]?ac\b/i.test(ward)) return "non_ac";
  if (/\bac\b/i.test(ward)) return "ac";
  return "non_ac";
}

async function nextPatientCode(ownerId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(patients)
    .where(eq(patients.ownerId, ownerId));
  return `PT-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}

async function nextBillNo(ownerId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(bills)
    .where(eq(bills.ownerId, ownerId));
  return `INV-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}

async function nextAdvanceReceiptNo(ownerId: string): Promise<string> {
  const rows = await db
    .select({
      receiptNo: receipts.receiptNo,
      isAdvance: receipts.isAdvance,
      billId: receipts.billId,
    })
    .from(receipts)
    .where(eq(receipts.ownerId, ownerId));
  const advCount = rows.filter((r) => Boolean(r.isAdvance) || !r.billId).length;
  return `REC-${String(advCount + 1).padStart(3, "0")}`;
}

export async function listPatients(
  ownerId: string,
  opts: { stage?: Stage; search?: string } = {},
): Promise<PatientRow[]> {
  const clauses = [eq(patients.ownerId, ownerId)];
  if (opts.stage) clauses.push(eq(patients.stage, opts.stage));
  const q = opts.search?.trim();
  if (q) {
    const like = `%${q}%`;
    const searchClause = or(
      ilike(patients.fullName, like),
      ilike(patients.code, like),
      ilike(patients.phone, like),
      ilike(patients.complaint, like),
    );
    if (searchClause) clauses.push(searchClause);
  }

  const rows = await db
    .select()
    .from(patients)
    .where(and(...clauses))
    .orderBy(desc(patients.updatedAt));
  if (rows.length === 0) return [];

  const [admRows, billRows, receiptRows, opdRows] = await Promise.all([
    db
      .select()
      .from(admissions)
      .where(and(eq(admissions.ownerId, ownerId), eq(admissions.status, "active"))),
    db.select().from(bills).where(eq(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq(opdVisits.ownerId, ownerId)),
  ]);

  const admByPatient = new Map(admRows.map((a) => [a.patientId, a]));
  const billed = new Map<string, number>();
  const paid = new Map<string, number>();
  const lastBill = new Map<string, { id: string; at: number }>();
  for (const b of billRows) {
    billed.set(b.patientId, (billed.get(b.patientId) ?? 0) + num(b.total));
    const at = new Date(b.issuedAt).getTime();
    const prev = lastBill.get(b.patientId);
    if (!prev || at > prev.at) lastBill.set(b.patientId, { id: b.id, at });
  }
  for (const r of receiptRows) paid.set(r.patientId, (paid.get(r.patientId) ?? 0) + num(r.amount));
  const opd = new Map<string, number>();
  for (const v of opdRows) opd.set(v.patientId, (opd.get(v.patientId) ?? 0) + num(v.fee));

  const today = todayISO();
  return rows.map((p) => {
    const adm = admByPatient.get(p.id);
    const billedTotal = round2(billed.get(p.id) ?? 0);
    const paidTotal = round2(paid.get(p.id) ?? 0);
    return {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      age: p.age,
      sex: p.sex,
      phone: p.phone,
      complaint: p.complaint,
      stage: p.stage as Stage,
      registeredAt: new Date(p.registeredAt).toISOString(),
      updatedAt: new Date(p.updatedAt).toISOString(),
      admission: adm
        ? {
            id: adm.id,
            admittedAt: adm.admittedAt,
            roomType: resolveAdmissionRoomType(adm.roomType, adm.bedWard),
            foodIncluded: adm.foodIncluded,
            visitorFood: Boolean(adm.foodIncluded && adm.admittingNotes?.includes(VISITOR_FOOD_TAG)),
            ratePerDay: num(adm.ratePerDay),
            foodRatePerDay: num(adm.foodRatePerDay),
            bedWard: adm.bedWard,
            days: billingDays(adm.admittedAt, today),
          }
        : null,
      billedTotal,
      paidTotal,
      due: dueOf(billedTotal, paidTotal),
      lastBillId: lastBill.get(p.id)?.id ?? null,
      opdFeeTotal: round2(opd.get(p.id) ?? 0),
    };
  });
}

export async function getPatient(ownerId: string, patientId: string) {
  const [row] = await db
    .select()
    .from(patients)
    .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
    .limit(1);
  return row ?? null;
}

export async function getPatientDetail(ownerId: string, patientId: string) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;

  const [admRows, opdRows, opdItemRows, pkgRows, billRows, receiptRows, s] = await Promise.all([
    db
      .select()
      .from(admissions)
      .where(and(eq(admissions.ownerId, ownerId), eq(admissions.patientId, patientId)))
      .orderBy(desc(admissions.admittedAt)),
    db
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, patientId)))
      .orderBy(asc(opdVisits.visitAt)),
    db
      .select()
      .from(opdPatientItems)
      .where(and(eq(opdPatientItems.ownerId, ownerId), eq(opdPatientItems.patientId, patientId)))
      .orderBy(asc(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq(opdPackages.ownerId, ownerId)),
    db
      .select()
      .from(bills)
      .where(and(eq(bills.ownerId, ownerId), eq(bills.patientId, patientId)))
      .orderBy(desc(bills.issuedAt)),
    db
      .select()
      .from(receipts)
      .where(and(eq(receipts.ownerId, ownerId), eq(receipts.patientId, patientId)))
      .orderBy(desc(receipts.receivedAt)),
    getSettings(ownerId),
  ]);

  const paidByBill = new Map<string, number>();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, (paidByBill.get(r.billId) ?? 0) + num(r.amount));
    }
  }

  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const todayStr = todayISO();

  const packageByVisitId = new Map<string, { packageId: string | null; packageName: string }>();
  const itemsByVisitId = new Map<string, string[]>();

  const groupedPackages = new Map<
    string,
    {
      id: string;
      packageId: string | null;
      packageName: string;
      totalDays: number;
      visitIds: string[];
      createdAt: Date | string;
    }
  >();

  for (const item of opdItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : undefined;
    const nameDaysMatch = item.itemName.match(/\((\d+)d\)\s*$/i);
    const fallbackDays = nameDaysMatch ? Math.max(1, Number(nameDaysMatch[1]) || 1) : 1;
    const baseName =
      (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";

    if (item.opdVisitId) {
      const rawLabel =
        item.itemType === "package"
          ? baseName
          : item.itemName.trim().toLowerCase() === "opd session fee"
            ? "OPD Consultation"
            : item.itemName.replace(/\s*\(\d+d\)\s*$/i, "").trim();
      if (rawLabel) {
        const list = itemsByVisitId.get(item.opdVisitId) ?? [];
        if (!list.includes(rawLabel)) list.push(rawLabel);
        itemsByVisitId.set(item.opdVisitId, list);
      }
    }

    if (item.itemType !== "package") continue;

    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackDays;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);

    let entry = groupedPackages.get(key);
    if (!entry) {
      entry = {
        id: item.id,
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt,
      };
      groupedPackages.set(key, entry);
    } else if (num(item.unitPrice) > 0) {
      entry.totalDays += itemDays;
    }

    if (item.opdVisitId) {
      packageByVisitId.set(item.opdVisitId, {
        packageId: item.packageId,
        packageName: baseName,
      });
      if (!entry.visitIds.includes(item.opdVisitId)) {
        entry.visitIds.push(item.opdVisitId);
      }
    }
  }

  const opdPackagesSummary = [...groupedPackages.values()].map((entry) => {
    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = new Date(toIsoOrNow(visitById.get(a)?.visitAt)).getTime();
      const timeB = new Date(toIsoOrNow(visitById.get(b)?.visitAt)).getTime();
      return timeA - timeB;
    });

    const firstVisit =
      sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : opdRows[0];
    const startDate =
      firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;

    const { daysCompleted, daysRemaining, isCompleted } = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: sortedVisitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr,
    });

    const visits = sortedVisitIds.map((vid, idx) => {
      const visit = visitById.get(vid);
      const visitIso = visit ? toIsoOrNow(visit.visitAt) : new Date().toISOString();
      const completed = Math.min(entry.totalDays, Math.max(1, idx + 1));
      const remaining = Math.max(0, entry.totalDays - completed);
      return {
        visitId: vid,
        visitAt: visitIso,
        dayNumber: completed,
        daysCompleted: completed,
        daysRemaining: remaining,
      };
    });

    return {
      id: entry.id,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalDays: entry.totalDays,
      daysCompleted,
      daysRemaining,
      isCompleted,
      visits,
    };
  });

  const billList = billRows.map((b) => {
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = num(b.total);
    return {
      id: b.id,
      billNo: b.billNo,
      billType: b.billType,
      patientId: b.patientId,
      admissionId: b.admissionId,
      days: b.days,
      ratePerDay: num(b.ratePerDay),
      roomTotal: num(b.roomTotal),
      foodRatePerDay: num(b.foodRatePerDay),
      foodTotal: num(b.foodTotal),
      opdFee: num(b.opdFee),
      packageTotal: num(b.packageTotal),
      otherCharges: num(b.otherCharges),
      discount: num(b.discount),
      total,
      notes: b.notes,
      issuedAt: new Date(b.issuedAt).toISOString(),
      paid,
      due: dueOf(total, paid),
    };
  });

  const advanceReceipts = receiptRows
    .filter((r) => Boolean(r.isAdvance) || !r.billId)
    .sort((a, b) => new Date(a.receivedAt).getTime() - new Date(b.receivedAt).getTime());
  const recNoById = new Map<string, string>();
  advanceReceipts.forEach((r, idx) => {
    recNoById.set(r.id, r.receiptNo || `REC-${String(idx + 1).padStart(3, "0")}`);
  });

  return {
    patient: {
      ...patient,
      registeredAt: new Date(patient.registeredAt).toISOString(),
      updatedAt: new Date(patient.updatedAt).toISOString(),
      createdAt: new Date(patient.createdAt).toISOString(),
    },
    admissions: admRows.map((a) => ({
      id: a.id,
      admittedAt: a.admittedAt,
      dischargedAt: a.dischargedAt,
      roomType: resolveAdmissionRoomType(a.roomType, a.bedWard),
      ratePerDay: num(a.ratePerDay),
      foodIncluded: a.foodIncluded,
      visitorFood: Boolean(a.foodIncluded && a.admittingNotes?.includes(VISITOR_FOOD_TAG)),
      foodRatePerDay: num(a.foodRatePerDay),
      bedWard: a.bedWard,
      admittingNotes: a.admittingNotes,
      status: a.status,
      days: billingDays(a.admittedAt, a.dischargedAt ?? todayISO()),
    })),
    opdVisits: [...opdRows].reverse().map((v) => {
      const linkedPkg = packageByVisitId.get(v.id);
      return {
        id: v.id,
        visitAt: new Date(v.visitAt).toISOString(),
        fee: num(v.fee),
        treatmentNotes: v.treatmentNotes,
        sessionsPlanned: v.sessionsPlanned,
        packageId: linkedPkg?.packageId ?? null,
        packageName: linkedPkg?.packageName ?? null,
        serviceNames: itemsByVisitId.get(v.id) ?? [],
      };
    }),
    opdPackages: opdPackagesSummary,
    bills: billList,
    receipts: receiptRows.map((r) => ({
      id: r.id,
      receiptNo: recNoById.get(r.id) ?? r.receiptNo ?? null,
      billId: r.billId,
      isAdvance: Boolean(r.isAdvance) || !r.billId,
      amount: num(r.amount),
      method: r.method,
      reference: r.reference,
      notes: r.notes,
      receivedAt: new Date(r.receivedAt).toISOString(),
    })),
    settings: s,
  };
}

export async function getPackageReport(ownerId: string) {
  const [patientRows, pkgItemRows, pkgRows, opdRows] = await Promise.all([
    db.select().from(patients).where(eq(patients.ownerId, ownerId)),
    db
      .select()
      .from(opdPatientItems)
      .where(and(eq(opdPatientItems.ownerId, ownerId), eq(opdPatientItems.itemType, "package")))
      .orderBy(asc(opdPatientItems.createdAt)),
    db.select().from(opdPackages).where(eq(opdPackages.ownerId, ownerId)),
    db
      .select()
      .from(opdVisits)
      .where(eq(opdVisits.ownerId, ownerId))
      .orderBy(asc(opdVisits.visitAt)),
  ]);

  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const visitsByPatient = new Map<string, typeof opdRows>();
  const todayStr = todayISO();

  for (const v of opdRows) {
    const list = visitsByPatient.get(v.patientId) ?? [];
    list.push(v);
    visitsByPatient.set(v.patientId, list);
  }

  const grouped = new Map<
    string,
    {
      patientId: string;
      packageId: string | null;
      packageName: string;
      totalDays: number;
      visitIds: string[];
      createdAt: Date | string;
    }
  >();

  for (const item of pkgItemRows) {
    const patient = patientById.get(item.patientId);
    if (!patient) continue;

    const pkg = item.packageId ? pkgById.get(item.packageId) : undefined;
    const nameDaysMatch = item.itemName.match(/\((\d+)d\)\s*$/i);
    const fallbackDays = nameDaysMatch ? Math.max(1, Number(nameDaysMatch[1]) || 1) : 1;
    const baseName =
      (pkg?.name ?? item.itemName.replace(/\s*\(\d+d\)\s*$/i, "")).trim() || "OPD Package";
    const key = `${item.patientId}::${item.packageId ?? `name:${baseName.toLowerCase()}`}`;

    const rawSessions = pkg?.sessionsIncluded ?? fallbackDays;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemDays = Math.max(1, sessionsPerUnit * qty);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        patientId: item.patientId,
        packageId: item.packageId,
        packageName: baseName,
        totalDays: itemDays,
        visitIds: [],
        createdAt: item.createdAt,
      };
      grouped.set(key, entry);
    } else if (num(item.unitPrice) > 0) {
      entry.totalDays += itemDays;
    }

    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }

  const rows = [...grouped.values()].map((entry) => {
    const patient = patientById.get(entry.patientId)!;
    const patientVisits = visitsByPatient.get(entry.patientId) ?? [];

    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = new Date(toIsoOrNow(visitById.get(a)?.visitAt)).getTime();
      const timeB = new Date(toIsoOrNow(visitById.get(b)?.visitAt)).getTime();
      return timeA - timeB;
    });

    const firstVisit =
      sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : patientVisits[0];
    const startDate =
      firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;

    const { daysCompleted, daysRemaining, status } = computeInclusivePackageDays({
      totalDays: entry.totalDays,
      baseCompleted: sortedVisitIds.length > 0 ? 1 : 0,
      startDate,
      todayStr,
    });

    let lastVisitAt: string | null = null;
    if (sortedVisitIds.length > 0) {
      const lastVid = sortedVisitIds[sortedVisitIds.length - 1];
      const v = visitById.get(lastVid);
      if (v?.visitAt) lastVisitAt = toIsoOrNow(v.visitAt);
    } else if (patientVisits.length > 0) {
      lastVisitAt = toIsoOrNow(patientVisits[patientVisits.length - 1].visitAt);
    }

    return {
      patientId: patient.id,
      patientCode: patient.code,
      patientName: patient.fullName,
      phone: patient.phone,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalDays: entry.totalDays,
      daysCompleted,
      daysRemaining,
      status,
      lastVisitAt,
    };
  });

  rows.sort((a, b) => {
    const order = { expiring: 0, active: 1, completed: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return a.daysRemaining - b.daysRemaining;
  });

  return rows;
}

export async function createPatient(
  ownerId: string,
  input: {
    fullName: string;
    age?: number | null;
    sex?: string | null;
    phone?: string | null;
    address?: string | null;
    complaint?: string | null;
    notes?: string | null;
  },
) {
  const code = await nextPatientCode(ownerId);
  const [row] = await db
    .insert(patients)
    .values({
      ownerId,
      code,
      fullName: input.fullName.trim(),
      age: input.age ?? null,
      sex: input.sex ?? null,
      phone: input.phone ?? null,
      address: input.address ?? null,
      complaint: input.complaint ?? null,
      notes: input.notes ?? null,
      stage: "registered",
    })
    .returning();
  return { ...row, registeredAt: new Date(row.registeredAt).toISOString() };
}

export async function updatePatient(
  ownerId: string,
  patientId: string,
  input: {
    fullName?: string;
    age?: number | null;
    sex?: string | null;
    phone?: string | null;
    address?: string | null;
    complaint?: string | null;
    notes?: string | null;
  },
) {
  const [row] = await db
    .update(patients)
    .set({ ...input, updatedAt: new Date() })
    .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function deletePatient(ownerId: string, patientId: string) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;

  const [patientBills, patientReceipts] = await Promise.all([
    db
      .select({ id: bills.id })
      .from(bills)
      .where(and(eq(bills.ownerId, ownerId), eq(bills.patientId, patientId))),
    db
      .select({ id: receipts.id })
      .from(receipts)
      .where(and(eq(receipts.ownerId, ownerId), eq(receipts.patientId, patientId))),
  ]);

  for (const r of patientReceipts) {
    await deleteEntryFor(ownerId, "receipt", r.id);
  }
  for (const b of patientBills) {
    await deleteEntryFor(ownerId, "invoice", b.id);
  }

  const [, deletedRows] = await atomic((d) => [
    d
      .delete(opdPatientItems)
      .where(and(eq(opdPatientItems.ownerId, ownerId), eq(opdPatientItems.patientId, patientId))),
    d
      .delete(patients)
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
      .returning(),
  ]);

  return deletedRows?.[0] ?? null;
}

export async function listOpdServices(ownerId: string) {
  return db
    .select()
    .from(opdServices)
    .where(and(eq(opdServices.ownerId, ownerId), eq(opdServices.isActive, true)))
    .orderBy(asc(opdServices.name));
}

export async function createOpdService(
  ownerId: string,
  input: { name: string; description?: string | null; rate: number },
) {
  const [row] = await db
    .insert(opdServices)
    .values({
      ownerId,
      name: input.name.trim(),
      description: input.description ?? null,
      rate: str(input.rate),
    })
    .returning();
  return row;
}

export async function updateOpdService(
  ownerId: string,
  serviceId: string,
  input: { name?: string; description?: string | null; rate?: number },
) {
  const patch: Partial<typeof opdServices.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.description !== undefined) patch.description = input.description;
  if (input.rate !== undefined) patch.rate = str(input.rate);

  if (Object.keys(patch).length === 0) {
    const [existing] = await db
      .select()
      .from(opdServices)
      .where(and(eq(opdServices.id, serviceId), eq(opdServices.ownerId, ownerId)))
      .limit(1);
    return existing ?? null;
  }

  const [row] = await db
    .update(opdServices)
    .set(patch)
    .where(and(eq(opdServices.id, serviceId), eq(opdServices.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function deleteOpdService(ownerId: string, serviceId: string) {
  const [row] = await db
    .update(opdServices)
    .set({ isActive: false })
    .where(and(eq(opdServices.id, serviceId), eq(opdServices.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function listOpdPackages(ownerId: string) {
  return db
    .select()
    .from(opdPackages)
    .where(and(eq(opdPackages.ownerId, ownerId), eq(opdPackages.isActive, true)))
    .orderBy(asc(opdPackages.sessionsIncluded), asc(opdPackages.name));
}

export async function createOpdPackage(
  ownerId: string,
  input: {
    name: string;
    description?: string | null;
    sessionsIncluded: number;
    price: number;
  },
) {
  const [row] = await db
    .insert(opdPackages)
    .values({
      ownerId,
      name: input.name.trim(),
      description: input.description ?? null,
      sessionsIncluded: Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1)),
      price: str(Math.max(0, round2(input.price))),
    })
    .returning();
  return row;
}

export async function updateOpdPackage(
  ownerId: string,
  packageId: string,
  input: {
    name?: string;
    description?: string | null;
    sessionsIncluded?: number;
    price?: number;
  },
) {
  const patch: Partial<typeof opdPackages.$inferInsert> = {};
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.description !== undefined) patch.description = input.description;
  if (input.sessionsIncluded !== undefined) {
    patch.sessionsIncluded = Math.max(1, Math.floor(Number(input.sessionsIncluded) || 1));
  }
  if (input.price !== undefined) {
    patch.price = str(Math.max(0, round2(input.price)));
  }

  if (Object.keys(patch).length === 0) {
    const [existing] = await db
      .select()
      .from(opdPackages)
      .where(and(eq(opdPackages.id, packageId), eq(opdPackages.ownerId, ownerId)))
      .limit(1);
    return existing ?? null;
  }

  const [row] = await db
    .update(opdPackages)
    .set(patch)
    .where(and(eq(opdPackages.id, packageId), eq(opdPackages.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function deleteOpdPackage(ownerId: string, packageId: string) {
  const [row] = await db
    .update(opdPackages)
    .set({ isActive: false })
    .where(
      and(
        eq(opdPackages.id, packageId),
        eq(opdPackages.ownerId, ownerId),
        eq(opdPackages.isActive, true),
      ),
    )
    .returning();
  return row ?? null;
}

export async function addOpdPatientItem(
  ownerId: string,
  input: {
    patientId: string;
    opdVisitId?: string | null;
    itemType: "service" | "package";
    serviceId?: string | null;
    packageId?: string | null;
    quantity?: number;
    customUnitPrice?: number;
  },
) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;

  const qty = Math.max(1, Math.min(200, input.quantity ?? 1));
  let itemName = "OPD Item";
  let unitPrice = num(input.customUnitPrice ?? 0);

  if (input.itemType === "package") {
    if (!input.packageId) throw new Error("Select an OPD package.");
    await assertCanAssignPackage(ownerId, input.patientId, input.packageId, patient.registeredAt);
    const [pkg] = await db
      .select()
      .from(opdPackages)
      .where(and(eq(opdPackages.id, input.packageId), eq(opdPackages.ownerId, ownerId)))
      .limit(1);
    if (!pkg) return null;
    itemName = `${pkg.name} (${pkg.sessionsIncluded}d)`;
    if (input.customUnitPrice === undefined) unitPrice = num(pkg.price);
  } else {
    if (!input.serviceId) throw new Error("Select an OPD service.");
    const [svc] = await db
      .select()
      .from(opdServices)
      .where(and(eq(opdServices.id, input.serviceId), eq(opdServices.ownerId, ownerId)))
      .limit(1);
    if (!svc) return null;
    itemName = svc.name;
    if (input.customUnitPrice === undefined) unitPrice = num(svc.rate);
  }

  const lineTotal = round2(unitPrice * qty);
  const [row] = await db
    .insert(opdPatientItems)
    .values({
      ownerId,
      patientId: input.patientId,
      opdVisitId: input.opdVisitId ?? null,
      itemType: input.itemType,
      serviceId: input.itemType === "service" ? (input.serviceId ?? null) : null,
      packageId: input.itemType === "package" ? (input.packageId ?? null) : null,
      itemName,
      quantity: qty,
      unitPrice: str(unitPrice),
      lineTotal: str(lineTotal),
      billId: null,
    })
    .returning();
  return row;
}

export async function listUnbilledOpdItems(ownerId: string, patientId: string) {
  const rows = await db
    .select()
    .from(opdPatientItems)
    .where(
      and(
        eq(opdPatientItems.ownerId, ownerId),
        eq(opdPatientItems.patientId, patientId),
        isNull(opdPatientItems.billId),
      ),
    )
    .orderBy(asc(opdPatientItems.createdAt));

  const merged = new Map<
    string,
    (typeof rows)[number] & { mergedIds: string[] }
  >();

  for (const row of rows) {
    const cleanName = row.itemName.trim().toLowerCase();
    const key = `${row.itemType}::${row.serviceId ?? cleanName}::${cleanName}`;
    const qty = Math.max(1, Number(row.quantity) || 1);
    const lineTotal = round2(num(row.lineTotal));
    const unitPrice = num(row.unitPrice);

    const existing = merged.get(key);
    if (!existing) {
      merged.set(key, {
        ...row,
        quantity: qty,
        unitPrice: str(unitPrice),
        lineTotal: str(lineTotal),
        mergedIds: [row.id],
      });
    } else {
      const nextQty = Number(existing.quantity) + qty;
      const nextLineTotal = round2(num(existing.lineTotal) + lineTotal);
      const nextUnitPrice =
        nextQty > 0 ? round2(nextLineTotal / nextQty) : unitPrice;

      existing.quantity = nextQty;
      existing.unitPrice = str(nextUnitPrice);
      existing.lineTotal = str(nextLineTotal);
      existing.mergedIds.push(row.id);
    }
  }

  return [...merged.values()];
}

export async function removeOpdPatientItem(ownerId: string, itemId: string) {
  const [target] = await db
    .select()
    .from(opdPatientItems)
    .where(and(eq(opdPatientItems.id, itemId), eq(opdPatientItems.ownerId, ownerId)))
    .limit(1);

  if (!target) return false;

  if (!target.billId) {
    await db
      .delete(opdPatientItems)
      .where(
        and(
          eq(opdPatientItems.ownerId, ownerId),
          eq(opdPatientItems.patientId, target.patientId),
          eq(opdPatientItems.itemName, target.itemName),
          isNull(opdPatientItems.billId),
        ),
      );
    return true;
  }

  const [row] = await db
    .delete(opdPatientItems)
    .where(and(eq(opdPatientItems.id, itemId), eq(opdPatientItems.ownerId, ownerId)))
    .returning();
  return Boolean(row);
}

export async function sendToOpd(
  ownerId: string,
  patientId: string,
  input: {
    fee?: number;
    treatmentNotes?: string | null;
    sessionsPlanned?: number | null;
    packageId?: string | null;
    serviceIds?: string[];
    serviceTimes?: Record<string, number>;
    keepInIpd?: boolean;
  },
) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;

  const [activeAdm] = await db
    .select({ id: admissions.id })
    .from(admissions)
    .where(
      and(
        eq(admissions.ownerId, ownerId),
        eq(admissions.patientId, patientId),
        eq(admissions.status, "active"),
      ),
    )
    .limit(1);

  const isIpdContext = Boolean(input.keepInIpd || activeAdm || patient.stage === "ipd");

  const pkgProgressList = await getPatientPackageProgressList(
    ownerId,
    patientId,
    patient.registeredAt,
  );
  const activeIncompletePkg = pkgProgressList.find((p) => !p.isCompleted) ?? null;

  if (input.packageId) {
    await assertCanAssignPackage(ownerId, patientId, input.packageId, patient.registeredAt);
  }

  const resolvedPackageId = input.packageId ?? activeIncompletePkg?.packageId ?? null;
  const isContinuingExistingPackage = Boolean(
    activeIncompletePkg && (!input.packageId || input.packageId === activeIncompletePkg.packageId),
  );

  let packagePrice = 0;
  let packageSessions = input.sessionsPlanned ?? null;
  let selectedPkg: typeof opdPackages.$inferSelect | undefined;

  if (resolvedPackageId) {
    const [pkg] = await db
      .select()
      .from(opdPackages)
      .where(and(eq(opdPackages.id, resolvedPackageId), eq(opdPackages.ownerId, ownerId)))
      .limit(1);
    if (!pkg) {
      throw new Error("Selected OPD package was not found.");
    }
    selectedPkg = pkg;
    packagePrice = isContinuingExistingPackage ? 0 : num(pkg.price);
    if (packageSessions === null) packageSessions = pkg.sessionsIncluded;
  }

  const packageCharge =
    selectedPkg && !isContinuingExistingPackage
      ? round2(input.fee !== undefined ? input.fee : packagePrice)
      : 0;

  const selectedServices: { svc: typeof opdServices.$inferSelect; qty: number }[] = [];
  if (input.serviceIds && input.serviceIds.length > 0) {
    const uniqueIds = [...new Set(input.serviceIds)];
    const svcRows = await db
      .select()
      .from(opdServices)
      .where(
        and(
          eq(opdServices.ownerId, ownerId),
          eq(opdServices.isActive, true),
          inArray(opdServices.id, uniqueIds),
        ),
      );
    for (const id of uniqueIds) {
      const found = svcRows.find((s) => s.id === id);
      if (found) {
        const rawQty = input.serviceTimes?.[id] ?? 1;
        const qty = Math.max(1, Math.min(200, Math.floor(Number(rawQty) || 1)));
        selectedServices.push({ svc: found, qty });
      }
    }
  }

  const servicesTotal = round2(
    selectedServices.reduce((sum, entry) => sum + num(entry.svc.rate) * entry.qty, 0),
  );
  const totalVisitCharge = round2(packageCharge + servicesTotal);

  const [visit] = await db
    .insert(opdVisits)
    .values({
      ownerId,
      patientId,
      fee: str(totalVisitCharge),
      treatmentNotes: input.treatmentNotes ?? null,
      sessionsPlanned: packageSessions,
    })
    .returning();

  if (selectedPkg && !isContinuingExistingPackage) {
    await addOpdPatientItem(ownerId, {
      patientId,
      opdVisitId: visit.id,
      itemType: "package",
      packageId: selectedPkg.id,
      quantity: 1,
      customUnitPrice: packageCharge,
    });
  }

  for (const { svc, qty } of selectedServices) {
    await addOpdPatientItem(ownerId, {
      patientId,
      opdVisitId: visit.id,
      itemType: "service",
      serviceId: svc.id,
      quantity: qty,
    });
  }

  const nextStage: Stage = isIpdContext ? "ipd" : "opd";
  if (patient.stage !== nextStage) {
    await db
      .update(patients)
      .set({ stage: nextStage, updatedAt: new Date() })
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)));
  }
  return visit;
}

async function applyAdvanceReceiptsToBill(
  ownerId: string,
  patientId: string,
  billId: string,
  amountToApply: number,
) {
  let remainingToApply = round2(amountToApply);
  const applied: { id: string; receiptNo: string; amount: number; method: string }[] = [];
  if (remainingToApply <= 0) {
    return { advanceApplied: 0, applied };
  }

  const allPatientReceipts = await db
    .select()
    .from(receipts)
    .where(and(eq(receipts.ownerId, ownerId), eq(receipts.patientId, patientId)))
    .orderBy(asc(receipts.receivedAt), asc(receipts.createdAt));

  const unallocated = allPatientReceipts.filter((r) => !r.billId);

  for (let i = 0; i < unallocated.length && remainingToApply > 0; i++) {
    const adv = unallocated[i];
    const advAmt = num(adv.amount);
    if (advAmt <= 0) continue;

    const recLabel = adv.receiptNo || `REC-${String(i + 1).padStart(3, "0")}`;

    if (advAmt <= remainingToApply) {
      await db
        .update(receipts)
        .set({
          billId,
          isAdvance: false,
          notes: adv.notes ? `${adv.notes} (applied to bill)` : "Advance applied to bill",
        })
        .where(and(eq(receipts.id, adv.id), eq(receipts.ownerId, ownerId)));

      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: round2(advAmt),
        method: adv.method,
      });
      remainingToApply = round2(remainingToApply - advAmt);
    } else {
      const usedPortion = round2(remainingToApply);
      const leftoverPortion = round2(advAmt - usedPortion);

      await db
        .update(receipts)
        .set({
          billId,
          isAdvance: false,
          amount: str(usedPortion),
          notes: adv.notes ? `${adv.notes} (partial advance applied)` : "Partial advance applied",
        })
        .where(and(eq(receipts.id, adv.id), eq(receipts.ownerId, ownerId)));

      await db.insert(receipts).values({
        ownerId,
        billId: null,
        patientId,
        receiptNo: recLabel,
        isAdvance: true,
        amount: str(leftoverPortion),
        method: adv.method,
        reference: adv.reference,
        notes: `Remaining advance balance from ${recLabel}`,
        receivedAt: adv.receivedAt,
      });

      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: usedPortion,
        method: adv.method,
      });
      remainingToApply = 0;
    }
  }

  return {
    advanceApplied: round2(amountToApply - remainingToApply),
    applied,
  };
}

export async function createOpdBill(
  ownerId: string,
  input: {
    patientId: string;
    opdVisitId?: string | null;
    opdFee?: number;
    otherCharges?: number;
    discount?: number;
    notes?: string | null;
  },
) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;

  await assertPackageBillingAllowed(ownerId, input.patientId, patient.registeredAt);

  const [visitRows, unbilledItems] = await Promise.all([
    db
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, input.patientId)))
      .orderBy(desc(opdVisits.visitAt)),
    listUnbilledOpdItems(ownerId, input.patientId),
  ]);

  const targetVisit =
    (input.opdVisitId ? visitRows.find((v) => v.id === input.opdVisitId) : undefined) ?? visitRows[0];

  const hasUnbilledOpdItems = unbilledItems.length > 0;
  const hasVisitFee = Boolean(targetVisit && num(targetVisit.fee) > 0);
  const hasExplicitFee = input.opdFee !== undefined && round2(input.opdFee) > 0;

  if (!hasUnbilledOpdItems && !hasVisitFee && !hasExplicitFee) {
    throw new Error(
      "Add at least one OPD service or package before completing OPD and issuing a bill.",
    );
  }

  const pkgItemsTotal = round2(
    unbilledItems
      .filter((item) => item.itemType === "package")
      .reduce((s, item) => s + num(item.lineTotal), 0),
  );
  const serviceItemsTotal = round2(
    unbilledItems
      .filter((item) => item.itemType !== "package")
      .reduce((s, item) => s + num(item.lineTotal), 0),
  );
  const itemsTotal = round2(pkgItemsTotal + serviceItemsTotal);
  const visitFee = targetVisit ? num(targetVisit.fee) : 0;

  let baseOpdFee = serviceItemsTotal;
  let packageTotal = pkgItemsTotal;

  if (input.opdFee !== undefined) {
    const requested = round2(input.opdFee);
    if (itemsTotal > 0 && requested !== itemsTotal) {
      const ratio = requested / itemsTotal;
      packageTotal = round2(pkgItemsTotal * ratio);
      baseOpdFee = round2(requested - packageTotal);
    } else if (itemsTotal === 0) {
      baseOpdFee = requested;
      packageTotal = 0;
    }
  } else if (itemsTotal === 0 && visitFee > 0) {
    baseOpdFee = round2(visitFee);
    packageTotal = 0;
  }

  const combinedOpdAndPackage = round2(baseOpdFee + packageTotal);
  const otherCharges = round2(input.otherCharges ?? 0);
  const discount = round2(input.discount ?? 0);

  const totals = calcBill({
    days: 0,
    ratePerDay: 0,
    foodIncluded: false,
    foodRatePerDay: 0,
    opdFee: combinedOpdAndPackage,
    otherCharges,
    discount,
  });

  const billNo = await nextBillNo(ownerId);
  const billId = crypto.randomUUID();
  const itemIds = unbilledItems.flatMap((i) =>
    "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id],
  );

  const shouldMoveOutOfOpd = patient.stage === "opd";

  const [inserted] = await atomic((d) => [
    d
      .insert(bills)
      .values({
        id: billId,
        ownerId,
        patientId: input.patientId,
        admissionId: null,
        billType: "opd",
        billNo,
        days: 0,
        ratePerDay: str(0),
        roomTotal: str(0),
        foodRatePerDay: str(0),
        foodTotal: str(0),
        opdFee: str(baseOpdFee),
        packageTotal: str(packageTotal),
        otherCharges: str(otherCharges),
        discount: str(discount),
        total: str(totals.total),
        notes: input.notes ?? targetVisit?.treatmentNotes ?? null,
      })
      .returning(),
    itemIds.length > 0
      ? d
          .update(opdPatientItems)
          .set({ billId })
          .where(and(eq(opdPatientItems.ownerId, ownerId), inArray(opdPatientItems.id, itemIds)))
      : d.select({ id: patients.id }).from(patients).where(eq(patients.id, input.patientId)),
    shouldMoveOutOfOpd
      ? d
          .update(patients)
          .set({ stage: "discharged", updatedAt: new Date() })
          .where(and(eq(patients.id, input.patientId), eq(patients.ownerId, ownerId)))
      : d.select({ id: patients.id }).from(patients).where(eq(patients.id, input.patientId)),
  ]);

  const bill = inserted?.[0];

  const { advanceApplied, applied } = await applyAdvanceReceiptsToBill(
    ownerId,
    input.patientId,
    bill?.id ?? billId,
    totals.total,
  );

  await postInvoice(ownerId, {
    id: bill?.id ?? billId,
    total: totals.total,
    billNo,
    patientName: patient.fullName,
    issuedAt: new Date().toISOString(),
  });

  const netDue = dueOf(totals.total, advanceApplied);

  return {
    billId: bill?.id ?? billId,
    billNo,
    total: totals.total,
    grossTotal: totals.total,
    advanceApplied,
    netDue,
    appliedReceipts: applied,
    opdFee: combinedOpdAndPackage,
    packageTotal,
    bill,
  };
}

export async function admitToIpd(
  ownerId: string,
  patientId: string,
  input: {
    admittedAt?: string;
    roomType?: "ac" | "non_ac";
    ratePerDay: number;
    foodIncluded: boolean;
    foodRatePerDay?: number;
    visitorFood?: boolean;
    bedWard?: string | null;
    admittingNotes?: string | null;
  },
) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return null;
  const existing = await db
    .select()
    .from(admissions)
    .where(
      and(
        eq(admissions.ownerId, ownerId),
        eq(admissions.patientId, patientId),
        eq(admissions.status, "active"),
      ),
    )
    .limit(1);
  if (existing.length > 0) {
    throw new Error("This patient already has an active admission.");
  }

  const roomType = resolveAdmissionRoomType(input.roomType, input.bedWard);
  const hasVisitorFood = Boolean(input.foodIncluded && input.visitorFood);
  const rawNotes = input.admittingNotes?.trim() ?? "";
  const finalAdmittingNotes = hasVisitorFood
    ? rawNotes.includes(VISITOR_FOOD_TAG)
      ? rawNotes
      : [rawNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" · ")
    : rawNotes || null;

  const [adm] = await db
    .insert(admissions)
    .values({
      ownerId,
      patientId,
      admittedAt: input.admittedAt || todayISO(),
      roomType,
      ratePerDay: str(input.ratePerDay),
      foodIncluded: input.foodIncluded,
      foodRatePerDay: str(input.foodIncluded ? (input.foodRatePerDay ?? 0) : 0),
      bedWard: input.bedWard ?? null,
      admittingNotes: finalAdmittingNotes,
      status: "active",
    })
    .returning();
  await db
    .update(patients)
    .set({ stage: "ipd", updatedAt: new Date() })
    .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)));
  return adm;
}

export async function dischargeAndBill(
  ownerId: string,
  patientId: string,
  input: {
    dischargedAt?: string;
    ratePerDay?: number;
    otherCharges?: number;
    discount?: number;
    opdFee?: number;
    visitorFood?: boolean;
    foodRatePerDay?: number;
    notes?: string | null;
  },
) {
  const patient = await getPatient(ownerId, patientId);
  if (!patient) return { error: "not_found" as const };

  await assertPackageBillingAllowed(ownerId, patientId, patient.registeredAt);

  const [adm] = await db
    .select()
    .from(admissions)
    .where(
      and(
        eq(admissions.ownerId, ownerId),
        eq(admissions.patientId, patientId),
        eq(admissions.status, "active"),
      ),
    )
    .limit(1);

  const [opdRows, unbilledItems] = await Promise.all([
    db
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, patientId))),
    listUnbilledOpdItems(ownerId, patientId),
  ]);
  const opdTotal = round2(opdRows.reduce((s, v) => s + num(v.fee), 0));

  const dischargedAt = input.dischargedAt || todayISO();
  const days = adm ? billingDays(adm.admittedAt, dischargedAt) : 0;
  const ratePerDay =
    input.ratePerDay !== undefined
      ? round2(input.ratePerDay)
      : adm
        ? num(adm.ratePerDay)
        : 0;
  const foodIncluded = adm ? adm.foodIncluded : false;

  const admittedWithVisitor = Boolean(
    foodIncluded && adm?.admittingNotes?.includes(VISITOR_FOOD_TAG),
  );
  const visitorFood = foodIncluded
    ? typeof input.visitorFood === "boolean"
      ? input.visitorFood
      : admittedWithVisitor
    : false;

  const foodRatePerDay = foodIncluded
    ? input.foodRatePerDay !== undefined
      ? round2(input.foodRatePerDay)
      : adm
        ? num(adm.foodRatePerDay)
        : 0
    : 0;
  const opdFee = input.opdFee ?? opdTotal;

  const rawNotes = input.notes?.trim() ?? "";
  const cleanedNotes = rawNotes.replace(VISITOR_FOOD_TAG, "").trim();
  const finalBillNotes = visitorFood
    ? [cleanedNotes, VISITOR_FOOD_TAG].filter(Boolean).join(" ")
    : cleanedNotes || null;

  const totals = calcBill({
    days,
    ratePerDay,
    foodIncluded,
    foodRatePerDay,
    opdFee,
    otherCharges: input.otherCharges ?? 0,
    discount: input.discount ?? 0,
  });

  const billNo = await nextBillNo(ownerId);
  const billId = crypto.randomUUID();
  const itemIds = unbilledItems.flatMap((i) =>
    "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id],
  );

  const [, inserted] = await atomic((d) => [
    adm
      ? d
          .update(admissions)
          .set({
            dischargedAt,
            status: "closed",
            ratePerDay: str(ratePerDay),
          })
          .where(and(eq(admissions.id, adm.id), eq(admissions.ownerId, ownerId)))
      : d.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId)),
    d
      .insert(bills)
      .values({
        id: billId,
        ownerId,
        patientId,
        admissionId: adm?.id ?? null,
        billType: "ipd",
        billNo,
        days,
        ratePerDay: str(ratePerDay),
        roomTotal: str(totals.roomTotal),
        foodRatePerDay: str(foodRatePerDay),
        foodTotal: str(totals.foodTotal),
        opdFee: str(opdFee),
        packageTotal: str(0),
        otherCharges: str(input.otherCharges ?? 0),
        discount: str(input.discount ?? 0),
        total: str(totals.total),
        notes: finalBillNotes,
      })
      .returning(),
    itemIds.length > 0
      ? d
          .update(opdPatientItems)
          .set({ billId })
          .where(and(eq(opdPatientItems.ownerId, ownerId), inArray(opdPatientItems.id, itemIds)))
      : d.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId)),
    d
      .update(patients)
      .set({ stage: "discharged", updatedAt: new Date() })
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId))),
  ]);

  const bill = inserted?.[0];

  const { advanceApplied, applied } = await applyAdvanceReceiptsToBill(
    ownerId,
    patientId,
    bill?.id ?? billId,
    totals.total,
  );

  await postInvoice(ownerId, {
    id: bill?.id ?? billId,
    total: totals.total,
    billNo,
    patientName: patient.fullName,
    issuedAt: new Date().toISOString(),
  });

  const netDue = dueOf(totals.total, advanceApplied);

  return {
    billId: bill?.id ?? billId,
    billNo,
    days,
    total: totals.total,
    grossTotal: totals.total,
    advanceApplied,
    netDue,
    appliedReceipts: applied,
  };
}

export type BillListRow = {
  id: string;
  billNo: string;
  patientId: string;
  patientName: string;
  patientCode: string;
  days: number;
  total: number;
  paid: number;
  due: number;
  issuedAt: string;
  foodIncluded: boolean;
};

export async function listBills(ownerId: string): Promise<BillListRow[]> {
  const [rows, receiptRows, patientRows] = await Promise.all([
    db.select().from(bills).where(eq(bills.ownerId, ownerId)).orderBy(desc(bills.issuedAt)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    db.select().from(patients).where(eq(patients.ownerId, ownerId)),
  ]);
  const byId = new Map(patientRows.map((p) => [p.id, p]));
  const paid = new Map<string, number>();
  for (const r of receiptRows) {
    if (r.billId) {
      paid.set(r.billId, (paid.get(r.billId) ?? 0) + num(r.amount));
    }
  }

  return rows.map((b) => {
    const p = byId.get(b.patientId);
    const total = num(b.total);
    const p2 = round2(paid.get(b.id) ?? 0);
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "—",
      days: b.days,
      total,
      paid: p2,
      due: dueOf(total, p2),
      issuedAt: new Date(b.issuedAt).toISOString(),
      foodIncluded: num(b.foodTotal) > 0,
    };
  });
}

export async function getBill(ownerId: string, billId: string) {
  const [b] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.id, billId), eq(bills.ownerId, ownerId)))
    .limit(1);
  if (!b) return null;

  const [[p], receiptRows, opdItemRows, opdVisitRows, s] = await Promise.all([
    db
      .select()
      .from(patients)
      .where(and(eq(patients.id, b.patientId), eq(patients.ownerId, ownerId)))
      .limit(1),
    db
      .select()
      .from(receipts)
      .where(and(eq(receipts.billId, billId), eq(receipts.ownerId, ownerId)))
      .orderBy(desc(receipts.receivedAt)),
    db
      .select()
      .from(opdPatientItems)
      .where(and(eq(opdPatientItems.billId, billId), eq(opdPatientItems.ownerId, ownerId)))
      .orderBy(asc(opdPatientItems.createdAt)),
    db
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.patientId, b.patientId), eq(opdVisits.ownerId, ownerId)))
      .orderBy(desc(opdVisits.visitAt)),
    getSettings(ownerId),
  ]);

  const paid = round2(receiptRows.reduce((sum, r) => sum + num(r.amount), 0));
  const total = num(b.total);

  const mergedMap = new Map<
    string,
    {
      id: string;
      itemType: string;
      itemName: string;
      quantity: number;
      unitPrice: number;
      lineTotal: number;
    }
  >();

  for (const item of opdItemRows) {
    const cleanName = item.itemName.trim() || "Service";
    const unitPrice = num(item.unitPrice);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const lineTotal = round2(num(item.lineTotal));
    const key = `${item.itemType}::${cleanName.toLowerCase()}`;

    const existing = mergedMap.get(key);
    if (existing) {
      existing.quantity += qty;
      existing.lineTotal = round2(existing.lineTotal + lineTotal);
      existing.unitPrice =
        existing.quantity > 0 ? round2(existing.lineTotal / existing.quantity) : unitPrice;
    } else {
      mergedMap.set(key, {
        id: item.id,
        itemType: item.itemType,
        itemName: cleanName,
        quantity: qty,
        unitPrice,
        lineTotal,
      });
    }
  }

  const dedupedOpdItems = [...mergedMap.values()];

  return {
    bill: {
      id: b.id,
      billNo: b.billNo,
      billType: b.billType,
      patientId: b.patientId,
      admissionId: b.admissionId,
      days: b.days,
      ratePerDay: num(b.ratePerDay),
      roomTotal: num(b.roomTotal),
      foodRatePerDay: num(b.foodRatePerDay),
      foodTotal: num(b.foodTotal),
      opdFee: num(b.opdFee),
      packageTotal: num(b.packageTotal),
      otherCharges: num(b.otherCharges),
      discount: num(b.discount),
      total,
      notes: b.notes,
      issuedAt: new Date(b.issuedAt).toISOString(),
      opdItems: dedupedOpdItems,
    },
    opdVisits: opdVisitRows.map((v) => ({
      id: v.id,
      visitAt: new Date(v.visitAt).toISOString(),
      fee: num(v.fee),
      treatmentNotes: v.treatmentNotes,
      sessionsPlanned: v.sessionsPlanned,
    })),
    patient: p
      ? {
          id: p.id,
          code: p.code,
          fullName: p.fullName,
          age: p.age,
          sex: p.sex,
          phone: p.phone,
          address: p.address,
        }
      : null,
    receipts: receiptRows.map((r) => ({
      id: r.id,
      receiptNo: r.receiptNo ?? null,
      amount: num(r.amount),
      method: r.method,
      reference: r.reference,
      notes: r.notes,
      receivedAt: new Date(r.receivedAt).toISOString(),
    })),
    paid,
    due: dueOf(total, paid),
    settings: s,
  };
}

export async function addReceipt(
  ownerId: string,
  input: {
    billId: string;
    amount: number;
    method: string;
    reference?: string | null;
    notes?: string | null;
    receivedAt?: string;
  },
) {
  const [bill] = await db
    .select()
    .from(bills)
    .where(and(eq(bills.id, input.billId), eq(bills.ownerId, ownerId)))
    .limit(1);
  if (!bill) return null;
  const [row] = await db
    .insert(receipts)
    .values({
      ownerId,
      billId: bill.id,
      patientId: bill.patientId,
      isAdvance: false,
      amount: str(input.amount),
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
    })
    .returning();

  const [p] = await db
    .select({ fullName: patients.fullName })
    .from(patients)
    .where(and(eq(patients.id, bill.patientId), eq(patients.ownerId, ownerId)))
    .limit(1);
  await postReceipt(ownerId, {
    id: row.id,
    amount: num(row.amount),
    method: row.method,
    billNo: bill.billNo,
    patientName: p?.fullName ?? "Patient",
    receivedAt: new Date(row.receivedAt).toISOString(),
  });

  return row;
}

export async function addAdvanceReceipt(
  ownerId: string,
  input: {
    patientId: string;
    amount: number;
    method: string;
    reference?: string | null;
    notes?: string | null;
    receivedAt?: string;
  },
) {
  const patient = await getPatient(ownerId, input.patientId);
  if (!patient) return null;

  const receiptNo = await nextAdvanceReceiptNo(ownerId);
  const receivedAtDate = input.receivedAt ? new Date(input.receivedAt) : new Date();

  const [row] = await db
    .insert(receipts)
    .values({
      ownerId,
      billId: null,
      patientId: input.patientId,
      receiptNo,
      isAdvance: true,
      amount: str(input.amount),
      method: input.method,
      reference: input.reference ?? null,
      notes: input.notes?.trim() ? input.notes.trim() : "Advance payment",
      receivedAt: receivedAtDate,
    })
    .returning();

  await postReceipt(ownerId, {
    id: row.id,
    amount: num(row.amount),
    method: row.method,
    billNo: receiptNo,
    patientName: patient.fullName,
    receivedAt: new Date(row.receivedAt).toISOString(),
  });

  return row;
}

export async function removeReceipt(ownerId: string, receiptId: string) {
  const [row] = await db
    .delete(receipts)
    .where(and(eq(receipts.id, receiptId), eq(receipts.ownerId, ownerId)))
    .returning();
  if (!row) return null;
  await deleteEntryFor(ownerId, "receipt", receiptId);
  return row;
}

export async function listExpenses(ownerId: string, from?: string, to?: string) {
  const fyWindow = await getActiveFyWindow(ownerId);
  const clauses = [eq(expenses.ownerId, ownerId)];
  const effectiveFrom = from && from > fyWindow.startDateAd ? from : fyWindow.startDateAd;
  clauses.push(sql`${expenses.spentAt} >= ${effectiveFrom}`);
  if (to) {
    clauses.push(sql`${expenses.spentAt} <= ${to}`);
  } else if (fyWindow.endDateAd) {
    clauses.push(sql`${expenses.spentAt} < ${fyWindow.endDateAd}`);
  }

  const rows = await db
    .select()
    .from(expenses)
    .where(and(...clauses))
    .orderBy(desc(expenses.spentAt), desc(expenses.createdAt));
  return rows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: num(e.amount),
    paidFrom: e.paidFrom ?? "cash",
    createdAt: new Date(e.createdAt).toISOString(),
  }));
}

export async function createExpense(
  ownerId: string,
  input: {
    spentAt: string;
    category: string;
    description?: string | null;
    amount: number;
    paidFrom?: string;
    settlementType?: "payment" | "credit";
    liabilityLedgerId?: string | null;
    payeeLedgerId?: string | null;
    payeeName?: string | null;
  },
) {
  const isCredit = input.paidFrom === "credit" || input.settlementType === "credit";
  const resolvedLiabilityId = input.liabilityLedgerId ?? input.payeeLedgerId ?? null;
  const storedPaidFrom = isCredit ? "credit" : input.paidFrom === "bank" ? "bank" : "cash";

  const [row] = await db
    .insert(expenses)
    .values({
      ownerId,
      spentAt: input.spentAt,
      category: input.category,
      description: input.description ?? null,
      amount: str(input.amount),
      paidFrom: storedPaidFrom,
    })
    .returning();

  await postExpense(ownerId, {
    id: row.id,
    amount: num(row.amount),
    category: row.category,
    description: row.description,
    spentAt: row.spentAt,
    paidFrom: storedPaidFrom,
    liabilityLedgerId: resolvedLiabilityId,
  });

  return row;
}

export async function removeExpense(ownerId: string, id: string) {
  const [row] = await db
    .delete(expenses)
    .where(and(eq(expenses.id, id), eq(expenses.ownerId, ownerId)))
    .returning();
  if (!row) return null;
  await deleteEntryFor(ownerId, "expense", id);
  return row;
}

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export async function accountingSummary(ownerId: string) {
  const [receiptRowsAll, expenseRowsAll, billRowsAll, fyWindow] = await Promise.all([
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)).orderBy(asc(receipts.receivedAt)),
    db.select().from(expenses).where(eq(expenses.ownerId, ownerId)).orderBy(asc(expenses.spentAt)),
    db.select().from(bills).where(eq(bills.ownerId, ownerId)),
    getActiveFyWindow(ownerId),
  ]);

  const receiptRows = receiptRowsAll.filter((r) =>
    isWithinFyWindow(toLocalDateISO(r.receivedAt), fyWindow),
  );
  const expenseRows = expenseRowsAll.filter((e) =>
    isWithinFyWindow(toLocalDateISO(e.spentAt), fyWindow),
  );
  const billRows = billRowsAll.filter((b) =>
    isWithinFyWindow(toLocalDateISO(b.issuedAt), fyWindow),
  );

  const income = round2(receiptRows.reduce((s, r) => s + num(r.amount), 0));
  const spend = round2(expenseRows.reduce((s, e) => s + num(e.amount), 0));
  const billed = round2(billRows.reduce((s, b) => s + num(b.total), 0));

  const totalAllBilled = round2(billRowsAll.reduce((s, b) => s + num(b.total), 0));
  const totalAllReceipts = round2(receiptRowsAll.reduce((s, r) => s + num(r.amount), 0));

  const byCategoryMap = new Map<string, number>();
  for (const e of expenseRows) {
    byCategoryMap.set(e.category, (byCategoryMap.get(e.category) ?? 0) + num(e.amount));
  }
  const byCategory = [...byCategoryMap.entries()]
    .map(([category, total]) => ({ category, total: round2(total) }))
    .sort((a, b) => b.total - a.total);

  const monthly: { month: string; label: string; income: number; expenses: number }[] = [];
  const now = new Date();
  for (let i = 5; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    monthly.push({
      month: monthKey(d),
      label: d.toLocaleDateString("en-GB", { month: "short" }),
      income: 0,
      expenses: 0,
    });
  }
  const index = new Map(monthly.map((m) => [m.month, m]));
  for (const r of receiptRows) {
    const m = index.get(monthKey(new Date(r.receivedAt)));
    if (m) m.income = round2(m.income + num(r.amount));
  }
  for (const e of expenseRows) {
    const m = index.get(monthKey(new Date(`${e.spentAt}T00:00:00`)));
    if (m) m.expenses = round2(m.expenses + num(e.amount));
  }

  const today = todayISO();
  const todayIncome = round2(
    receiptRows
      .filter((r) => toLocalDateISO(r.receivedAt) === today)
      .reduce((s, r) => s + num(r.amount), 0),
  );
  const todayExpenses = round2(
    expenseRows
      .filter((e) => toLocalDateISO(e.spentAt) === today)
      .reduce((s, e) => s + num(e.amount), 0),
  );

  return {
    fiscalYear: fyWindow.activeCode,
    income,
    expenses: spend,
    net: round2(income - spend),
    billed,
    outstanding: dueOf(totalAllBilled, totalAllReceipts),
    byCategory,
    monthly,
    todayIncome,
    todayExpenses,
    receiptCount: receiptRows.length,
    expenseCount: expenseRows.length,
  };
}

export type ClinicReportPeriod = "today" | "month" | "all";

export async function getClinicReport(
  ownerId: string,
  period: ClinicReportPeriod = "all",
) {
  const [billRowsAll, receiptRowsAll, admRows, patientRows, opdItemRows, fyWindow] =
    await Promise.all([
      db.select().from(bills).where(eq(bills.ownerId, ownerId)),
      db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
      db.select().from(admissions).where(eq(admissions.ownerId, ownerId)),
      db.select().from(patients).where(eq(patients.ownerId, ownerId)),
      db.select().from(opdPatientItems).where(eq(opdPatientItems.ownerId, ownerId)),
      getActiveFyWindow(ownerId),
    ]);

  const billRows = billRowsAll.filter((b) =>
    isWithinFyWindow(toLocalDateISO(b.issuedAt), fyWindow),
  );
  const receiptRows = receiptRowsAll.filter((r) =>
    isWithinFyWindow(toLocalDateISO(r.receivedAt), fyWindow),
  );

  const today = todayISO();
  const currentMonth = today.slice(0, 7);

  const inPeriod = (dateIso: string | null) => {
    if (!dateIso) return period === "all";
    if (period === "today") return dateIso === today;
    if (period === "month") return dateIso.startsWith(currentMonth);
    return true;
  };

  const filteredBills = billRows.filter((b) => inPeriod(toLocalDateISO(b.issuedAt)));
  const filteredReceipts = receiptRows.filter((r) => inPeriod(toLocalDateISO(r.receivedAt)));
  const filteredBillIds = new Set(filteredBills.map((b) => b.id));

  let totalOpdAndServices = 0;
  let packageIncome = 0;
  let foodIncome = 0;
  let roomIncome = 0;
  let otherChargesIncome = 0;

  for (const b of filteredBills) {
    totalOpdAndServices = round2(totalOpdAndServices + num(b.opdFee));
    packageIncome = round2(packageIncome + num(b.packageTotal));
    foodIncome = round2(foodIncome + num(b.foodTotal));
    roomIncome = round2(roomIncome + num(b.roomTotal));
    otherChargesIncome = round2(otherChargesIncome + num(b.otherCharges));
  }

  const serviceTotalsMap = new Map<
    string,
    { key: string; name: string; amount: number; count: number; isConsultation: boolean }
  >();
  let itemizedServiceSum = 0;

  for (const item of opdItemRows) {
    if (item.itemType === "package") continue;
    if (!item.billId || !filteredBillIds.has(item.billId)) continue;

    const lineTotal = num(item.lineTotal);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const cleanName = item.itemName.trim() || "Service";
    const isConsultation =
      !item.serviceId && cleanName.toLowerCase() === "opd session fee";

    const mapKey = isConsultation ? "__consultation__" : cleanName.toLowerCase();
    const displayName = isConsultation ? "OPD Consultation" : cleanName;

    const existing = serviceTotalsMap.get(mapKey);
    if (existing) {
      existing.amount = round2(existing.amount + lineTotal);
      existing.count += qty;
    } else {
      serviceTotalsMap.set(mapKey, {
        key: mapKey,
        name: displayName,
        amount: round2(lineTotal),
        count: qty,
        isConsultation,
      });
    }
    itemizedServiceSum = round2(itemizedServiceSum + lineTotal);
  }

  const unitemizedConsultation = round2(Math.max(0, totalOpdAndServices - itemizedServiceSum));
  if (unitemizedConsultation > 0) {
    const existingConsult = serviceTotalsMap.get("__consultation__");
    if (existingConsult) {
      existingConsult.amount = round2(existingConsult.amount + unitemizedConsultation);
    } else {
      serviceTotalsMap.set("__consultation__", {
        key: "__consultation__",
        name: "OPD Consultation",
        amount: unitemizedConsultation,
        count: 0,
        isConsultation: true,
      });
    }
  }

  const serviceBreakdown = [...serviceTotalsMap.values()]
    .filter((s) => s.amount > 0)
    .sort((a, b) => {
      if (a.isConsultation !== b.isConsultation) return a.isConsultation ? 1 : -1;
      return b.amount - a.amount;
    });

  const billedGross = round2(
    totalOpdAndServices + packageIncome + foodIncome + roomIncome + otherChargesIncome,
  );
  const discountsTotal = round2(filteredBills.reduce((s, b) => s + num(b.discount), 0));
  const netBilledTotal = round2(filteredBills.reduce((s, b) => s + num(b.total), 0));
  const receiptsCollected = round2(filteredReceipts.reduce((s, r) => s + num(r.amount), 0));

  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const activeAdmissions = admRows.filter((a) => a.status === "active");

  let acWithFood = 0;
  let acWithoutFood = 0;
  let nonAcWithFood = 0;
  let nonAcWithoutFood = 0;

  const occupiedRooms = activeAdmissions.map((a) => {
    const roomType = resolveAdmissionRoomType(a.roomType, a.bedWard);
    const foodIncluded = Boolean(a.foodIncluded);
    if (roomType === "ac" && foodIncluded) acWithFood += 1;
    else if (roomType === "ac" && !foodIncluded) acWithoutFood += 1;
    else if (roomType === "non_ac" && foodIncluded) nonAcWithFood += 1;
    else nonAcWithoutFood += 1;

    const p = patientById.get(a.patientId);
    return {
      admissionId: a.id,
      patientId: a.patientId,
      patientCode: p?.code ?? "—",
      patientName: p?.fullName ?? "Unknown patient",
      bedWard: a.bedWard ?? "Unassigned",
      roomType,
      foodIncluded,
      admittedAt: a.admittedAt,
      days: billingDays(a.admittedAt, today),
    };
  });

  const acTotal = acWithFood + acWithoutFood;
  const nonAcTotal = nonAcWithFood + nonAcWithoutFood;
  const withFoodTotal = acWithFood + nonAcWithFood;
  const withoutFoodTotal = acWithoutFood + nonAcWithoutFood;

  return {
    fiscalYear: fyWindow.activeCode,
    period,
    incomeSources: {
      opd: totalOpdAndServices,
      serviceBreakdown,
      package: packageIncome,
      food: foodIncome,
      room: roomIncome,
      otherCharges: otherChargesIncome,
      other: round2(roomIncome + otherChargesIncome),
      grossTotal: billedGross,
      discountsTotal,
      netBilledTotal,
      receiptsCollected,
      billCount: filteredBills.length,
    },
    ipdOccupancy: {
      acWithFood,
      acWithoutFood,
      nonAcWithFood,
      nonAcWithoutFood,
      acTotal,
      nonAcTotal,
      withFoodTotal,
      withoutFoodTotal,
      totalOccupied: activeAdmissions.length,
      rooms: occupiedRooms,
    },
  };
}

async function nextTradeItemSku(ownerId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(tradeItems)
    .where(eq(tradeItems.ownerId, ownerId));
  return `ITM-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}

async function nextPurchaseNo(ownerId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(purchaseBills)
    .where(eq(purchaseBills.ownerId, ownerId));
  return `PUR-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}

async function nextSalesNo(ownerId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(salesBills)
    .where(eq(salesBills.ownerId, ownerId));
  return `SAL-${String((row?.n ?? 0) + 1).padStart(4, "0")}`;
}

export async function listTradeItems(ownerId: string) {
  const rows = await db
    .select()
    .from(tradeItems)
    .where(and(eq(tradeItems.ownerId, ownerId), eq(tradeItems.isActive, true)))
    .orderBy(asc(tradeItems.name));

  return rows.map((r) => ({
    id: r.id,
    sku: r.sku,
    name: r.name,
    unit: r.unit,
    purchasePrice: num(r.purchasePrice),
    salePrice: num(r.salePrice),
    stockQty: r.stockQty,
  }));
}

export async function createTradeItem(
  ownerId: string,
  input: {
    name: string;
    sku?: string | null;
    unit?: string;
    purchasePrice: number;
    salePrice: number;
    openingStock?: number;
  },
) {
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Item name is required.");

  const sku = input.sku?.trim() || (await nextTradeItemSku(ownerId));
  const openingStock = Math.max(0, Math.floor(Number(input.openingStock ?? 0) || 0));

  const [row] = await db
    .insert(tradeItems)
    .values({
      ownerId,
      sku,
      name: cleanName,
      unit: (input.unit || "pcs").trim() || "pcs",
      purchasePrice: str(Math.max(0, round2(input.purchasePrice))),
      salePrice: str(Math.max(0, round2(input.salePrice))),
      stockQty: openingStock,
      isActive: true,
    })
    .returning();

  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    unit: row.unit,
    purchasePrice: num(row.purchasePrice),
    salePrice: num(row.salePrice),
    stockQty: row.stockQty,
  };
}

export async function updateTradeItem(
  ownerId: string,
  itemId: string,
  input: {
    name?: string;
    unit?: string;
    purchasePrice?: number;
    salePrice?: number;
  },
) {
  const patch: Partial<typeof tradeItems.$inferInsert> = { updatedAt: new Date() };
  if (input.name !== undefined) patch.name = input.name.trim();
  if (input.unit !== undefined) patch.unit = input.unit.trim() || "pcs";
  if (input.purchasePrice !== undefined)
    patch.purchasePrice = str(Math.max(0, round2(input.purchasePrice)));
  if (input.salePrice !== undefined) patch.salePrice = str(Math.max(0, round2(input.salePrice)));

  const [row] = await db
    .update(tradeItems)
    .set(patch)
    .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function createPurchaseBill(
  ownerId: string,
  input: {
    supplierName: string;
    supplierPhone?: string | null;
    supplierInvoiceNo?: string | null;
    purchasedAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    liabilityLedgerId?: string | null;
    discount?: number;
    notes?: string | null;
    items: {
      itemId: string;
      quantity: number;
      unitCost: number;
    }[];
  },
) {
  const supplierName = input.supplierName.trim();
  if (!supplierName) throw new Error("Supplier name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to the purchase bill.");
  }

  const catalog = await db
    .select()
    .from(tradeItems)
    .where(and(eq(tradeItems.ownerId, ownerId), eq(tradeItems.isActive, true)));
  const itemById = new Map(catalog.map((c) => [c.id, c]));

  const normalizedLines: {
    itemId: string;
    itemName: string;
    unit: string;
    quantity: number;
    unitCost: number;
    lineTotal: number;
  }[] = [];

  for (const line of input.items) {
    const qty = Math.floor(Number(line.quantity) || 0);
    const unitCost = round2(Number(line.unitCost) || 0);
    if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
    if (unitCost < 0) throw new Error("Unit cost cannot be negative.");

    const item = itemById.get(line.itemId);
    if (!item) throw new Error("One of the selected items was not found.");

    normalizedLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      quantity: qty,
      unitCost,
      lineTotal: round2(qty * unitCost),
    });
  }

  const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = Math.max(0, round2(input.discount ?? 0));
  const total = Math.max(0, round2(subtotal - discount));
  const purchaseNo = await nextPurchaseNo(ownerId);
  const purchaseId = crypto.randomUUID();
  const purchasedAt = input.purchasedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";

  await atomic((d) => [
    d.insert(purchaseBills).values({
      id: purchaseId,
      ownerId,
      purchaseNo,
      supplierName,
      supplierPhone: input.supplierPhone?.trim() || null,
      supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
      purchasedAt,
      paymentMethod,
      subtotal: str(subtotal),
      discount: str(discount),
      total: str(total),
      notes: input.notes?.trim() || null,
    }),
    d.insert(purchaseItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        purchaseId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitCost: str(l.unitCost),
        lineTotal: str(l.lineTotal),
      })),
    ),
    ...normalizedLines.map((l) => {
      const current = itemById.get(l.itemId)!;
      return d
        .update(tradeItems)
        .set({
          stockQty: current.stockQty + l.quantity,
          purchasePrice: str(l.unitCost),
          updatedAt: new Date(),
        })
        .where(and(eq(tradeItems.id, l.itemId), eq(tradeItems.ownerId, ownerId)));
    }),
  ]);

  await postPurchase(ownerId, {
    id: purchaseId,
    purchaseNo,
    supplierName,
    total,
    purchasedAt,
    paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null,
  });

  return {
    id: purchaseId,
    purchaseNo,
    supplierName,
    purchasedAt,
    paymentMethod,
    subtotal,
    discount,
    total,
    items: normalizedLines,
  };
}

export async function listPurchaseBills(ownerId: string) {
  const [billsRows, itemRows] = await Promise.all([
    db
      .select()
      .from(purchaseBills)
      .where(eq(purchaseBills.ownerId, ownerId))
      .orderBy(desc(purchaseBills.purchasedAt), desc(purchaseBills.createdAt)),
    db.select().from(purchaseItems).where(eq(purchaseItems.ownerId, ownerId)),
  ]);

  const itemsByPurchase = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    const list = itemsByPurchase.get(it.purchaseId) ?? [];
    list.push(it);
    itemsByPurchase.set(it.purchaseId, list);
  }

  return billsRows.map((b) => ({
    id: b.id,
    purchaseNo: b.purchaseNo,
    supplierName: b.supplierName,
    supplierPhone: b.supplierPhone,
    supplierInvoiceNo: b.supplierInvoiceNo,
    purchasedAt: b.purchasedAt,
    paymentMethod: b.paymentMethod,
    subtotal: num(b.subtotal),
    discount: num(b.discount),
    total: num(b.total),
    notes: b.notes,
    items: (itemsByPurchase.get(b.id) ?? []).map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitCost: num(it.unitCost),
      lineTotal: num(it.lineTotal),
    })),
  }));
}

export async function createSalesBill(
  ownerId: string,
  input: {
    customerName: string;
    customerPhone?: string | null;
    soldAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
    discount?: number;
    notes?: string | null;
    items: {
      itemId: string;
      quantity: number;
      unitPrice: number;
    }[];
  },
) {
  const customerName = input.customerName.trim();
  if (!customerName) throw new Error("Customer name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to issue a customer bill.");
  }

  const catalog = await db
    .select()
    .from(tradeItems)
    .where(and(eq(tradeItems.ownerId, ownerId), eq(tradeItems.isActive, true)));
  const itemById = new Map(catalog.map((c) => [c.id, c]));

  const requestedQtyByItem = new Map<string, number>();
  const normalizedLines: {
    itemId: string;
    itemName: string;
    unit: string;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }[] = [];

  for (const line of input.items) {
    const qty = Math.floor(Number(line.quantity) || 0);
    const unitPrice = round2(Number(line.unitPrice) || 0);
    if (qty <= 0) throw new Error("Sold item quantity must be at least 1.");
    if (unitPrice < 0) throw new Error("Sale price cannot be negative.");

    const item = itemById.get(line.itemId);
    if (!item) throw new Error("One of the selected items was not found.");

    const totalQtyForItem = (requestedQtyByItem.get(item.id) ?? 0) + qty;
    requestedQtyByItem.set(item.id, totalQtyForItem);
    if (totalQtyForItem > item.stockQty) {
      throw new Error(
        `Insufficient stock for "${item.name}" (available: ${item.stockQty} ${item.unit}, requested: ${totalQtyForItem}).`,
      );
    }

    normalizedLines.push({
      itemId: item.id,
      itemName: item.name,
      unit: item.unit,
      quantity: qty,
      unitPrice,
      lineTotal: round2(qty * unitPrice),
    });
  }

  const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
  const discount = Math.max(0, round2(input.discount ?? 0));
  const total = Math.max(0, round2(subtotal - discount));
  const paymentMethod = input.paymentMethod ?? "cash";
  const rawPaid =
    input.paidAmount !== undefined
      ? Math.max(0, round2(input.paidAmount))
      : paymentMethod === "credit"
        ? 0
        : total;
  const paidAmount = Math.min(total, rawPaid);

  const salesNo = await nextSalesNo(ownerId);
  const salesId = crypto.randomUUID();
  const soldAt = input.soldAt || todayISO();

  await atomic((d) => [
    d.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      soldAt,
      paymentMethod,
      paidAmount: str(paidAmount),
      subtotal: str(subtotal),
      discount: str(discount),
      total: str(total),
      notes: input.notes?.trim() || null,
    }),
    d.insert(salesItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        salesId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str(l.unitPrice),
        lineTotal: str(l.lineTotal),
      })),
    ),
    ...[...requestedQtyByItem.entries()].map(([itemId, qty]) => {
      const current = itemById.get(itemId)!;
      return d
        .update(tradeItems)
        .set({
          stockQty: Math.max(0, current.stockQty - qty),
          updatedAt: new Date(),
        })
        .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
    }),
  ]);

  await postSale(ownerId, {
    id: salesId,
    salesNo,
    customerName,
    total,
    paidAmount,
    soldAt,
    paymentMethod,
  });

  return {
    id: salesId,
    salesNo,
    customerName,
    customerPhone: input.customerPhone?.trim() || null,
    soldAt,
    paymentMethod,
    subtotal,
    discount,
    total,
    paidAmount,
    dueAmount: dueOf(total, paidAmount),
    items: normalizedLines,
  };
}

export async function listSalesBills(ownerId: string) {
  const [billsRows, itemRows] = await Promise.all([
    db
      .select()
      .from(salesBills)
      .where(eq(salesBills.ownerId, ownerId))
      .orderBy(desc(salesBills.soldAt), desc(salesBills.createdAt)),
    db.select().from(salesItems).where(eq(salesItems.ownerId, ownerId)),
  ]);

  const itemsBySale = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    const list = itemsBySale.get(it.salesId) ?? [];
    list.push(it);
    itemsBySale.set(it.salesId, list);
  }

  return billsRows.map((b) => {
    const total = num(b.total);
    const paidAmount = num(b.paidAmount);
    return {
      id: b.id,
      salesNo: b.salesNo,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      soldAt: b.soldAt,
      paymentMethod: b.paymentMethod,
      subtotal: num(b.subtotal),
      discount: num(b.discount),
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes: b.notes,
      items: (itemsBySale.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        unitPrice: num(it.unitPrice),
        lineTotal: num(it.lineTotal),
      })),
    };
  });
}

export async function getDashboard(ownerId: string) {
  const [rows, admRows, opdVisitRows, opdItemRows, billRows, receiptsToday] = await Promise.all([
    listPatients(ownerId),
    db.select().from(admissions).where(eq(admissions.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq(opdVisits.ownerId, ownerId)),
    db.select().from(opdPatientItems).where(eq(opdPatientItems.ownerId, ownerId)),
    db.select().from(bills).where(eq(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
  ]);

  const today = todayISO();
  const bucket = (stage: Stage) => rows.filter((r) => r.stage === stage);
  const sameDay = (value: unknown) => toLocalDateISO(value) === today;

  const patientsWithUnbilledOpd = new Set(
    opdItemRows.filter((item) => !item.billId).map((item) => item.patientId),
  );
  const patientsBilledToday = new Set(
    billRows.filter((b) => sameDay(b.issuedAt)).map((b) => b.patientId),
  );

  const activeOpdPatients = bucket("opd").filter(
    (p) =>
      p.stage === "opd" &&
      !(patientsBilledToday.has(p.id) && !patientsWithUnbilledOpd.has(p.id)),
  );
  const activeOpdPatientIds = new Set(activeOpdPatients.map((p) => p.id));

  const todayOpdVisits = opdVisitRows.filter(
    (v) => sameDay(v.visitAt) && activeOpdPatientIds.has(v.patientId),
  );
  const opdTodayPatientIds = Array.from(new Set(todayOpdVisits.map((v) => v.patientId)));

  return {
    stages: {
      registered: bucket("registered"),
      opd: activeOpdPatients,
      ipd: bucket("ipd"),
      discharged: bucket("discharged"),
    },
    stats: {
      registeredToday: rows.filter((r) => r.stage === "registered" && sameDay(r.registeredAt)).length,
      opdToday: todayOpdVisits.length,
      admittedToday: admRows.filter((a) => sameDay(a.admittedAt)).length,
      dischargedToday: admRows.filter((a) => sameDay(a.dischargedAt)).length,
      activeIpd: bucket("ipd").length,
      totalPatients: rows.length,
      totalDue: round2(rows.reduce((s, r) => s + r.due, 0)),
      receivedToday: round2(
        receiptsToday
          .filter((r) => sameDay(r.receivedAt))
          .reduce((s, r) => s + num(r.amount), 0),
      ),
    },
    opdTodayPatientIds,
  };
}