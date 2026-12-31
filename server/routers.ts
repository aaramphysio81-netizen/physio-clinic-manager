// File: server/routers.ts
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import pg from "pg";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { compare, hash as bcryptHash } from "bcryptjs";
import { asc, eq } from "drizzle-orm";
import { db } from "./_core/db";
import { users } from "../drizzle/schema";
import {
  router,
  publicProcedure,
  protectedProcedure,
  activeMemberProcedure,
  accountingEditorProcedure,
  ownerProcedure,
} from "./_core/trpc";
import {
  authProvider,
  registerLocalUser,
  createUserByOwner,
  hasExistingOwnerOrUser,
  AuthError,
  EmailTakenError,
  RegistrationClosedError,
  UsernameTakenError,
} from "./_core/auth";
import {
  storageCommit,
  storageDeleteOwned,
  storageListByOwner,
  storagePutUrl,
  StorageError,
} from "./_core/storage";
import {
  genericRequestMessage,
  invalidCodeMessage,
  requestOwnerPasswordReset,
  resetOwnerPassword,
} from "./services/passwordReset";
import * as q from "./db";
import * as ledgerMod from "./ledger";
import { recordSalePayment } from "./ledger";

const { Pool } = pg;
const execFileAsync = promisify(execFile);

const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 2000;
const idempotencyCache = new Map<
  string,
  { expiresAt: number; inFlight?: Promise<unknown>; value?: unknown }
>();

function pruneExpiredIdempotencyEntries(now: number) {
  if (idempotencyCache.size < 200) return;

  for (const [key, entry] of idempotencyCache.entries()) {
    if (entry.expiresAt <= now && !entry.inFlight) {
      idempotencyCache.delete(key);
    }
  }

  if (idempotencyCache.size > IDEMPOTENCY_MAX_ENTRIES) {
    const excess = idempotencyCache.size - IDEMPOTENCY_MAX_ENTRIES;
    let removed = 0;
    for (const [key, entry] of idempotencyCache.entries()) {
      if (!entry.inFlight) {
        idempotencyCache.delete(key);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }
}

async function runIdempotent<T>(
  scopeKey: string,
  idempotencyKey: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const cleanKey = idempotencyKey?.trim();
  if (!cleanKey) {
    return await fn();
  }

  const now = Date.now();
  pruneExpiredIdempotencyEntries(now);

  const cacheKey = `${scopeKey}:${cleanKey}`;
  const existing = idempotencyCache.get(cacheKey);
  if (existing && existing.expiresAt > now) {
    if (existing.inFlight) {
      return (await existing.inFlight) as T;
    }
    if ("value" in existing) {
      return existing.value as T;
    }
  }

  const promise = (async () => {
    try {
      const result = await fn();
      idempotencyCache.set(cacheKey, {
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS,
        value: result,
      });
      return result;
    } catch (err) {
      idempotencyCache.delete(cacheKey);
      throw err;
    }
  })();

  idempotencyCache.set(cacheKey, {
    expiresAt: now + IDEMPOTENCY_TTL_MS,
    inFlight: promise,
  });

  return await promise;
}

function roundMoney(value: number): number {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function normalizePhoneDigits(raw: string | null | undefined): string {
  const digits = String(raw ?? "").replace(/\D+/g, "");
  if (!digits) return "";
  if (digits.startsWith("977") && digits.length > 10) {
    return digits.slice(3);
  }
  return digits;
}

function extractPatientRows(raw: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(raw)) return raw as Array<Record<string, unknown>>;
  if (Array.isArray((raw as { patients?: unknown })?.patients)) {
    return (raw as { patients: Array<Record<string, unknown>> }).patients;
  }
  if (Array.isArray((raw as { items?: unknown })?.items)) {
    return (raw as { items: Array<Record<string, unknown>> }).items;
  }
  return [];
}

function computeSupplierDueSummary(purchaseRows: unknown): {
  suppliersDueTotal: number;
  unpaidSupplierCount: number;
} {
  const list = Array.isArray(purchaseRows) ? purchaseRows : [];
  const dueBySupplier = new Map<string, number>();

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;

    const partyKey = String(row.supplierName ?? "").trim().toLowerCase() || "unknown";
    const kind = String(row.entryKind ?? row.type ?? "purchase").toLowerCase();
    if (kind.includes("return")) {
      if (String(row.refundMethod ?? "").toLowerCase() === "credit") {
        const returned = Math.max(0, Number(row.total ?? row.subtotal ?? 0) || 0);
        dueBySupplier.set(
          partyKey,
          roundMoney((dueBySupplier.get(partyKey) ?? 0) - returned),
        );
      }
      continue;
    }

    const explicitDue =
      row.due ?? row.balanceDue ?? row.dueAmount ?? row.amountDue ?? row.payable ?? null;

    let itemDue = 0;
    if (explicitDue !== null && explicitDue !== undefined && explicitDue !== "") {
      itemDue = Math.max(0, Number(explicitDue) || 0);
    } else {
      const total = Number(row.total ?? row.grandTotal ?? row.amount ?? row.subtotal ?? 0) || 0;
      const paid =
        Number(
          row.paid ?? row.paidTotal ?? row.paidAmount ?? row.amountPaid ?? row.received ?? 0,
        ) || 0;
      itemDue = Math.max(0, total - paid);
    }

    dueBySupplier.set(
      partyKey,
      roundMoney((dueBySupplier.get(partyKey) ?? 0) + roundMoney(itemDue)),
    );
  }

  const positiveDues = [...dueBySupplier.values()].map((due) => Math.max(0, due));
  return {
    suppliersDueTotal: roundMoney(positiveDues.reduce((sum, due) => sum + due, 0)),
    unpaidSupplierCount: positiveDues.filter((due) => due > 0).length,
  };
}

function computeClosingStockSummary(itemRows: unknown): {
  closingStockValue: number;
  closingStockUnits: number;
} {
  const list = Array.isArray(itemRows) ? itemRows : [];
  let stockValue = 0;
  let stockUnits = 0;

  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const qty = Math.max(
      0,
      Number(row.stockQty ?? row.currentStock ?? row.stock ?? 0) || 0,
    );
    const rate = Math.max(
      0,
      Number(row.purchasePrice ?? row.buyRate ?? row.costPrice ?? row.unitCost ?? 0) || 0,
    );
    stockUnits += qty;
    stockValue = roundMoney(stockValue + qty * rate);
  }

  return {
    closingStockValue: stockValue,
    closingStockUnits: stockUnits,
  };
}

/**
 * Builds deterministic Profit & Loss and Balance Sheet reports strictly under
 * accrual accounting and the Matching Principle.
 */
