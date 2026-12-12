// File: server/ledger.ts
// ── AGENT-OWNED: double-entry ledger engine ───────────────────────────────────
// Every money event posts ONE journal entry whose debit lines equal its credit
// lines. Balances are always derived from the lines, never stored, so the
// dashboard, the trial balance and a ledger statement cannot disagree.
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "./_core/db";
import {
  bills,
  expenses,
  journalEntries,
  journalLines,
  ledgers,
  patients,
  provisionBills,
  purchaseBills,
  purchaseItems,
  receipts,
  salesBills,
  salesItems,
  tradeItems,
} from "../drizzle/schema";
import {
  DEFAULT_CHART,
  EQUITY_CODE,
  EXPENSE_CODE,
  REVENUE_CODE,
  accountForMethod,
  accountForPaidFrom,
  isDebitNormal,
  signedBalance,
  trialTotals,
  type LedgerType,
  type TrialRow,
} from "../shared/accounting";
import { dueOf, round2, todayISO } from "../shared/clinic";

export type LedgerExecutor = Pick<
  typeof db,
  "select" | "insert" | "update" | "delete" | "execute"
>;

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

    // Clean up linked source records and restore inventory/provision state when
    // deleting source-backed vouchers so syncBooks does not re-post them.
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
      const pLines = await d
        .select({ itemId: purchaseItems.itemId, quantity: purchaseItems.quantity })
        .from(purchaseItems)
        .where(
          and(eq(purchaseItems.purchaseId, entry.sourceId), eq(purchaseItems.ownerId, ownerId)),
        );

      const qtyByItem = new Map<string, number>();
      for (const l of pLines) {
        if (!l.itemId) continue;
        const q = Math.max(0, Math.floor(num(l.quantity)));
        if (q > 0) qtyByItem.set(l.itemId, (qtyByItem.get(l.itemId) ?? 0) + q);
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
            .set({ stockQty: Math.max(0, cur - q), updatedAt: new Date() })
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
        const q = Math.max(0, Math.floor(num(l.quantity)));
        if (q > 0) restoreByItem.set(l.itemId, (restoreByItem.get(l.itemId) ?? 0) + q);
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
              .set({ stockQty: cur + q, updatedAt: new Date() })
              .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)));
          }
        }
      }
    } else if (entry.sourceType === "sale_receipt" && entry.sourceId) {
      const saleId = entry.sourceId.split(":")[0]?.trim();
      if (saleId) {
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
}

export async function listLedgers(ownerId: string, tx?: LedgerExecutor) {
  await ensureChart(ownerId, tx);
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
    isCashBank: l.isCashBank,
    isSystem: l.isSystem,
  }));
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

/**
 * Finds or creates the individual customer/patient ledger (`Customer - <Name>`).
 * All customer sales and patient billing/receipts post directly to this ledger
 * instead of pooling under a generic Accounts Receivable account.
 */
async function ensurePartyLedger(ownerId: string, partyName: string, tx?: LedgerExecutor) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const cleanName = normalizePartyName(partyName, "Customer");
    const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
    const plainTarget = cleanName.toLowerCase();

    const existing = await d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId));

    const matched =
      existing.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ??
      existing.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget);

    if (matched) {
      return matched;
    }

    const used = new Set(existing.map((r) => r.code));
    let n = 1001;
    while (used.has(String(n))) n += 1;
    const code = String(n);

    const [created] = await d
      .insert(ledgers)
      .values({
        ownerId,
        code,
        name: `Customer - ${cleanName}`,
        type: "asset",
        group: "customer",
        isCashBank: false,
        isSystem: false,
        notes: `Customer/patient ledger for ${cleanName}`,
      })
      .onConflictDoNothing()
      .returning();

    if (created) return created;

    const [refetched] = await d
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
      .limit(1);
    return refetched ?? existing[0];
  });
}

/**
 * Finds or creates an individual supplier liability ledger (`Supplier - <Name>`)
 * so unpaid/credit supplier bills map directly to that supplier's ledger.
 */
