// File: server/ledger.ts
// ── AGENT-OWNED: double-entry ledger engine ───────────────────────────────────
// Every money event posts ONE journal entry whose debit lines equal its credit
// lines. Balances are always derived from the lines, never stored, so the
// dashboard, the trial balance and a ledger statement cannot disagree.
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./_core/db";
import { invalidateReadCache } from "./read-cache";
import {
  bills,
  expenses,
  journalEntries,
  journalLines,
  ledgers,
  patients,
  provisionBills,
  provisionBillItems,
  purchaseBills,
  purchaseItems,
  purchaseReturnItems,
  purchaseReturns,
  receipts,
  salesBills,
  salesItems,
  salesReturnItems,
  salesReturns,
  tradeItems,
} from "../drizzle/schema";
import {
  DEFAULT_CHART,
  EQUITY_CODE,
  EXPENSE_CODE,
  REVENUE_CODE,
  accountForMethod,
  accountForPaidFrom,
  calculateActualClosingStock,
  isCashBankLedger,
  isDebitNormal,
  normalizeCustomerIdentity,
  signedBalance,
  uniqueCustomerNames,
  trialTotals,
  type ActualClosingStockSummary,
  type LedgerType,
  type StockMovementInput,
  type TrialRow,
} from "../shared/accounting";
import { dueOf, round2, todayISO } from "../shared/clinic";
import { customerHasHistory, findPatientsByCustomerName } from "./customer-records";

export type LedgerExecutor = Pick<
  typeof db,
  "select" | "insert" | "update" | "delete" | "execute"
>;

type LedgerRecord = typeof ledgers.$inferSelect;

const PURCHASE_LEDGER_CODE = "5100";

function extractPgError(err: unknown): { code?: string; constraint?: string; detail?: string } {
  const rec = (err && typeof err === "object" ? err : {}) as Record<string, unknown>;
  const cause = (rec.cause && typeof rec.cause === "object" ? rec.cause : {}) as Record<
    string,
    unknown
  >;
  return {
    code: String(rec.code ?? cause.code ?? ""),
    constraint: String(rec.constraint ?? cause.constraint ?? ""),
    detail: String(rec.detail ?? cause.detail ?? ""),
  };
}

function isUniqueViolation(err: unknown): boolean {
  const { code } = extractPgError(err);
  if (code === "23505") return true;
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /duplicate key value violates unique constraint/i.test(msg);
}

async function withLedgerTx<T>(
  exec: LedgerExecutor | undefined,
  fn: (tx: LedgerExecutor) => Promise<T>,
): Promise<T> {
  if (exec) return await fn(exec);
  const dbWithTx = db as unknown as {
    transaction?: <R>(cb: (tx: LedgerExecutor) => Promise<R>) => Promise<R>;
  };
  if (typeof dbWithTx.transaction === "function") {
    return await dbWithTx.transaction(async (tx: LedgerExecutor) => fn(tx));
  }
  return await fn(db as unknown as LedgerExecutor);
}

/**
 * Acquires a single 64-bit transaction-scoped advisory lock per owner so
 * concurrent voucher number, receipt number, and ledger code allocations do
 * not race or deadlock across 32-bit key pairs.
 */
async function acquireOwnerLock(runner: LedgerExecutor, ownerId: string): Promise<void> {
  if (typeof runner.execute !== "function") return;
  const lockKey = crypto
    .createHash("sha256")
    .update(`ledger:${ownerId}`)
    .digest()
    .readBigInt64BE(0);
  await runner.execute(sql`SELECT pg_advisory_xact_lock(${lockKey})`);
}

const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const str = (n: number): string => (round2(n) || 0).toFixed(2);

const normalizePartyName = (raw: string | null | undefined, fallback: string): string => {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  return cleaned || fallback;
};

const parseDatePartsUTC = (value: unknown): { y: number; m: number; d: number } | null => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateOnlyMatch) {
      const y = Number(dateOnlyMatch[1]);
      const m = Number(dateOnlyMatch[2]);
      const d = Number(dateOnlyMatch[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { y, m, d };
      }
      return null;
    }
    const isoPrefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})[T\s]/);
    if (isoPrefix) {
      const y = Number(isoPrefix[1]);
      const m = Number(isoPrefix[2]);
      const d = Number(isoPrefix[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { y, m, d };
      }
    }
  }
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    y: parsed.getFullYear(),
    m: parsed.getMonth() + 1,
    d: parsed.getDate(),
  };
};

const toLocalDateISO = (value: unknown): string | null => {
  const parts = parseDatePartsUTC(value);
  if (!parts) return null;
  return `${String(parts.y).padStart(4, "0")}-${String(parts.m).padStart(2, "0")}-${String(parts.d).padStart(2, "0")}`;
};

const dateISOToDisplayTimestamp = (dateIso: string): string => {
  const clean = toLocalDateISO(dateIso) ?? todayISO();
  return `${clean}T00:00:00`;
};

const toSortTimestamp = (value: unknown): number => {
  const parts = parseDatePartsUTC(value);
  if (!parts) return 0;
  return Date.UTC(parts.y, parts.m - 1, parts.d, 0, 0, 0, 0);
};

export function formatAdvanceLabel(description: string): string {
  return description.replace(/^Advance Receipt(?:\s+\S+)?\s+[—-]\s+/i, "Advance — ");
}

function extractRecNumber(raw: string | null | undefined): number {
  if (!raw) return 0;
  const match = raw.match(/\bREC[-_]?0*(\d+)\b/i);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function extractJvNumber(raw: string | null | undefined): number {
  if (!raw) return 0;
  const match = raw.match(/\bJV[-_]?0*(\d+)\b/i);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

async function allocateNextJournalEntryNo(
  ownerId: string,
  runner: LedgerExecutor,
): Promise<string> {
  const rows = await runner
    .select({ entryNo: journalEntries.entryNo })
    .from(journalEntries)
    .where(eq(journalEntries.ownerId, ownerId));

  let maxNum = 0;
  for (const r of rows) {
    const n = extractJvNumber(r.entryNo);
    if (n > maxNum) maxNum = n;
  }

  return `JV-${String(maxNum + 1).padStart(4, "0")}`;
}

async function allocateNextSalesReceiptNo(
  ownerId: string,
  reservedNumbers?: Set<number>,
  exec?: LedgerExecutor,
): Promise<string> {
  const runner = exec ?? db;
  const [receiptRows, saleReceiptEntries] = await Promise.all([
    runner
      .select({ receiptNo: receipts.receiptNo })
      .from(receipts)
      .where(eq(receipts.ownerId, ownerId)),
    runner
      .select({ description: journalEntries.description })
      .from(journalEntries)
      .where(
        and(eq(journalEntries.ownerId, ownerId), eq(journalEntries.sourceType, "sale_receipt")),
      ),
  ]);

  let maxNum = 0;
  for (const r of receiptRows) {
    const n = extractRecNumber(r.receiptNo);
    if (n > maxNum) maxNum = n;
  }
  for (const je of saleReceiptEntries) {
    const n = extractRecNumber(je.description);
    if (n > maxNum) maxNum = n;
  }
  if (reservedNumbers) {
    for (const n of reservedNumbers) {
      if (n > maxNum) maxNum = n;
    }
  }

  const nextNum = maxNum + 1;
  reservedNumbers?.add(nextNum);
  return `REC-${String(nextNum).padStart(4, "0")}`;
}

/**
 * Ensures a dedicated "Purchases" ledger exists so purchases appear as
 * Purchase rather than mixed into general operating Expenses.
 */
async function ensurePurchaseLedger(
  runner: LedgerExecutor,
  ownerId: string,
  existingLedgers?: LedgerRecord[],
): Promise<LedgerRecord> {
  const pool =
    existingLedgers ?? (await runner.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)));

  const matched =
    pool.find((l) => l.code === PURCHASE_LEDGER_CODE) ??
    pool.find((l) => l.group === "purchase" || /^purchases?$/i.test(l.name.trim()));

  if (matched) return matched;

  const used = new Set(pool.map((l) => l.code));
  let code = PURCHASE_LEDGER_CODE;
  if (used.has(code)) {
    let n = 5101;
    while (used.has(String(n))) n += 1;
    code = String(n);
  }

  const [created] = await runner
    .insert(ledgers)
    .values({
      ownerId,
      code,
      name: "Purchases",
      type: "expense",
      group: "purchase",
      isCashBank: false,
      isSystem: true,
      notes: "Trading and stock purchase ledger",
    })
    .onConflictDoNothing()
    .returning();

  const resolved =
    created ??
    (
      await runner
        .select()
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
        .limit(1)
    )[0];

  if (resolved && existingLedgers && !existingLedgers.some((item) => item.id === resolved.id)) {
    existingLedgers.push(resolved);
  }
  return resolved;
}

// ── actual closing stock from purchases & sales ──────────────────────────────

/**
 * Computes actual closing stock directly from purchases and sales movements
 * (plus any open unissued provision bills) rather than an unverified amount.
 */
export async function computeActualClosingStock(
  ownerId: string,
  opts?: { startDate?: string; asOfDate?: string },
  tx?: LedgerExecutor,
): Promise<ActualClosingStockSummary> {
  const runner = tx ?? db;

  const [
    itemRows,
    pBills,
    pItems,
    sBills,
    sItems,
    openProvisions,
    provItems,
    returnRows,
    returnItems,
    purchaseReturnRows,
    purchaseReturnLineRows,
  ] = await Promise.all([
    runner.select().from(tradeItems).where(eq(tradeItems.ownerId, ownerId)),
    runner.select().from(purchaseBills).where(eq(purchaseBills.ownerId, ownerId)),
    runner.select().from(purchaseItems).where(eq(purchaseItems.ownerId, ownerId)),
    runner.select().from(salesBills).where(eq(salesBills.ownerId, ownerId)),
    runner.select().from(salesItems).where(eq(salesItems.ownerId, ownerId)),
    runner
      .select()
      .from(provisionBills)
      .where(and(eq(provisionBills.ownerId, ownerId), eq(provisionBills.status, "open"))),
    runner.select().from(provisionBillItems).where(eq(provisionBillItems.ownerId, ownerId)),
    runner.select().from(salesReturns).where(eq(salesReturns.ownerId, ownerId)),
    runner.select().from(salesReturnItems).where(eq(salesReturnItems.ownerId, ownerId)),
    runner.select().from(purchaseReturns).where(eq(purchaseReturns.ownerId, ownerId)),
    runner.select().from(purchaseReturnItems).where(eq(purchaseReturnItems.ownerId, ownerId)),
  ]);

  const cleanStart = opts?.startDate ? toLocalDateISO(opts.startDate) : null;
  const cleanAsOf = opts?.asOfDate ? toLocalDateISO(opts.asOfDate) : null;

  const inDateWindow = (isoDate: string | null) => {
    if (!isoDate) return true;
    if (cleanStart && isoDate < cleanStart) return false;
    if (cleanAsOf && isoDate > cleanAsOf) return false;
    return true;
  };

  const validPurchaseIds = new Set(
    pBills.filter((b) => inDateWindow(toLocalDateISO(b.purchasedAt))).map((b) => b.id),
  );
  const validSaleIds = new Set(
    sBills.filter((b) => inDateWindow(toLocalDateISO(b.soldAt))).map((b) => b.id),
  );

  const purchasedMap = new Map<string, { qty: number; cost: number }>();
  for (const pi of pItems) {
    if (!pi.itemId || !validPurchaseIds.has(pi.purchaseId)) continue;
    const qty = Math.max(0, num(pi.quantity));
    const unitCost = Math.max(0, num(pi.unitCost));
    const rawLineTotal = num(pi.lineTotal);
    const lineCost = round2(rawLineTotal > 0 ? rawLineTotal : qty * unitCost);
    const cur = purchasedMap.get(pi.itemId) ?? { qty: 0, cost: 0 };
    cur.qty = round2(cur.qty + qty);
    cur.cost = round2(cur.cost + lineCost);
    purchasedMap.set(pi.itemId, cur);
  }

  const validPurchaseReturnIds = new Set(
    purchaseReturnRows
      .filter((returned) => inDateWindow(toLocalDateISO(returned.returnedAt)))
      .map((returned) => returned.id),
  );
  for (const returned of purchaseReturnLineRows) {
    if (!returned.itemId || !validPurchaseReturnIds.has(returned.returnId)) continue;
    const qty = Math.max(0, num(returned.quantity));
    const cost = round2(qty * Math.max(0, num(returned.unitCost)));
    const current = purchasedMap.get(returned.itemId) ?? { qty: 0, cost: 0 };
    current.qty = Math.max(0, round2(current.qty - qty));
    current.cost = Math.max(0, round2(current.cost - cost));
    purchasedMap.set(returned.itemId, current);
  }

  const soldMap = new Map<string, number>();
  for (const si of sItems) {
    if (!si.itemId || !validSaleIds.has(si.salesId)) continue;
    const qty = Math.max(0, num(si.quantity));
    soldMap.set(si.itemId, round2((soldMap.get(si.itemId) ?? 0) + qty));
  }

  const validReturnIds = new Set(
    returnRows
      .filter((r) => inDateWindow(toLocalDateISO(r.returnedAt)))
      .map((r) => r.id),
  );
  for (const returned of returnItems) {
    if (!returned.itemId || !validReturnIds.has(returned.returnId)) continue;
    const qty = Math.max(0, num(returned.quantity));
    soldMap.set(
      returned.itemId,
      Math.max(0, round2((soldMap.get(returned.itemId) ?? 0) - qty)),
    );
  }

  for (const prov of openProvisions) {
    const provDate = toLocalDateISO(prov.provisionedAt);
    if (!inDateWindow(provDate)) continue;
    const lines = provItems.filter((line) => line.provisionBillId === prov.id);
    for (const line of lines) {
      const itemId = String(line.itemId ?? line.id ?? "");
      if (!itemId) continue;
      const qty = Math.max(0, num(line.quantity as string | number | null));
      if (qty > 0) {
        soldMap.set(itemId, round2((soldMap.get(itemId) ?? 0) + qty));
      }
    }
  }

  const movementInputs: StockMovementInput[] = itemRows.map((it) => {
    const rec = it as Record<string, unknown>;
    const rawOpening = Number(rec.openingStock ?? rec.opening_stock ?? 0);
    const openingQty = Number.isFinite(rawOpening) && rawOpening > 0 ? rawOpening : 0;
    const baseBuyRate = Math.max(0, num(it.purchasePrice));
    const p = purchasedMap.get(it.id) ?? { qty: 0, cost: 0 };
    const soldQty = soldMap.get(it.id) ?? 0;

    return {
      itemId: it.id,
      name: it.name,
      unit: it.unit,
      openingQty,
      openingUnitCost: baseBuyRate,
      fallbackUnitCost: baseBuyRate,
      purchasedQty: p.qty,
      purchasedCost: p.cost,
      soldQty,
    };
  });

  return calculateActualClosingStock(movementInputs);
}