function buildFinancialStatements(params: {
  fromDate: string;
  toDate: string;
  trialRows: unknown;
  journalRows: unknown;
  itemRows: unknown;
  purchaseRows: unknown;
  salesRows: unknown;
  expenseRows: unknown;
  closingStockOverride?: number;
}) {
  const {
    fromDate,
    toDate,
    trialRows,
    journalRows,
    itemRows,
    purchaseRows,
    salesRows,
    expenseRows,
    closingStockOverride,
  } = params;

  const auditFlags: string[] = [];
  const items = Array.isArray(itemRows) ? (itemRows as Record<string, unknown>[]) : [];
  const purchases = Array.isArray(purchaseRows) ? (purchaseRows as Record<string, unknown>[]) : [];
  const sales = Array.isArray(salesRows) ? (salesRows as Record<string, unknown>[]) : [];
  const expensesList = Array.isArray(expenseRows) ? (expenseRows as Record<string, unknown>[]) : [];
  const trials = Array.isArray(trialRows) ? (trialRows as Record<string, unknown>[]) : [];
  const journals = Array.isArray(journalRows) ? (journalRows as Record<string, unknown>[]) : [];

  const inPeriod = (rawDate: unknown) => {
    const s = String(rawDate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
    return s >= fromDate && s <= toDate;
  };

  const upToToDate = (rawDate: unknown) => {
    const s = String(rawDate ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return true;
    return s <= toDate;
  };

  let openingStock = 0;
  let computedClosingStockAtCost = 0;
  for (const item of items) {
    const buyRate = Math.max(
      0,
      Number(item.purchasePrice ?? item.buyRate ?? item.costPrice ?? item.unitCost ?? 0) || 0,
    );
    const openQty = Math.max(
      0,
      Number(item.openingStock ?? item.opening_stock ?? 0) || 0,
    );
    const liveQty = Math.max(
      0,
      Number(item.stockQty ?? item.currentStock ?? item.stock ?? 0) || 0,
    );
    openingStock = roundMoney(openingStock + openQty * buyRate);
    computedClosingStockAtCost = roundMoney(computedClosingStockAtCost + liveQty * buyRate);
  }

  let grossPurchases = 0;
  let purchaseReturns = 0;
  let purchaseDiscounts = 0;
  let directExpenses = 0;
  const directExpenseMap = new Map<string, number>();

  for (const p of purchases) {
    if (!inPeriod(p.purchasedAt ?? p.date ?? p.createdAt)) continue;
    const kind = String(p.entryKind ?? p.type ?? "purchase").toLowerCase();
    const sub = roundMoney(Number(p.subtotal ?? p.total ?? 0) || 0);
    const disc = roundMoney(Number(p.discount ?? 0) || 0);
    const freight = roundMoney(Number(p.freightIn ?? p.directExpense ?? 0) || 0);

    if (kind.includes("return")) {
      purchaseReturns = roundMoney(
        purchaseReturns + (sub > 0 ? sub : Math.abs(Number(p.total) || 0)),
      );
    } else {
      grossPurchases = roundMoney(grossPurchases + sub);
      purchaseDiscounts = roundMoney(purchaseDiscounts + disc);
    }

    if (freight > 0) {
      directExpenses = roundMoney(directExpenses + freight);
      directExpenseMap.set(
        "Freight Inwards",
        roundMoney((directExpenseMap.get("Freight Inwards") ?? 0) + freight),
      );
    }
  }

  let grossSales = 0;
  let salesReturns = 0;
  let salesDiscounts = 0;

  for (const s of sales) {
    if (!inPeriod(s.soldAt ?? s.date ?? s.createdAt)) continue;
    const kind = String(s.entryKind ?? s.type ?? "sale").toLowerCase();
    const sub = roundMoney(Number(s.subtotal ?? s.total ?? 0) || 0);
    const disc = roundMoney(Number(s.discount ?? 0) || 0);

    if (kind.includes("return")) {
      salesReturns = roundMoney(
        salesReturns + (sub > 0 ? sub : Math.abs(Number(s.total) || 0)),
      );
    } else {
      grossSales = roundMoney(grossSales + sub);
      salesDiscounts = roundMoney(salesDiscounts + disc);
    }
  }

  let drawingsAtCost = 0;
  let freeSamplesAtCost = 0;
  let operatingExpensesTotal = 0;
  let nonOperatingExpensesTotal = 0;
  let otherIncomeTotal = 0;
  const operatingExpenseMap = new Map<string, number>();

  for (const exp of expensesList) {
    if (!inPeriod(exp.spentAt ?? exp.date ?? exp.createdAt)) continue;
    const cat = String(exp.category ?? "General Expense").trim();
    const catLower = cat.toLowerCase();
    const amt = roundMoney(Number(exp.amount ?? 0) || 0);
    if (amt <= 0) continue;

    if (
      catLower.includes("freight") ||
      catLower.includes("carriage") ||
      catLower.includes("customs") ||
      catLower.includes("direct")
    ) {
      directExpenses = roundMoney(directExpenses + amt);
      directExpenseMap.set(cat, roundMoney((directExpenseMap.get(cat) ?? 0) + amt));
    } else if (catLower.includes("drawing")) {
      drawingsAtCost = roundMoney(drawingsAtCost + amt);
    } else if (catLower.includes("sample") || catLower.includes("promotional")) {
      freeSamplesAtCost = roundMoney(freeSamplesAtCost + amt);
      operatingExpensesTotal = roundMoney(operatingExpensesTotal + amt);
      operatingExpenseMap.set(cat, roundMoney((operatingExpenseMap.get(cat) ?? 0) + amt));
    } else if (
      catLower.includes("interest") ||
      catLower.includes("loan") ||
      catLower.includes("bank charge")
    ) {
      nonOperatingExpensesTotal = roundMoney(nonOperatingExpensesTotal + amt);
    } else {
      operatingExpensesTotal = roundMoney(operatingExpensesTotal + amt);
      operatingExpenseMap.set(cat, roundMoney((operatingExpenseMap.get(cat) ?? 0) + amt));
    }
  }

  for (const je of journals) {
    if (!inPeriod(je.entryDate ?? je.date ?? je.createdAt)) continue;
    const srcType = String(je.sourceType ?? "").toLowerCase();
    const desc = String(je.description ?? "").toLowerCase();
    const lines = Array.isArray(je.lines) ? (je.lines as Record<string, unknown>[]) : [];

    if (srcType === "stock_adjustment" || desc.includes("drawing") || desc.includes("sample")) {
      for (const ln of lines) {
        const debit = roundMoney(Number(ln.debit ?? 0) || 0);
        const ledgerName = String(ln.ledgerName ?? ln.name ?? "").toLowerCase();
        if (debit > 0 && (ledgerName.includes("drawing") || desc.includes("drawing"))) {
          drawingsAtCost = roundMoney(drawingsAtCost + debit);
        } else if (debit > 0 && (ledgerName.includes("sample") || desc.includes("sample"))) {
          freeSamplesAtCost = roundMoney(freeSamplesAtCost + debit);
        }
      }
    }
  }

  const closingStock =
    closingStockOverride !== undefined
      ? roundMoney(Math.max(0, closingStockOverride))
      : computedClosingStockAtCost;

  const netSales = roundMoney(grossSales - salesReturns - salesDiscounts);
  const netPurchases = roundMoney(
    Math.max(
      0,
      grossPurchases -
        purchaseReturns -
        purchaseDiscounts -
        drawingsAtCost -
        freeSamplesAtCost,
    ),
  );
  const cogs = roundMoney(openingStock + netPurchases + directExpenses - closingStock);
  const grossProfit = roundMoney(netSales - cogs);

  const currentAssets: { code: string; name: string; amount: number; isClosingStock?: boolean }[] =
    [];
  const fixedAssets: { code: string; name: string; amount: number }[] = [];
  const currentLiabilities: { code: string; name: string; amount: number }[] = [];
  const longTermLiabilities: { code: string; name: string; amount: number }[] = [];
  const equityLines: { code: string; name: string; amount: number }[] = [];

  let hasClosingStockInTrial = false;
  let trialClosingStockSum = 0;

  for (const row of trials) {
    const code = String(row.code ?? "");
    const name = String(row.name ?? row.ledgerName ?? "Account");
    const type = String(row.type ?? "").toLowerCase();
    const group = String(row.group ?? "").toLowerCase();
    const debit = roundMoney(Number(row.debit ?? row.totalDebit ?? 0) || 0);
    const credit = roundMoney(Number(row.credit ?? row.totalCredit ?? 0) || 0);
    const netDebit = roundMoney(debit - credit);

    if (type === "income" || type === "revenue") {
      const netCredit = roundMoney(credit - debit);
      if (
        netCredit > 0 &&
        !name.toLowerCase().includes("sales") &&
        !name.toLowerCase().includes("patient revenue")
      ) {
        otherIncomeTotal = roundMoney(otherIncomeTotal + netCredit);
      }
      continue;
    }

    const isClosingStockRow =
      group.includes("closing") ||
      name.toLowerCase().includes("closing stock") ||
      name.toLowerCase().includes("closing inventory");

    if (isClosingStockRow) {
      hasClosingStockInTrial = true;
      trialClosingStockSum = roundMoney(trialClosingStockSum + Math.max(0, netDebit));
      continue;
    }

    if (type === "asset") {
      if (
        group.includes("fixed") ||
        name.toLowerCase().includes("equipment") ||
        name.toLowerCase().includes("vehicle") ||
        name.toLowerCase().includes("building") ||
        name.toLowerCase().includes("furniture")
      ) {
        if (netDebit !== 0) fixedAssets.push({ code, name, amount: netDebit });
      } else if (netDebit !== 0) {
        currentAssets.push({ code, name, amount: netDebit });
      }
    } else if (type === "liability") {
      const netCredit = roundMoney(-netDebit);
      if (group.includes("long") || name.toLowerCase().includes("loan")) {
        if (netCredit !== 0) longTermLiabilities.push({ code, name, amount: netCredit });
      } else if (netCredit !== 0) {
        currentLiabilities.push({ code, name, amount: netCredit });
      }
    } else if (type === "equity") {
      const netCredit = roundMoney(-netDebit);
      if (netCredit !== 0) {
        equityLines.push({ code, name, amount: netCredit });
      }
    }
  }

  const netProfit = roundMoney(
    grossProfit + otherIncomeTotal - operatingExpensesTotal - nonOperatingExpensesTotal,
  );

  const effectiveClosingStock = hasClosingStockInTrial
    ? roundMoney(trialClosingStockSum > 0 ? trialClosingStockSum : closingStock)
    : closingStock;

  if (
    hasClosingStockInTrial &&
    closingStockOverride !== undefined &&
    roundMoney(trialClosingStockSum) !== closingStock
  ) {
    auditFlags.push(
      `Closing stock override (${closingStock}) applied without duplicating trial balance inventory (${trialClosingStockSum}).`,
    );
  }

  currentAssets.push({
    code: "AST-STK",
    name: "Closing Stock (Lower of Cost or NRV)",
    amount: effectiveClosingStock,
    isClosingStock: true,
  });

  const openingCapital = roundMoney(equityLines.reduce((s, l) => s + l.amount, 0));
  const closingEquity = roundMoney(openingCapital + netProfit - drawingsAtCost);

  const totalCurrentAssets = roundMoney(currentAssets.reduce((s, a) => s + a.amount, 0));
  const totalFixedAssets = roundMoney(fixedAssets.reduce((s, a) => s + a.amount, 0));
  const totalAssets = roundMoney(totalCurrentAssets + totalFixedAssets);

  const totalCurrentLiabilities = roundMoney(
    currentLiabilities.reduce((s, l) => s + l.amount, 0),
  );
  const totalLongTermLiabilities = roundMoney(
    longTermLiabilities.reduce((s, l) => s + l.amount, 0),
  );
  const totalLiabilities = roundMoney(totalCurrentLiabilities + totalLongTermLiabilities);

  const totalLiabilitiesAndEquity = roundMoney(totalLiabilities + closingEquity);
  const discrepancy = roundMoney(totalAssets - totalLiabilitiesAndEquity);

  return {
    period: { fromDate, toDate },
    profitAndLoss: {
      grossSales,
      salesReturns,
      salesDiscounts,
      netSales,
      openingStock,
      grossPurchases,
      purchaseReturns,
      purchaseDiscounts,
      drawingsAtCost,
      freeSamplesAtCost,
      netPurchases,
      directExpenses,
      directExpenseLines: Array.from(directExpenseMap.entries()).map(([name, amount]) => ({
        name,
        amount,
      })),
      closingStock,
      cogs,
      grossProfit,
      otherIncome: otherIncomeTotal,
      operatingExpenses: operatingExpensesTotal,
      operatingExpenseLines: Array.from(operatingExpenseMap.entries()).map(([name, amount]) => ({
        name,
        amount,
      })),
      nonOperatingExpenses: nonOperatingExpensesTotal,
      netProfit,
    },
    balanceSheet: {
      asOfDate: toDate,
      currentAssets,
      fixedAssets,
      totalCurrentAssets,
      totalFixedAssets,
      totalAssets,
      currentLiabilities,
      longTermLiabilities,
      totalCurrentLiabilities,
      totalLongTermLiabilities,
      totalLiabilities,
      equityLines,
      openingCapital,
      netProfitForPeriod: netProfit,
      lessDrawings: drawingsAtCost,
      closingEquity,
      totalLiabilitiesAndEquity,
      discrepancy,
      isBalanced: Math.abs(discrepancy) <= 0.01,
    },
    auditFlags,
    filteredCounts: {
      purchasesInRange: purchases.filter((r) => inPeriod(r.purchasedAt ?? r.date ?? r.createdAt))
        .length,
      salesInRange: sales.filter((r) => inPeriod(r.soldAt ?? r.date ?? r.createdAt)).length,
      expensesInRange: expensesList.filter((r) => inPeriod(r.spentAt ?? r.date ?? r.createdAt))
        .length,
      asOfRangeValid: upToToDate(toDate),
    },
  };
}

/**
 * Runs a full book/ledger sync when `syncBooks` exists on `server/ledger.ts` or `server/db.ts`.
 */
async function runFullBooksSync(clinicOwnerId: string) {
  const ledgerHelpers = ledgerMod as Record<string, unknown>;
  const dbHelpers = q as Record<string, unknown>;

  const syncBooksFn =
    typeof ledgerHelpers.syncBooks === "function"
      ? (ledgerHelpers.syncBooks as (ownerId: string) => Promise<unknown>)
      : typeof dbHelpers.syncBooks === "function"
        ? (dbHelpers.syncBooks as (ownerId: string) => Promise<unknown>)
        : null;

  if (syncBooksFn) {
    const res = await syncBooksFn(clinicOwnerId);
    return {
      ok: true,
      synced: true,
      syncedAt: new Date().toISOString(),
      result: res,
    };
  }

  return {
    ok: true,
    synced: false,
    syncedAt: new Date().toISOString(),
    message: "No standalone syncBooks helper found; active vouchers are posted on write.",
  };
}

/**
 * Syncs accounting vouchers for stock/purchase/sale/provision changes when a dedicated
 * helper exists in `server/ledger.ts` or `server/db.ts`.
 */
async function syncAccountingAfterStockChange(
  clinicOwnerId: string,
  payload: {
    sourceType: "purchase" | "sale" | "stock_adjustment" | "provision";
    sourceId?: string;
    date?: string;
    amount?: number;
    paymentMethod?: "cash" | "bank" | "credit";
    liabilityLedgerId?: string | null;
    notes?: string | null;
  },
) {
  const ledgerHelpers = ledgerMod as Record<string, unknown>;
  const dbHelpers = q as Record<string, unknown>;

  const syncFn =
    typeof ledgerHelpers.syncStockAndPurchaseAccounting === "function"
      ? ledgerHelpers.syncStockAndPurchaseAccounting
      : typeof ledgerHelpers.syncJournalForSource === "function"
        ? ledgerHelpers.syncJournalForSource
        : typeof dbHelpers.syncStockAndPurchaseAccounting === "function"
          ? dbHelpers.syncStockAndPurchaseAccounting
          : typeof dbHelpers.syncJournalForSource === "function"
            ? dbHelpers.syncJournalForSource
            : null;

  if (typeof syncFn === "function") {
    await (
      syncFn as (ownerId: string, data: typeof payload) => Promise<unknown>
    )(clinicOwnerId, payload);
  }
}

/**
 * Central stock persistence helper starting from Purchase and direct Stock edits.
 * Prefers transactional stock/cost helpers on `q` (`server/db.ts`) and syncs accounting.
 */
async function persistItemStockUpdate(
  clinicOwnerId: string,
  input: {
    itemId: string;
    currentStock: number;
    openingStock?: number;
    lowStockThreshold?: number;
    buyRate?: number;
    notes?: string | null;
    sourceType?: "purchase" | "sale" | "stock_adjustment" | "provision";
    sourceId?: string;
    date?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    liabilityLedgerId?: string | null;
  },
) {
  const dbHelpers = q as Record<string, unknown>;
  const patch: Record<string, unknown> = {
    stockQty: input.currentStock,
    currentStock: input.currentStock,
  };
  if (typeof input.openingStock === "number" && Number.isFinite(input.openingStock)) {
    const openingInt = Math.max(0, Math.round(input.openingStock));
    patch.openingStock = openingInt;
    patch.opening_stock = openingInt;
  }
  if (typeof input.lowStockThreshold === "number" && Number.isFinite(input.lowStockThreshold)) {
    const thresholdInt = Math.max(0, Math.round(input.lowStockThreshold));
    patch.lowStockThreshold = thresholdInt;
    patch.low_stock_threshold = thresholdInt;
    patch.reorderLevel = thresholdInt;
  }
  if (typeof input.buyRate === "number" && Number.isFinite(input.buyRate)) {
    patch.purchasePrice = roundMoney(input.buyRate);
    patch.buyRate = roundMoney(input.buyRate);
  }
  if (input.notes !== undefined) {
    patch.notes = input.notes;
  }

  let updated: unknown;
  if (typeof dbHelpers.updateTradeItemStock === "function") {
    updated = await (
      dbHelpers.updateTradeItemStock as (
        ownerId: string,
        itemId: string,
        data: Record<string, unknown>,
      ) => Promise<unknown>
    )(clinicOwnerId, input.itemId, patch);
  } else if (typeof dbHelpers.updateStock === "function") {
    updated = await (
      dbHelpers.updateStock as (
        ownerId: string,
        data: Record<string, unknown>,
      ) => Promise<unknown>
    )(clinicOwnerId, { itemId: input.itemId, ...patch });
  } else if (typeof q.updateTradeItem === "function") {
    updated = await q.updateTradeItem(
      clinicOwnerId,
      input.itemId,
      patch as Parameters<typeof q.updateTradeItem>[2],
    );
  } else {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "No item update helper found in server/db.",
    });
  }

  if (updated) {
    await syncAccountingAfterStockChange(clinicOwnerId, {
      sourceType: input.sourceType ?? "stock_adjustment",
      sourceId: input.sourceId ?? input.itemId,
      date: input.date,
      amount:
        typeof input.buyRate === "number"
          ? roundMoney(input.currentStock * input.buyRate)
          : undefined,
      paymentMethod: input.paymentMethod,
      liabilityLedgerId: input.liabilityLedgerId,
      notes: input.notes ?? null,
    });
  }

  return updated;
}

async function applyPurchaseCreateWired(
  clinicOwnerId: string,
  input: {
    supplierName: string;
    supplierPhone?: string | null;
    supplierInvoiceNo?: string | null;
    purchasedAt?: string;
    paymentMethod: "cash" | "bank" | "credit";
    liabilityLedgerId?: string | null;
    discount: number;
    notes?: string | null;
    items: Array<{ itemId: string; quantity: number; unitCost: number }>;
  },
) {
  const dbHelpers = q as Record<string, unknown>;
  const created =
    typeof dbHelpers.createPurchaseBillWithStock === "function"
      ? await (
          dbHelpers.createPurchaseBillWithStock as (
            ownerId: string,
            data: typeof input,
          ) => Promise<unknown>
        )(clinicOwnerId, input)
      : await q.createPurchaseBill(clinicOwnerId, input);

  const createdObj =
    created && typeof created === "object" ? (created as Record<string, unknown>) : {};
  const billId =
    typeof createdObj.id === "string"
      ? createdObj.id
      : typeof createdObj.purchaseId === "string"
        ? createdObj.purchaseId
        : undefined;
  const subtotal = roundMoney(
    input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0),
  );
  const netTotal = roundMoney(subtotal - input.discount);

  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: billId,
    date: input.purchasedAt,
    amount: netTotal,
    paymentMethod: input.paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null,
    notes: input.notes ?? null,
  });

  return created;
}

async function applyPurchaseUpdateWired(
  clinicOwnerId: string,
  input: {
    purchaseId: string;
    supplierName?: string;
    supplierPhone?: string | null;
    supplierInvoiceNo?: string | null;
    purchasedAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    liabilityLedgerId?: string | null;
    discount?: number;
    notes?: string | null;
    items?: Array<{ itemId: string; quantity: number; unitCost: number }>;
  },
) {
  const dbHelpers = q as Record<string, unknown>;
  const updateFn =
    typeof dbHelpers.updatePurchaseBillWithStock === "function"
      ? (dbHelpers.updatePurchaseBillWithStock as (
          ownerId: string,
          data: typeof input,
        ) => Promise<unknown>)
      : typeof dbHelpers.updatePurchaseBill === "function"
        ? (dbHelpers.updatePurchaseBill as (
            ownerId: string,
            data: typeof input,
          ) => Promise<unknown>)
        : null;

  if (!updateFn) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Purchase bill update is not yet implemented in server/db.ts. Add updatePurchaseBillWithStock(ownerId, input) to roll back old stock/ledger effects and apply updated purchase items.",
    });
  }

  const updated = await updateFn(clinicOwnerId, input);
  if (!updated) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Purchase bill not found." });
  }

  const updatedObj =
    typeof updated === "object" && updated !== null ? (updated as Record<string, unknown>) : {};
  const computedTotal =
    typeof updatedObj.total === "number" || typeof updatedObj.total === "string"
      ? roundMoney(Number(updatedObj.total) || 0)
      : input.items
        ? roundMoney(
            input.items.reduce((sum, l) => sum + l.quantity * roundMoney(l.unitCost), 0) -
              roundMoney(input.discount ?? 0),
          )
        : undefined;

  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: input.purchaseId,
    date: input.purchasedAt,
    amount: computedTotal,
    paymentMethod: input.paymentMethod,
    liabilityLedgerId: input.liabilityLedgerId ?? null,
    notes: input.notes ?? null,
  });

  return updated;
}

async function applyPurchaseDeleteWired(clinicOwnerId: string, purchaseId: string) {
  const dbHelpers = q as Record<string, unknown>;
  const deleteFn =
    typeof dbHelpers.deletePurchaseBillWithStock === "function"
      ? (dbHelpers.deletePurchaseBillWithStock as (
          ownerId: string,
          id: string,
        ) => Promise<unknown>)
      : typeof dbHelpers.deletePurchaseBill === "function"
        ? (dbHelpers.deletePurchaseBill as (
            ownerId: string,
            id: string,
          ) => Promise<unknown>)
        : null;

  if (!deleteFn) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Purchase bill deletion is not yet implemented in server/db.ts. Add deletePurchaseBillWithStock(ownerId, purchaseId) to reverse stock quantities and linked purchase journal entries.",
    });
  }

  const deleted = await deleteFn(clinicOwnerId, purchaseId);
  if (!deleted) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Purchase bill not found." });
  }

  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "purchase",
    sourceId: purchaseId,
    amount: 0,
  });

  return deleted;
}