async function ensureSupplierLedger(ownerId: string, supplierName: string, tx?: LedgerExecutor) {
  return await withLedgerTx(tx, async (d) => {
    await acquireOwnerLock(d, ownerId);
    await ensureChart(ownerId, d);

    const cleanName = normalizePartyName(supplierName, "Supplier");
    const prefixedTarget = `supplier - ${cleanName}`.toLowerCase();
    const plainTarget = cleanName.toLowerCase();

    const existing = await d.select().from(ledgers).where(eq(ledgers.ownerId, ownerId));

    const matched =
      existing.find((l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget) ??
      existing.find(
        (l) =>
          l.type === "liability" &&
          l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget,
      );

    if (matched) {
      return matched;
    }

    const used = new Set(existing.map((r) => r.code));
    let n = 2001;
    while (used.has(String(n))) n += 1;
    const code = String(n);

    const [created] = await d
      .insert(ledgers)
      .values({
        ownerId,
        code,
        name: `Supplier - ${cleanName}`,
        type: "liability",
        group: "supplier",
        isCashBank: false,
        isSystem: false,
        notes: `Supplier payable ledger for ${cleanName}`,
      })
      .onConflictDoNothing()
      .returning();

    if (created) return created;

    const [refetched] = await d
      .select()
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.code, code)))
      .limit(1);
    return refetched ?? existing[0];
  });
}

export async function createLedger(
  ownerId: string,
  input: {
    code?: string;
    name: string;
    type: string;
    group?: string | null;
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

    const isCashBank = Boolean(
      input.isCashBank ?? (normalizedType === "asset" && /cash|bank/i.test(input.name)),
    );
    const resolvedGroup = input.group?.trim() || (isCashBank ? "cash_bank" : defaultGroup);

    const [row] = await d
      .insert(ledgers)
      .values({
        ownerId,
        code,
        name: input.name.trim(),
        type: normalizedType,
        group: resolvedGroup,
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
      isCashBank: row.isCashBank,
      isSystem: row.isSystem,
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
    | "liability"
    | "transfer"
    | "opening"
    | "purchase"
    | "sale"
    | "sale_receipt";
  sourceId: string;
  lines: PostLine[];
};

/**
 * Post one balanced journal entry. Refuses an unbalanced entry outright — a
 * ledger that accepts one is not double-entry. Idempotent per
 * (sourceType, sourceId): re-posting the same bill or receipt is a no-op.
 */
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

    const entryNo = await allocateNextJournalEntryNo(ownerId, d);
    const entryId = crypto.randomUUID();
    const safeDate = toLocalDateISO(input.entryDate) ?? todayISO();

    await d.insert(journalEntries).values({
      id: entryId,
      ownerId,
      entryNo,
      entryDate: safeDate,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    });

    await d.insert(journalLines).values(
      lines.map((l) => ({
        ownerId,
        entryId,
        ledgerId: byCode.get(l.code)!,
        debit: str(l.debit),
        credit: str(l.credit),
        memo: l.memo ?? null,
      })),
    );

    return entryId;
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

/** Invoice issued → Dr Customer/Patient Ledger, Cr Patient Revenue. */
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

/** Receipt → Dr Cash/Bank, Cr Customer/Patient Ledger. */
export async function postReceipt(
  ownerId: string,
  receipt: {
    id: string;
    amount: number;
    method: string;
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
          { code: accountForMethod(receipt.method), debit: amount, memo: receipt.method },
          { code: partyLedger.code, credit: amount, memo: receipt.patientName },
        ],
      },
      d,
    );
  });
}

/** Expense → Dr Clinic Expenses, Cr Cash/Bank OR Cr chosen Liability Ledger (when on credit). */
export async function postExpense(
  ownerId: string,
  expense: {
    id: string;
    amount: number;
    category: string;
    description: string | null;
    spentAt: string;
    paidFrom: string;
    liabilityLedgerId?: string | null;
  },
  tx?: LedgerExecutor,
) {
  const amount = round2(expense.amount);
  if (amount <= 0) return null;
  return await withLedgerTx(tx, async (d) => {
    await ensureChart(ownerId, d);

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
          { code: EXPENSE_CODE, debit: amount, memo: expense.category },
          { code: creditCode, credit: amount, memo: payeeLabel ?? expense.category },
        ],
      },
      d,
    );
  });
}