// ── voucher deletion (owner) ─────────────────────────────────────────────────

export async function deleteVoucherById(
  ownerId: string,
  entryId: string,
  tx?: LedgerExecutor,
): Promise<{ deletedId: string }> {
  const cleanId = entryId.trim();
  if (!cleanId) {
    throw new Error("Voucher ID is required.");
  }

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);

    const [entry] = await d
      .select({
        id: journalEntries.id,
        sourceType: journalEntries.sourceType,
        sourceId: journalEntries.sourceId,
      })
      .from(journalEntries)
      .where(and(eq(journalEntries.id, cleanId), eq(journalEntries.ownerId, ownerId)))
      .limit(1);

    if (!entry) {
      throw new Error("Voucher not found.");
    }

    const entryLineRows = await d
      .select({
        debit: journalLines.debit,
        credit: journalLines.credit,
      })
      .from(journalLines)
      .where(and(eq(journalLines.entryId, cleanId), eq(journalLines.ownerId, ownerId)));

    const voucherAmount = round2(
      Math.max(
        entryLineRows.reduce((s, l) => s + num(l.debit), 0),
        entryLineRows.reduce((s, l) => s + num(l.credit), 0),
      ),
    );

    if (entry.sourceType === "expense" && entry.sourceId) {
      await d
        .delete(expenses)
        .where(and(eq(expenses.id, entry.sourceId), eq(expenses.ownerId, ownerId)));
    } else if (entry.sourceType === "receipt" && entry.sourceId) {
      await d
        .delete(receipts)
        .where(and(eq(receipts.id, entry.sourceId), eq(receipts.ownerId, ownerId)));
    } else if (entry.sourceType === "invoice" && entry.sourceId) {
      await d
        .delete(bills)
        .where(and(eq(bills.id, entry.sourceId), eq(bills.ownerId, ownerId)));
    } else if (entry.sourceType === "purchase" && entry.sourceId) {
      const [existingReturn] = await d
        .select({ id: purchaseReturns.id })
        .from(purchaseReturns)
        .where(
          and(
            eq(purchaseReturns.purchaseId, entry.sourceId),
            eq(purchaseReturns.ownerId, ownerId),
          ),
        )
        .limit(1);
      if (existingReturn) {
        throw new Error("This purchase bill has returns recorded and can no longer be deleted.");
      }

      const pLines = await d
        .select({ itemId: purchaseItems.itemId, quantity: purchaseItems.quantity })
        .from(purchaseItems)
        .where(
          and(eq(purchaseItems.purchaseId, entry.sourceId), eq(purchaseItems.ownerId, ownerId)),
        );

      const qtyByItem = new Map<string, number>();
      for (const l of pLines) {
        if (!l.itemId) continue;
        const q = round2(Math.max(0, num(l.quantity)));
        if (q > 0) qtyByItem.set(l.itemId, round2((qtyByItem.get(l.itemId) ?? 0) + q));
      }

      const itemIds = [...qtyByItem.keys()];
      const catalog =
        itemIds.length > 0
          ? await d
              .select({ id: tradeItems.id, stockQty: tradeItems.stockQty })
              .from(tradeItems)
              .where(and(eq(tradeItems.ownerId, ownerId), inArray(tradeItems.id, itemIds)))
          : [];
      const stockById = new Map(catalog.map((c) => [c.id, num(c.stockQty)]));

      await d
        .delete(purchaseItems)
        .where(
          and(eq(purchaseItems.purchaseId, entry.sourceId), eq(purchaseItems.ownerId, ownerId)),
        );
      await d
        .delete(purchaseBills)
        .where(and(eq(purchaseBills.id, entry.sourceId), eq(purchaseBills.ownerId, ownerId)));

      for (const [itemId, q] of qtyByItem.entries()) {
        const cur = stockById.get(itemId);
        if (cur !== undefined) {
          await d
            .update(tradeItems)
            .set({ stockQty: round2(Math.max(0, cur - q)), updatedAt: new Date() })
            .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
        }
      }
    } else if (entry.sourceType === "sale" && entry.sourceId) {
      const [sale] = await d
        .select({ id: salesBills.id, provisionBillId: salesBills.provisionBillId })
        .from(salesBills)
        .where(and(eq(salesBills.id, entry.sourceId), eq(salesBills.ownerId, ownerId)))
        .limit(1);

      const sLines = sale
        ? await d
            .select({ itemId: salesItems.itemId, quantity: salesItems.quantity })
            .from(salesItems)
            .where(and(eq(salesItems.salesId, sale.id), eq(salesItems.ownerId, ownerId)))
        : [];

      const restoreByItem = new Map<string, number>();
      for (const l of sLines) {
        if (!l.itemId) continue;
        const q = round2(Math.max(0, num(l.quantity)));
        if (q > 0) restoreByItem.set(l.itemId, round2((restoreByItem.get(l.itemId) ?? 0) + q));
      }

      const itemIds = [...restoreByItem.keys()];
      const catalog =
        itemIds.length > 0
          ? await d
              .select({ id: tradeItems.id, stockQty: tradeItems.stockQty })
              .from(tradeItems)
              .where(and(eq(tradeItems.ownerId, ownerId), inArray(tradeItems.id, itemIds)))
          : [];
      const stockById = new Map(catalog.map((c) => [c.id, num(c.stockQty)]));

      if (sale) {
        await d
          .delete(salesItems)
          .where(and(eq(salesItems.salesId, sale.id), eq(salesItems.ownerId, ownerId)));
        await d
          .delete(salesBills)
          .where(and(eq(salesBills.id, sale.id), eq(salesBills.ownerId, ownerId)));

        if (sale.provisionBillId) {
          await d
            .update(provisionBills)
            .set({
              status: "open",
              issuedSalesBillId: null,
              issuedAt: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(provisionBills.id, sale.provisionBillId),
                eq(provisionBills.ownerId, ownerId),
              ),
            );
        }

        for (const [itemId, q] of restoreByItem.entries()) {
          const cur = stockById.get(itemId);
          if (cur !== undefined) {
            await d
              .update(tradeItems)
              .set({ stockQty: round2(cur + q), updatedAt: new Date() })
              .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
          }
        }
      }
    } else if (entry.sourceType === "sales_return" && entry.sourceId) {
      const [salesReturn] = await d
        .select({ id: salesReturns.id })
        .from(salesReturns)
        .where(
          and(
            eq(salesReturns.id, entry.sourceId),
            eq(salesReturns.ownerId, ownerId),
          ),
        )
        .limit(1);
      if (salesReturn) {
        const returnLines = await d
          .select({ itemId: salesReturnItems.itemId, quantity: salesReturnItems.quantity })
          .from(salesReturnItems)
          .where(
            and(
              eq(salesReturnItems.returnId, salesReturn.id),
              eq(salesReturnItems.ownerId, ownerId),
            ),
          );
        const qtyByItem = new Map<string, number>();
        for (const line of returnLines) {
          if (!line.itemId) continue;
          const quantity = Math.max(0, num(line.quantity));
          if (quantity > 0) {
            qtyByItem.set(
              line.itemId,
              round2((qtyByItem.get(line.itemId) ?? 0) + quantity),
            );
          }
        }

        const itemIds = [...qtyByItem.keys()];
        const catalog =
          itemIds.length > 0
            ? await d
                .select({ id: tradeItems.id, stockQty: tradeItems.stockQty })
                .from(tradeItems)
                .where(and(eq(tradeItems.ownerId, ownerId), inArray(tradeItems.id, itemIds)))
            : [];
        const stockById = new Map(catalog.map((item) => [item.id, num(item.stockQty)]));
        for (const [itemId, quantity] of qtyByItem.entries()) {
          const current = stockById.get(itemId);
          if (current !== undefined) {
            await d
              .update(tradeItems)
              .set({ stockQty: round2(Math.max(0, current - quantity)), updatedAt: new Date() })
              .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
          }
        }

        await d
          .delete(salesReturnItems)
          .where(
            and(
              eq(salesReturnItems.returnId, salesReturn.id),
              eq(salesReturnItems.ownerId, ownerId),
            ),
          );
        await d
          .delete(salesReturns)
          .where(and(eq(salesReturns.id, salesReturn.id), eq(salesReturns.ownerId, ownerId)));
      }
    } else if (entry.sourceType === "purchase_return" && entry.sourceId) {
      const [purchaseReturn] = await d
        .select({ id: purchaseReturns.id })
        .from(purchaseReturns)
        .where(
          and(
            eq(purchaseReturns.id, entry.sourceId),
            eq(purchaseReturns.ownerId, ownerId),
          ),
        )
        .limit(1);
      if (purchaseReturn) {
        const returnLines = await d
          .select({ itemId: purchaseReturnItems.itemId, quantity: purchaseReturnItems.quantity })
          .from(purchaseReturnItems)
          .where(
            and(
              eq(purchaseReturnItems.returnId, purchaseReturn.id),
              eq(purchaseReturnItems.ownerId, ownerId),
            ),
          );
        const qtyByItem = new Map<string, number>();
        for (const line of returnLines) {
          if (!line.itemId) continue;
          const quantity = Math.max(0, num(line.quantity));
          if (quantity > 0) {
            qtyByItem.set(
              line.itemId,
              round2((qtyByItem.get(line.itemId) ?? 0) + quantity),
            );
          }
        }

        const itemIds = [...qtyByItem.keys()];
        const catalog =
          itemIds.length > 0
            ? await d
                .select({ id: tradeItems.id, stockQty: tradeItems.stockQty })
                .from(tradeItems)
                .where(and(eq(tradeItems.ownerId, ownerId), inArray(tradeItems.id, itemIds)))
            : [];
        const stockById = new Map(catalog.map((item) => [item.id, num(item.stockQty)]));
        for (const [itemId, quantity] of qtyByItem.entries()) {
          const current = stockById.get(itemId);
          if (current !== undefined) {
            await d
              .update(tradeItems)
              .set({ stockQty: round2(current + quantity), updatedAt: new Date() })
              .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
          }
        }

        await d
          .delete(purchaseReturnItems)
          .where(
            and(
              eq(purchaseReturnItems.returnId, purchaseReturn.id),
              eq(purchaseReturnItems.ownerId, ownerId),
            ),
          );
        await d
          .delete(purchaseReturns)
          .where(and(eq(purchaseReturns.id, purchaseReturn.id), eq(purchaseReturns.ownerId, ownerId)));
      }
    } else if (entry.sourceType === "sale_receipt" && entry.sourceId) {
      const saleId = entry.sourceId.split(":")[0]?.trim();
      if (saleId && voucherAmount > 0) {
        const [sale] = await d
          .select({ id: salesBills.id, total: salesBills.total, paidAmount: salesBills.paidAmount })
          .from(salesBills)
          .where(and(eq(salesBills.id, saleId), eq(salesBills.ownerId, ownerId)))
          .limit(1);
        if (sale) {
          const currentPaid = round2(Math.max(0, num(sale.paidAmount)));
          const nextPaid = round2(Math.max(0, currentPaid - voucherAmount));
          await d
            .update(salesBills)
            .set({ paidAmount: str(nextPaid) })
            .where(and(eq(salesBills.id, sale.id), eq(salesBills.ownerId, ownerId)));
        }
      }
    }

    await d
      .delete(journalLines)
      .where(and(eq(journalLines.entryId, cleanId), eq(journalLines.ownerId, ownerId)));
    await d
      .delete(journalEntries)
      .where(and(eq(journalEntries.id, cleanId), eq(journalEntries.ownerId, ownerId)));

    return { deletedId: cleanId };
  });
}