async function applyProvisionUpdateWired(
  clinicOwnerId: string,
  input: {
    provisionBillId: string;
    customerName?: string;
    customerPhone?: string | null;
    provisionedAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
    discount?: number;
    notes?: string | null;
    items?: Array<{ itemId: string; quantity: number; unitPrice: number }>;
  },
) {
  const dbHelpers = q as Record<string, unknown>;
  const updateFn =
    typeof dbHelpers.updateProvisionBillWithStock === "function"
      ? (dbHelpers.updateProvisionBillWithStock as (
          ownerId: string,
          data: typeof input,
        ) => Promise<unknown>)
      : typeof dbHelpers.updateProvisionBill === "function"
        ? (dbHelpers.updateProvisionBill as (
            ownerId: string,
            data: typeof input,
          ) => Promise<unknown>)
        : null;

  if (!updateFn) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Provision bill update is not yet implemented in server/db.ts. Add updateProvisionBillWithStock(ownerId, input) to adjust stock and provision amounts.",
    });
  }

  const updated = await updateFn(clinicOwnerId, input);
  if (!updated) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Provision bill not found." });
  }

  const updatedObj =
    typeof updated === "object" && updated !== null ? (updated as Record<string, unknown>) : {};
  const computedTotal =
    typeof updatedObj.total === "number" || typeof updatedObj.total === "string"
      ? roundMoney(Number(updatedObj.total) || 0)
      : input.items
        ? roundMoney(
            input.items.reduce((sum, l) => sum + l.quantity * roundMoney(l.unitPrice), 0) -
              roundMoney(input.discount ?? 0),
          )
        : undefined;

  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "provision",
    sourceId: input.provisionBillId,
    date: input.provisionedAt,
    amount: computedTotal,
    paymentMethod: input.paymentMethod,
    notes: input.notes ?? null,
  });

  return updated;
}

async function applyProvisionDeleteWired(clinicOwnerId: string, provisionBillId: string) {
  const dbHelpers = q as Record<string, unknown>;
  const deleteFn =
    typeof dbHelpers.deleteProvisionBillWithStock === "function"
      ? (dbHelpers.deleteProvisionBillWithStock as (
          ownerId: string,
          id: string,
        ) => Promise<unknown>)
      : typeof dbHelpers.deleteProvisionBill === "function"
        ? (dbHelpers.deleteProvisionBill as (
            ownerId: string,
            id: string,
          ) => Promise<unknown>)
        : null;

  if (!deleteFn) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Provision bill deletion is not yet implemented in server/db.ts. Add deleteProvisionBillWithStock(ownerId, provisionBillId) to restore stock quantities and remove linked provision entries.",
    });
  }

  const deleted = await deleteFn(clinicOwnerId, provisionBillId);
  if (!deleted) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Provision bill not found." });
  }

  await syncAccountingAfterStockChange(clinicOwnerId, {
    sourceType: "provision",
    sourceId: provisionBillId,
    amount: 0,
  });

  return deleted;
}

async function completeOpdStageIfNotInIpd(clinicOwnerId: string, patientId: string) {
  const dbHelpers = q as Record<string, unknown>;
  const markFn =
    typeof dbHelpers.completeOpdVisitAndStage === "function"
      ? (dbHelpers.completeOpdVisitAndStage as (
          ownerId: string,
          pid: string,
        ) => Promise<unknown>)
      : typeof dbHelpers.markOpdCompleted === "function"
        ? (dbHelpers.markOpdCompleted as (ownerId: string, pid: string) => Promise<unknown>)
        : null;

  if (markFn) {
    await markFn(clinicOwnerId, patientId);
    return;
  }

  if (typeof q.getPatientDetail === "function" && typeof q.updatePatient === "function") {
    const detail = (await q.getPatientDetail(clinicOwnerId, patientId)) as
      | Record<string, unknown>
      | null
      | undefined;
    const patientRow = (detail?.patient ?? detail) as Record<string, unknown> | undefined;
    const currentStage = String(patientRow?.stage ?? "").toLowerCase();
    const hasActiveAdmission = Boolean(
      detail?.admission ?? detail?.activeAdmission ?? detail?.currentAdmission,
    );

    if (currentStage === "opd" && !hasActiveAdmission) {
      await q.updatePatient(clinicOwnerId, patientId, {
        stage: "discharged",
      } as Parameters<typeof q.updatePatient>[2]);
    }
  }
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (typeof err === "object" && err !== null) {
    const e = err as {
      message?: unknown;
      stderr?: unknown;
      stdout?: unknown;
      cause?: { message?: unknown };
    };
    const text = String((e.stderr || e.stdout || e.message || e.cause?.message) ?? "").trim();
    if (text) return text;
  }
  return fallback;
}

function isActiveOpdPackageError(err: unknown): boolean {
  const msg = getErrorMessage(err, "");
  return /cannot admit patient to ipd while opd package/i.test(msg);
}

function isPgLockOrSerializationError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) return false;
  const e = err as { code?: unknown; cause?: { code?: unknown }; message?: unknown };
  const code = String(e.code ?? e.cause?.code ?? "");
  if (code === "40001" || code === "40P01" || code === "55P03") {
    return true;
  }
  const msg = String(e.message ?? "").toLowerCase();
  return (
    msg.includes("deadlock detected") ||
    msg.includes("could not serialize access") ||
    msg.includes("lock timeout") ||
    msg.includes("canceling statement due to lock timeout")
  );
}

function mapMutationError(err: unknown, fallback: string): TRPCError {
  if (err instanceof TRPCError) return err;
  const message = getErrorMessage(err, fallback);
  if (isActiveOpdPackageError(err)) {
    return new TRPCError({
      code: "BAD_REQUEST",
      message,
      cause: { code: "ACTIVE_OPD_PACKAGE", reason: "active_opd_package" },
    });
  }
  if (isPgLockOrSerializationError(err)) {
    return new TRPCError({
      code: "CONFLICT",
      message: "Concurrent update conflict detected. Please retry your request.",
    });
  }
  if (/not found/i.test(message)) {
    return new TRPCError({ code: "NOT_FOUND", message });
  }
  return new TRPCError({
    code: "BAD_REQUEST",
    message,
  });
}

const DEFAULT_LOCAL_DB_URL = "postgresql://postgres:postgres@localhost:5432/physio_clinic_local";

// Recovery codes are temporary auth state and must not be copied between environments.
const SYNC_SKIP_TABLES = new Set([
  "__drizzle_migrations",
  "password_reset_codes",
]);
const SYNC_STATE_FILE = path.resolve(process.cwd(), ".local-live-sync-state.json");