/** Purchase bill → Dr Purchases/Expenses, Cr Cash/Bank OR Cr Supplier Liability Ledger (when on credit). */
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

    return postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(purchase.purchasedAt) ?? todayISO(),
        description: `Purchase ${purchase.purchaseNo} — ${purchase.supplierName}${payeeLabel ? ` [Payable: ${payeeLabel}]` : ""}`,
        sourceType: "purchase",
        sourceId: purchase.id,
        lines: [
          { code: EXPENSE_CODE, debit: amount, memo: `Purchase ${purchase.purchaseNo}` },
          { code: creditCode, credit: amount, memo: purchase.supplierName },
        ],
      },
      d,
    );
  });
}

/**
 * Customer sales bill →
 * 1) Sales Bill entry: Dr Customer Ledger, Cr Revenue
 * 2) Receipt entry (when paidAmount > 0): Dr Cash/Bank, Cr Customer Ledger with auto REC-xxxx voucher number
 */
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

/**
 * Record a receipt/payment against an existing sales bill:
 * Dr Cash/Bank, Cr Customer Ledger, and atomically updates salesBills.paidAmount.
 */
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

    const entryNo = await allocateNextJournalEntryNo(ownerId, d);
    const receiptNo = await allocateNextSalesReceiptNo(ownerId, undefined, d);
    const entryDate = toLocalDateISO(input.paidAt) ?? todayISO();
    const paymentEventId = `${sale.id}:${crypto.randomUUID()}`;
    const entryId = crypto.randomUUID();
    const cleanNotes = input.notes?.trim();
    const description = `Receipt ${receiptNo} (${sale.salesNo}) — ${sale.customerName}${cleanNotes ? `: ${cleanNotes}` : ""}`;

    await d.insert(journalEntries).values({
      id: entryId,
      ownerId,
      entryNo,
      entryDate,
      description,
      sourceType: "sale_receipt",
      sourceId: paymentEventId,
    });

    await d.insert(journalLines).values([
      {
        ownerId,
        entryId,
        ledgerId: byCode.get(methodCode)!,
        debit: str(appliedAmount),
        credit: str(0),
        memo: `${receiptNo} · ${resolvedMethod}`,
      },
      {
        ownerId,
        entryId,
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
      entryId,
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

    const existing = await d
      .select({ code: ledgers.code })
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.type, "liability")));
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

    return { id: row.id, code: row.code, name: row.name };
  });
}

/** Pay down an existing liability ledger: Dr Liability Ledger, Cr Cash/Bank. */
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

/** Move money between Cash in Hand and Bank. Dr destination, Cr source. */
export async function transferCashBank(
  ownerId: string,
  input: {
    from: "cash" | "bank";
    to: "cash" | "bank";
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
    const fromCode = accountForPaidFrom(input.from);
    const toCode = accountForPaidFrom(input.to);

    const id = crypto.randomUUID();
    await postEntry(
      ownerId,
      {
        entryDate: toLocalDateISO(input.movedAt) ?? todayISO(),
        description: `Transfer ${input.from} → ${input.to}${input.notes ? `: ${input.notes}` : ""}`,
        sourceType: "transfer",
        sourceId: id,
        lines: [
          { code: toCode, debit: amount, memo: `from ${input.from}` },
          { code: fromCode, credit: amount, memo: `to ${input.to}` },
        ],
      },
      d,
    );
    return { ok: true, id };
  });
}

// ── backfill: books for data recorded before double-entry existed ────────────