export async function deleteAllVouchersInBooks(
  ownerId: string,
  tx?: LedgerExecutor,
): Promise<{ deletedCount: number }> {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);

    const existing = await d
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(eq(journalEntries.ownerId, ownerId));

    const deletedCount = existing.length;
    if (deletedCount === 0) {
      return { deletedCount: 0 };
    }

    await d.delete(journalLines).where(eq(journalLines.ownerId, ownerId));
    await d.delete(journalEntries).where(eq(journalEntries.ownerId, ownerId));

    return { deletedCount };
  });
}

// ── chart of accounts ────────────────────────────────────────────────────────

/** Idempotent: a clinic always has its default system accounts. */
export async function ensureChart(ownerId: string, tx?: LedgerExecutor) {
  const runner = tx ?? db;
  await runner
    .insert(ledgers)
    .values(DEFAULT_CHART.map((a) => ({ ownerId, ...a })))
    .onConflictDoNothing();
  await ensurePurchaseLedger(runner, ownerId);
}

export async function listLedgers(ownerId: string, tx?: LedgerExecutor) {
  await syncRegisteredPatientLedgers(ownerId, tx);
  const runner = tx ?? db;
  const rows = await runner
    .select()
    .from(ledgers)
    .where(eq(ledgers.ownerId, ownerId))
    .orderBy(asc(ledgers.code));
  return rows.map((l) => ({
    id: l.id,
    code: l.code,
    name: l.name,
    type: l.type as LedgerType,
    group: l.group,
    subgroup: l.subgroup,
    isCashBank: isCashBankLedger(l),
    isSystem: l.isSystem,
    isBlocked: l.isBlocked,
  }));
}

export async function updateLedger(
  ownerId: string,
  ledgerId: string,
  input: { name: string; type: string; subgroup?: string | null },
  tx?: LedgerExecutor,
) {
  const cleanId = ledgerId.trim();
  if (!cleanId) throw new Error("Ledger ID is required.");

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [existing] = await d
      .select({
        id: ledgers.id,
        name: ledgers.name,
        type: ledgers.type,
        group: ledgers.group,
        notes: ledgers.notes,
        isCashBank: ledgers.isCashBank,
        isSystem: ledgers.isSystem,
      })
      .from(ledgers)
      .where(and(eq(ledgers.id, cleanId), eq(ledgers.ownerId, ownerId)))
      .limit(1);

    if (!existing) throw new Error("Ledger not found.");
    if (input.type.trim().toLowerCase() !== existing.type) {
      if (
        existing.isSystem ||
        existing.isCashBank ||
        existing.group === "customer" ||
        existing.group === "supplier"
      ) {
        throw new Error("The account type of system, cash/bank, patient, or supplier ledgers cannot be changed.");
      }

      const [activity] = await d
        .select({ id: journalLines.id })
        .from(journalLines)
        .where(and(eq(journalLines.ownerId, ownerId), eq(journalLines.ledgerId, cleanId)))
        .limit(1);
      if (activity) {
        throw new Error("The account type cannot be changed after this ledger has accounting history.");
      }
    }

    const partyName = existing.name.replace(/^(customer|supplier)\s*-\s*/i, "").trim();
    const partyNotes =
      existing.notes ??
      (existing.group === "customer"
        ? `Customer/patient ledger for ${partyName}`
        : existing.group === "supplier"
          ? `Supplier payable ledger for ${partyName}`
          : null);
    const resolvedSubgroup = input.subgroup?.trim() || null;
    const [ledger] = await d
      .update(ledgers)
      .set({
        name: input.name.trim(),
        type: input.type.trim().toLowerCase(),
        subgroup: resolvedSubgroup,
        isCashBank: isCashBankLedger({
          type: existing.type,
          subgroup: resolvedSubgroup,
          isCashBank: existing.isCashBank,
        }),
        ...(partyNotes ? { notes: partyNotes } : {}),
      })
      .where(and(eq(ledgers.id, cleanId), eq(ledgers.ownerId, ownerId)))
      .returning({
        id: ledgers.id,
        name: ledgers.name,
        type: ledgers.type,
        subgroup: ledgers.subgroup,
      });

    return ledger;
  });
}

export async function setLedgerBlocked(
  ownerId: string,
  ledgerId: string,
  isBlocked: boolean,
  tx?: LedgerExecutor,
) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d
      .update(ledgers)
      .set({ isBlocked })
      .where(and(eq(ledgers.id, ledgerId), eq(ledgers.ownerId, ownerId)))
      .returning({ id: ledgers.id, isBlocked: ledgers.isBlocked });

    if (!ledger) {
      throw new Error("Ledger not found.");
    }

    return ledger;
  });
}

export async function deleteCustomerLedger(ownerId: string, ledgerId: string, tx?: LedgerExecutor) {
  const cleanId = ledgerId.trim();
  if (!cleanId) {
    throw new Error("Customer ledger ID is required.");
  }

  const deleted = await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d
      .select({
        id: ledgers.id,
        name: ledgers.name,
        type: ledgers.type,
        group: ledgers.group,
        isSystem: ledgers.isSystem,
      })
      .from(ledgers)
      .where(and(eq(ledgers.id, cleanId), eq(ledgers.ownerId, ownerId)))
      .limit(1);

    if (!ledger) return null;
    if (
      ledger.isSystem ||
      ledger.type !== "asset" ||
      (ledger.group !== "customer" && !/^customer\s*-/i.test(ledger.name))
    ) {
      throw new Error("Only registered customer ledgers can be deleted.");
    }

    const identity = normalizeCustomerIdentity(ledger.name);
    const matchingLedgers = await d
      .select({
        id: ledgers.id,
        name: ledgers.name,
        group: ledgers.group,
        isSystem: ledgers.isSystem,
      })
      .from(ledgers)
      .where(eq(ledgers.ownerId, ownerId));
    const ledgerIds = matchingLedgers
      .filter(
        (candidate) =>
          !candidate.isSystem &&
          (candidate.group?.trim().toLowerCase() === "customer" ||
            /^customer\s*-/i.test(candidate.name)) &&
          normalizeCustomerIdentity(candidate.name) === identity,
      )
      .map((candidate) => candidate.id);
    const matchingPatients = await findPatientsByCustomerName(d, ownerId, ledger.name);

    if (await customerHasHistory(d, ownerId, ledger.name, matchingPatients, ledgerIds)) {
      throw new Error(
        `Cannot delete "${ledger.name}" because linked clinical or financial history exists. The customer and ledger were kept to preserve those records.`,
      );
    }

    if (matchingPatients.length > 0) {
      await d
        .delete(patients)
        .where(
          and(
            eq(patients.ownerId, ownerId),
            inArray(
              patients.id,
              matchingPatients.map((patient) => patient.id),
            ),
          ),
        );
    }
    const [deleted] = await d
      .delete(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.id, ledgerIds)))
      .returning({ id: ledgers.id, name: ledgers.name });
    return deleted ? { id: ledger.id, name: ledger.name } : null;
  });
  if (deleted && !tx) invalidateReadCache(ownerId);
  return deleted;
}

export async function deleteNilBalanceLedger(
  ownerId: string,
  ledgerId: string,
  tx?: LedgerExecutor,
) {
  const cleanId = ledgerId.trim();
  if (!cleanId) throw new Error("Ledger ID is required.");

  const deleted = await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const [ledger] = await d
      .select({
        id: ledgers.id,
        name: ledgers.name,
        type: ledgers.type,
        group: ledgers.group,
        isSystem: ledgers.isSystem,
        debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
        credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
        activityCount: sql<string>`count(${journalLines.id})`,
      })
      .from(ledgers)
      .leftJoin(journalLines, eq(journalLines.ledgerId, ledgers.id))
      .where(and(eq(ledgers.id, cleanId), eq(ledgers.ownerId, ownerId)))
      .groupBy(ledgers.id)
      .limit(1);

    if (!ledger) return null;
    if (
      ledger.group?.trim().toLowerCase() === "customer" ||
      /^customer\s*-/i.test(ledger.name)
    ) {
      return await deleteCustomerLedger(ownerId, cleanId, d);
    }
    if (ledger.isSystem) throw new Error("System ledgers cannot be deleted.");
    const balance = round2(
      signedBalance(ledger.type, num(ledger.debit), num(ledger.credit)),
    );
    if (Math.abs(balance) >= 0.005) {
      throw new Error("Only ledgers with a nil balance can be deleted.");
    }
    if (Number(ledger.activityCount) > 0) {
      throw new Error(
        "This ledger has posted accounting history. Block it instead to preserve voucher and report history.",
      );
    }

    const [deleted] = await d
      .delete(ledgers)
      .where(and(eq(ledgers.id, cleanId), eq(ledgers.ownerId, ownerId)))
      .returning({ id: ledgers.id, name: ledgers.name });
    return deleted ?? null;
  });
  if (deleted && !tx) invalidateReadCache(ownerId);
  return deleted;
}

function defaultCodeRangeForType(type: string): { start: number; defaultGroup: string } {
  switch (type.trim().toLowerCase()) {
    case "asset":
      return { start: 1001, defaultGroup: "asset" };
    case "liability":
      return { start: 2001, defaultGroup: "payable" };
    case "equity":
      return { start: 3001, defaultGroup: "equity" };
    case "income":
    case "revenue":
      return { start: 4001, defaultGroup: "income" };
    case "expense":
      return { start: 5001, defaultGroup: "expense" };
    default:
      return { start: 9001, defaultGroup: type.trim().toLowerCase() || "custom" };
  }
}

function contraCodeForAccount(account: "equity" | "bank" | "cash"): string {
  if (account === "cash") return accountForPaidFrom("cash");
  if (account === "bank") return accountForPaidFrom("bank");
  return EQUITY_CODE;
}

type PartyLookupContext = {
  allLedgers?: LedgerRecord[];
  usedCodes?: Set<string>;
  cache?: Map<string, LedgerRecord>;
};

function cacheLedgerRecord(cache: Map<string, LedgerRecord> | undefined, rec: LedgerRecord) {
  if (!cache) return;
  const clean = rec.name.trim().replace(/\s+/g, " ").toLowerCase();
  cache.set(clean, rec);
  cache.set(clean.replace(/^customer\s*-\s*/i, ""), rec);
  cache.set(clean.replace(/^supplier\s*-\s*/i, ""), rec);
}