function writeLastPushTimestamp(isoTimestamp: string) {
  try {
    fs.writeFileSync(
      SYNC_STATE_FILE,
      JSON.stringify({ lastPushedAt: isoTimestamp }, null, 2),
      "utf8",
    );
  } catch {
    // non-fatal if filesystem is read-only
  }
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`;
}

function serializeDbValue(val: unknown): unknown {
  if (val === undefined || val === null) {
    return null;
  }
  if (val instanceof Date) {
    return Number.isNaN(val.getTime()) ? null : val.toISOString();
  }
  if (Buffer.isBuffer(val)) {
    return val;
  }
  if (Array.isArray(val) || typeof val === "object") {
    return JSON.stringify(val);
  }
  return val;
}

function resolveLiveDatabaseUrl(): string {
  const url =
    process.env.LIVE_DATABASE_URL?.trim() ||
    process.env.SUPABASE_DATABASE_URL?.trim() ||
    process.env.REMOTE_DATABASE_URL?.trim() ||
    "";

  if (!url) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "LIVE_DATABASE_URL is not configured in .env. Add your live PostgreSQL/Supabase connection string to LIVE_DATABASE_URL and restart the server.",
    });
  }
  return url;
}

function createSyncPools() {
  const liveUrl = resolveLiveDatabaseUrl();
  const localUrl = process.env.LOCAL_DATABASE_URL?.trim() || DEFAULT_LOCAL_DB_URL;
  const requiresSsl = /supabase\.co|pooler\.supabase\.com|sslmode=require/i.test(liveUrl);

  const livePool = new Pool({
    connectionString: liveUrl,
    ssl: requiresSsl ? { rejectUnauthorized: false } : undefined,
    max: 2,
  });
  const localPool = new Pool({
    connectionString: localUrl,
    max: 2,
  });

  return { livePool, localPool };
}

async function syncSerialSequencesForTable(client: pg.PoolClient, tableName: string) {
  const seqRes = await client.query<{ column_name: string; seq_name: string | null }>(
    `
    SELECT
      a.attname AS column_name,
      pg_get_serial_sequence(format('%I.%I', 'public', $1::text), a.attname) AS seq_name
    FROM pg_attribute a
    WHERE a.attrelid = format('%I.%I', 'public', $1::text)::regclass
      AND a.attnum > 0
      AND NOT a.attisdropped
    `,
    [tableName],
  );

  for (const row of seqRes.rows) {
    if (!row.seq_name) continue;
    await client.query(
      `
      SELECT setval(
        $1::regclass,
        COALESCE((SELECT MAX(${quoteIdent(row.column_name)}) FROM ${quoteIdent(tableName)}), 1),
        EXISTS(SELECT 1 FROM ${quoteIdent(tableName)})
      )
      `,
      [row.seq_name],
    );
  }
}

async function copyAllTablesBetweenClients(
  sourceClient: pg.PoolClient,
  targetClient: pg.PoolClient,
) {
  const tablesRes = await sourceClient.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const tables = tablesRes.rows
    .map((r) => r.tablename)
    .filter((name) => !SYNC_SKIP_TABLES.has(name));

  await targetClient.query("BEGIN");
  await targetClient.query("SET session_replication_role = 'replica';");

  try {
    if (tables.length > 0) {
      const quotedList = tables.map(quoteIdent).join(", ");
      await targetClient.query(`TRUNCATE TABLE ${quotedList} RESTART IDENTITY CASCADE;`);
    }

    let totalRows = 0;

    for (const tablename of tables) {
      const { rows } = await sourceClient.query<Record<string, unknown>>(
        `SELECT * FROM ${quoteIdent(tablename)}`,
      );
      if (rows.length === 0) continue;

      const colNames = Object.keys(rows[0]);
      const cols = colNames.map(quoteIdent).join(", ");
      const placeholders = colNames.map((_, idx) => `$${idx + 1}`).join(", ");
      const insertSql = `INSERT INTO ${quoteIdent(tablename)} (${cols}) VALUES (${placeholders})`;

      for (const row of rows) {
        const vals = colNames.map((col) => serializeDbValue(row[col]));
        await targetClient.query(insertSql, vals);
      }

      await syncSerialSequencesForTable(targetClient, tablename);
      totalRows += rows.length;
    }

    await targetClient.query("SET session_replication_role = 'origin';");
    await targetClient.query("COMMIT");

    return {
      tablesSynced: tables.length,
      totalRows,
    };
  } catch (err) {
    try {
      await targetClient.query("SET session_replication_role = 'origin';");
      await targetClient.query("ROLLBACK");
    } catch {
      // ignore rollback errors
    }
    throw err;
  }
}

async function syncDatabaseFromLive() {
  const { livePool, localPool } = createSyncPools();
  const liveClient = await livePool.connect();
  const localClient = await localPool.connect();

  try {
    await ensureOpdSessionSchema(localClient);
    const { tablesSynced, totalRows } = await copyAllTablesBetweenClients(
      liveClient,
      localClient,
    );
    return {
      ok: true,
      synced: true,
      direction: "live_to_local" as const,
      tablesSynced,
      totalRows,
      syncedAt: new Date().toISOString(),
      message: `Synced ${totalRows} rows across ${tablesSynced} tables from Live Supabase to local database.`,
    };
  } finally {
    liveClient.release();
    localClient.release();
    await livePool.end().catch(() => {});
    await localPool.end().catch(() => {});
  }
}

async function ensureOpdSessionSchema(client: pg.PoolClient) {
  const { rows } = await client.query<{ exists: boolean }>(
    `SELECT to_regclass('public.opd_visits') IS NOT NULL AS exists`,
  );
  if (!rows[0]?.exists) return;

  await client.query(`
    ALTER TABLE "opd_visits"
      ADD COLUMN IF NOT EXISTS "package_id" uuid,
      ADD COLUMN IF NOT EXISTS "session_number" integer
  `);

  await client.query(`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'opd_visits_package_id_opd_packages_id_fk'
          AND conrelid = 'public.opd_visits'::regclass
      ) THEN
        ALTER TABLE "opd_visits"
          ADD CONSTRAINT "opd_visits_package_id_opd_packages_id_fk"
          FOREIGN KEY ("package_id") REFERENCES "public"."opd_packages"("id")
          ON DELETE SET NULL;
      END IF;
    END
    $$;
  `);
}

async function pushDatabaseToLive(_options?: { forceFull?: boolean }) {
  const { livePool, localPool } = createSyncPools();
  const liveClient = await livePool.connect();
  const localClient = await localPool.connect();
  const pushStartedAt = new Date().toISOString();

  try {
    const { tablesSynced, totalRows } = await copyAllTablesBetweenClients(
      localClient,
      liveClient,
    );
    writeLastPushTimestamp(pushStartedAt);

    return {
      ok: true,
      synced: true,
      pushed: true,
      incremental: false,
      since: null,
      direction: "local_to_live" as const,
      tablesSynced,
      totalRows,
      syncedAt: pushStartedAt,
      message: `Pushed ${totalRows} rows across ${tablesSynced} tables from local database to Live Supabase.`,
    };
  } finally {
    liveClient.release();
    localClient.release();
    await livePool.end().catch(() => {});
    await localPool.end().catch(() => {});
  }
}

async function pushCodeToGitHub(commitMessage?: string) {
  const cwd = process.cwd();

  try {
    await execFileAsync("git", ["rev-parse", "--is-inside-work-tree"], { cwd });
    await execFileAsync("git", ["remote", "get-url", "origin"], { cwd });
  } catch {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message:
        "Git repository or 'origin' remote is not available in this runtime environment.",
    });
  }

  await execFileAsync("git", ["add", "-A"], { cwd });

  const { stdout: statusOut } = await execFileAsync("git", ["status", "--porcelain"], { cwd });
  const hasChanges = statusOut.trim().length > 0;

  if (hasChanges) {
    const message =
      commitMessage?.trim() || `chore: push to live (${new Date().toISOString()})`;
    await execFileAsync("git", ["commit", "-m", message], { cwd });
  }

  const { stdout: branchOut } = await execFileAsync(
    "git",
    ["rev-parse", "--abbrev-ref", "HEAD"],
    { cwd },
  );
  const branch = branchOut.trim() || "main";

  const { stdout: pushOut, stderr: pushErr } = await execFileAsync(
    "git",
    ["push", "origin", branch],
    { cwd, timeout: 60_000 },
  );

  return {
    ok: true,
    pushed: true,
    branch,
    hadNewCommit: hasChanges,
    message: hasChanges
      ? `Committed and pushed code to ${branch}. Vercel deployment triggered.`
      : `Working tree clean; pushed ${branch} to GitHub.`,
    output: (pushOut || pushErr).trim(),
  };
}

const roleEnum = z.enum(["owner", "admin", "staff", "viewer"]);
const tradePaymentEnum = z.enum(["cash", "bank", "credit"]);
const idempotencyKeySchema = z.string().trim().min(1).max(128).optional();

const usernameSchema = z
  .string()
  .trim()
  .min(2, "Username must be at least 2 characters")
  .max(40, "Username must be at most 40 characters")
  .regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, underscores, or hyphens");

function buildBaseUsername(username?: string | null, email?: string | null): string {
  const cleanedExplicit = (username ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  if (cleanedExplicit.length >= 2) {
    return cleanedExplicit.slice(0, 32);
  }

  const emailPrefix = (email ?? "").split("@")[0] ?? "user";
  const cleanedEmail = emailPrefix
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  return (cleanedEmail || "user").slice(0, 28);
}

async function resolveUniqueUsername(explicitUsername: string | undefined, email: string | null) {
  const baseUsername = buildBaseUsername(explicitUsername, email);
  if (explicitUsername?.trim()) {
    return baseUsername;
  }

  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate =
      attempt === 0
        ? baseUsername
        : `${baseUsername.slice(0, 25)}_${Math.floor(100 + Math.random() * 900)}`;
    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.username, candidate))
      .limit(1);
    if (!existing) {
      return candidate;
    }
  }

  return `${baseUsername.slice(0, 20)}_${crypto.randomBytes(2).toString("hex")}`;
}

async function assertNotLastOwner(userId: string, nextRole?: string) {
  if (nextRole === undefined || nextRole === "owner") return;
  const [target] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!target) {
    throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
  }
  if (target.role === "owner") {
    const owners = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "owner"));
    if (owners.length <= 1) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "At least one Owner account must remain.",
      });
    }
  }
}

const authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user),

  hasOwner: publicProcedure.query(async () => {
    return { hasOwner: await hasExistingOwnerOrUser() };
  }),

  signup: publicProcedure
    .input(
      z
        .object({
          username: usernameSchema.optional().or(z.literal("")),
          password: z.string().min(6, "Use at least 6 characters"),
          name: z.string().trim().max(120).optional(),
          email: z.string().trim().email().nullable().optional(),
        })
        .refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
          message: "Enter a username or email address",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
        const finalUsername = await resolveUniqueUsername(input.username, normalizedEmail);

        const user = await registerLocalUser(
          finalUsername,
          input.password,
          input.name,
          normalizedEmail,
        );
        await authProvider().login(ctx.c, finalUsername, input.password);
        return user;
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        const errorMessage = e instanceof Error ? e.message : String(e ?? "");
        if (/email.*already (registered|taken|exists)|already (registered|taken).*email/i.test(errorMessage)) {
          throw new TRPCError({ code: "CONFLICT", message: errorMessage });
        }
        if (e instanceof RegistrationClosedError) {
          throw new TRPCError({ code: "FORBIDDEN", message: e.message });
        }
        if (e instanceof UsernameTakenError) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        if (e instanceof EmailTakenError) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        if (e instanceof AuthError) {
          const isEmailConflict =
            /email|registered|already (taken|exists)/i.test(e.message);
          throw new TRPCError({
            code: isEmailConflict ? "CONFLICT" : "BAD_REQUEST",
            message: e.message,
          });
        }
        throw e;
      }
    }),

  login: publicProcedure
    .input(
      z
        .object({
          username: z.string().trim().optional(),
          email: z.string().trim().optional(),
          password: z.string().min(1, "Enter your password"),
        })
        .refine((val) => Boolean(val.email?.trim()) || Boolean(val.username?.trim()), {
          message: "Enter your email or username",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const identifier = ((input.email || input.username) ?? "").trim();
        return await authProvider().login(ctx.c, identifier, input.password);
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof AuthError) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: e.message });
        }
        throw e;
      }
    }),

  requestPasswordReset: publicProcedure
    .input(z.object({ email: z.string().trim().email().max(254) }))
    .mutation(async ({ input }) => {
      await requestOwnerPasswordReset(input.email);
      return { message: genericRequestMessage };
    }),

  resetPassword: publicProcedure
    .input(
      z.object({
        email: z.string().trim().email().max(254),
        code: z.string().regex(/^\d{6}$/, "Enter the 6-digit code."),
        newPassword: z.string().min(6, "Use at least 6 characters"),
      }),
    )
    .mutation(async ({ input }) => {
      const reset = await resetOwnerPassword(input.email, input.code, input.newPassword);
      if (!reset) {
        throw new TRPCError({ code: "BAD_REQUEST", message: invalidCodeMessage });
      }
      return { ok: true };
    }),

  createUser: ownerProcedure
    .input(
      z
        .object({
          username: usernameSchema.optional().or(z.literal("")),
          password: z.string().min(6, "Use at least 6 characters"),
          name: z.string().trim().max(120).nullable().optional(),
          email: z.string().trim().email().nullable().optional(),
          role: roleEnum.default("viewer"),
        })
        .refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
          message: "Enter a username or email address",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
        const finalUsername = await resolveUniqueUsername(input.username, normalizedEmail);

        return await createUserByOwner(ctx.user.role, {
          ...input,
          username: finalUsername,
          email: normalizedEmail,
        });
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof UsernameTakenError) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        if (e instanceof AuthError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw e;
      }
    }),

  updateRole: ownerProcedure
    .input(
      z.object({
        userId: z.uuid(),
        role: roleEnum,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId && input.role !== "owner") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot remove your own Owner role.",
        });
      }
      await assertNotLastOwner(input.userId, input.role);
      const [updated] = await db
        .update(users)
        .set({ role: input.role })
        .where(eq(users.id, input.userId))
        .returning({
          id: users.id,
          username: users.username,
          name: users.name,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
        });
      if (!updated) {
        throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
      }
      return updated;
    }),

  updateUser: ownerProcedure
    .input(
      z.object({
        userId: z.uuid(),
        username: usernameSchema.optional(),
        name: z.string().trim().max(120).nullable().optional(),
        email: z.string().trim().email().nullable().optional(),
        role: roleEnum.optional(),
        newPassword: z.string().min(6, "Use at least 6 characters").optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId && input.role && input.role !== "owner") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot remove your own Owner role.",
        });
      }
      await assertNotLastOwner(input.userId, input.role);

      const normalizedEmail =
        input.email === undefined
          ? undefined
          : input.email
            ? input.email.trim().toLowerCase()
            : null;

      const patch: Partial<typeof users.$inferInsert> = {};
      if (input.username !== undefined) patch.username = input.username;
      if (input.name !== undefined) patch.name = input.name;
      if (normalizedEmail !== undefined) patch.email = normalizedEmail;
      if (input.role !== undefined) patch.role = input.role;
      if (input.newPassword !== undefined) {
        patch.passwordHash = await bcryptHash(input.newPassword, 10);
      }

      try {
        const [updated] = await db
          .update(users)
          .set(patch)
          .where(eq(users.id, input.userId))
          .returning({
            id: users.id,
            username: users.username,
            name: users.name,
            email: users.email,
            role: users.role,
            createdAt: users.createdAt,
          });
        if (!updated) {
          throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
        }
        return updated;
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof Error && /unique|duplicate/i.test(e.message)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "That username or email is already in use.",
          });
        }
        throw e;
      }
    }),

  deleteUser: ownerProcedure
    .input(z.object({ userId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot delete your own account while signed in.",
        });
      }

      await assertNotLastOwner(input.userId, "staff");

      try {
        await db.delete(users).where(eq(users.id, input.userId));
        return { ok: true, id: input.userId };
      } catch (e: unknown) {
        if (e instanceof Error && /foreign key|constraint/i.test(e.message)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "This user has linked records and cannot be deleted directly. Change their role instead.",
          });
        }
        throw e;
      }
    }),

  listUsers: ownerProcedure.query(async () => {
    return await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.createdAt));
  }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    await authProvider().logout(ctx.c);
    return { ok: true };
  }),

  changePassword: protectedProcedure
    .input(
      z.object({
        currentPassword: z.string().min(1, "Enter your current password"),
        newPassword: z.string().min(6, "Use at least 6 characters"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [row] = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
      if (!row?.passwordHash) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This account has no password to change.",
        });
      }
      const ok = await compare(input.currentPassword, row.passwordHash);
      if (!ok) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Your current password is not correct.",
        });
      }
      if (input.currentPassword === input.newPassword) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Choose a password different from the current one.",
        });
      }
      const passwordHash = await bcryptHash(input.newPassword, 10);
      await db.update(users).set({ passwordHash }).where(eq(users.id, ctx.user.id));
      return { ok: true };
    }),
});

const stageEnum = z.enum(["registered", "opd", "ipd", "discharged"]);
const money = z.number().min(0).max(100_000_000);
const positiveMoney = z.number().gt(0, "Amount must be greater than zero").max(100_000_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");
const fyCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{4}\/\d{2}$/, "Use BS financial year format like 2084/85");

const patientsRouter = router({
  list: protectedProcedure
    .input(z.object({ stage: stageEnum.optional(), search: z.string().optional() }).optional())
    .query(({ ctx, input }) =>
      q.listPatients(ctx.clinicOwnerId, { stage: input?.stage, search: input?.search }),
    ),

  get: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const detail = await q.getPatientDetail(ctx.clinicOwnerId, input.id);
      if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      return detail;
    }),

  create: activeMemberProcedure
    .input(
      z.object({
        fullName: z.string().trim().min(2, "Enter the patient's full name").max(120),
        age: z.number().int().min(0).max(130).nullable().optional(),
        sex: z.string().max(20).nullable().optional(),
        phone: z.string().trim().max(30).nullable().optional(),
        address: z.string().trim().max(300).nullable().optional(),
        complaint: z.string().trim().max(300).nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const normalizedPhone = normalizePhoneDigits(input.phone);
        if (normalizedPhone.length >= 6 && typeof q.listPatients === "function") {
          const existingList = await q.listPatients(ctx.clinicOwnerId);
          const rows = extractPatientRows(existingList);
          const duplicate = rows.find(
            (row) =>
              normalizePhoneDigits(
                typeof row?.phone === "string" ? row.phone : null,
              ) === normalizedPhone,
          );
          if (duplicate) {
            const dupName = String(
              duplicate.fullName ?? duplicate.name ?? "an existing patient",
            );
            throw new TRPCError({
              code: "CONFLICT",
              message: `Contact number is already registered to ${dupName}.`,
              cause: { code: "DUPLICATE_PHONE", reason: "duplicate_phone" },
            });
          }
        }

        return await q.createPatient(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not register patient.");
      }
    }),

  update: activeMemberProcedure
    .input(
      z.object({
        id: z.uuid(),
        fullName: z.string().trim().min(2).max(120).optional(),
        age: z.number().int().min(0).max(130).nullable().optional(),
        sex: z.string().max(20).nullable().optional(),
        phone: z.string().trim().max(30).nullable().optional(),
        address: z.string().trim().max(300).nullable().optional(),
        complaint: z.string().trim().max(300).nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, ...rest } = input;
        const row = await q.updatePatient(ctx.clinicOwnerId, id, rest);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
        return row;
      } catch (e) {
        throw mapMutationError(e, "Could not update patient.");
      }
    }),

  delete: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deletePatient(ctx.clinicOwnerId, input.id);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
        }
        return { ok: true, id: deleted.id };
      } catch (e) {
        throw mapMutationError(e, "Could not delete patient.");
      }
    }),
});

const opdRouter = router({
  send: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        fee: money.optional(),
        treatmentNotes: z.string().trim().max(2000).nullable().optional(),
        sessionsPlanned: z.number().int().min(0).max(200).nullable().optional(),
        packageId: z.uuid().nullable().optional(),
        completeSession: z.boolean().optional(),
        entryDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid date")
          .optional(),
        serviceIds: z.array(z.uuid()).optional(),
        serviceTimes: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
        serviceRates: z.record(z.string(), money).optional(),
        items: z
          .array(
            z.object({
              serviceId: z.uuid(),
              name: z.string().optional(),
              rate: money,
              quantity: z.number().int().min(1).max(200),
              lineTotal: money.optional(),
            }),
          )
          .optional(),
        keepInIpd: z.boolean().optional(),
        issueBillImmediately: z.boolean().default(false),
        otherCharges: money.optional(),
        discount: money.optional(),
        billNotes: z.string().trim().max(2000).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `opd.send:${ctx.clinicOwnerId}:${input.patientId}`,
        input.idempotencyKey,
        async () => {
          const hasCustomServiceItems =
            !input.packageId &&
            (((input.items?.length ?? 0) > 0) ||
              (input.serviceRates && Object.keys(input.serviceRates).length > 0));

          const derivedServiceTimes: Record<string, number> = {
            ...(input.serviceTimes ?? {}),
          };
          const derivedServiceRates: Record<string, number> = {
            ...(input.serviceRates ?? {}),
          };
          if (input.items) {
            for (const item of input.items) {
              derivedServiceRates[item.serviceId] = item.rate;
              derivedServiceTimes[item.serviceId] = item.quantity;
            }
          }

          const normalizedInput = {
            ...input,
            serviceTimes:
              Object.keys(derivedServiceTimes).length > 0 ? derivedServiceTimes : input.serviceTimes,
            serviceIds: hasCustomServiceItems
              ? input.items && input.items.length > 0
                ? input.items.map((item) => item.serviceId)
                : input.serviceIds
              : input.serviceIds,
            serviceRates:
              Object.keys(derivedServiceRates).length > 0
                ? derivedServiceRates
                : input.serviceRates,
            fee:
              !input.packageId &&
              ((input.serviceIds?.length ?? 0) > 0 || (input.items?.length ?? 0) > 0)
                ? 0
                : input.fee,
          };

          let visit: Awaited<ReturnType<typeof q.sendToOpd>>;
          try {
            visit = await q.sendToOpd(
              ctx.clinicOwnerId,
              normalizedInput.patientId,
              normalizedInput as Parameters<typeof q.sendToOpd>[2],
            );
          } catch (e) {
            throw mapMutationError(e, "Could not start OPD visit.");
          }
          if (!visit) {
            throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
          }

          const visitId =
            typeof visit === "object" &&
            visit !== null &&
            "id" in visit &&
            typeof visit.id === "string"
              ? visit.id
              : null;

          let bill = null;
          if (normalizedInput.issueBillImmediately) {
            try {
              bill = await q.createOpdBill(ctx.clinicOwnerId, {
                patientId: normalizedInput.patientId,
                opdVisitId: visitId,
                opdFee: normalizedInput.fee,
                otherCharges: normalizedInput.otherCharges,
                discount: normalizedInput.discount,
                notes: normalizedInput.billNotes ?? normalizedInput.treatmentNotes ?? null,
              });
              await completeOpdStageIfNotInIpd(ctx.clinicOwnerId, normalizedInput.patientId);
            } catch (e) {
              throw mapMutationError(e, "Could not issue OPD bill immediately.");
            }
          }

          return { visit, bill };
        },
      );
    }),

  listServices: protectedProcedure.query(({ ctx }) => q.listOpdServices(ctx.clinicOwnerId)),

  createService: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a service name").max(120),
        description: z.string().trim().max(500).nullable().optional(),
        rate: money,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createOpdService(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not create service.");
      }
    }),

  updateService: ownerProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(2, "Enter a service name").max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        rate: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, ...rest } = input;
        const row = await q.updateOpdService(ctx.clinicOwnerId, id, rest);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Service not found." });
        return row;
      } catch (e) {
        throw mapMutationError(e, "Could not update service.");
      }
    }),

  deleteService: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteOpdService(ctx.clinicOwnerId, input.id);
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Service not found." });
        return { ok: true, id: input.id };
      } catch (e) {
        throw mapMutationError(e, "Could not delete service.");
      }
    }),

  listPackages: protectedProcedure.query(({ ctx }) => q.listOpdPackages(ctx.clinicOwnerId)),

  createPackage: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a package name").max(120),
        description: z.string().trim().max(500).nullable().optional(),
        sessionsIncluded: z.number().int().min(1).max(500).default(1),
        price: money,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createOpdPackage(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not create package.");
      }
    }),

  updatePackage: ownerProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(2, "Enter a package name").max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        sessionsIncluded: z.number().int().min(1).max(500).optional(),
        price: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, ...rest } = input;
        const row = await q.updateOpdPackage(ctx.clinicOwnerId, id, rest);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Package not found." });
        return row;
      } catch (e) {
        throw mapMutationError(e, "Could not update package.");
      }
    }),

  deletePackage: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteOpdPackage(ctx.clinicOwnerId, input.id);
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Package not found." });
        return { ok: true, id: input.id };
      } catch (e) {
        throw mapMutationError(e, "Could not delete package.");
      }
    }),

  addItem: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        opdVisitId: z.uuid().nullable().optional(),
        itemType: z.enum(["service", "package"]),
        serviceId: z.uuid().nullable().optional(),
        packageId: z.uuid().nullable().optional(),
        quantity: z.number().int().min(1).max(200).default(1),
        customUnitPrice: money.optional(),
        rate: money.optional(),
        unitPrice: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const resolvedCustomPrice =
          input.customUnitPrice ?? input.rate ?? input.unitPrice;
        const row = await q.addOpdPatientItem(ctx.clinicOwnerId, {
          ...input,
          customUnitPrice: resolvedCustomPrice,
        });
        if (!row) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Patient or item not found." });
        }
        return row;
      } catch (e) {
        throw mapMutationError(e, "Could not add OPD item.");
      }
    }),

  listUnbilledItems: protectedProcedure
    .input(z.object({ patientId: z.uuid() }))
    .query(({ ctx, input }) => q.listUnbilledOpdItems(ctx.clinicOwnerId, input.patientId)),

  deleteItem: ownerProcedure
    .input(
      z.object({
        id: z.uuid().optional(),
        itemId: z.uuid().optional(),
        patientId: z.uuid().optional(),
        itemName: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        let targetId = input.id ?? input.itemId;
        if (!targetId && input.patientId && input.itemName) {
          const items = await q.listUnbilledOpdItems(ctx.clinicOwnerId, input.patientId);
          const match = items.find(
            (i) => i.itemName.trim().toLowerCase() === input.itemName!.trim().toLowerCase(),
          );
          targetId = match?.id;
        }
        if (!targetId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Item id is required." });
        }
        const ok = await q.removeOpdPatientItem(ctx.clinicOwnerId, targetId);
        if (!ok) {
          throw new TRPCError({ code: "NOT_FOUND", message: "OPD charge item not found." });
        }
        return { ok: true, id: targetId };
      } catch (e) {
        throw mapMutationError(e, "Could not delete OPD charge item.");
      }
    }),

  removeItem: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const ok = await q.removeOpdPatientItem(ctx.clinicOwnerId, input.id);
        if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "OPD charge item not found." });
        return { ok: true };
      } catch (e) {
        throw mapMutationError(e, "Could not remove OPD charge item.");
      }
    }),
});

const ipdRouter = router({
  admit: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        admittedAt: isoDate.optional(),
        roomType: z.enum(["ac", "non_ac"]).optional(),
        ratePerDay: money,
        foodIncluded: z.boolean(),
        foodRatePerDay: money.optional(),
        visitorFood: z.boolean().optional(),
        bedWard: z.string().trim().max(80).nullable().optional(),
        admittingNotes: z.string().trim().max(2000).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `ipd.admit:${ctx.clinicOwnerId}:${input.patientId}`,
        input.idempotencyKey,
        async () => {
          try {
            const row = await q.admitToIpd(ctx.clinicOwnerId, input.patientId, input);
            if (!row) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
            }
            return row;
          } catch (e) {
            if (e instanceof TRPCError) throw e;
            if (isActiveOpdPackageError(e)) {
              throw new TRPCError({
                code: "BAD_REQUEST",
                message: getErrorMessage(
                  e,
                  "Cannot admit patient to IPD while an OPD package is still in progress.",
                ),
                cause: { code: "ACTIVE_OPD_PACKAGE", reason: "active_opd_package" },
              });
            }
            if (e instanceof Error && /already has an active admission/.test(e.message)) {
              throw new TRPCError({ code: "CONFLICT", message: e.message });
            }
            throw mapMutationError(e, "Could not admit patient to IPD.");
          }
        },
      );
    }),
});

const billsRouter = router({
  list: protectedProcedure.query(({ ctx }) => q.listBills(ctx.clinicOwnerId)),

  get: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const result = await q.getBill(ctx.clinicOwnerId, input.id);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Bill not found." });

      const resultObj =
        typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
      const billRow =
        resultObj.bill && typeof resultObj.bill === "object"
          ? (resultObj.bill as Record<string, unknown>)
          : {};

      const patientObj =
        resultObj.patient && typeof resultObj.patient === "object"
          ? (resultObj.patient as { id?: unknown })
          : null;

      const patientId =
        (typeof billRow.patientId === "string" ? billRow.patientId : null) ??
        (typeof patientObj?.id === "string" ? patientObj.id : null);

      let opdItems = Array.isArray(billRow.opdItems)
        ? billRow.opdItems
        : Array.isArray(billRow.items)
          ? billRow.items
          : Array.isArray(resultObj.opdItems)
            ? resultObj.opdItems
            : [];

      let opdVisits = Array.isArray(resultObj.opdVisits) ? resultObj.opdVisits : [];

      if (patientId) {
        if (opdItems.length === 0 && typeof q.listUnbilledOpdItems === "function") {
          opdItems = await q.listUnbilledOpdItems(ctx.clinicOwnerId, patientId);
        }
        if (opdVisits.length === 0 || opdItems.length === 0) {
          const patientDetail = await q.getPatientDetail(ctx.clinicOwnerId, patientId);
          const detailObj =
            patientDetail && typeof patientDetail === "object"
              ? (patientDetail as Record<string, unknown>)
              : null;
          if (opdVisits.length === 0 && detailObj && Array.isArray(detailObj.opdVisits)) {
            opdVisits = detailObj.opdVisits;
          }
          if (opdItems.length === 0 && detailObj && Array.isArray(detailObj.opdItems)) {
            opdItems = detailObj.opdItems;
          }
        }
      }

      return {
        ...result,
        bill: {
          ...billRow,
          opdItems,
        },
        opdVisits,
      };
    }),

  delete: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteClinicBill(ctx.clinicOwnerId, input.id);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Clinic bill not found." });
        }
        return { ok: true, id: deleted.id, billNo: deleted.billNo };
      } catch (e) {
        throw mapMutationError(e, "Could not delete clinic bill.");
      }
    }),

  createOpdBill: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        opdVisitId: z.uuid().nullable().optional(),
        opdFee: money.optional(),
        otherCharges: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `bills.createOpdBill:${ctx.clinicOwnerId}:${input.patientId}`,
        input.idempotencyKey,
        async () => {
          try {
            const res = await q.createOpdBill(ctx.clinicOwnerId, input);
            if (!res) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
            }
            await completeOpdStageIfNotInIpd(ctx.clinicOwnerId, input.patientId);
            return res;
          } catch (e) {
            throw mapMutationError(e, "Could not generate OPD bill.");
          }
        },
      );
    }),

  discharge: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        dischargedAt: isoDate.optional(),
        ratePerDay: money.optional(),
        otherCharges: money.optional(),
        discount: money.optional(),
        opdFee: money.optional(),
        visitorFood: z.boolean().optional(),
        foodRatePerDay: money.optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `bills.discharge:${ctx.clinicOwnerId}:${input.patientId}`,
        input.idempotencyKey,
        async () => {
          try {
            const res = await q.dischargeAndBill(ctx.clinicOwnerId, input.patientId, input);
            if ("error" in res) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
            }
            return res;
          } catch (e) {
            throw mapMutationError(e, "Could not discharge and bill patient.");
          }
        },
      );
    }),

  addReceipt: activeMemberProcedure
    .input(
      z.object({
        billId: z.uuid(),
        amount: positiveMoney,
        method: z.string().trim().min(1).max(100),
        accountLedgerId: z.uuid().nullable().optional(),
        reference: z.string().trim().max(120).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        receivedAt: z.string().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `bills.addReceipt:${ctx.clinicOwnerId}:${input.billId}`,
        input.idempotencyKey,
        async () => {
          try {
            const amt = roundMoney(input.amount);
            const row = await q.addReceipt(ctx.clinicOwnerId, { ...input, amount: amt });
            if (!row) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Bill not found." });
            }
            return row;
          } catch (e) {
            throw mapMutationError(e, "Could not record bill receipt.");
          }
        },
      );
    }),

  addAdvanceReceipt: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        amount: positiveMoney,
        method: z.string().trim().min(1).max(100),
        accountLedgerId: z.uuid().nullable().optional(),
        reference: z.string().trim().max(120).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        receivedAt: z.string().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `bills.addAdvanceReceipt:${ctx.clinicOwnerId}:${input.patientId}`,
        input.idempotencyKey,
        async () => {
          try {
            const row = await q.addAdvanceReceipt(ctx.clinicOwnerId, {
              ...input,
              amount: roundMoney(input.amount),
            });
            if (!row) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
            }
            return row;
          } catch (e) {
            throw mapMutationError(e, "Could not record advance receipt.");
          }
        },
      );
    }),

  removeReceipt: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const row = await q.removeReceipt(ctx.clinicOwnerId, input.id);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Receipt not found." });
        return { ok: true };
      } catch (e) {
        throw mapMutationError(e, "Could not remove receipt.");
      }
    }),
});

const expensesRouter = router({
  list: protectedProcedure
    .input(z.object({ from: isoDate.optional(), to: isoDate.optional() }).optional())
    .query(({ ctx, input }) => q.listExpenses(ctx.clinicOwnerId, input?.from, input?.to)),

  create: activeMemberProcedure
    .input(
      z
        .object({
          spentAt: isoDate,
          category: z.string().trim().min(1).max(100),
          description: z.string().trim().max(300).nullable().optional(),
          amount: positiveMoney,
          paidFrom: z.enum(["cash", "bank", "credit"]).optional(),
          settlementType: z.enum(["payment", "credit"]).optional(),
          expenseLedgerId: z.uuid().nullable().optional(),
          liabilityLedgerId: z.uuid().nullable().optional(),
          payeeLedgerId: z.uuid().nullable().optional(),
          payeeName: z.string().trim().max(120).nullable().optional(),
          idempotencyKey: idempotencyKeySchema,
        })
        .refine(
          (val) => {
            const isCredit = val.paidFrom === "credit" || val.settlementType === "credit";
            return !isCredit || Boolean(val.liabilityLedgerId || val.payeeLedgerId);
          },
          {
            message: "Select a party, staff, or liability ledger for credit expenses.",
            path: ["liabilityLedgerId"],
          },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `expenses.create:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createExpense(ctx.clinicOwnerId, {
              ...input,
              amount: roundMoney(input.amount),
            });
          } catch (e) {
            throw mapMutationError(e, "Could not save expense.");
          }
        },
      );
    }),

  remove: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const row = await q.removeExpense(ctx.clinicOwnerId, input.id);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Expense not found." });
        return { ok: true };
      } catch (e) {
        throw mapMutationError(e, "Could not remove expense.");
      }
    }),

  removeAll: accountingEditorProcedure
    .input(
      z
        .object({
          allFiscalYears: z.boolean().optional(),
          from: isoDate.optional(),
          to: isoDate.optional(),
          idempotencyKey: idempotencyKeySchema,
        })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `expenses.removeAll:${ctx.clinicOwnerId}`,
        input?.idempotencyKey,
        async () => {
          try {
            return await q.removeAllExpenses(ctx.clinicOwnerId, {
              allFiscalYears: input?.allFiscalYears,
              from: input?.from,
              to: input?.to,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not remove expenses.");
          }
        },
      );
    }),

  summary: protectedProcedure.query(({ ctx }) => q.accountingSummary(ctx.clinicOwnerId)),
});