export async function syncBooks(ownerId: string, tx?: LedgerExecutor) {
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

    const partyLedgerCache = new Map<string, (typeof allLedgers)[number]>();
    const getOrCreatePartyLedger = async (partyName: string) => {
      const cleanName = normalizePartyName(partyName, "Customer");
      const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
      const plainTarget = cleanName.toLowerCase();

      const cached = partyLedgerCache.get(prefixedTarget);
      if (cached) return cached;

      const matched =
        allLedgers.find(
          (l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget,
        ) ??
        allLedgers.find(
          (l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget,
        );

      if (matched) {
        partyLedgerCache.set(prefixedTarget, matched);
        return matched;
      }

      let n = 1001;
      while (usedCodes.has(String(n))) n += 1;
      const code = String(n);
      usedCodes.add(code);

      const [created] = await d
        .insert(ledgers)
        .values({
          ownerId,
          code,
          name: `Customer - ${cleanName}`,
          type: "asset",
          group: "customer",
          isCashBank: false,
          isSystem: false,
          notes: `Customer/patient ledger for ${cleanName}`,
        })
        .onConflictDoNothing()
        .returning();

      const resolved =
        created ??
        allLedgers.find((l) => l.code === code) ??
        allLedgers[0];

      if (resolved) {
        allLedgers.push(resolved);
        partyLedgerCache.set(prefixedTarget, resolved);
      }
      return resolved;
    };

    const supplierLedgerCache = new Map<string, (typeof allLedgers)[number]>();
    const getOrCreateSupplierLedger = async (supplierName: string) => {
      const cleanName = normalizePartyName(supplierName, "Supplier");
      const prefixedTarget = `supplier - ${cleanName}`.toLowerCase();
      const plainTarget = cleanName.toLowerCase();

      const cached = supplierLedgerCache.get(prefixedTarget);
      if (cached) return cached;

      const matched =
        allLedgers.find(
          (l) => l.name.trim().replace(/\s+/g, " ").toLowerCase() === prefixedTarget,
        ) ??
        allLedgers.find(
          (l) =>
            l.type === "liability" &&
            l.name.trim().replace(/\s+/g, " ").toLowerCase() === plainTarget,
        );

      if (matched) {
        supplierLedgerCache.set(prefixedTarget, matched);
        return matched;
      }

      let n = 2001;
      while (usedCodes.has(String(n))) n += 1;
      const code = String(n);
      usedCodes.add(code);

      const [created] = await d
        .insert(ledgers)
        .values({
          ownerId,
          code,
          name: `Supplier - ${cleanName}`,
          type: "liability",
          group: "supplier",
          isCashBank: false,
          isSystem: false,
          notes: `Supplier payable ledger for ${cleanName}`,
        })
        .onConflictDoNothing()
        .returning();

      const resolved =
        created ??
        allLedgers.find((l) => l.code === code) ??
        allLedgers[0];

      if (resolved) {
        allLedgers.push(resolved);
        supplierLedgerCache.set(prefixedTarget, resolved);
      }
      return resolved;
    };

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
        console.error(`[syncBooks] skipped invoice ${b.id}:`, err);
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
        console.error(`[syncBooks] skipped receipt ${r.id}:`, err);
      }
    }

    for (const e of expenseRows) {
      if (entriesBySource.has(`expense:${e.id}`)) continue;
      if (e.paidFrom === "credit") continue;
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
          },
          d,
        );
      } catch (err) {
        console.error(`[syncBooks] skipped expense ${e.id}:`, err);
      }
    }

    for (const p of purchaseRows) {
      try {
        if (p.paymentMethod === "credit") {
          const supplierLedger = await getOrCreateSupplierLedger(p.supplierName);
          const eList = entriesBySource.get(`purchase:${p.id}`) ?? [];
          const hasSupplierLine =
            Boolean(supplierLedger) &&
            eList.some((item) => ledgersInEntry.get(item.id)?.has(supplierLedger.id));
          if (hasSupplierLine) continue;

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
        console.error(`[syncBooks] skipped purchase ${p.id}:`, err);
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
        console.error(`[syncBooks] skipped sale ${s.id}:`, err);
      }
    }

    // Safely remove legacy 1100 Accounts Receivable ledger only if zero journalLines reference it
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
}

// ── balances ─────────────────────────────────────────────────────────────────

export type LedgerBalance = {
  id: string;
  code: string;
  name: string;
  type: LedgerType;
  group: string | null;
  isCashBank: boolean;
  isSystem: boolean;
  debit: number;
  credit: number;
  balance: number;
};