async function resolvePartyLedgerInternal(
  d: LedgerExecutor,
  ownerId: string,
  partyName: string,
  ctx?: PartyLookupContext,
): Promise<LedgerRecord> {
  const cleanName = normalizePartyName(partyName, "Customer");
  const prefixedName = `Customer - ${cleanName}`;
  const prefixedTarget = prefixedName.toLowerCase();
  const plainTarget = cleanName.toLowerCase();

  if (ctx?.cache?.has(prefixedTarget)) {
    return ctx.cache.get(prefixedTarget)!;
  }
  if (ctx?.cache?.has(plainTarget)) {
    return ctx.cache.get(plainTarget)!;
  }

  const ledgerPool =
    ctx?.allLedgers ?? (await d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)));

  const matched =
    ledgerPool.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ??
    ledgerPool.find(
      (l) =>
        l.group?.trim().toLowerCase() === "customer" &&
        l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget,
    ) ??
    ledgerPool.find((l) => l.notes === `Customer/patient ledger for ${cleanName}`);

  if (matched) {
    cacheLedgerRecord(ctx?.cache, matched);
    return matched;
  }

  const used = ctx?.usedCodes ?? new Set(ledgerPool.map((r) => r.code));
  let n = 1001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  used.add(code);

  const [created] = await d
    .insert(ledgers)
    .values({
      ownerId,
      code,
      name: prefixedName,
      type: "asset",
      group: "customer",
      subgroup: "Patients",
      isCashBank: false,
      isSystem: false,
      notes: `Customer/patient ledger for ${cleanName}`,
    })
    .onConflictDoNothing()
    .returning();

  const resolved =
    created ??
    (
      await d
        .select()
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
        .limit(1)
    )[0] ??
    (
      await d
        .select()
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.name, prefixedName)))
        .limit(1)
    )[0] ??
    ledgerPool[0];

  if (resolved) {
    if (ctx?.allLedgers && !ctx.allLedgers.some((item) => item.id === resolved.id)) {
      ctx.allLedgers.push(resolved);
    }
    cacheLedgerRecord(ctx?.cache, resolved);
  }
  return resolved;
}

async function resolveSupplierLedgerInternal(
  d: LedgerExecutor,
  ownerId: string,
  supplierName: string,
  ctx?: PartyLookupContext,
): Promise<LedgerRecord> {
  const cleanName = normalizePartyName(supplierName, "Supplier");
  const prefixedName = `Supplier - ${cleanName}`;
  const prefixedTarget = prefixedName.toLowerCase();
  const plainTarget = cleanName.toLowerCase();

  if (ctx?.cache?.has(prefixedTarget)) {
    return ctx.cache.get(prefixedTarget)!;
  }
  if (ctx?.cache?.has(plainTarget)) {
    return ctx.cache.get(plainTarget)!;
  }

  const ledgerPool =
    ctx?.allLedgers ?? (await d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)));

  const matched =
    ledgerPool.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ??
    ledgerPool.find(
      (l) =>
        l.type === "liability" &&
        l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget,
    ) ??
    ledgerPool.find((l) => l.notes === `Supplier payable ledger for ${cleanName}`);

  if (matched) {
    cacheLedgerRecord(ctx?.cache, matched);
    return matched;
  }

  const used = ctx?.usedCodes ?? new Set(ledgerPool.map((r) => r.code));
  let n = 2001;
  while (used.has(String(n))) n += 1;
  const code = String(n);
  used.add(code);

  const [created] = await d
    .insert(ledgers)
    .values({
      ownerId,
      code,
      name: prefixedName,
      type: "liability",
      group: "supplier",
      subgroup: "Suppliers",
      isCashBank: false,
      isSystem: false,
      notes: `Supplier payable ledger for ${cleanName}`,
    })
    .onConflictDoNothing()
    .returning();

  const resolved =
    created ??
    (
      await d
        .select()
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
        .limit(1)
    )[0] ??
    (
      await d
        .select()
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.name, prefixedName)))
        .limit(1)
    )[0] ??
    ledgerPool[0];

  if (resolved) {
    if (ctx?.allLedgers && !ctx.allLedgers.some((item) => item.id === resolved.id)) {
      ctx.allLedgers.push(resolved);
    }
    cacheLedgerRecord(ctx?.cache, resolved);
  }
  return resolved;
}

async function ensurePartyLedger(ownerId: string, partyName: string, tx?: LedgerExecutor) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    return await resolvePartyLedgerInternal(d, ownerId, partyName);
  });
}

export async function syncRegisteredPatientLedgers(ownerId: string, tx?: LedgerExecutor) {
  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    const [patientRows, allLedgers] = await Promise.all([
      d.select({ fullName: patients.fullName }).from(patients).where(eq(patients.ownerId, ownerId)),
      d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)),
    ]);

    const knownCustomerNames = new Set(
      allLedgers
        .filter(
          (ledger) =>
            ledger.group?.trim().toLowerCase() === "customer" ||
            /^customer\s*-/i.test(ledger.name) ||
            /^customer\/patient ledger for\s+/i.test(ledger.notes ?? ""),
        )
        .map((ledger) => {
          const noteName = ledger.notes?.match(/^customer\/patient ledger for\s+(.+)$/i)?.[1];
          return normalizeCustomerIdentity(noteName ?? ledger.name);
        })
        .filter(Boolean),
    );
    const context: PartyLookupContext = {
      allLedgers,
      usedCodes: new Set(allLedgers.map((ledger) => ledger.code)),
      cache: new Map(),
    };

    for (const patient of patientRows) {
      const identity = normalizeCustomerIdentity(patient.fullName);
      if (!identity || knownCustomerNames.has(identity)) continue;
      await resolvePartyLedgerInternal(d, ownerId, patient.fullName, context);
      knownCustomerNames.add(identity);
    }
  });
}

async function ensureSupplierLedger(ownerId: string, supplierName: string, tx?: LedgerExecutor) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);
    return await resolveSupplierLedgerInternal(d, ownerId, supplierName);
  });
}

export async function createLedger(
  ownerId: string,
  input: {
    code?: string;
    name: string;
    type: string;
    group?: string | null;
    subgroup?: string | null;
    openingBalance?: number;
    openedAt?: string;
    contraAccount?: "equity" | "bank" | "cash";
    isCashBank?: boolean;
    notes?: string | null;
  },
  tx?: LedgerExecutor,
) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const normalizedType = input.type.trim().toLowerCase() as LedgerType;
    const { start, defaultGroup } = defaultCodeRangeForType(normalizedType);

    const existingCodes = await d
      .select({ code: ledgers.code })
      .from(ledgers)
      .where(eq(ledgers.ownerId, ownerId));
    const used = new Set(existingCodes.map((r) => r.code));

    let code = input.code?.trim() || "";
    if (!code || used.has(code)) {
      let n = start;
      while (used.has(String(n))) n += 1;
      code = String(n);
    }

    const resolvedSubgroup = input.subgroup?.trim() || null;
    const isCashBank = isCashBankLedger({
      type: normalizedType,
      subgroup: resolvedSubgroup,
      isCashBank:
        input.isCashBank ??
        (normalizedType === "asset" && /cash|bank/i.test(input.name)),
    });
    const resolvedGroup =
      input.group?.trim() ||
      (isCashBankLedger({ type: normalizedType, subgroup: resolvedSubgroup })
        ? "bank"
        : isCashBank
          ? "cash_bank"
          : defaultGroup);

    const [row] = await d
      .insert(ledgers)
      .values({
        ownerId,
        code,
        name: input.name.trim(),
        type: normalizedType,
        group: resolvedGroup,
        subgroup: resolvedSubgroup,
        isCashBank,
        isSystem: false,
        notes: input.notes?.trim() || null,
      })
      .returning();

    const amount = round2(input.openingBalance ?? 0);
    if (amount > 0) {
      const entryDate = toLocalDateISO(input.openedAt) ?? todayISO();
      const contraCode = contraCodeForAccount(
        input.contraAccount ??
          (normalizedType === "liability"
            ? "cash"
            : normalizedType === "asset"
              ? "equity"
              : "equity"),
      );

      const isCreditNormal = !isDebitNormal(normalizedType);

      const lines: PostLine[] = isCreditNormal
        ? [
            { code: contraCode, debit: amount, memo: `Opening balance — ${row.name}` },
            { code, credit: amount, memo: `Opening balance — ${row.name}` },
          ]
        : [
            { code, debit: amount, memo: `Opening balance — ${row.name}` },
            { code: contraCode, credit: amount, memo: `Opening balance — ${row.name}` },
          ];

      await postEntry(
        ownerId,
        {
          entryDate,
          description: `Opening balance — ${row.name} (${code})`,
          sourceType: "opening",
          sourceId: row.id,
          lines,
        },
        d,
      );
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      type: row.type as LedgerType,
      group: row.group,
      subgroup: row.subgroup,
      isCashBank: row.isCashBank,
      isSystem: row.isSystem,
      isBlocked: row.isBlocked,
    };
  });
}

// ── posting ──────────────────────────────────────────────────────────────────

export type PostLine = { code: string; debit?: number; credit?: number; memo?: string | null };

export type PostInput = {
  entryDate: string;
  description: string;
  sourceType:
    | "invoice"
    | "receipt"
    | "expense"
    | "manual"
    | "liability"
    | "transfer"
    | "opening"
    | "purchase"
    | "sale"
    | "sales_return"
    | "purchase_return"
    | "sale_receipt";
  sourceId: string;
  lines: PostLine[];
};

export async function postEntry(
  ownerId: string,
  input: PostInput,
  tx?: LedgerExecutor,
): Promise<string | null> {
  const lines = input.lines
    .map((l) => ({ ...l, debit: round2(l.debit ?? 0), credit: round2(l.credit ?? 0) }))
    .filter((l) => l.debit > 0 || l.credit > 0);
  if (lines.length === 0) return null;

  const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(
      `Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`,
    );
  }

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const existing = await d
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.ownerId, ownerId),
          eq(journalEntries.sourceType, input.sourceType),
          eq(journalEntries.sourceId, input.sourceId),
        ),
      )
      .limit(1);
    if (existing.length > 0) return existing[0].id;

    const codes = [...new Set(lines.map((l) => l.code))];
    const ledgerRows = await d
      .select({ id: ledgers.id, code: ledgers.code })
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.code, codes)));
    const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
    for (const c of codes) {
      if (!byCode.has(c)) throw new Error(`Ledger ${c} is missing from the chart of accounts.`);
    }

    const entryId = crypto.randomUUID();
    const safeDate = toLocalDateISO(input.entryDate) ?? todayISO();

    let insertedEntryId: string | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const entryNo = await allocateNextJournalEntryNo(ownerId, d);
      try {
        const [inserted] = await d
          .insert(journalEntries)
          .values({
            id: entryId,
            ownerId,
            entryNo,
            entryDate: safeDate,
            description: input.description,
            sourceType: input.sourceType,
            sourceId: input.sourceId,
          })
          .onConflictDoNothing()
          .returning({ id: journalEntries.id });

        if (inserted) {
          insertedEntryId = inserted.id;
          break;
        }

        const raceExisting = await d
          .select({ id: journalEntries.id })
          .from(journalEntries)
          .where(
            and(
              eq(journalEntries.ownerId, ownerId),
              eq(journalEntries.sourceType, input.sourceType),
              eq(journalEntries.sourceId, input.sourceId),
            ),
          )
          .limit(1);
        if (raceExisting.length > 0) {
          return raceExisting[0].id;
        }
      } catch (err) {
        if (isUniqueViolation(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    if (!insertedEntryId) {
      return null;
    }

    await d.insert(journalLines).values(
      lines.map((l) => ({
        ownerId,
        entryId: insertedEntryId!,
        ledgerId: byCode.get(l.code)!,
        debit: str(l.debit),
        credit: str(l.credit),
        memo: l.memo ?? null,
      })),
    );

    return insertedEntryId;
  });
}

async function replaceJournalEntryForSource(
  ownerId: string,
  sourceType: PostInput["sourceType"],
  sourceId: string,
  tx?: LedgerExecutor,
) {
  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);

    const existing = await d
      .select({ id: journalEntries.id })
      .from(journalEntries)
      .where(
        and(
          eq(journalEntries.ownerId, ownerId),
          eq(journalEntries.sourceType, sourceType),
          eq(journalEntries.sourceId, sourceId),
        ),
      );
    if (existing.length === 0) return;
    const ids = existing.map((e) => e.id);
    await d
      .delete(journalLines)
      .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids)));
    await d
      .delete(journalEntries)
      .where(and(eq(journalEntries.ownerId, ownerId), inArray(journalEntries.id, ids)));
  });
}

// ── the business events ──────────────────────────────────────────────────────

export async function postInvoice(
  ownerId: string,
  bill: { id: string; total: number; billNo: string; patientName: string; issuedAt: string },
  tx?: LedgerExecutor,
) {
  const amount = round2(bill.total);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    const partyLedger = await ensurePartyLedger(ownerId, bill.patientName, d);
    const entryDate = toLocalDateISO(bill.issuedAt) ?? todayISO();
    return postEntry(
      ownerId,
      {
        entryDate,
        description: `Invoice ${bill.billNo} — ${bill.patientName}`,
        sourceType: "invoice",
        sourceId: bill.id,
        lines: [
          { code: partyLedger.code, debit: amount, memo: `${bill.billNo} — ${bill.patientName}` },
          { code: REVENUE_CODE, credit: amount, memo: bill.billNo },
        ],
      },
      d,
    );
  });
}