const saleLineSchema = z.object({
  itemId: z.uuid(),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: money,
});

const purchaseLineSchema = z.object({
  itemId: z.uuid(),
  quantity: z.number().int().min(1).max(100_000),
  unitCost: money,
});

const consolidateBillInputSchema = z
  .object({
    provisionBillIds: z.array(z.uuid()).optional(),
    provisionIds: z.array(z.uuid()).optional(),
    customerName: z.string().trim().max(140).nullable().optional(),
    customerPhone: z.string().trim().max(30).nullable().optional(),
    soldAt: isoDate.optional(),
    paymentMethod: tradePaymentEnum.default("cash"),
    paidAmount: money.optional(),
    discount: money.optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    idempotencyKey: idempotencyKeySchema,
  })
  .refine(
    (val) => Boolean((val.provisionBillIds?.length ?? 0) > 0 || (val.provisionIds?.length ?? 0) > 0),
    {
      message: "Select at least one provision bill",
      path: ["provisionBillIds"],
    },
  );

const salesPurchaseRouter = router({
  listItems: protectedProcedure.query(({ ctx }) => q.listTradeItems(ctx.clinicOwnerId)),

  createItem: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter an item name").max(140),
        sku: z.string().trim().max(40).nullable().optional(),
        unit: z.string().trim().min(1).max(24).default("pcs"),
        purchasePrice: money.optional().default(0),
        salePrice: money.optional().default(0),
        openingStock: z.number().int().min(0).max(1_000_000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const created = await q.createTradeItem(ctx.clinicOwnerId, input);
        const createdObj =
          created && typeof created === "object" ? (created as Record<string, unknown>) : {};
        const itemId = typeof createdObj.id === "string" ? createdObj.id : undefined;
        const openingQty = Math.max(0, Number(input.openingStock ?? 0) || 0);
        const rate = roundMoney(input.purchasePrice ?? 0);
        if (openingQty > 0 && rate > 0) {
          await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
            sourceType: "stock_adjustment",
            sourceId: itemId,
            amount: roundMoney(openingQty * rate),
            notes: `Opening stock for ${input.name}`,
          });
        }
        return created;
      } catch (e) {
        throw mapMutationError(e, "Could not create item.");
      }
    }),

  updateItem: accountingEditorProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(1).max(140).optional(),
        unit: z.string().trim().min(1).max(24).optional(),
        purchasePrice: money.optional(),
        salePrice: money.optional(),
        openingStock: z.number().min(0).max(1_000_000).optional(),
        stockQty: z.number().min(0).max(1_000_000).optional(),
        currentStock: z.number().min(0).max(1_000_000).optional(),
        lowStockThreshold: z.number().min(0).max(1_000_000).optional(),
        buyRate: money.optional(),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const {
          id,
          currentStock,
          stockQty,
          openingStock,
          lowStockThreshold,
          buyRate,
          purchasePrice,
          ...rest
        } = input;
        const patch: Record<string, unknown> = { ...rest };
        const nextStock = currentStock ?? stockQty;
        const nextBuyRate = buyRate ?? purchasePrice;
        if (typeof openingStock === "number" && Number.isFinite(openingStock)) {
          const openingInt = Math.max(0, Math.round(openingStock));
          patch.openingStock = openingInt;
          patch.opening_stock = openingInt;
        }
        if (typeof nextStock === "number" && Number.isFinite(nextStock)) {
          const stockInt = Math.max(0, Math.round(nextStock));
          patch.stockQty = stockInt;
          patch.currentStock = stockInt;
        }
        if (typeof lowStockThreshold === "number" && Number.isFinite(lowStockThreshold)) {
          const thresholdInt = Math.max(0, Math.round(lowStockThreshold));
          patch.lowStockThreshold = thresholdInt;
          patch.low_stock_threshold = thresholdInt;
          patch.reorderLevel = thresholdInt;
        }
        if (typeof nextBuyRate === "number" && Number.isFinite(nextBuyRate)) {
          patch.purchasePrice = roundMoney(nextBuyRate);
          patch.buyRate = roundMoney(nextBuyRate);
        }
        const row = await q.updateTradeItem(
          ctx.clinicOwnerId,
          id,
          patch as Parameters<typeof q.updateTradeItem>[2],
        );
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found." });

        const effectiveQty =
          typeof nextStock === "number" && Number.isFinite(nextStock)
            ? Math.max(0, Math.round(nextStock))
            : Number((row as { stockQty?: unknown }).stockQty ?? 0) || 0;
        const effectiveRate =
          typeof nextBuyRate === "number" && Number.isFinite(nextBuyRate)
            ? roundMoney(nextBuyRate)
            : roundMoney(Number((row as { purchasePrice?: unknown }).purchasePrice ?? 0) || 0);

        await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
          sourceType: "stock_adjustment",
          sourceId: id,
          amount: roundMoney(effectiveQty * effectiveRate),
          notes: input.notes ?? null,
        });

        return row;
      } catch (e) {
        throw mapMutationError(e, "Could not update item.");
      }
    }),

  updateStock: ownerProcedure
    .input(
      z.object({
        itemId: z.uuid().optional(),
        id: z.uuid().optional(),
        currentStock: z.number().min(0).max(1_000_000).optional(),
        stockQty: z.number().min(0).max(1_000_000).optional(),
        stock: z.number().min(0).max(1_000_000).optional(),
        openingStock: z.number().min(0).max(1_000_000).optional(),
        lowStockThreshold: z.number().min(0).max(1_000_000).optional(),
        buyRate: money.optional(),
        costPrice: money.optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetItemId = input.itemId ?? input.id;
      if (!targetItemId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Item ID is required." });
      }
      const resolvedStock = input.currentStock ?? input.stockQty ?? input.stock;
      if (typeof resolvedStock !== "number" || !Number.isFinite(resolvedStock) || resolvedStock < 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Enter a valid non-negative stock quantity.",
        });
      }
      const resolvedBuyRate = input.buyRate ?? input.costPrice;

      return await runIdempotent(
        `salesPurchase.updateStock:${ctx.clinicOwnerId}:${targetItemId}`,
        input.idempotencyKey,
        async () => {
          try {
            const updated = await persistItemStockUpdate(ctx.clinicOwnerId, {
              itemId: targetItemId,
              currentStock: Math.round(resolvedStock),
              openingStock: input.openingStock,
              lowStockThreshold: input.lowStockThreshold,
              buyRate: resolvedBuyRate,
              notes: input.notes ?? null,
              sourceType: "stock_adjustment",
              sourceId: targetItemId,
            });
            if (!updated) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Stock item not found." });
            }
            return updated;
          } catch (e) {
            throw mapMutationError(e, "Could not update item stock.");
          }
        },
      );
    }),

  recordStockAdjustment: accountingEditorProcedure
    .input(
      z.object({
        itemId: z.uuid(),
        adjustmentType: z.enum(["drawings", "sample", "closing_nrv"]),
        quantity: z.number().int().min(0).max(1_000_000),
        costRate: money.optional(),
        nrvRate: money.optional(),
        adjustedAt: isoDate.optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `salesPurchase.recordStockAdjustment:${ctx.clinicOwnerId}:${input.itemId}`,
        input.idempotencyKey,
        async () => {
          try {
            const items = await q.listTradeItems(ctx.clinicOwnerId);
            const target = (items as Record<string, unknown>[]).find((i) => i.id === input.itemId);
            if (!target) {
              throw new TRPCError({ code: "NOT_FOUND", message: "Inventory item not found." });
            }
            const currentQty = Math.max(0, Number(target.stockQty ?? 0) || 0);
            const buyRate = roundMoney(
              input.costRate ?? (Number(target.purchasePrice ?? 0) || 0),
            );

            if (input.adjustmentType === "drawings" || input.adjustmentType === "sample") {
              if (input.quantity <= 0) {
                throw new TRPCError({
                  code: "BAD_REQUEST",
                  message: "Quantity must be at least 1 for drawings or sample adjustments.",
                });
              }
              if (input.quantity > currentQty) {
                throw new TRPCError({
                  code: "BAD_REQUEST",
                  message: `Adjustment quantity (${input.quantity}) exceeds available stock (${currentQty}).`,
                });
              }
              const nextQty = currentQty - input.quantity;
              const adjAmount = roundMoney(input.quantity * buyRate);
              await q.updateTradeItem(ctx.clinicOwnerId, input.itemId, {
                stockQty: nextQty,
                currentStock: nextQty,
              } as Parameters<typeof q.updateTradeItem>[2]);

              await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
                sourceType: "stock_adjustment",
                sourceId: input.itemId,
                date: input.adjustedAt,
                amount: adjAmount,
                notes:
                  input.notes ??
                  `${input.adjustmentType === "drawings" ? "Drawings" : "Free Sample"} (${input.quantity} units @ ${buyRate})`,
              });

              return {
                ok: true,
                adjustmentType: input.adjustmentType,
                itemId: input.itemId,
                quantity: input.quantity,
                costRate: buyRate,
                amount: adjAmount,
                newStockQty: nextQty,
              };
            }

            const effectiveValuationRate =
              input.nrvRate !== undefined
                ? roundMoney(Math.min(buyRate, input.nrvRate))
                : buyRate;
            const valuedAmount = roundMoney(input.quantity * effectiveValuationRate);
            await q.updateTradeItem(ctx.clinicOwnerId, input.itemId, {
              stockQty: input.quantity,
              currentStock: input.quantity,
            } as Parameters<typeof q.updateTradeItem>[2]);

            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "stock_adjustment",
              sourceId: input.itemId,
              date: input.adjustedAt,
              amount: valuedAmount,
              notes:
                input.notes ??
                `Closing Stock NRV Valuation (${input.quantity} units @ ${effectiveValuationRate})`,
            });

            return {
              ok: true,
              adjustmentType: "closing_nrv" as const,
              itemId: input.itemId,
              quantity: input.quantity,
              valuationRate: effectiveValuationRate,
              amount: valuedAmount,
            };
          } catch (e) {
            throw mapMutationError(e, "Could not record stock adjustment.");
          }
        },
      );
    }),

  listPurchases: protectedProcedure.query(({ ctx }) => q.listPurchaseBills(ctx.clinicOwnerId)),
  listPurchaseReturns: protectedProcedure.query(({ ctx }) =>
    q.listPurchaseReturns(ctx.clinicOwnerId),
  ),

  createPurchaseReturn: activeMemberProcedure
    .input(
      z.object({
        purchaseId: z.uuid(),
        returnedAt: isoDate.optional(),
        items: z
          .array(
            z.object({
              purchaseItemId: z.uuid(),
              quantity: z.number().int().min(1).max(1_000_000),
            }),
          )
          .min(1, "Select at least one item to return."),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) =>
      await runIdempotent(
        `salesPurchase.createPurchaseReturn:${ctx.clinicOwnerId}:${input.purchaseId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createPurchaseReturn(ctx.clinicOwnerId, input);
          } catch (e) {
            throw mapMutationError(e, "Could not record purchase return.");
          }
        },
      ),
    ),

  deletePurchaseReturn: ownerProcedure
    .input(z.object({ returnId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deletePurchaseReturn(ctx.clinicOwnerId, input.returnId);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Purchase return not found." });
        }
        return { ok: true, id: deleted.id, returnNo: deleted.returnNo };
      } catch (e) {
        throw mapMutationError(e, "Could not delete purchase return.");
      }
    }),

  createPurchase: activeMemberProcedure
    .input(
      z.object({
        supplierName: z.string().trim().min(2, "Enter supplier name").max(140),
        supplierPhone: z.string().trim().max(30).nullable().optional(),
        supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
        purchasedAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.default("cash"),
        liabilityLedgerId: z.uuid().nullable().optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z.array(purchaseLineSchema).min(1, "Add at least one item"),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const subtotal = roundMoney(
        input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0),
      );
      const discount = roundMoney(input.discount ?? 0);
      if (discount > subtotal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Discount cannot exceed purchase subtotal.",
        });
      }

      return await runIdempotent(
        `salesPurchase.createPurchase:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await applyPurchaseCreateWired(ctx.clinicOwnerId, {
              ...input,
              discount,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not record purchase bill.");
          }
        },
      );
    }),

  updatePurchase: accountingEditorProcedure
    .input(
      z.object({
        purchaseId: z.uuid(),
        supplierName: z.string().trim().min(2, "Enter supplier name").max(140).optional(),
        supplierPhone: z.string().trim().max(30).nullable().optional(),
        supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
        purchasedAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.optional(),
        liabilityLedgerId: z.uuid().nullable().optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z.array(purchaseLineSchema).min(1, "Add at least one item").optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.items) {
        const subtotal = roundMoney(
          input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitCost), 0),
        );
        const discount = roundMoney(input.discount ?? 0);
        if (discount > subtotal) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Discount cannot exceed purchase subtotal.",
          });
        }
      }

      return await runIdempotent(
        `salesPurchase.updatePurchase:${ctx.clinicOwnerId}:${input.purchaseId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await applyPurchaseUpdateWired(ctx.clinicOwnerId, {
              ...input,
              discount: input.discount !== undefined ? roundMoney(input.discount) : undefined,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not update purchase bill.");
          }
        },
      );
    }),

  deletePurchase: accountingEditorProcedure
    .input(z.object({ purchaseId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await applyPurchaseDeleteWired(ctx.clinicOwnerId, input.purchaseId);
      } catch (e) {
        throw mapMutationError(e, "Could not delete purchase bill.");
      }
    }),

  listProvisions: protectedProcedure.query(({ ctx }) =>
    q.listProvisionBills(ctx.clinicOwnerId, { role: ctx.user.role }),
  ),

  createProvision: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid().nullable().optional(),
        admissionId: z.uuid().nullable().optional(),
        customerCode: z.string().trim().max(40).nullable().optional(),
        customerName: z.string().trim().min(2, "Enter customer or patient name").max(140),
        customerPhone: z.string().trim().max(30).nullable().optional(),
        provisionedAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.default("cash"),
        paidAmount: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z.array(saleLineSchema).min(1, "Add at least one item"),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const subtotal = roundMoney(
        input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0),
      );
      const discount = roundMoney(input.discount ?? 0);
      if (discount > subtotal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Discount cannot exceed provision subtotal.",
        });
      }
      const netTotal = roundMoney(subtotal - discount);
      if (input.paidAmount !== undefined && roundMoney(input.paidAmount) > netTotal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Paid amount cannot exceed net provision bill total.",
        });
      }

      return await runIdempotent(
        `salesPurchase.createProvision:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            const created = await q.createProvisionBill(ctx.clinicOwnerId, {
              ...input,
              discount,
              paidAmount: input.paidAmount !== undefined ? roundMoney(input.paidAmount) : undefined,
            });
            const createdObj =
              created && typeof created === "object"
                ? (created as Record<string, unknown>)
                : {};
            const provId = typeof createdObj.id === "string" ? createdObj.id : undefined;
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "provision",
              sourceId: provId,
              date: input.provisionedAt,
              amount: netTotal,
              paymentMethod: input.paymentMethod,
              notes: input.notes ?? null,
            });
            return created;
          } catch (e) {
            throw mapMutationError(e, "Could not transfer items to provision bill.");
          }
        },
      );
    }),

  updateProvision: accountingEditorProcedure
    .input(
      z.object({
        provisionBillId: z.uuid(),
        customerName: z.string().trim().min(2, "Enter customer or patient name").max(140).optional(),
        customerPhone: z.string().trim().max(30).nullable().optional(),
        provisionedAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.optional(),
        paidAmount: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z.array(saleLineSchema).min(1, "Add at least one item").optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.items) {
        const subtotal = roundMoney(
          input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0),
        );
        const discount = roundMoney(input.discount ?? 0);
        if (discount > subtotal) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Discount cannot exceed provision subtotal.",
          });
        }
        const netTotal = roundMoney(subtotal - discount);
        if (input.paidAmount !== undefined && roundMoney(input.paidAmount) > netTotal) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Paid amount cannot exceed net provision bill total.",
          });
        }
      }

      return await runIdempotent(
        `salesPurchase.updateProvision:${ctx.clinicOwnerId}:${input.provisionBillId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await applyProvisionUpdateWired(ctx.clinicOwnerId, {
              ...input,
              discount: input.discount !== undefined ? roundMoney(input.discount) : undefined,
              paidAmount: input.paidAmount !== undefined ? roundMoney(input.paidAmount) : undefined,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not update provision bill.");
          }
        },
      );
    }),

  deleteProvision: accountingEditorProcedure
    .input(z.object({ provisionBillId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await applyProvisionDeleteWired(ctx.clinicOwnerId, input.provisionBillId);
        const deletedObj =
          deleted && typeof deleted === "object" ? (deleted as Record<string, unknown>) : {};
        return {
          ok: true,
          id: typeof deletedObj.id === "string" ? deletedObj.id : input.provisionBillId,
          provisionNo:
            typeof deletedObj.provisionNo === "string" ? deletedObj.provisionNo : undefined,
        };
      } catch (e) {
        throw mapMutationError(e, "Could not delete provision bill.");
      }
    }),

  issueSaleFromProvision: activeMemberProcedure
    .input(
      z.object({
        provisionBillId: z.uuid(),
        soldAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.optional(),
        paidAmount: money.optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `salesPurchase.issueSaleFromProvision:${ctx.clinicOwnerId}:${input.provisionBillId}`,
        input.idempotencyKey,
        async () => {
          try {
            const issued = await q.issueSalesBillFromProvision(ctx.clinicOwnerId, {
              ...input,
              paidAmount: input.paidAmount !== undefined ? roundMoney(input.paidAmount) : undefined,
            });
            const issuedObj =
              issued && typeof issued === "object" ? (issued as Record<string, unknown>) : {};
            const saleId =
              typeof issuedObj.id === "string"
                ? issuedObj.id
                : typeof issuedObj.salesBillId === "string"
                  ? issuedObj.salesBillId
                  : input.provisionBillId;
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "sale",
              sourceId: saleId,
              date: input.soldAt,
              amount:
                typeof issuedObj.total === "number" || typeof issuedObj.total === "string"
                  ? roundMoney(Number(issuedObj.total) || 0)
                  : undefined,
              paymentMethod: input.paymentMethod,
            });
            return issued;
          } catch (e) {
            throw mapMutationError(e, "Could not issue sales bill from provision bill.");
          }
        },
      );
    }),

  consolidateBill: activeMemberProcedure
    .input(consolidateBillInputSchema)
    .mutation(async ({ ctx, input }) => {
      const provisionBillIds =
        input.provisionBillIds && input.provisionBillIds.length > 0
          ? input.provisionBillIds
          : (input.provisionIds ?? []);

      return await runIdempotent(
        `salesPurchase.consolidateBill:${ctx.clinicOwnerId}:${provisionBillIds.join(",")}`,
        input.idempotencyKey,
        async () => {
          try {
            const consolidated = await q.consolidateBill(ctx.clinicOwnerId, {
              provisionBillIds,
              customerName: input.customerName ?? null,
              customerPhone: input.customerPhone ?? null,
              soldAt: input.soldAt,
              paymentMethod: input.paymentMethod,
              paidAmount: input.paidAmount !== undefined ? roundMoney(input.paidAmount) : undefined,
              discount: input.discount !== undefined ? roundMoney(input.discount) : undefined,
              notes: input.notes ?? null,
            });
            const consObj =
              consolidated && typeof consolidated === "object"
                ? (consolidated as Record<string, unknown>)
                : {};
            const saleId =
              typeof consObj.id === "string"
                ? consObj.id
                : typeof consObj.salesBillId === "string"
                  ? consObj.salesBillId
                  : provisionBillIds[0];
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "sale",
              sourceId: saleId,
              date: input.soldAt,
              amount:
                typeof consObj.total === "number" || typeof consObj.total === "string"
                  ? roundMoney(Number(consObj.total) || 0)
                  : undefined,
              paymentMethod: input.paymentMethod,
              notes: input.notes ?? null,
            });
            return consolidated;
          } catch (e) {
            throw mapMutationError(
              e,
              "Could not consolidate provision bills into a sales bill.",
            );
          }
        },
      );
    }),

  listSales: protectedProcedure.query(({ ctx }) => q.listSalesBills(ctx.clinicOwnerId)),
  listSalesReturns: protectedProcedure.query(({ ctx }) =>
    q.listSalesReturns(ctx.clinicOwnerId),
  ),

  createSalesReturn: activeMemberProcedure
    .input(
      z.object({
        salesId: z.uuid(),
        returnedAt: isoDate.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z
          .array(
            z.object({
              salesItemId: z.uuid(),
              quantity: z.number().int().min(1).max(1_000_000),
            }),
          )
          .min(1, "Select at least one item to return."),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) =>
      await runIdempotent(
        `salesPurchase.createSalesReturn:${ctx.clinicOwnerId}:${input.salesId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createSalesReturn(ctx.clinicOwnerId, input);
          } catch (e) {
            throw mapMutationError(e, "Could not record sales return.");
          }
        },
      ),
    ),

  deleteSalesReturn: ownerProcedure
    .input(z.object({ returnId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteSalesReturn(ctx.clinicOwnerId, input.returnId);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Sales return not found." });
        }
        return { ok: true, id: deleted.id, returnNo: deleted.returnNo };
      } catch (e) {
        throw mapMutationError(e, "Could not delete sales return.");
      }
    }),

  createSale: activeMemberProcedure
    .input(
      z.object({
        customerName: z.string().trim().min(2, "Enter customer name").max(140),
        customerPhone: z.string().trim().max(30).nullable().optional(),
        provisionBillId: z.uuid().nullable().optional(),
        soldAt: isoDate.optional(),
        paymentMethod: tradePaymentEnum.default("cash"),
        paidAmount: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z.array(saleLineSchema).min(1, "Add at least one item"),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const subtotal = roundMoney(
        input.items.reduce((sum, line) => sum + line.quantity * roundMoney(line.unitPrice), 0),
      );
      const discount = roundMoney(input.discount ?? 0);
      if (discount > subtotal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Discount cannot exceed sales subtotal.",
        });
      }
      const netTotal = roundMoney(subtotal - discount);
      if (input.paidAmount !== undefined && roundMoney(input.paidAmount) > netTotal) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Paid amount cannot exceed net sales bill total.",
        });
      }

      return await runIdempotent(
        `salesPurchase.createSale:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            const created = await q.createSalesBill(ctx.clinicOwnerId, {
              ...input,
              discount,
              paidAmount: input.paidAmount !== undefined ? roundMoney(input.paidAmount) : undefined,
            });
            const createdObj =
              created && typeof created === "object"
                ? (created as Record<string, unknown>)
                : {};
            const saleId = typeof createdObj.id === "string" ? createdObj.id : undefined;
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "sale",
              sourceId: saleId,
              date: input.soldAt,
              amount: netTotal,
              paymentMethod: input.paymentMethod,
              notes: input.notes ?? null,
            });
            return created;
          } catch (e) {
            throw mapMutationError(e, "Could not issue customer sales bill.");
          }
        },
      );
    }),

  recordSalePayment: activeMemberProcedure
    .input(
      z.object({
        salesId: z.uuid(),
        amount: positiveMoney,
        method: z.string().trim().min(1).max(40).optional(),
        paidAt: isoDate.optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `salesPurchase.recordSalePayment:${ctx.clinicOwnerId}:${input.salesId}`,
        input.idempotencyKey,
        async () => {
          try {
            const amt = roundMoney(input.amount);
            const result = await recordSalePayment(ctx.clinicOwnerId, { ...input, amount: amt });
            await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
              sourceType: "sale",
              sourceId: input.salesId,
              date: input.paidAt,
              amount: amt,
              notes: input.notes ?? null,
            });
            return result;
          } catch (e) {
            throw mapMutationError(e, "Could not record sales receipt.");
          }
        },
      );
    }),

  deleteSalesBill: ownerProcedure
    .input(z.object({ salesId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteSalesBill(ctx.clinicOwnerId, input.salesId);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Sales bill not found." });
        }
        await syncAccountingAfterStockChange(ctx.clinicOwnerId, {
          sourceType: "sale",
          sourceId: input.salesId,
          amount: 0,
        });
        return { ok: true, id: deleted.id, salesNo: deleted.salesNo };
      } catch (e) {
        throw mapMutationError(e, "Could not delete sales bill.");
      }
    }),
});

const accountingRouter = router({
  syncBooks: accountingEditorProcedure
    .input(
      z
        .object({
          idempotencyKey: idempotencyKeySchema,
        })
        .optional(),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `accounting.syncBooks:${ctx.clinicOwnerId}`,
        input?.idempotencyKey,
        async () => {
          try {
            return await runFullBooksSync(ctx.clinicOwnerId);
          } catch (e) {
            throw mapMutationError(e, "Could not sync accounting books.");
          }
        },
      );
    }),

  overview: protectedProcedure.query(async ({ ctx }) => {
    const [
      overviewData,
      billRowsResult,
      saleRowsResult,
      salesReturnRowsResult,
      purchaseRowsResult,
      purchaseReturnRowsResult,
      itemRowsResult,
    ] =
      await Promise.all([
        q.accountingOverview(ctx.clinicOwnerId),
        typeof q.listBills === "function"
          ? q.listBills(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
        typeof q.listSalesBills === "function"
          ? q.listSalesBills(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
        typeof q.listSalesReturns === "function"
          ? q.listSalesReturns(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
        typeof q.listPurchaseBills === "function"
          ? q.listPurchaseBills(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
        typeof q.listPurchaseReturns === "function"
          ? q.listPurchaseReturns(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
        typeof q.listTradeItems === "function"
          ? q.listTradeItems(ctx.clinicOwnerId).catch(() => [])
          : Promise.resolve([]),
      ]);

    const clinicSalesTotal = (
      Array.isArray(billRowsResult) ? (billRowsResult as { total?: string | number | null }[]) : []
    ).reduce((sum, b) => sum + roundMoney(Number(b?.total ?? 0)), 0);

    const stockSalesGross = (
      Array.isArray(saleRowsResult) ? (saleRowsResult as { total?: string | number | null }[]) : []
    ).reduce((sum, s) => sum + roundMoney(Number(s?.total ?? 0)), 0);

    const stockSalesReturns = (
      Array.isArray(salesReturnRowsResult)
        ? (salesReturnRowsResult as { total?: string | number | null }[])
        : []
    ).reduce((sum, returned) => sum + roundMoney(Number(returned?.total ?? 0)), 0);
    const stockSalesTotal = roundMoney(Math.max(0, stockSalesGross - stockSalesReturns));
    const combinedSalesTotal = roundMoney(clinicSalesTotal + stockSalesTotal);

    const { suppliersDueTotal, unpaidSupplierCount } = computeSupplierDueSummary([
      ...(Array.isArray(purchaseRowsResult) ? purchaseRowsResult : []),
      ...(Array.isArray(purchaseReturnRowsResult) ? purchaseReturnRowsResult : []),
    ]);
    const { closingStockValue, closingStockUnits } = computeClosingStockSummary(itemRowsResult);

    const baseObj =
      overviewData && typeof overviewData === "object"
        ? (overviewData as Record<string, unknown>)
        : {};
    const basePayable = roundMoney(
      Number(baseObj.payable ?? baseObj.totalPayable ?? baseObj.liabilitiesTotal ?? 0) || 0,
    );
    const totalPayableWithSuppliers = roundMoney(basePayable + suppliersDueTotal);

    return {
      ...overviewData,
      clinicSalesTotal,
      stockSalesTotal,
      combinedSalesTotal,
      closingStock: closingStockValue,
      closingStockValue,
      closingStockUnits,
      liabilitiesPayableTotal: basePayable,
      suppliersDueTotal,
      unpaidSupplierCount,
      totalPayableWithSuppliers,
    };
  }),

  profitAndLoss: protectedProcedure
    .input(
      z
        .object({
          fromDate: isoDate.optional(),
          toDate: isoDate.optional(),
          closingStockOverride: money.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const fromDate = input?.fromDate ?? "2026-04-13";
      const toDate = input?.toDate ?? new Date().toISOString().slice(0, 10);

      const [
        trialRows,
        journalRows,
        itemRows,
        purchaseRows,
        purchaseReturnRows,
        salesRows,
        salesReturnRows,
        expenseRows,
      ] = await Promise.all([
          q.trialBalance(ctx.clinicOwnerId).catch(() => []),
          q.journal(ctx.clinicOwnerId, 500).catch(() => []),
          q.listTradeItems(ctx.clinicOwnerId).catch(() => []),
          q.listPurchaseBills(ctx.clinicOwnerId).catch(() => []),
          q.listPurchaseReturns(ctx.clinicOwnerId).catch(() => []),
          q.listSalesBills(ctx.clinicOwnerId).catch(() => []),
          typeof q.listSalesReturns === "function"
            ? q.listSalesReturns(ctx.clinicOwnerId).catch(() => [])
            : Promise.resolve([]),
          q.listExpenses(ctx.clinicOwnerId, fromDate, toDate).catch(() => []),
        ]);

      const report = buildFinancialStatements({
        fromDate,
        toDate,
        trialRows,
        journalRows,
        itemRows,
        purchaseRows: [...purchaseRows, ...purchaseReturnRows],
        salesRows: [...salesRows, ...salesReturnRows],
        expenseRows,
        closingStockOverride: input?.closingStockOverride,
      });

      return {
        ...report.profitAndLoss,
        period: report.period,
        auditFlags: report.auditFlags,
      };
    }),

  balanceSheet: protectedProcedure
    .input(
      z
        .object({
          fromDate: isoDate.optional(),
          asOfDate: isoDate.optional(),
          closingStockOverride: money.optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const fromDate = input?.fromDate ?? "2026-04-13";
      const toDate = input?.asOfDate ?? new Date().toISOString().slice(0, 10);

      const [
        trialRows,
        journalRows,
        itemRows,
        purchaseRows,
        purchaseReturnRows,
        salesRows,
        salesReturnRows,
        expenseRows,
      ] = await Promise.all([
          q.trialBalance(ctx.clinicOwnerId).catch(() => []),
          q.journal(ctx.clinicOwnerId, 500).catch(() => []),
          q.listTradeItems(ctx.clinicOwnerId).catch(() => []),
          q.listPurchaseBills(ctx.clinicOwnerId).catch(() => []),
          q.listPurchaseReturns(ctx.clinicOwnerId).catch(() => []),
          q.listSalesBills(ctx.clinicOwnerId).catch(() => []),
          typeof q.listSalesReturns === "function"
            ? q.listSalesReturns(ctx.clinicOwnerId).catch(() => [])
            : Promise.resolve([]),
          q.listExpenses(ctx.clinicOwnerId, fromDate, toDate).catch(() => []),
        ]);

      const report = buildFinancialStatements({
        fromDate,
        toDate,
        trialRows,
        journalRows,
        itemRows,
        purchaseRows: [...purchaseRows, ...purchaseReturnRows],
        salesRows: [...salesRows, ...salesReturnRows],
        expenseRows,
        closingStockOverride: input?.closingStockOverride,
      });

      return {
        ...report.balanceSheet,
        profitAndLossSummary: report.profitAndLoss,
        auditFlags: report.auditFlags,
      };
    }),

  ledgers: protectedProcedure.query(({ ctx }) => q.listLedgers(ctx.clinicOwnerId)),

  balances: protectedProcedure.query(({ ctx }) => q.ledgerBalances(ctx.clinicOwnerId)),

  trial: protectedProcedure.query(({ ctx }) => q.trialBalance(ctx.clinicOwnerId)),

  journal: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional())
    .query(({ ctx, input }) => q.journal(ctx.clinicOwnerId, input?.limit ?? 200)),

  createManualVoucher: accountingEditorProcedure
    .input(
      z.object({
        kind: z.enum(["payment", "receipt", "contra", "journal"]),
        entryDate: isoDate,
        description: z.string().trim().min(2).max(300),
        lines: z
          .array(
            z.object({
              ledgerId: z.uuid(),
              debit: money,
              credit: money,
              memo: z.string().trim().max(300).nullable().optional(),
            }),
          )
          .min(2)
          .max(20),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createManualVoucher(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not create manual voucher.");
      }
    }),

  recordReceipt: activeMemberProcedure
    .input(
      z.object({
        customerName: z.string().trim().min(1).max(140),
        customerPhone: z.string().trim().max(30).nullable().optional(),
        patientId: z.uuid().nullable().optional(),
        amount: positiveMoney,
        account: z.enum(["cash", "bank"]),
        paidAt: isoDate,
        notes: z.string().trim().max(500).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) =>
      await runIdempotent(
        `accounting.recordReceipt:${ctx.clinicOwnerId}:${input.customerName}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.recordCustomerReceivableReceipt(ctx.clinicOwnerId, {
              customerName: input.customerName,
              customerPhone: input.customerPhone,
              patientId: input.patientId,
              amount: roundMoney(input.amount),
              account: input.account,
              paidAt: input.paidAt,
              notes: input.notes ?? null,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not record customer receipt.");
          }
        },
      ),
    ),

  updateManualVoucher: accountingEditorProcedure
    .input(
      z.object({
        id: z.uuid(),
        kind: z.enum(["payment", "receipt", "contra", "journal"]),
        entryDate: isoDate,
        description: z.string().trim().min(2).max(300),
        lines: z
          .array(
            z.object({
              ledgerId: z.uuid(),
              debit: money,
              credit: money,
              memo: z.string().trim().max(300).nullable().optional(),
            }),
          )
          .min(2)
          .max(20),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.updateManualVoucher(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not update manual voucher.");
      }
    }),

  statement: protectedProcedure
    .input(z.object({ ledgerId: z.uuid(), dateFrom: isoDate.nullable().optional(), dateTo: isoDate.nullable().optional() }))
    .query(async ({ ctx, input }) => {
      const res = await q.ledgerStatement(ctx.clinicOwnerId, input.ledgerId, {
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
      });
      if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Ledger not found." });
      return res;
    }),

  createLedger: activeMemberProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a ledger name").max(100),
        type: z.string().trim().min(1, "Select or enter an account type").max(50),
        group: z.string().trim().max(60).nullable().optional(),
        subgroup: z.string().trim().max(60).nullable().optional(),
        openingBalance: money.optional(),
        openedAt: isoDate.optional(),
        contraAccount: z.enum(["equity", "bank", "cash"]).optional(),
        isCashBank: z.boolean().optional(),
        notes: z.string().trim().max(300).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `accounting.createLedger:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createLedger(ctx.clinicOwnerId, {
              ...input,
              openingBalance:
                input.openingBalance !== undefined ? roundMoney(input.openingBalance) : undefined,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not create ledger.");
          }
        },
      );
    }),

  updateLedger: accountingEditorProcedure
    .input(
      z.object({
        ledgerId: z.uuid(),
        name: z.string().trim().min(2, "Enter a ledger name").max(100),
        type: z.string().trim().min(1, "Select or enter an account type").max(50),
        subgroup: z.string().trim().max(60).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { ledgerId, ...changes } = input;
        return await q.updateLedger(ctx.clinicOwnerId, ledgerId, changes);
      } catch (e) {
        throw mapMutationError(e, "Could not update ledger.");
      }
    }),

  setLedgerBlocked: accountingEditorProcedure
    .input(z.object({ ledgerId: z.uuid(), isBlocked: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.setLedgerBlocked(ctx.clinicOwnerId, input.ledgerId, input.isBlocked);
      } catch (e) {
        throw mapMutationError(e, "Could not update ledger status.");
      }
    }),

  deleteCustomerLedger: ownerProcedure
    .input(z.object({ ledgerId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteCustomerLedger(ctx.clinicOwnerId, input.ledgerId);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Customer ledger not found." });
        }
        return { ok: true, ...deleted };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw mapMutationError(e, "Could not delete customer ledger.");
      }
    }),

  deleteNilBalanceLedger: ownerProcedure
    .input(z.object({ ledgerId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteNilBalanceLedger(ctx.clinicOwnerId, input.ledgerId);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Ledger not found." });
        }
        return { ok: true, ...deleted };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw mapMutationError(e, "Could not delete ledger.");
      }
    }),

  createLiability: activeMemberProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Give the liability a name").max(80),
        kind: z.string().trim().min(1).max(40),
        openingBalance: money,
        openedAt: isoDate,
        account: z.enum(["cash", "bank"]),
        notes: z.string().trim().max(300).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `accounting.createLiability:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createLiability(ctx.clinicOwnerId, {
              ...input,
              openingBalance: roundMoney(input.openingBalance),
            });
          } catch (e) {
            throw mapMutationError(e, "Could not create liability.");
          }
        },
      );
    }),

  settleLiability: activeMemberProcedure
    .input(
      z.object({
        liabilityId: z.uuid(),
        amount: positiveMoney,
        account: z.enum(["cash", "bank"]).default("cash"),
        paidAt: isoDate.optional(),
        notes: z.string().trim().max(300).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await runIdempotent(
        `accounting.settleLiability:${ctx.clinicOwnerId}:${input.liabilityId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.settleLiability(ctx.clinicOwnerId, {
              ...input,
              amount: roundMoney(input.amount),
            });
          } catch (e) {
            throw mapMutationError(e, "Could not record liability payment.");
          }
        },
      );
    }),

  transfer: activeMemberProcedure
    .input(
      z.object({
        from: z.string().trim().min(1),
        to: z.string().trim().min(1),
        amount: positiveMoney,
        movedAt: isoDate,
        notes: z.string().trim().max(300).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.from === input.to) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Source and destination accounts must be different.",
        });
      }
      return await runIdempotent(
        `accounting.transfer:${ctx.clinicOwnerId}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.transferCashBank(ctx.clinicOwnerId, {
              ...input,
              amount: roundMoney(input.amount),
            });
          } catch (e) {
            throw mapMutationError(e, "Transfer failed.");
          }
        },
      );
    }),

  deleteVoucher: accountingEditorProcedure
    .input(
      z
        .object({
          id: z.string().trim().min(1).optional(),
          entryId: z.string().trim().min(1).optional(),
        })
        .refine((val) => Boolean(val.id || val.entryId), {
          message: "Voucher ID is required",
          path: ["id"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetId = ((input.id ?? input.entryId) ?? "").trim();
      try {
        return await q.deleteVoucherById(ctx.clinicOwnerId, targetId);
      } catch (e) {
        throw mapMutationError(e, "Could not delete voucher.");
      }
    }),

  deleteAllVouchers: accountingEditorProcedure.mutation(async ({ ctx }) => {
    try {
      return await q.deleteAllVouchersInBooks(ctx.clinicOwnerId);
    } catch (e) {
      throw mapMutationError(e, "Could not delete vouchers.");
    }
  }),
});