export async function ledgerBalances(ownerId: string, tx?: LedgerExecutor): Promise<LedgerBalance[]> {
  await syncBooks(ownerId, tx);
  const runner = tx ?? db;
  const rows = await runner
    .select({
      id: ledgers.id,
      code: ledgers.code,
      name: ledgers.name,
      type: ledgers.type,
      group: ledgers.group,
      isCashBank: ledgers.isCashBank,
      isSystem: ledgers.isSystem,
      debit: sql<string>`coalesce(sum(${journalLines.debit}), 0)`,
      credit: sql<string>`coalesce(sum(${journalLines.credit}), 0)`,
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
      isCashBank: r.isCashBank,
      isSystem: r.isSystem,
      debit,
      credit,
      balance: round2(signedBalance(type, debit, credit)),
    };
  });
}

export async function trialBalance(ownerId: string, tx?: LedgerExecutor) {
  const rows = await ledgerBalances(ownerId, tx);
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
    lines: (byEntry.get(e.id) ?? []).map((l) => ({
      code: l.code,
      name: l.name,
      debit: round2(num(l.debit)),
      credit: round2(num(l.credit)),
      memo: l.memo,
    })),
  }));
}

export async function ledgerStatement(ownerId: string, ledgerId: string, tx?: LedgerExecutor) {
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
  let running = 0;
  const movements = rows.map((r) => {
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
    debit: round2(movements.reduce((s, m) => s + m.debit, 0)),
    credit: round2(movements.reduce((s, m) => s + m.credit, 0)),
    balance: running,
  };
}

// ── the five dashboard figures, with their detail ────────────────────────────

export async function accountingOverview(ownerId: string, tx?: LedgerExecutor) {
  const runner = tx ?? db;
  const [balances, billRows, saleRowsRaw, receiptRows, expenseRows, purchaseRows, patientRows] =
    await Promise.all([
      ledgerBalances(ownerId, tx),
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
    const issuedIso = b.issuedAt ? new Date(b.issuedAt).toISOString() : new Date().toISOString();
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "—",
      phone: p?.phone ?? null,
      issuedAt: Number.isNaN(new Date(issuedIso).getTime()) ? new Date().toISOString() : issuedIso,
      total,
      paid,
      due: dueOf(total, paid),
    };
  });

  const tradeSalesRows = saleRowsRaw.map((s) => {
    const total = round2(num(s.total));
    const paid = round2(Math.min(total, num(s.paidAmount)));
    const dateIso = toLocalDateISO(s.soldAt) ?? todayISO();
    const parsedSoldAt = new Date(`${dateIso}T00:00:00`);
    const issuedAt = Number.isNaN(parsedSoldAt.getTime())
      ? new Date().toISOString()
      : parsedSoldAt.toISOString();
    return {
      id: s.id,
      billNo: s.salesNo,
      patientId: `trade:${normalizePartyName(s.customerName, "customer").toLowerCase()}`,
      patientName: normalizePartyName(s.customerName, "Customer"),
      patientCode: "SALE",
      phone: s.customerPhone ?? null,
      issuedAt,
      total,
      paid,
      due: dueOf(total, paid),
    };
  });

  const salesRows = [...clinicSalesRows, ...tradeSalesRows].sort(
    (a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime(),
  );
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

  const unpaidSupplierBills = purchaseRows.filter((p) => {
    if (p.paymentMethod !== "credit") return false;
    const cleanName = normalizePartyName(p.supplierName, "Supplier").toLowerCase();
    const matchedLedger =
      supplierLedgersByName.get(`supplier - ${cleanName}`) ??
      supplierLedgersByName.get(cleanName);
    if (!matchedLedger) return true;
    return matchedLedger.balance > 0.005;
  });

  const suppliersDue = round2(
    unpaidSupplierBills.reduce((s, p) => s + round2(num(p.total)), 0),
  );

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

  return {
    figures: {
      sales,
      receivable,
      totalExpenses,
      totalPayable,
      suppliersTotal: supplierBillsTotal,
      suppliersDue,
      cashBankBalance,
    },
    salesRows,
    receivableRows,
    expenseList,
    payableRows,
    suppliersSummary: {
      totalAmount: supplierBillsTotal,
      dueAmount: suppliersDue,
      unpaidCount: unpaidSupplierBills.length,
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
      unpaidSuppliers: unpaidSupplierBills.length,
      movements: cashBankMovements.length,
    },
  };
}