export async function postReceipt(
  ownerId: string,
  receipt: {
    id: string;
    amount: number;
    method: string;
    accountCode?: string | null;
    billNo: string;
    patientName: string;
    receivedAt: string;
    isAdvance?: boolean;
    description?: string;
  },
  tx?: LedgerExecutor,
) {
  const amount = round2(receipt.amount);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    const partyLedger = await ensurePartyLedger(ownerId, receipt.patientName, d);
    const description =
      receipt.description ??
      (receipt.isAdvance
        ? `Advance — ${receipt.patientName}`
        : `Receipt (${receipt.billNo}) — ${receipt.patientName}`);
    const entryDate = toLocalDateISO(receipt.receivedAt) ?? todayISO();
    return postEntry(
      ownerId,
      {
        entryDate,
        description,
        sourceType: "receipt",
        sourceId: receipt.id,
        lines: [
          { code: receipt.accountCode ?? accountForMethod(receipt.method), debit: amount, memo: receipt.method },
          { code: partyLedger.code, credit: amount, memo: receipt.patientName },
        ],
      },
      d,
    );
  });
}

export async function postExpense(
  ownerId: string,
  expense: {
    id: string;
    amount: number;
    category: string;
    description: string | null;
    spentAt: string;
    paidFrom: string;
    expenseLedgerId?: string | null;
    liabilityLedgerId?: string | null;
  },
  tx?: LedgerExecutor,
) {
  const amount = round2(expense.amount);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await ensureChart(ownerId, d);

    let debitCode = EXPENSE_CODE;
    if (expense.expenseLedgerId) {
      const [expenseLedger] = await d
        .select({
          code: ledgers.code,
          type: ledgers.type,
          isBlocked: ledgers.isBlocked,
        })
        .from(ledgers)
        .where(and(eq(ledgers.id, expense.expenseLedgerId), eq(ledgers.ownerId, ownerId)))
        .limit(1);

      if (!expenseLedger) {
        throw new Error("Selected expense ledger was not found.");
      }
      if (expenseLedger.type !== "expense") {
        throw new Error("Expense ledger must be under Expenses.");
      }
      if (expenseLedger.isBlocked) {
        throw new Error("This expense ledger is blocked.");
      }
      debitCode = expenseLedger.code;
    }

    const isCredit = expense.paidFrom === "credit";
    let creditCode: string;
    let payeeLabel: string | null = null;

    if (isCredit) {
      if (!expense.liabilityLedgerId) {
        throw new Error("Select a party, staff, or liability ledger for credit expenses.");
      }
      const [targetLedger] = await d
        .select({
          id: ledgers.id,
          code: ledgers.code,
          name: ledgers.name,
          type: ledgers.type,
          isBlocked: ledgers.isBlocked,
        })
        .from(ledgers)
        .where(and(eq(ledgers.id, expense.liabilityLedgerId), eq(ledgers.ownerId, ownerId)))
        .limit(1);

      if (!targetLedger) {
        throw new Error("Selected liability ledger was not found.");
      }
      if (targetLedger.type !== "liability") {
        throw new Error("Credit expense payee must be a ledger under Liability.");
      }
      if (targetLedger.isBlocked) {
        throw new Error("This liability ledger is blocked.");
      }

      creditCode = targetLedger.code;
      payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
    } else {
      creditCode = accountForPaidFrom(expense.paidFrom);
    }

    const baseDesc = `Expense — ${expense.category}${expense.description ? `: ${expense.description}` : ""}`;
    const description =
      isCredit && payeeLabel && !baseDesc.includes(payeeLabel)
        ? `${baseDesc} [Payable to: ${payeeLabel}]`
        : baseDesc;

    return postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(expense.spentAt) ?? todayISO(),
        description,
        sourceType: "expense",
        sourceId: expense.id,
        lines: [
          { code: debitCode, debit: amount, memo: expense.category },
          { code: creditCode, credit: amount, memo: payeeLabel ?? expense.category },
        ],
      },
      d,
    );
  });
}

export async function postPurchase(
  ownerId: string,
  purchase: {
    id: string;
    purchaseNo: string;
    supplierName: string;
    total: number;
    purchasedAt: string;
    paymentMethod: string;
    liabilityLedgerId?: string | null;
  },
  tx?: LedgerExecutor,
) {
  const amount = round2(purchase.total);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await ensureChart(ownerId, d);

    const isCredit = purchase.paymentMethod === "credit";
    let creditCode: string;
    let payeeLabel: string | null = null;

    if (isCredit) {
      let targetLedger:
        | { id: string; code: string; name: string; type: string }
        | undefined;

      if (purchase.liabilityLedgerId) {
        const [found] = await d
          .select({
            id: ledgers.id,
            code: ledgers.code,
            name: ledgers.name,
            type: ledgers.type,
          })
          .from(ledgers)
          .where(and(eq(ledgers.id, purchase.liabilityLedgerId), eq(ledgers.ownerId, ownerId)))
          .limit(1);

        if (!found) {
          throw new Error("Selected supplier liability ledger was not found.");
        }
        if (found.type !== "liability") {
          throw new Error("Credit purchase supplier must be a ledger under Liability.");
        }
        targetLedger = found;
      } else {
        const ensured = await ensureSupplierLedger(ownerId, purchase.supplierName, d);
        targetLedger = {
          id: ensured.id,
          code: ensured.code,
          name: ensured.name,
          type: ensured.type,
        };
      }

      creditCode = targetLedger.code;
      payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
    } else {
      creditCode = accountForPaidFrom(purchase.paymentMethod);
    }

    const purchaseLedger = await ensurePurchaseLedger(d, ownerId);

    return postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(purchase.purchasedAt) ?? todayISO(),
        description: `Purchase ${purchase.purchaseNo} — ${purchase.supplierName}${payeeLabel ? ` [Payable: ${payeeLabel}]` : ""}`,
        sourceType: "purchase",
        sourceId: purchase.id,
        lines: [
          { code: purchaseLedger.code, debit: amount, memo: `Purchase ${purchase.purchaseNo}` },
          { code: creditCode, credit: amount, memo: purchase.supplierName },
        ],
      },
      d,
    );
  });
}

export async function postPurchaseReturn(
  ownerId: string,
  purchaseReturn: {
    id: string;
    returnNo: string;
    purchaseId: string;
    purchaseNo: string;
    supplierName: string;
    total: number;
    returnedAt: string;
    refundMethod: string;
  },
  tx?: LedgerExecutor,
) {
  const total = round2(purchaseReturn.total);
  if (total <= 0) return null;

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    let debitCode = accountForMethod(purchaseReturn.refundMethod);
    if (purchaseReturn.refundMethod === "credit") {
      const sourceEntries = await d
        .select({ id: journalEntries.id })
        .from(journalEntries)
        .where(
          and(
            eq(journalEntries.ownerId, ownerId),
            eq(journalEntries.sourceType, "purchase"),
            eq(journalEntries.sourceId, purchaseReturn.purchaseId),
          ),
        )
        .limit(1);
      const creditedLines = sourceEntries.length
        ? await d
            .select({
              ledgerId: journalLines.ledgerId,
              credit: journalLines.credit,
            })
            .from(journalLines)
            .where(
              and(
                eq(journalLines.ownerId, ownerId),
                eq(journalLines.entryId, sourceEntries[0]!.id),
              ),
            )
        : [];
      const payableLine = creditedLines.find((line) => num(line.credit) > 0);
      const [originalLedger] = payableLine?.ledgerId
        ? await d
            .select({ code: ledgers.code, type: ledgers.type })
            .from(ledgers)
            .where(and(eq(ledgers.id, payableLine.ledgerId), eq(ledgers.ownerId, ownerId)))
            .limit(1)
        : [];
      debitCode =
        originalLedger?.type === "liability"
          ? originalLedger.code
          : (await ensureSupplierLedger(ownerId, purchaseReturn.supplierName, d)).code;
    }
    const purchaseLedger = await ensurePurchaseLedger(d, ownerId);

    return await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(purchaseReturn.returnedAt) ?? todayISO(),
        description: `Purchase Return ${purchaseReturn.returnNo} (${purchaseReturn.purchaseNo}) — ${purchaseReturn.supplierName}`,
        sourceType: "purchase_return",
        sourceId: purchaseReturn.id,
        lines: [
          {
            code: debitCode,
            debit: total,
            memo:
              purchaseReturn.refundMethod === "credit"
                ? `Reduce supplier balance — ${purchaseReturn.supplierName}`
                : `Refund received by ${purchaseReturn.refundMethod}`,
          },
          {
            code: purchaseLedger.code,
            credit: total,
            memo: `${purchaseReturn.returnNo} — ${purchaseReturn.purchaseNo}`,
          },
        ],
      },
      d,
    );
  });
}

export async function postSale(
  ownerId: string,
  sale: {
    id: string;
    salesNo: string;
    customerName: string;
    total: number;
    paidAmount: number;
    soldAt: string;
    paymentMethod: string;
    paidMethod?: string;
    receiptNo?: string;
    reservedReceiptNumbers?: Set<number>;
  },
  tx?: LedgerExecutor,
) {
  const total = round2(sale.total);
  if (total <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const customerLedger = await ensurePartyLedger(ownerId, sale.customerName, d);
    const entryDate = toLocalDateISO(sale.soldAt) ?? todayISO();
    const paid = round2(Math.min(total, Math.max(0, round2(sale.paidAmount))));

    const saleEntryId = await postEntry(
      ownerId,
      {
        entryDate,
        description: `Sales Bill ${sale.salesNo} — ${sale.customerName}`,
        sourceType: "sale",
        sourceId: sale.id,
        lines: [
          {
            code: customerLedger.code,
            debit: total,
            memo: `${sale.salesNo} — ${sale.customerName}`,
          },
          {
            code: REVENUE_CODE,
            credit: total,
            memo: `${sale.salesNo} — ${sale.customerName}`,
          },
        ],
      },
      d,
    );

    if (paid > 0) {
      const resolvedMethod =
        sale.paymentMethod === "credit"
          ? (sale.paidMethod ?? "cash")
          : sale.paymentMethod;
      const methodCode = accountForMethod(resolvedMethod);
      const receiptNo =
        sale.receiptNo && extractRecNumber(sale.receiptNo) > 0
          ? `REC-${String(extractRecNumber(sale.receiptNo)).padStart(4, "0")}`
          : await allocateNextSalesReceiptNo(ownerId, sale.reservedReceiptNumbers, d);

      await postEntry(
        ownerId,
        {
          entryDate,
          description: `Receipt ${receiptNo} (${sale.salesNo}) — ${sale.customerName}`,
          sourceType: "sale_receipt",
          sourceId: sale.id,
          lines: [
            {
              code: methodCode,
              debit: paid,
              memo: `${receiptNo} · ${resolvedMethod}`,
            },
            {
              code: customerLedger.code,
              credit: paid,
              memo: `${receiptNo} · ${sale.salesNo} — ${sale.customerName}`,
            },
          ],
        },
        d,
      );
    }

    return saleEntryId;
  });
}

export async function postSalesReturn(
  ownerId: string,
  salesReturn: {
    id: string;
    returnNo: string;
    salesNo: string;
    customerName: string;
    total: number;
    returnedAt: string;
    refundMethod: string;
  },
  tx?: LedgerExecutor,
) {
  const total = round2(salesReturn.total);
  if (total <= 0) return null;

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    const paymentCode =
      salesReturn.refundMethod === "credit"
        ? (await ensurePartyLedger(ownerId, salesReturn.customerName, d)).code
        : accountForMethod(salesReturn.refundMethod);

    return await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(salesReturn.returnedAt) ?? todayISO(),
        description: `Sales Return ${salesReturn.returnNo} (${salesReturn.salesNo}) — ${salesReturn.customerName}`,
        sourceType: "sales_return",
        sourceId: salesReturn.id,
        lines: [
          {
            code: REVENUE_CODE,
            debit: total,
            memo: `${salesReturn.returnNo} — ${salesReturn.salesNo}`,
          },
          {
            code: paymentCode,
            credit: total,
            memo:
              salesReturn.refundMethod === "credit"
                ? `Reduce customer balance — ${salesReturn.customerName}`
                : `Refund by ${salesReturn.refundMethod}`,
          },
        ],
      },
      d,
    );
  });
}