const fiscalYearRouter = router({
  list: protectedProcedure.query(({ ctx }) => q.listFiscalYears(ctx.clinicOwnerId)),

  previewRollover: accountingEditorProcedure
    .input(
      z.object({
        sourceFiscalYear: fyCodeSchema.default("2083/84"),
        targetFiscalYear: fyCodeSchema.default("2084/85"),
        startDateAd: isoDate.optional(),
        carryStock: z.boolean().optional(),
        carryReceivables: z.boolean().optional(),
        closeNetProfitToEquity: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      if (input.sourceFiscalYear === input.targetFiscalYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "New financial year must be different from the current financial year.",
        });
      }
      try {
        return await q.previewFiscalYearRollover(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not preview financial year rollover.");
      }
    }),

  createAndTransfer: accountingEditorProcedure
    .input(
      z.object({
        sourceFiscalYear: fyCodeSchema.default("2083/84"),
        targetFiscalYear: fyCodeSchema.default("2084/85"),
        startDateAd: isoDate.optional(),
        carryStock: z.boolean().default(true),
        carryReceivables: z.boolean().default(true),
        closeNetProfitToEquity: z.boolean().default(true),
        switchActive: z.boolean().default(true),
        notes: z.string().trim().max(500).nullable().optional(),
        idempotencyKey: idempotencyKeySchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.sourceFiscalYear === input.targetFiscalYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Target financial year must be different from the source financial year.",
        });
      }
      return await runIdempotent(
        `fiscalYear.createAndTransfer:${ctx.clinicOwnerId}:${input.sourceFiscalYear}->${input.targetFiscalYear}`,
        input.idempotencyKey,
        async () => {
          try {
            return await q.createAndTransferFiscalYear(ctx.clinicOwnerId, {
              ...input,
              actorId: ctx.user.id,
            });
          } catch (e) {
            throw mapMutationError(e, "Could not create or transfer financial year.");
          }
        },
      );
    }),

  setActive: accountingEditorProcedure
    .input(z.object({ fiscalYear: fyCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.setActiveFiscalYear(ctx.clinicOwnerId, input.fiscalYear);
      } catch (e) {
        throw mapMutationError(e, "Could not switch financial year.");
      }
    }),
});