export async function recordSalePayment(
  ownerId: string,
  input: {
    salesId: string;
    amount: number;
    method?: string;
    paidAt?: string;
    notes?: string | null;
  },
  tx?: LedgerExecutor,
) {
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);

    const [sale] = await d
      .select()
      .from(salesBills)
      .where(and(eq(salesBills.id, input.salesId), eq(salesBills.ownerId, ownerId)))
      .limit(1);

    if (!sale) {
      throw new Error("Sales bill not found.");
    }

    const total = round2(num(sale.total));
    const currentPaid = round2(Math.min(total, Math.max(0, num(sale.paidAmount))));
    const remainingDue = dueOf(total, currentPaid);
    if (remainingDue <= 0) {
      throw new Error("This sales bill has no remaining due.");
    }
    if (amount > remainingDue + 0.005) {
      throw new Error(`Receipt amount (${amount}) exceeds remaining due (${remainingDue}).`);
    }

    const appliedAmount = round2(Math.min(remainingDue, amount));
    const nextPaid = round2(currentPaid + appliedAmount);
    const nextDue = dueOf(total, nextPaid);

    const [updatedSale] = await d
      .update(salesBills)
      .set({
        paidAmount: str(nextPaid),
      })
      .where(
        and(
          eq(salesBills.id, sale.id),
          eq(salesBills.ownerId, ownerId),
          sql`coalesce(${salesBills.paidAmount}::numeric, 0) + ${appliedAmount} <= coalesce(${salesBills.total}::numeric, 0) + 0.005`,
        ),
      )
      .returning({ id: salesBills.id });

    if (!updatedSale) {
      throw new Error("Concurrent payment modified this sales bill; please retry.");
    }

    const customerLedger = await ensurePartyLedger(ownerId, sale.customerName, d);
    const resolvedMethod =
      input.method?.trim() ||
      (sale.paymentMethod === "credit" ? "cash" : sale.paymentMethod || "cash");
    const methodCode = accountForMethod(resolvedMethod);

    await ensureChart(ownerId, d);

    const ledgerRows = await d
      .select({ id: ledgers.id, code: ledgers.code })
      .from(ledgers)
      .where(
        and(
          eq(ledgers.ownerId, ownerId),
          inArray(ledgers.code, [methodCode, customerLedger.code]),
        ),
      );
    const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
    if (!byCode.has(methodCode)) {
      throw new Error(`Ledger ${methodCode} is missing from the chart of accounts.`);
    }
    if (!byCode.has(customerLedger.code)) {
      throw new Error(`Ledger ${customerLedger.code} is missing from the chart of accounts.`);
    }

    const receiptNo = await allocateNextSalesReceiptNo(ownerId, undefined, d);
    const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
    const paymentEventId = `${sale.id}:${crypto.randomUUID()}`;
    const entryId = crypto.randomUUID();
    const cleanNotes = input.notes?.trim();
    const description = `Receipt ${receiptNo} (${sale.salesNo}) — ${sale.customerName}${cleanNotes ? `: ${cleanNotes}` : ""}`;

    let insertedEntryId: string | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const entryNo = await allocateNextJournalEntryNo(ownerId, d);
      try {
        const [inserted] = await d
          .insert(journalEntries)
          .values({
            id: entryId,
            ownerId,
            entryNo,
            entryDate,
            description,
            sourceType: "sale_receipt",
            sourceId: paymentEventId,
          })
          .returning({ id: journalEntries.id });
        insertedEntryId = inserted?.id ?? entryId;
        break;
      } catch (err) {
        if (isUniqueViolation(err) && attempt < 4) {
          continue;
        }
        throw err;
      }
    }

    await d.insert(journalLines).values([
      {
        ownerId,
        entryId: insertedEntryId!,
        ledgerId: byCode.get(methodCode)!,
        debit: str(appliedAmount),
        credit: str(0),
        memo: `${receiptNo} · ${resolvedMethod}`,
      },
      {
        ownerId,
        entryId: insertedEntryId!,
        ledgerId: byCode.get(customerLedger.code)!,
        debit: str(0),
        credit: str(appliedAmount),
        memo: `${receiptNo} · ${sale.salesNo} — ${sale.customerName}`,
      },
    ]);

    return {
      id: sale.id,
      salesNo: sale.salesNo,
      receiptNo,
      entryId: insertedEntryId,
      total,
      paidAmount: nextPaid,
      dueAmount: nextDue,
    };
  });
}

// ── liability ledgers, payments & cash/bank transfers ────────────────────────

export async function createLiability(
  ownerId: string,
  input: {
    name: string;
    kind: string;
    openingBalance: number;
    openedAt: string;
    account: "cash" | "bank";
    notes?: string | null;
  },
  tx?: LedgerExecutor,
) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    // Check all ledger codes for this owner so 2001+ never collides with other accounts
    const existing = await d
      .select({ code: ledgers.code })
      .from(ledgers)
      .where(eq(ledgers.ownerId, ownerId));
    const used = new Set(existing.map((r) => r.code));
    let n = 2001;
    while (used.has(String(n))) n += 1;
    const code = String(n);

    const [row] = await d
      .insert(ledgers)
      .values({
        ownerId,
        code,
        name: input.name,
        type: "liability",
        group: "payable",
        subgroup: /supplier|vendor/i.test(input.kind) ? "Suppliers" : null,
        isCashBank: false,
        isSystem: false,
        notes: input.notes ?? input.kind,
      })
      .returning();

    const amount = round2(input.openingBalance);
    if (amount > 0) {
      await postEntry(
        ownerId,
        {
          entryDate: toLocalDateISO(input.openedAt) ?? todayISO(),
          description: `Liability opened — ${input.name} (${input.kind})`,
          sourceType: "liability",
          sourceId: row.id,
          lines: [
            { code: accountForPaidFrom(input.account), debit: amount, memo: input.kind },
            { code, credit: amount, memo: input.name },
          ],
        },
        d,
      );
    }

    return {
      id: row.id,
      code: row.code,
      name: row.name,
      type: "liability" as const,
      group: row.group,
      isBlocked: row.isBlocked,
    };
  });
}

export async function settleLiability(
  ownerId: string,
  input: {
    liabilityId: string;
    amount: number;
    account: "cash" | "bank";
    paidAt?: string;
    notes?: string | null;
  },
  tx?: LedgerExecutor,
) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const amount = round2(input.amount);
    if (amount <= 0) {
      throw new Error("Enter a payment amount greater than zero.");
    }

    const [target] = await d
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.id, input.liabilityId), eq(ledgers.ownerId, ownerId)))
      .limit(1);

    if (!target) {
      throw new Error("Liability ledger not found.");
    }
    if (target.type !== "liability") {
      throw new Error("Selected ledger is not a liability account.");
    }
    if (target.isBlocked) {
      throw new Error("This liability ledger is blocked.");
    }

    const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
    const creditCode = accountForPaidFrom(input.account);
    const paymentId = crypto.randomUUID();

    await postEntry(
      ownerId,
      {
        entryDate,
        description: `Liability payment — ${target.name} (${input.account})${input.notes ? `: ${input.notes.trim()}` : ""}`,
        sourceType: "liability",
        sourceId: paymentId,
        lines: [
          { code: target.code, debit: amount, memo: `Paid via ${input.account}` },
          { code: creditCode, credit: amount, memo: `To ${target.name}` },
        ],
      },
      d,
    );

    return {
      ok: true,
      id: paymentId,
      liabilityId: target.id,
      code: target.code,
      name: target.name,
      amount,
      account: input.account,
      paidAt: entryDate,
    };
  });
}

export async function transferCashBank(
  ownerId: string,
  input: {
    from: string;
    to: string;
    amount: number;
    movedAt: string;
    notes?: string | null;
  },
  tx?: LedgerExecutor,
) {
  if (input.from === input.to) throw new Error("Choose two different accounts to transfer between.");
  const amount = round2(input.amount);
  if (amount <= 0) throw new Error("Enter an amount greater than zero.");

  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const resolveAccount = async (value: string) => {
      const normalized = value.trim().toLowerCase();
      if (normalized === "cash" || normalized === "bank") {
        const code = accountForPaidFrom(normalized);
        const [ledger] = await d
          .select({ code: ledgers.code, name: ledgers.name })
          .from(ledgers)
          .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
          .limit(1);
        if (!ledger) throw new Error("The selected cash/bank account was not found.");
        return ledger;
      }

      const [ledger] = await d
        .select({ code: ledgers.code, name: ledgers.name, type: ledgers.type, subgroup: ledgers.subgroup, isCashBank: ledgers.isCashBank })
        .from(ledgers)
        .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.id, value)))
        .limit(1);
      if (!ledger || !isCashBankLedger(ledger)) {
        throw new Error("The selected account is not a cash or bank ledger.");
      }
      return ledger;
    };

    const fromAccount = await resolveAccount(input.from);
    const toAccount = await resolveAccount(input.to);

    const id = crypto.randomUUID();
    await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(input.movedAt) ?? todayISO(),
        description: `Transfer ${fromAccount.name} → ${toAccount.name}${input.notes ? `: ${input.notes}` : ""}`,
        sourceType: "transfer",
        sourceId: id,
        lines: [
          { code: toAccount.code, debit: amount, memo: `from ${fromAccount.name}` },
          { code: fromAccount.code, credit: amount, memo: `to ${toAccount.name}` },
        ],
      },
      d,
    );
    return { ok: true, id };
  });
}

// ── backfill: books for data recorded before double-entry existed ────────────

export async function syncBooks(ownerId: string, tx?: LedgerExecutor) {
  const errors: string[] = [];

  await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const [
      billRows,
      receiptRows,
      expenseRows,
      purchaseRows,
      saleRows,
      allLedgers,
      existingEntries,
      patientRows,
    ] = await Promise.all([
      d.select().from(bills).where(eq(bills.ownerId, ownerId)),
      d.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
      d.select().from(expenses).where(eq(expenses.ownerId, ownerId)),
      d.select().from(purchaseBills).where(eq(purchaseBills.ownerId, ownerId)),
      d.select().from(salesBills).where(eq(salesBills.ownerId, ownerId)),
      d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)),
      d
        .select({
          id: journalEntries.id,
          sourceType: journalEntries.sourceType,
          sourceId: journalEntries.sourceId,
          description: journalEntries.description,
        })
        .from(journalEntries)
        .where(eq(journalEntries.ownerId, ownerId)),
      d
        .select({ id: patients.id, fullName: patients.fullName })
        .from(patients)
        .where(eq(patients.ownerId, ownerId)),
    ]);

    const purchaseLedger = await ensurePurchaseLedger(d, ownerId, allLedgers);

    const entryIds = existingEntries.map((e) => e.id);
    const existingLines =
      entryIds.length > 0
        ? await d
            .select({
              entryId: journalLines.entryId,
              ledgerId: journalLines.ledgerId,
            })
            .from(journalLines)
            .where(
              and(
                eq(journalLines.ownerId, ownerId),
                inArray(journalLines.entryId, entryIds),
              ),
            )
        : [];

    const usedCodes = new Set(allLedgers.map((l) => l.code));
    const ledgersInEntry = new Map<string, Set<string>>();
    for (const line of existingLines) {
      let set = ledgersInEntry.get(line.entryId);
      if (!set) {
        set = new Set<string>();
        ledgersInEntry.set(line.entryId, set);
      }
      set.add(line.ledgerId);
    }

    const entriesBySource = new Map<string, { id: string; description: string }[]>();
    const reservedReceiptNumbers = new Set<number>();
    for (const r of receiptRows) {
      const n = extractRecNumber(r.receiptNo);
      if (n > 0) reservedReceiptNumbers.add(n);
    }
    for (const e of existingEntries) {
      const n = extractRecNumber(e.description);
      if (n > 0) reservedReceiptNumbers.add(n);
      const key = `${e.sourceType}:${e.sourceId}`;
      const list = entriesBySource.get(key) ?? [];
      list.push({ id: e.id, description: e.description });
      entriesBySource.set(key, list);
    }

    const partyCtx: PartyLookupContext = {
      allLedgers,
      usedCodes,
      cache: new Map<string, LedgerRecord>(),
    };
    const supplierCtx: PartyLookupContext = {
      allLedgers,
      usedCodes,
      cache: new Map<string, LedgerRecord>(),
    };

    for (const l of allLedgers) {
      cacheLedgerRecord(partyCtx.cache, l);
      cacheLedgerRecord(supplierCtx.cache, l);
    }

    const getOrCreatePartyLedger = (partyName: string) =>
      resolvePartyLedgerInternal(d, ownerId, partyName, partyCtx);

    const getOrCreateSupplierLedger = (supplierName: string) =>
      resolveSupplierLedgerInternal(d, ownerId, supplierName, supplierCtx);

    const entryTargetsParty = async (
      sourceType: "invoice" | "receipt" | "sale" | "sale_receipt",
      sourceId: string,
      partyLedgerId: string,
    ): Promise<boolean> => {
      const eList = entriesBySource.get(`${sourceType}:${sourceId}`);
      if (!eList || eList.length === 0) return false;
      for (const item of eList) {
        if (ledgersInEntry.get(item.id)?.has(partyLedgerId)) {
          return true;
        }
      }
      await replaceJournalEntryForSource(ownerId, sourceType, sourceId, d);
      entriesBySource.delete(`${sourceType}:${sourceId}`);
      return false;
    };

    const nameOf = new Map(patientRows.map((p) => [p.id, p.fullName]));
    const billById = new Map(billRows.map((b) => [b.id, b]));

    for (const b of billRows) {
      const patientName = normalizePartyName(nameOf.get(b.patientId), "Patient");
      try {
        const partyLedger = await getOrCreatePartyLedger(patientName);
        if (await entryTargetsParty("invoice", b.id, partyLedger.id)) continue;
        await postInvoice(
          ownerId,
          {
            id: b.id,
            total: num(b.total),
            billNo: b.billNo,
            patientName,
            issuedAt: toLocalDateISO(b.issuedAt) ?? todayISO(),
          },
          d,
        );
      } catch (err) {
        const msg = `invoice ${b.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }

    for (const r of receiptRows) {
      const patientName = normalizePartyName(nameOf.get(r.patientId), "Patient");
      const bill = r.billId ? billById.get(r.billId) : undefined;
      try {
        const partyLedger = await getOrCreatePartyLedger(patientName);
        if (await entryTargetsParty("receipt", r.id, partyLedger.id)) continue;
        await postReceipt(
          ownerId,
          {
            id: r.id,
            amount: num(r.amount),
            method: r.method,
            billNo: r.receiptNo || bill?.billNo || "—",
            patientName,
            receivedAt: toLocalDateISO(r.receivedAt) ?? todayISO(),
            isAdvance: r.isAdvance,
          },
          d,
        );
      } catch (err) {
        const msg = `receipt ${r.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }

    for (const e of expenseRows) {
      if (entriesBySource.has(`expense:${e.id}`)) continue;
      const expRec = e as Record<string, unknown>;
      const liabilityLedgerId =
        typeof expRec.liabilityLedgerId === "string"
          ? expRec.liabilityLedgerId
          : typeof expRec.liability_ledger_id === "string"
            ? expRec.liability_ledger_id
            : null;
      if (e.paidFrom === "credit" && !liabilityLedgerId) {
        errors.push(`expense ${e.id}: credit expense missing liability ledger`);
        continue;
      }
      try {
        await postExpense(
          ownerId,
          {
            id: e.id,
            amount: num(e.amount),
            category: e.category,
            description: e.description,
            spentAt: toLocalDateISO(e.spentAt) ?? todayISO(),
            paidFrom: e.paidFrom ?? "cash",
            liabilityLedgerId,
          },
          d,
        );
      } catch (err) {
        const msg = `expense ${e.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }

    for (const p of purchaseRows) {
      try {
        const eList = entriesBySource.get(`purchase:${p.id}`) ?? [];
        const hasPurchaseLedgerLine =
          Boolean(purchaseLedger) &&
          eList.some((item) => ledgersInEntry.get(item.id)?.has(purchaseLedger.id));

        if (p.paymentMethod === "credit") {
          const supplierLedger = await getOrCreateSupplierLedger(p.supplierName);
          const hasSupplierLine =
            Boolean(supplierLedger) &&
            eList.some((item) => ledgersInEntry.get(item.id)?.has(supplierLedger.id));
          if (hasSupplierLine && hasPurchaseLedgerLine) continue;

          if (eList.length > 0) {
            await replaceJournalEntryForSource(ownerId, "purchase", p.id, d);
            entriesBySource.delete(`purchase:${p.id}`);
          }

          await postPurchase(
            ownerId,
            {
              id: p.id,
              purchaseNo: p.purchaseNo,
              supplierName: p.supplierName,
              total: num(p.total),
              purchasedAt: toLocalDateISO(p.purchasedAt) ?? todayISO(),
              paymentMethod: "credit",
              liabilityLedgerId: supplierLedger?.id ?? null,
            },
            d,
          );
          continue;
        }

        if (eList.length > 0 && !hasPurchaseLedgerLine) {
          await replaceJournalEntryForSource(ownerId, "purchase", p.id, d);
          entriesBySource.delete(`purchase:${p.id}`);
        }

        if (entriesBySource.has(`purchase:${p.id}`)) continue;
        await postPurchase(
          ownerId,
          {
            id: p.id,
            purchaseNo: p.purchaseNo,
            supplierName: p.supplierName,
            total: num(p.total),
            purchasedAt: toLocalDateISO(p.purchasedAt) ?? todayISO(),
            paymentMethod: p.paymentMethod ?? "cash",
          },
          d,
        );
      } catch (err) {
        const msg = `purchase ${p.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }

    for (const s of saleRows) {
      try {
        const partyLedger = await getOrCreatePartyLedger(s.customerName);
        const hasSaleEntry = await entryTargetsParty("sale", s.id, partyLedger.id);
        const needsReceiptEntry = round2(num(s.paidAmount)) > 0;
        const existingRecEntry = entriesBySource.get(`sale_receipt:${s.id}`)?.[0];
        const existingRecNo = existingRecEntry
          ? extractRecNumber(existingRecEntry.description)
          : 0;
        const hasReceiptEntry =
          !needsReceiptEntry || (await entryTargetsParty("sale_receipt", s.id, partyLedger.id));

        if (hasSaleEntry && hasReceiptEntry) continue;

        if (hasSaleEntry && !hasReceiptEntry) {
          await replaceJournalEntryForSource(ownerId, "sale", s.id, d);
          entriesBySource.delete(`sale:${s.id}`);
        }

        await postSale(
          ownerId,
          {
            id: s.id,
            salesNo: s.salesNo,
            customerName: s.customerName,
            total: num(s.total),
            paidAmount: num(s.paidAmount),
            soldAt: toLocalDateISO(s.soldAt) ?? todayISO(),
            paymentMethod: s.paymentMethod,
            receiptNo: existingRecNo > 0 ? `REC-${String(existingRecNo).padStart(4, "0")}` : undefined,
            reservedReceiptNumbers,
          },
          d,
        );
      } catch (err) {
        const msg = `sale ${s.id}: ${err instanceof Error ? err.message : String(err)}`;
        errors.push(msg);
        console.error(`[syncBooks] skipped ${msg}`);
      }
    }

    const legacyAr = allLedgers.find(
      (l) => l.code === "1100" && l.name === "Accounts Receivable",
    );
    if (legacyAr) {
      const isReferenced = existingLines.some((l) => l.ledgerId === legacyAr.id);
      if (!isReferenced) {
        await d
          .delete(ledgers)
          .where(and(eq(ledgers.id, legacyAr.id), eq(ledgers.ownerId, ownerId)));
      }
    }
  });

  return { ok: errors.length === 0, errors };
}

// ── balances ─────────────────────────────────────────────────────────────────

export type LedgerBalance = {
  id: string;
  code: string;
  name: string;
  type: LedgerType;
  group: string | null;
  subgroup: string | null;
  isCashBank: boolean;
  isSystem: boolean;
  isBlocked: boolean;
  debit: number;
  credit: number;
  activityCount: number;
  balance: number;
};

export async function ledgerBalances(
  ownerId: string,
  tx?: LedgerExecutor,
  opts?: { skipSync?: boolean },
): Promise<LedgerBalance[]> {
  if (!opts?.skipSync) {
    await syncBooks(ownerId, tx);
    await syncRegisteredPatientLedgers(ownerId, tx);
  }
  const runner = tx ?? db;
  const rows = await runner
    .select({
      id: ledgers.id,
      code: ledgers.code,
      name: ledgers.name,
      type: ledgers.type,
      group: ledgers.group,
      subgroup: ledgers.subgroup,
      isCashBank: ledgers.isCashBank,
      isSystem: ledgers.isSystem,
      isBlocked: ledgers.isBlocked,
      debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
      activityCount: sql<string>`count(${journalLines.id})`,
    })
    .from(ledgers)
    .leftJoin(journalLines, eq(journalLines.ledgerId, ledgers.id))
    .where(eq(ledgers.ownerId, ownerId))
    .groupBy(ledgers.id)
    .orderBy(asc(ledgers.code));

  return rows.map((r) => {
    const type = r.type as LedgerType;
    const debit = round2(num(r.debit));
    const credit = round2(num(r.credit));
    return {
      id: r.id,
      code: r.code,
      name: r.name,
      type,
      group: r.group,
      subgroup: r.subgroup,
      isCashBank: isCashBankLedger(r),
      isSystem: r.isSystem,
      isBlocked: r.isBlocked,
      debit,
      credit,
      activityCount: Number(r.activityCount),
      balance: round2(signedBalance(type, debit, credit)),
    };
  });
}

export async function trialBalance(
  ownerId: string,
  tx?: LedgerExecutor,
  opts?: { skipSync?: boolean },
) {
  const rows = await ledgerBalances(ownerId, tx, opts);
  const trial: TrialRow[] = rows.map((r) => ({
    ledgerId: r.id,
    code: r.code,
    name: r.name,
    type: r.type,
    debit: r.debit,
    credit: r.credit,
    balance: r.balance,
  }));
  return { rows: trial, ...trialTotals(trial) };
}

// ── journal & statements ─────────────────────────────────────────────────────

export async function journal(ownerId: string, limit = 200, tx?: LedgerExecutor) {
  const runner = tx ?? db;
  const entries = await runner
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.ownerId, ownerId))
    .orderBy(
      desc(journalEntries.entryDate),
      desc(journalEntries.entryNo),
      desc(journalEntries.createdAt),
    )
    .limit(limit);
  if (entries.length === 0) return [];

  const lines = await runner
    .select({
      entryId: journalLines.entryId,
      debit: journalLines.debit,
      credit: journalLines.credit,
      memo: journalLines.memo,
      code: ledgers.code,
      name: ledgers.name,
    })
    .from(journalLines)
    .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
    .where(
      and(
        eq(journalLines.ownerId, ownerId),
        inArray(
          journalLines.entryId,
          entries.map((e) => e.id),
        ),
      ),
    )
    .orderBy(asc(ledgers.code));

  const byEntry = new Map<string, typeof lines>();
  for (const l of lines) {
    const list = byEntry.get(l.entryId) ?? [];
    list.push(l);
    byEntry.set(l.entryId, list);
  }

  return entries.map((e) => ({
    id: e.id,
    entryNo: e.entryNo,
    entryDate: e.entryDate,
    description: formatAdvanceLabel(e.description),
    sourceType: e.sourceType,
    sourceId: e.sourceId,
    lines: (byEntry.get(e.id) ?? []).map((l) => ({
      code: l.code,
      name: l.name,
      debit: round2(num(l.debit)),
      credit: round2(num(l.credit)),
      memo: l.memo,
    })),
  }));
}