const reportsRouter = router({
  packages: protectedProcedure.query(({ ctx }) => q.getPackageReport(ctx.clinicOwnerId)),
  clinicSummary: protectedProcedure
    .input(
      z
        .object({
          period: z.enum(["today", "month", "all"]).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => q.getClinicReport(ctx.clinicOwnerId, input?.period ?? "all")),
});

const settingsRouter = router({
  get: protectedProcedure.query(({ ctx }) => q.getSettings(ctx.clinicOwnerId)),

  save: accountingEditorProcedure
    .input(
      z.object({
        clinicName: z.string().trim().min(1).max(120),
        currency: z.string().trim().min(1).max(8),
        defaultRateWithFood: money.optional(),
        defaultRateWithoutFood: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.saveSettings(ctx.clinicOwnerId, input);
      } catch (e) {
        throw mapMutationError(e, "Could not save settings.");
      }
    }),
});

const dashboardRouter = router({
  clinic: protectedProcedure.query(async ({ ctx }) => {
    const [dash, billRows] = await Promise.all([
      q.getDashboard(ctx.clinicOwnerId),
      q.listBills(ctx.clinicOwnerId),
    ]);

    const clinicBilled = (billRows as { total?: string | number | null }[]).reduce(
      (sum, b) => sum + roundMoney(Number(b?.total ?? 0)),
      0,
    );

    const dashObj = (dash ?? {}) as Record<string, unknown>;
    const rawStages =
      dashObj.stages && typeof dashObj.stages === "object"
        ? (dashObj.stages as Record<string, unknown>)
        : {};
    const opdStagePatients = Array.isArray(rawStages.opd)
      ? (rawStages.opd as Array<{ id?: unknown }>)
      : [];
    const opdStageIds = Array.from(
      new Set(
        opdStagePatients
          .map((p) => (p && typeof p.id === "string" ? p.id : null))
          .filter((id): id is string => Boolean(id)),
      ),
    );

    const rawOpdIds = Array.isArray(dashObj.opdTodayPatientIds)
      ? (dashObj.opdTodayPatientIds as unknown[]).filter(
          (id): id is string => typeof id === "string" && id.length > 0,
        )
      : [];

    const syncedOpdTodayPatientIds =
      opdStageIds.length > 0
        ? rawOpdIds.filter((id) => opdStageIds.includes(id))
        : [];

    const existingStats =
      dashObj.stats && typeof dashObj.stats === "object"
        ? { ...(dashObj.stats as Record<string, unknown>) }
        : {};

    delete existingStats.stockSales;
    delete existingStats.tradeSales;
    delete existingStats.stockPurchases;
    delete existingStats.tradePurchases;
    delete existingStats.purchases;

    const syncedOpdTodayCount =
      opdStageIds.length === 0
        ? 0
        : syncedOpdTodayPatientIds.length > 0
          ? syncedOpdTodayPatientIds.length
          : opdStageIds.length;

    return {
      ...dash,
      opdTodayPatientIds: syncedOpdTodayPatientIds,
      stats: {
        ...existingStats,
        opdToday: syncedOpdTodayCount,
        totalSales: clinicBilled,
      },
    };
  }),
});

const deploymentRouter = router({
  syncFromLive: ownerProcedure.mutation(async () => {
    try {
      return await syncDatabaseFromLive();
    } catch (e: unknown) {
      if (e instanceof TRPCError) throw e;
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: getErrorMessage(e, "Database sync from live failed"),
      });
    }
  }),

  pushLocalToLive: ownerProcedure
    .input(
      z
        .object({
          forceFull: z.boolean().optional(),
        })
        .optional(),
    )
    .mutation(async ({ input }) => {
      try {
        return await pushDatabaseToLive({ forceFull: input?.forceFull });
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: getErrorMessage(e, "Pushing local database to live failed"),
        });
      }
    }),

  pushToLive: ownerProcedure
    .input(
      z
        .object({
          commitMessage: z.string().trim().max(200).optional(),
        })
        .optional(),
    )
    .mutation(async ({ input }) => {
      try {
        return await pushCodeToGitHub(input?.commitMessage);
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: getErrorMessage(e, "Git push failed"),
        });
      }
    }),
});