export async function ledgerStatement(
  ownerId: string,
  ledgerId: string,
  opts?: { dateFrom?: string | null; dateTo?: string | null },
  tx?: LedgerExecutor,
) {
  const runner = tx ?? db;
  const [ledger] = await runner
    .select()
    .from(ledgers)
    .where(and(eq(ledgers.id, ledgerId), eq(ledgers.ownerId, ownerId)))
    .limit(1);
  if (!ledger) return null;

  const rows = await runner
    .select({
      id: journalLines.id,
      entryId: journalLines.entryId,
      debit: journalLines.debit,
      credit: journalLines.credit,
      memo: journalLines.memo,
      entryDate: journalEntries.entryDate,
      entryNo: journalEntries.entryNo,
      description: journalEntries.description,
    })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .where(and(eq(journalLines.ownerId, ownerId), eq(journalLines.ledgerId, ledgerId)))
    .orderBy(
      asc(journalEntries.entryDate),
      asc(journalEntries.entryNo),
      asc(journalEntries.createdAt),
    );

  const type = ledger.type as LedgerType;
  const dateFrom = opts?.dateFrom?.trim() || null;
  const dateTo = opts?.dateTo?.trim() || null;
  const priorRows = dateFrom
    ? rows.filter((row) => String(row.entryDate) < dateFrom)
    : [];
  const filteredRows = rows.filter(
    (row) =>
      (!dateFrom || String(row.entryDate) >= dateFrom) &&
      (!dateTo || String(row.entryDate) <= dateTo),
  );
  let running = priorRows.reduce(
    (sum, row) =>
      round2(sum + signedBalance(type, round2(num(row.debit)), round2(num(row.credit)))),
    0,
  );
  const movements = filteredRows.map((r) => {
    const debit = round2(num(r.debit));
    const credit = round2(num(r.credit));
    running = round2(running + signedBalance(type, debit, credit));
    return {
      id: r.id,
      entryId: r.entryId,
      entryNo: r.entryNo,
      entryDate: r.entryDate,
      description: formatAdvanceLabel(r.description),
      memo: r.memo,
      debit,
      credit,
      balance: running,
    };
  });

  return {
    ledger: {
      id: ledger.id,
      code: ledger.code,
      name: ledger.name,
      type,
      group: ledger.group,
      isCashBank: ledger.isCashBank,
    },
    movements,
    openingBalance: round2(priorRows.reduce(
      (sum, row) =>
        round2(sum + signedBalance(type, round2(num(row.debit)), round2(num(row.credit)))),
      0,
    )),
    debit: round2(movements.reduce((s, m) => s + m.debit, 0)),
    credit: round2(movements.reduce((s, m) => s + m.credit, 0)),
    balance: running,
  };
}

// ── the five dashboard figures, with their detail ────────────────────────────

export async function accountingOverview(
  ownerId: string,
  tx?: LedgerExecutor,
  opts?: { skipSync?: boolean },
) {
  const runner = tx ?? db;
  const [
    balances,
    billRows,
    saleRowsRaw,
    receiptRows,
    expenseRows,
    purchaseRows,
    patientRows,
    actualClosingStock,
  ] = await Promise.all([
    ledgerBalances(ownerId, tx, opts),
    runner
      .select()
      .from(bills)
      .where(eq(bills.ownerId, ownerId))
      .orderBy(desc(bills.issuedAt)),
    runner
      .select()
      .from(salesBills)
      .where(eq(salesBills.ownerId, ownerId))
      .orderBy(desc(salesBills.soldAt)),
    runner.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    runner
      .select()
      .from(expenses)
      .where(eq(expenses.ownerId, ownerId))
      .orderBy(desc(expenses.spentAt), desc(expenses.createdAt)),
    runner
      .select()
      .from(purchaseBills)
      .where(eq(purchaseBills.ownerId, ownerId))
      .orderBy(desc(purchaseBills.purchasedAt), desc(purchaseBills.createdAt)),
    runner
      .select({
        id: patients.id,
        fullName: patients.fullName,
        code: patients.code,
        phone: patients.phone,
      })
      .from(patients)
      .where(eq(patients.ownerId, ownerId)),
    computeActualClosingStock(ownerId, undefined, tx),
  ]);

  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const paidByBill = new Map<string, number>();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, round2((paidByBill.get(r.billId) ?? 0) + num(r.amount)));
    }
  }

  const clinicSalesRows = billRows.map((b) => {
    const p = patientById.get(b.patientId);
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = round2(num(b.total));
    const dateIso = toLocalDateISO(b.issuedAt) ?? todayISO();
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "—",
      phone: p?.phone ?? null,
      issuedAt: dateISOToDisplayTimestamp(dateIso),
      sortTs: toSortTimestamp(b.issuedAt),
      total,
      paid,
      due: dueOf(total, paid),
    };
  });

  const tradeSalesRows = saleRowsRaw.map((s) => {
    const total = round2(num(s.total));
    const paid = round2(Math.min(total, num(s.paidAmount)));
    const dateIso = toLocalDateISO(s.soldAt) ?? todayISO();
    return {
      id: s.id,
      billNo: s.salesNo,
      patientId: `trade:${normalizePartyName(s.customerName, "customer").toLowerCase()}`,
      patientName: normalizePartyName(s.customerName, "Customer"),
      patientCode: "SALE",
      phone: s.customerPhone ?? null,
      issuedAt: dateISOToDisplayTimestamp(dateIso),
      sortTs: toSortTimestamp(s.soldAt),
      total,
      paid,
      due: dueOf(total, paid),
    };
  });

  const salesRows = [...clinicSalesRows, ...tradeSalesRows]
    .sort((a, b) => b.sortTs - a.sortTs)
    .map(({ sortTs: _sortTs, ...rest }) => rest);
  const sales = round2(salesRows.reduce((s, r) => s + r.total, 0));

  const dueByParty = new Map<
    string,
    {
      patientName: string;
      patientCode: string;
      phone: string | null;
      total: number;
      paid: number;
      due: number;
      bills: number;
    }
  >();
  for (const r of salesRows) {
    const cur = dueByParty.get(r.patientId) ?? {
      patientName: r.patientName,
      patientCode: r.patientCode,
      phone: r.phone,
      total: 0,
      paid: 0,
      due: 0,
      bills: 0,
    };
    cur.total = round2(cur.total + r.total);
    cur.paid = round2(cur.paid + r.paid);
    cur.due = round2(cur.due + r.due);
    cur.bills += 1;
    dueByParty.set(r.patientId, cur);
  }
  const receivableRows = [...dueByParty.entries()]
    .map(([patientId, v]) => ({
      patientId,
      ...v,
    }))
    .filter((r) => r.due > 0.005)
    .sort((a, b) => b.due - a.due);
  const receivable = round2(receivableRows.reduce((s, r) => s + r.due, 0));

  const expenseList = expenseRows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: round2(num(e.amount)),
    paidFrom: e.paidFrom ?? "cash",
  }));
  const totalExpenses = round2(expenseList.reduce((s, e) => s + e.amount, 0));

  const supplierLedgersByName = new Map<string, (typeof balances)[number]>();
  for (const b of balances) {
    if (b.type !== "liability") continue;
    const normalized = b.name.trim().replace(/\s+/g, " ").toLowerCase();
    const stripped = normalized.replace(/^supplier\s*-\s*/i, "");
    supplierLedgersByName.set(normalized, b);
    supplierLedgersByName.set(stripped, b);
  }

  const supplierBillsTotal = round2(
    purchaseRows.reduce((s, p) => s + round2(num(p.total)), 0),
  );

  // Track remaining unpaid balance per supplier ledger so partial liability settlements
  // do not inflate suppliersDue by summing full bill totals across multiple bills.
  const remainingBalanceBySupplierLedgerId = new Map<string, number>();
  for (const b of balances) {
    if (b.type === "liability" && b.balance > 0.005) {
      remainingBalanceBySupplierLedgerId.set(b.id, round2(b.balance));
    }
  }

  const creditPurchasesChronological = [...purchaseRows]
    .filter((p) => p.paymentMethod === "credit")
    .sort((a, b) => toSortTimestamp(a.purchasedAt) - toSortTimestamp(b.purchasedAt));

  let suppliersDue = 0;
  let unpaidSupplierBillCount = 0;

  for (const p of creditPurchasesChronological) {
    const billTotal = round2(num(p.total));
    if (billTotal <= 0) continue;

    const cleanName = normalizePartyName(p.supplierName, "Supplier").toLowerCase();
    const matchedLedger =
      supplierLedgersByName.get(`supplier - ${cleanName}`) ??
      supplierLedgersByName.get(cleanName);

    if (!matchedLedger) {
      suppliersDue = round2(suppliersDue + billTotal);
      unpaidSupplierBillCount += 1;
      continue;
    }

    const rem = remainingBalanceBySupplierLedgerId.get(matchedLedger.id) ?? 0;
    if (rem > 0.005) {
      const allocatedDue = round2(Math.min(billTotal, rem));
      suppliersDue = round2(suppliersDue + allocatedDue);
      remainingBalanceBySupplierLedgerId.set(matchedLedger.id, round2(rem - allocatedDue));
      unpaidSupplierBillCount += 1;
    }
  }

  const payableRows = balances
    .filter((b) => b.type === "liability")
    .map((b) => ({
      ledgerId: b.id,
      code: b.code,
      name: b.name,
      group: b.group,
      balance: b.balance,
      isSystem: b.isSystem,
    }))
    .filter((b) => Math.abs(b.balance) > 0.005);

  const liabilitiesBalanceTotal = round2(payableRows.reduce((s, b) => s + b.balance, 0));
  const totalPayable = round2(liabilitiesBalanceTotal);

  const cashBankLedgers = balances.filter((b) => b.isCashBank);
  const cashBankIds = cashBankLedgers.map((b) => b.id);
  const cashBankBalance = round2(cashBankLedgers.reduce((s, b) => s + b.balance, 0));

  let cashBankMovements: {
    id: string;
    entryId: string;
    entryNo: string;
    entryDate: string;
    description: string;
    ledgerName: string;
    debit: number;
    credit: number;
  }[] = [];
  if (cashBankIds.length > 0) {
    const rows = await runner
      .select({
        id: journalLines.id,
        entryId: journalLines.entryId,
        debit: journalLines.debit,
        credit: journalLines.credit,
        ledgerName: ledgers.name,
        entryNo: journalEntries.entryNo,
        entryDate: journalEntries.entryDate,
        description: journalEntries.description,
      })
      .from(journalLines)
      .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
      .innerJoin(ledgers, eq(ledgers.id, journalLines.ledgerId))
      .where(
        and(eq(journalLines.ownerId, ownerId), inArray(journalLines.ledgerId, cashBankIds)),
      )
      .orderBy(
        desc(journalEntries.entryDate),
        desc(journalEntries.entryNo),
        desc(journalEntries.createdAt),
      )
      .limit(300);
    cashBankMovements = rows.map((r) => ({
      id: r.id,
      entryId: r.entryId,
      entryNo: r.entryNo,
      entryDate: r.entryDate,
      description: formatAdvanceLabel(r.description),
      ledgerName: r.ledgerName,
      debit: round2(num(r.debit)),
      credit: round2(num(r.credit)),
    }));
  }

  const trial = trialTotals(
    balances.map((b) => ({
      ledgerId: b.id,
      code: b.code,
      name: b.name,
      type: b.type,
      debit: b.debit,
      credit: b.credit,
      balance: b.balance,
    })),
  );

  const today = todayISO();
  const todayReceiptIncome = round2(
    receiptRows
      .filter((r) => toLocalDateISO(r.receivedAt) === today)
      .reduce((s, r) => s + num(r.amount), 0),
  );
  const todayTradeSaleIncome = round2(
    saleRowsRaw
      .filter((s) => toLocalDateISO(s.soldAt) === today)
      .reduce((s, item) => s + round2(Math.min(num(item.total), num(item.paidAmount))), 0),
  );
  const todayIncome = round2(todayReceiptIncome + todayTradeSaleIncome);

  const todayExpenses = round2(
    expenseList
      .filter((e) => toLocalDateISO(e.spentAt) === today)
      .reduce((s, e) => s + e.amount, 0),
  );

  const customerNames = uniqueCustomerNames([
    ...patientRows.map((patient) => patient.fullName),
    ...balances
      .filter(
        (balance) =>
          balance.group?.trim().toLowerCase() === "customer" ||
          /^customer\s*-/i.test(balance.name),
      )
      .map((balance) => balance.name),
  ]);

  return {
    figures: {
      sales,
      receivable,
      totalExpenses,
      totalPayable,
      suppliersTotal: supplierBillsTotal,
      suppliersDue,
      cashBankBalance,
      closingStockValue: actualClosingStock.totalClosingValue,
      closingStockQty: actualClosingStock.totalClosingQty,
    },
    actualClosingStock,
    salesRows,
    receivableRows,
    expenseList,
    payableRows,
    uniqueCustomerCount: customerNames.length,
    suppliersSummary: {
      totalAmount: supplierBillsTotal,
      dueAmount: suppliersDue,
      unpaidCount: unpaidSupplierBillCount,
      billCount: purchaseRows.length,
    },
    cashBankLedgers: cashBankLedgers.map((b) => ({
      id: b.id,
      code: b.code,
      name: b.name,
      balance: b.balance,
    })),
    cashBankMovements,
    balances,
    trial,
    todayIncome,
    todayExpenses,
    counts: {
      invoices: salesRows.length,
      customersWithDues: receivableRows.length,
      expenses: expenseList.length,
      liabilities: payableRows.length,
      suppliers: purchaseRows.length,
      unpaidSuppliers: unpaidSupplierBillCount,
      movements: cashBankMovements.length,
    },
  };
}