export function sanitizeBasename(name: string): string {
  const last = name.split(/[/\\]/).pop() ?? "";
  const dot = last.lastIndexOf(".");
  const rawStem = dot > 0 ? last.slice(0, dot) : last;
  const rawExt = dot > 0 ? last.slice(dot + 1) : "";
  const stem = rawStem.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "") || "upload";
  const ext = rawExt.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return ext ? `${stem}.${ext}` : stem;
}

const filesRouter = router({
  uploadUrl: activeMemberProcedure
    .input(z.object({ name: z.string().min(1), contentType: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const key = `${crypto.randomUUID()}-${sanitizeBasename(input.name)}`;
      try {
        const { uploadUrl, publicPath } = await storagePutUrl(key, input.contentType, {
          ownerId: ctx.clinicOwnerId,
        });
        return { key, uploadUrl, publicPath };
      } catch (e) {
        if (e instanceof StorageError && e.code === "failed") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "That file type is not supported. Use an image or PDF.",
          });
        }
        throw e;
      }
    }),

  commit: activeMemberProcedure
    .input(z.object({ key: z.string().min(1), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await storageCommit(input.key, { ownerId: ctx.clinicOwnerId, name: input.name });
      } catch (e) {
        if (e instanceof StorageError && e.code === "not_found") {
          throw new TRPCError({ code: "NOT_FOUND", message: "Upload not found — please retry." });
        }
        if (e instanceof StorageError && e.code === "forbidden") {
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "That file belongs to another account.",
          });
        }
        throw e;
      }
    }),

  list: protectedProcedure.query(({ ctx }) => storageListByOwner(ctx.clinicOwnerId)),

  remove: accountingEditorProcedure
    .input(z.object({ key: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await storageDeleteOwned(ctx.clinicOwnerId, input.key);
      } catch (e) {
        if (e instanceof StorageError && e.code === "forbidden") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Malformed file key." });
        }
        throw e;
      }
    }),
});

export const appRouter = router({
  auth: authRouter,
  patients: patientsRouter,
  opd: opdRouter,
  ipd: ipdRouter,
  bills: billsRouter,
  expenses: expensesRouter,
  salesPurchase: salesPurchaseRouter,
  accounting: accountingRouter,
  fiscalYear: fiscalYearRouter,
  reports: reportsRouter,
  settings: settingsRouter,
  dashboard: dashboardRouter,
  deployment: deploymentRouter,
  files: filesRouter,
});

export type AppRouter = typeof appRouter;