// File: server/db.ts
import crypto from "node:crypto";
import { and, asc, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { db } from "./_core/db";
import { invalidateReadCache, readCached } from "./read-cache";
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
  purchaseReturnItems,
  purchaseReturns,
  provisionBillItems,
  provisionBills,
  purchaseBills,
  purchaseItems,
  receipts,
  salesBills,
  salesItems,
  salesReturnItems,
  salesReturns,
  settings,
  tradeItems,
} from "../drizzle/schema";
import {
  billingDays,
  calcBill,
  computePackageSessions,
  dueOf,
  parsePackageSessionsFromName,
  round2,
  todayISO,
  type Stage,
} from "../shared/clinic";
import {
  allocateOldestReceivables,
  EXPENSE_CODE,
  isCashBankLedger,
  normalizeCustomerIdentity,
  PURCHASE_CODE,
  REVENUE_CODE,
} from "../shared/accounting";
import { customerHasHistory, findPatientsByCustomerName } from "./customer-records";
import {
  accountingOverview,
  createLedger,
  createLiability,
  deleteCustomerLedger,
  deleteNilBalanceLedger,
  deleteAllVouchersInBooks as deleteAllVouchersInBooksRaw,
  deleteVoucherById as deleteVoucherByIdRaw,
  ledgerBalances,
  ledgerStatement,
  listLedgers,
  journal as journalQuery,
  postEntry,
  postExpense,
  postInvoice,
  postPurchase,
  postPurchaseReturn,
  postReceipt,
  postSale,
  postSalesReturn,
  recordSalePayment,
  settleLiability,
  setLedgerBlocked,
  syncRegisteredPatientLedgers,
  transferCashBank,
  trialBalance,
  updateLedger,
  type LedgerExecutor,
} from "./ledger";

export {
  accountingOverview,
  createLedger,
  createLiability,
  deleteCustomerLedger,
  deleteNilBalanceLedger,
  ledgerBalances,
  ledgerStatement,
  listLedgers,
  journalQuery,
  journalQuery as journal,
  settleLiability,
  setLedgerBlocked,
  transferCashBank,
  trialBalance,
  updateLedger,
};

type DbExecutor = LedgerExecutor;

const VALID_STAGES: readonly Stage[] = ["registered", "opd", "ipd", "discharged"];

function normalizeStage(
  rawStage: unknown,
  hasActiveAdmission: boolean,
  opts?: { hasUnbilledOpd?: boolean; hasOpdBill?: boolean; hasAnyBill?: boolean },
): Stage {
  if (hasActiveAdmission) return "ipd";
  const candidate = String(rawStage ?? "").trim().toLowerCase() as Stage;
  if (
    candidate === "opd" &&
    (opts?.hasOpdBill || opts?.hasAnyBill) &&
    opts?.hasUnbilledOpd === false
  ) {
    return "discharged";
  }
  if (VALID_STAGES.includes(candidate)) {
    return candidate;
  }
  return "registered";
}

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown; cause?: { code?: unknown; message?: unknown } };
  const code = String(e.code ?? e.cause?.code ?? "");
  if (code === "42703") return true;
  const msg = String(e.message ?? e.cause?.message ?? "").toLowerCase();
  return msg.includes("column") && msg.includes("does not exist");
}

/**
 * Blocks registering/assigning an OPD package while the patient is admitted in IPD
 * or has an active IPD admission.
 */
async function assertNotAdmittedForOpdPackage(
  ownerId: string,
  patientId: string,
  currentStage: unknown,
  runner: DbExecutor = db as unknown as DbExecutor,
) {
  const [activeAdm] = await runner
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

  if (activeAdm || String(currentStage ?? "").trim().toLowerCase() === "ipd") {
    throw new Error(
      "Cannot register an OPD package while the patient is admitted in IPD. Discharge the patient first or add individual services instead.",
    );
  }
}

/**
 * Blocks admitting a patient to IPD while they have an active/incomplete OPD package.
 */
async function assertNoActiveOpdPackageForAdmission(
  ownerId: string,
  patientId: string,
  fallbackStartDate?: unknown,
  runner: DbExecutor = db as unknown as DbExecutor,
) {
  const pkgList = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner,
  );
  const activeIncomplete = pkgList.find((p) => !p.isCompleted);
  if (activeIncomplete) {
    throw new Error(
      `Cannot admit patient to IPD while OPD package "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current OPD package first.`,
    );
  }
}

/**
 * Acquires a transaction-scoped advisory lock per owner so concurrent sequence
 * number allocations and financial mutations for the same owner do not race.
 */
async function acquireOwnerLock(runner: DbExecutor, ownerId: string): Promise<void> {
  if (typeof runner.execute !== "function") return;
  const digest = crypto.createHash("sha256").update(`db:${ownerId}`).digest();
  if (!Buffer.isBuffer(digest) || digest.length < 8) return;
  const keyA = digest.readInt32BE(0);
  const keyB = digest.readInt32BE(4);
  await runner.execute(sql`SELECT pg_advisory_xact_lock(${keyA}, ${keyB})`);
}

async function runTx<T>(fn: (tx: DbExecutor) => Promise<T>, ownerId?: string): Promise<T> {
  const dbWithTx = db as unknown as {
    transaction?: <R>(cb: (tx: DbExecutor) => Promise<R>) => Promise<R>;
  };

  if (typeof dbWithTx.transaction === "function") {
    const result = await dbWithTx.transaction(async (tx) => {
      if (ownerId) {
        await acquireOwnerLock(tx, ownerId);
      }
      return await fn(tx);
    });
    if (ownerId) invalidateReadCache(ownerId);
    return result;
  }

  const result = await fn(db as unknown as DbExecutor);
  if (ownerId) invalidateReadCache(ownerId);
  return result;
}

/**
 * Locks target active `tradeItems` rows with `FOR UPDATE` and applies atomic
 * stock deltas with an explicit non-negative guard on deductions.
 */
async function lockCatalogAndAdjustStockWith(
  tx: DbExecutor,
  ownerId: string,
  deltasByItemId: Map<string, number>,
  opts?: { enforceNonNegativeOnDeduct?: boolean; allowInactive?: boolean },
) {
  const targetIds = [...deltasByItemId.keys()];
  const catalog =
    targetIds.length > 0
      ? await tx
          .select({
            id: tradeItems.id,
            ownerId: tradeItems.ownerId,
            sku: tradeItems.sku,
            name: tradeItems.name,
            unit: tradeItems.unit,
            purchasePrice: tradeItems.purchasePrice,
            salePrice: tradeItems.salePrice,
            stockQty: tradeItems.stockQty,
            isActive: tradeItems.isActive,
          })
          .from(tradeItems)
          .where(
            and(
              eq(tradeItems.ownerId, ownerId),
              ...(opts?.allowInactive ? [] : [eq(tradeItems.isActive, true)]),
              inArray(tradeItems.id, targetIds),
            ),
          )
          .for("update")
      : [];

  const itemById = new Map(catalog.map((c) => [c.id, c]));

  for (const [itemId, delta] of deltasByItemId.entries()) {
    const current = itemById.get(itemId);
    if (!current) {
      throw new Error("One of the selected items was not found.");
    }
    if (delta < 0) {
      const deductQty = Math.abs(delta);
      if (opts?.enforceNonNegativeOnDeduct !== false && current.stockQty < deductQty) {
        throw new Error(
          `Insufficient stock for "${current.name}" (available: ${current.stockQty} ${current.unit}, requested: ${deductQty}).`,
        );
      }
      const [updated] = await tx
        .update(tradeItems)
        .set({
          stockQty: sql`GREATEST(0, ${tradeItems.stockQty} - ${deductQty})`,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tradeItems.id, itemId),
            eq(tradeItems.ownerId, ownerId),
            ...(opts?.enforceNonNegativeOnDeduct !== false
              ? [sql`${tradeItems.stockQty} >= ${deductQty}`]
              : []),
          ),
        )
        .returning({ stockQty: tradeItems.stockQty });

      if (!updated) {
        throw new Error(
          `Insufficient stock for "${current.name}" (available: ${current.stockQty} ${current.unit}, requested: ${deductQty}).`,
        );
      }
      itemById.set(itemId, { ...current, stockQty: updated.stockQty });
    } else if (delta > 0) {
      const [updated] = await tx
        .update(tradeItems)
        .set({
          stockQty: sql`${tradeItems.stockQty} + ${delta}`,
          updatedAt: new Date(),
        })
        .where(and(eq(tradeItems.id, itemId), eq(tradeItems.ownerId, ownerId)))
        .returning({ stockQty: tradeItems.stockQty });

      if (!updated) {
        throw new Error(`Failed to update stock for "${current.name}".`);
      }
      itemById.set(itemId, { ...current, stockQty: updated.stockQty });
    }
  }

  return itemById;
}

function extractPrefixedSeqNumber(raw: string | null | undefined, prefix: string): number {
  if (!raw) return 0;
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = raw.match(new RegExp(`\\b${escaped}[-_]?0*(\\d+)\\b`, "i"));
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

function allocateNextFormattedCode(
  values: readonly (string | null | undefined)[],
  prefix: string,
  padWidth: number,
  extraReserved?: Set<number>,
): string {
  let maxNum = 0;
  for (const raw of values) {
    const n = extractPrefixedSeqNumber(raw, prefix);
    if (n > maxNum) maxNum = n;
  }
  if (extraReserved) {
    for (const n of extraReserved) {
      if (n > maxNum) maxNum = n;
    }
  }
  const nextNum = maxNum + 1;
  extraReserved?.add(nextNum);
  return `${prefix}-${String(nextNum).padStart(padWidth, "0")}`;
}

function isCreditNormalLedgerType(typeRaw: unknown): boolean {
  const t = String(typeRaw ?? "").trim().toLowerCase();
  return (
    t.includes("liab") ||
    t.includes("payable") ||
    t.includes("loan") ||
    t.includes("creditor") ||
    t.includes("equity") ||
    t.includes("capital") ||
    t.includes("reserve") ||
    t.includes("retained") ||
    t.includes("income") ||
    t.includes("revenue") ||
    t.includes("sales")
  );
}

async function recalculateLedgerBalancesWith(
  exec: DbExecutor,
  ownerId?: string,
  ledgerIds?: string[],
) {
  const ledgerRows = await exec
    .select()
    .from(ledgers)
    .where(
      and(
        ...(ownerId ? [eq(ledgers.ownerId, ownerId)] : []),
        ...(ledgerIds && ledgerIds.length > 0 ? [inArray(ledgers.id, ledgerIds)] : []),
      ),
    );

  if (ledgerRows.length === 0) return;

  const targetIds = ledgerRows.map((l) => l.id);
  const lineRows = await exec
    .select()
    .from(journalLines)
    .where(
      and(
        ...(ownerId ? [eq(journalLines.ownerId, ownerId)] : []),
        inArray(journalLines.ledgerId, targetIds),
      ),
    );

  const totalsByLedger = new Map<string, { debit: number; credit: number }>();
  for (const line of lineRows) {
    const prev = totalsByLedger.get(line.ledgerId) ?? { debit: 0, credit: 0 };
    prev.debit = round2(prev.debit + num(line.debit));
    prev.credit = round2(prev.credit + num(line.credit));
    totalsByLedger.set(line.ledgerId, prev);
  }

  for (const ledger of ledgerRows) {
    const totals = totalsByLedger.get(ledger.id) ?? { debit: 0, credit: 0 };
    const creditNormal = isCreditNormalLedgerType(ledger.type);
    const nextBalance = creditNormal
      ? round2(totals.credit - totals.debit)
      : round2(totals.debit - totals.credit);

    const ledgerRecord = ledger as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if ("balance" in ledgerRecord) patch.balance = str(nextBalance);
    if ("debitTotal" in ledgerRecord) patch.debitTotal = str(totals.debit);
    if ("creditTotal" in ledgerRecord) patch.creditTotal = str(totals.credit);

    if (Object.keys(patch).length > 0) {
      await exec
        .update(ledgers)
        .set(patch as Partial<typeof ledgers.$inferInsert>)
        .where(eq(ledgers.id, ledger.id));
    }
  }
}

function validateManualVoucherLedgers(
  kind: "payment" | "receipt" | "contra" | "journal",
  lines: Array<{ ledgerId: string; debit: number; credit: number }>,
  ledgerRows: Array<{ id: string; code: string; type: string; group: string | null; subgroup: string | null; name: string; isCashBank: boolean; isBlocked: boolean }>,
) {
  const byId = new Map(ledgerRows.map((ledger) => [ledger.id, ledger]));
  const isSystemManaged = (ledger: (typeof ledgerRows)[number]) => {
    const code = ledger.code.trim().toUpperCase();
    const name = ledger.name.trim().toLowerCase();
    const group = String(ledger.group ?? "").trim().toLowerCase();
    return (
      code === REVENUE_CODE ||
      code === EXPENSE_CODE ||
      code === PURCHASE_CODE ||
      name === "patient revenue" ||
      name === "clinic expenses" ||
      name === "purchases" ||
      group === "purchase"
    );
  };

  for (const line of lines) {
    const ledger = byId.get(line.ledgerId);
    if (!ledger) throw new Error("Selected ledger was not found.");
    const ledgerIsCashBank = isCashBankLedger(ledger);
    if (ledger.isBlocked) throw new Error(`Ledger "${ledger.name}" is blocked.`);
    if (kind !== "payment" && isSystemManaged(ledger)) {
      throw new Error(
        `Ledger "${ledger.name}" is system-managed and cannot be used in a manual voucher.`,
      );
    }

    const debit = Math.max(0, line.debit);
    const credit = Math.max(0, line.credit);
    if (debit > 0 && credit > 0) throw new Error("A voucher line cannot have both debit and credit.");

    if (kind === "payment") {
      if (debit > 0 && ledgerIsCashBank) {
        throw new Error("Payment: Cash and Bank ledgers cannot be debited.");
      }
      if (credit > 0 && !ledgerIsCashBank) {
        throw new Error("Payment: credit only Cash or Bank.");
      }
    } else if (kind === "receipt") {
      if (debit > 0 && !ledgerIsCashBank) {
        throw new Error("Receipt: debit only Cash or Bank.");
      }
      if (credit > 0 && ledgerIsCashBank) {
        throw new Error("Receipt: credit customer, supplier, income, or other ledger; not Cash or Bank.");
      }
    } else if (kind === "contra") {
      if (!ledgerIsCashBank) {
        throw new Error("Contra: only Cash or Bank ledgers are allowed.");
      }
    } else if (kind === "journal") {
      if (ledgerIsCashBank) {
        throw new Error("Journal: Cash and Bank ledgers are not allowed.");
      }
    }
  }

  if (kind === "contra") {
    const cashBankIds = lines
      .filter((line) => line.debit > 0)
      .map((line) => line.ledgerId);
    const creditIds = lines
      .filter((line) => line.credit > 0)
      .map((line) => line.ledgerId);
    if (cashBankIds.some((id) => creditIds.includes(id))) {
      throw new Error("Contra: select different source and destination Cash/Bank ledgers.");
    }
  }

  return byId;
}

export async function createManualVoucher(
  ownerId: string,
  input: {
    kind: "payment" | "receipt" | "contra" | "journal";
    entryDate: string;
    description: string;
    lines: Array<{ ledgerId: string; debit: number; credit: number; memo?: string | null }>;
  },
) {
  const ledgerIds = input.lines.map((line) => line.ledgerId);
  if (ledgerIds.length < 2) throw new Error("Add at least two ledger lines.");
  if (new Set(ledgerIds).size !== ledgerIds.length) {
    throw new Error("Use a different ledger for each debit and credit line.");
  }

  const totalDebit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.debit), 0));
  const totalCredit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.credit), 0));
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`);
  }

  return await runTx(async (tx) => {
    const ledgerRows = await tx
      .select({
        id: ledgers.id,
        code: ledgers.code,
        type: ledgers.type,
        group: ledgers.group,
        subgroup: ledgers.subgroup,
        name: ledgers.name,
        isCashBank: ledgers.isCashBank,
        isBlocked: ledgers.isBlocked,
      })
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.id, ledgerIds)));
    const byId = validateManualVoucherLedgers(input.kind, input.lines, ledgerRows);

    const entryId = crypto.randomUUID();
    const postedId = await postEntry(
      ownerId,
      {
        entryDate: input.entryDate,
        description: input.description,
        sourceType: "manual",
        sourceId: `manual:${input.kind}:${entryId}`,
        lines: input.lines.map((line) => ({
          code: byId.get(line.ledgerId)!.code,
          debit: round2(line.debit),
          credit: round2(line.credit),
          memo: line.memo ?? null,
        })),
      },
      tx as unknown as LedgerExecutor,
    );
    await recalculateLedgerBalancesWith(tx, ownerId);
    return { id: postedId, ok: true };
  }, ownerId);
}

export async function updateManualVoucher(
  ownerId: string,
  input: {
    id: string;
    kind: "payment" | "receipt" | "contra" | "journal";
    entryDate: string;
    description: string;
    lines: Array<{ ledgerId: string; debit: number; credit: number; memo?: string | null }>;
  },
) {
  if (input.lines.length < 2) throw new Error("Add at least two ledger lines.");
  const ledgerIds = input.lines.map((line) => line.ledgerId);
  if (new Set(ledgerIds).size !== ledgerIds.length) {
    throw new Error("Use a different ledger for each debit and credit line.");
  }
  const totalDebit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.debit), 0));
  const totalCredit = round2(input.lines.reduce((sum, line) => sum + Math.max(0, line.credit), 0));
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Unbalanced journal entry: debits ${totalDebit} vs credits ${totalCredit}.`);
  }

  return await runTx(async (tx) => {
    const [entry] = await tx
      .select({ id: journalEntries.id, sourceType: journalEntries.sourceType, sourceId: journalEntries.sourceId })
      .from(journalEntries)
      .where(and(eq(journalEntries.ownerId, ownerId), eq(journalEntries.id, input.id)))
      .limit(1);
    if (!entry) throw new Error("Voucher not found.");
    if (entry.sourceType !== "manual") {
      throw new Error("Only manually created vouchers can be edited.");
    }
    const existingKind = String(entry.sourceId ?? "").match(
      /^manual:(payment|receipt|contra|journal):/,
    )?.[1];
    if (existingKind && existingKind !== input.kind) {
      throw new Error("Voucher type cannot be changed during edit.");
    }

    const ledgerRows = await tx
      .select({
        id: ledgers.id,
        code: ledgers.code,
        type: ledgers.type,
        group: ledgers.group,
        subgroup: ledgers.subgroup,
        name: ledgers.name,
        isCashBank: ledgers.isCashBank,
        isBlocked: ledgers.isBlocked,
      })
      .from(ledgers)
      .where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.id, ledgerIds)));
    validateManualVoucherLedgers(input.kind, input.lines, ledgerRows);

    await tx
      .update(journalEntries)
      .set({
        entryDate: input.entryDate,
        description: input.description,
        sourceId: String(entry.sourceId ?? "").startsWith("manual:")
          ? String(entry.sourceId).replace(
              /^manual:(payment|receipt|contra|journal):/,
              `manual:${input.kind}:`,
            )
          : `manual:${input.kind}:${entry.id}`,
      })
      .where(and(eq(journalEntries.ownerId, ownerId), eq(journalEntries.id, input.id)));
    await tx
      .delete(journalLines)
      .where(and(eq(journalLines.ownerId, ownerId), eq(journalLines.entryId, input.id)));
    await tx.insert(journalLines).values(
      input.lines.map((line) => ({
        ownerId,
        entryId: input.id,
        ledgerId: line.ledgerId,
        debit: str(round2(line.debit)),
        credit: str(round2(line.credit)),
        memo: line.memo?.trim() || null,
      })),
    );
    await recalculateLedgerBalancesWith(tx, ownerId);
    return { id: input.id, ok: true };
  }, ownerId);
}

export async function deleteVoucherById(
  ownerIdOrVoucherId: string,
  maybeVoucherId?: string,
) {
  const ownerId = maybeVoucherId ? ownerIdOrVoucherId : undefined;
  const voucherId = String(maybeVoucherId ?? ownerIdOrVoucherId ?? "").trim();
  if (!voucherId) {
    throw new Error("Voucher ID is required.");
  }

  return await runTx(async (tx) => {
    const affectedLines = await tx
      .select({ ledgerId: journalLines.ledgerId })
      .from(journalLines)
      .where(
        and(
          ...(ownerId ? [eq(journalLines.ownerId, ownerId)] : []),
          eq(journalLines.entryId, voucherId),
        ),
      );

    const affectedLedgerIds = Array.from(
      new Set(affectedLines.map((l) => l.ledgerId).filter((id): id is string => Boolean(id))),
    );

    const result = await deleteVoucherByIdRaw(ownerId ?? "", voucherId, tx);

    await recalculateLedgerBalancesWith(tx, ownerId, affectedLedgerIds);
    return result;
  }, ownerId);
}

export async function deleteAllVouchersInBooks(ownerId?: string) {
  return await runTx(async (tx) => {
    const result = await deleteAllVouchersInBooksRaw(ownerId ?? "", tx);

    await recalculateLedgerBalancesWith(tx, ownerId);
    return result;
  }, ownerId);
}

const VISITOR_FOOD_TAG = "[VISITOR_FOOD]";
const FY_STORE_MARKER_PREFIX = "<!--FY_STORE:";
const FY_STORE_MARKER_SUFFIX = ":FY_STORE-->";

const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const str = (n: number): string => (round2(n) || 0).toFixed(2);

const toDateInput = (value: unknown): Date | null => {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
};

const toIsoOrNow = (value: unknown): string => {
  const parsed = toDateInput(value);
  return parsed ? parsed.toISOString() : new Date().toISOString();
};

const toLocalDateISO = (value: unknown): string | null => {
  if (!value) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    const dateOnlyMatch = trimmed.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (dateOnlyMatch) return dateOnlyMatch[1];
  }
  const parsed = toDateInput(value);
  if (!parsed) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

async function deleteEntryForWith(
  exec: DbExecutor,
  ownerId: string,
  sourceType:
    | "invoice"
    | "receipt"
    | "expense"
    | "liability"
    | "transfer"
    | "opening"
    | "purchase"
    | "sale"
    | "sale_receipt"
    | "sales_return"
    | "purchase_return",
  sourceId: string,
) {
  const rows = await exec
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

  const affectedLines = await exec
    .select({ ledgerId: journalLines.ledgerId })
    .from(journalLines)
    .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids)));

  const affectedLedgerIds = Array.from(
    new Set(affectedLines.map((l) => l.ledgerId).filter((id): id is string => Boolean(id))),
  );

  await exec
    .delete(journalLines)
    .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids)));
  await exec
    .delete(journalEntries)
    .where(and(eq(journalEntries.ownerId, ownerId), inArray(journalEntries.id, ids)));

  await recalculateLedgerBalancesWith(exec, ownerId, affectedLedgerIds);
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

async function readFiscalYearStoreWith(
  exec: DbExecutor,
  ownerId: string,
): Promise<FiscalYearStore> {
  await exec.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await exec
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

  await writeFiscalYearStoreWith(exec, ownerId, initialStore);
  return initialStore;
}

async function readFiscalYearStore(ownerId: string): Promise<FiscalYearStore> {
  return readFiscalYearStoreWith(db as unknown as DbExecutor, ownerId);
}

async function writeFiscalYearStoreWith(
  exec: DbExecutor,
  ownerId: string,
  store: FiscalYearStore,
) {
  await exec.insert(settings).values({ ownerId }).onConflictDoNothing();
  const [row] = await exec
    .select()
    .from(settings)
    .where(eq(settings.ownerId, ownerId))
    .limit(1);

  const existingNotes = (row as { notes?: string | null } | undefined)?.notes;
  const nextNotes = embedFyStoreInText(existingNotes, store);

  await exec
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
  return await runTx(async (tx) => {
    const store = await readFiscalYearStoreWith(tx, ownerId);
    const exists = store.years.some((y) => y.code === fiscalYear);
    if (!exists) {
      throw new Error(`Financial year ${fiscalYear} has not been created yet.`);
    }
    store.activeFiscalYear = fiscalYear;
    await writeFiscalYearStoreWith(tx, ownerId, store);
    return {
      activeFiscalYear: store.activeFiscalYear,
      activeRecord: getActiveFyRecord(store) ?? null,
      years: store.years.map((y) => ({
        ...y,
        isActive: y.code === store.activeFiscalYear,
      })),
    };
  }, ownerId);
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
  const preview = await previewFiscalYearRollover(ownerId, {
    sourceFiscalYear: input.sourceFiscalYear,
    targetFiscalYear: input.targetFiscalYear,
    startDateAd: input.startDateAd,
    carryStock: input.carryStock,
    carryReceivables: input.carryReceivables,
    closeNetProfitToEquity: input.closeNetProfitToEquity,
  });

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

  const startDateAd = preview.startDateAd;
  const equityLedgerId = String((equityLedger as { id: string }).id);
  const rolloverVoucherId = crypto.randomUUID();
  const entryId = crypto.randomUUID();
  const entryNo = `JV-FY${input.targetFiscalYear.replace(/[^0-9]/g, "").slice(0, 6)}`;

  return await runTx(async (tx) => {
    const store = await readFiscalYearStoreWith(tx, ownerId);
    if (store.years.some((y) => y.code === input.targetFiscalYear)) {
      throw new Error(
        `Financial year ${input.targetFiscalYear} already exists. Switch to it instead of rolling over twice.`,
      );
    }

    const nextStore: FiscalYearStore = {
      activeFiscalYear: store.activeFiscalYear,
      years: store.years.map((y) => ({ ...y })),
    };
    const sourceIdx = nextStore.years.findIndex((y) => y.code === input.sourceFiscalYear);
    if (sourceIdx >= 0) {
      nextStore.years[sourceIdx] = {
        ...nextStore.years[sourceIdx],
        status: "closed",
        endDateAd: startDateAd,
      };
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
    nextStore.years.push(newRecord);
    if (input.switchActive ?? true) {
      nextStore.activeFiscalYear = input.targetFiscalYear;
    }

    const allLedgerRows = await tx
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

    if (openingLines.length > 0) {
      await tx.insert(journalEntries).values({
        id: entryId,
        ownerId,
        entryNo,
        entryDate: startDateAd,
        sourceType: "opening",
        sourceId: rolloverVoucherId,
        description: `Opening balances carried forward from FY ${input.sourceFiscalYear} (1 Shrawan)`,
      });
      await tx.insert(journalLines).values(
        openingLines.map((line) => ({
          ownerId,
          entryId,
          ledgerId: line.ledgerId,
          debit: line.debit,
          credit: line.credit,
          memo: line.memo,
        })),
      );
      await recalculateLedgerBalancesWith(
        tx,
        ownerId,
        openingLines.map((l) => l.ledgerId),
      );
    }

    await writeFiscalYearStoreWith(tx, ownerId, nextStore);
    const postedEntryNo = openingLines.length > 0 ? entryNo : null;

    return {
      ok: true,
      created: newRecord,
      activeFiscalYear: nextStore.activeFiscalYear,
      postedEntryNo,
      summary: {
        assetsCarriedCount: preview.carriedAssets.length,
        liabilitiesAndEquityCarriedCount: preview.carriedLiabilitiesAndEquity.length,
        netProfitOrLossTransferred: preview.netProfitOrLoss,
        incomeAndExpensesResetCount: preview.resetToNilAccounts.length,
        openPatientDuesCarried: preview.operationalCarryover.openPatientDuesTotal,
        stockValueCarried: preview.operationalCarryover.stockValueTotal,
      },
    };
  }, ownerId);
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
  runner: DbExecutor = db as unknown as DbExecutor,
) {
  const [pkgItemRows, pkgRows, visitRows, serviceItemRows] = await Promise.all([
    runner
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
    runner.select().from(opdPackages).where(eq(opdPackages.ownerId, ownerId)),
    runner
      .select()
      .from(opdVisits)
      .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, patientId)))
      .orderBy(asc(opdVisits.visitAt)),
    runner
      .select()
      .from(opdPatientItems)
      .where(
        and(
          eq(opdPatientItems.ownerId, ownerId),
          eq(opdPatientItems.patientId, patientId),
          eq(opdPatientItems.itemType, "service"),
        ),
      ),
  ]);

  const pkgById = new Map(pkgRows.map((p) => [p.id, p]));
  const visitById = new Map(visitRows.map((v) => [v.id, v]));
  const serviceVisitIds = new Set(
    serviceItemRows.map((item) => item.opdVisitId).filter((id): id is string => Boolean(id)),
  );

  const grouped = new Map<
    string,
    {
      itemIds: string[];
      unbilledItemIds: string[];
      unbilledAmount: number;
      packageId: string | null;
      packageName: string;
      totalSessions: number;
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
      pkg?.sessionsIncluded ?? parsePackageSessionsFromName(item.itemName) ?? 1;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        itemIds: [item.id],
        unbilledItemIds: item.billId ? [] : [item.id],
        unbilledAmount: item.billId ? 0 : num(item.lineTotal),
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt,
      };
      grouped.set(key, entry);
    } else {
      entry.itemIds.push(item.id);
      if (num(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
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
      firstVisit?.visitAt ?? entry.createdAt ?? fallbackStartDate ?? todayISO();
    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const completedSessionCount = new Set(
      visitRows
        .filter((visit) => {
          if (visit.sessionNumber != null) {
            return entry.packageId != null && visit.packageId === entry.packageId;
          }
          if (visit.packageId != null || !serviceVisitIds.has(visit.id)) return false;
          const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
          return visitMs !== null && (startMs === null || visitMs >= startMs);
        })
        .map((visit) => visit.id),
    ).size;
    const progress = computePackageSessions({
      totalSessions: entry.totalSessions,
      completedSessionCount,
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
  runner: DbExecutor = db as unknown as DbExecutor,
) {
  const list = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner,
  );
  const activeIncomplete = list.find((p) => !p.isCompleted);
  if (!activeIncomplete) return;

  const isSamePackage =
    Boolean(activeIncomplete.packageId) && activeIncomplete.packageId === targetPackageId;
  if (isSamePackage) {
    throw new Error(
      `Package "${activeIncomplete.packageName}" is already assigned and in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current session instead of assigning the package again.`,
    );
  }

  throw new Error(
    `Cannot assign another package while "${activeIncomplete.packageName}" is still in progress (${activeIncomplete.sessionsCompleted}/${activeIncomplete.totalSessions} sessions completed, ${activeIncomplete.sessionsRemaining} sessions remaining). Complete the current package first; you can still add other OPD services.`,
  );
}

async function assertPackageBillingAllowed(
  ownerId: string,
  patientId: string,
  fallbackStartDate?: unknown,
  runner: DbExecutor = db as unknown as DbExecutor,
) {
  const list = await getPatientPackageProgressList(
    ownerId,
    patientId,
    fallbackStartDate,
    runner,
  );
  const incompleteWithUnbilled = list.find(
    (p) => !p.isCompleted && p.unbilledItemIds.length > 0,
  );
  if (incompleteWithUnbilled) {
    throw new Error(
      `Cannot issue bill for package "${incompleteWithUnbilled.packageName}" until all ${incompleteWithUnbilled.totalSessions} sessions are completed (${incompleteWithUnbilled.sessionsRemaining} sessions remaining). You can still issue a bill for other OPD services.`,
    );
  }
}

export async function getSettings(ownerId: string) {
  return readCached(`${ownerId}:settings`, 60_000, async () => {
    await db.insert(settings).values({ ownerId }).onConflictDoNothing();
    const [row] = await db.select().from(settings).where(eq(settings.ownerId, ownerId)).limit(1);
    return row;
  });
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
  const updated = await runTx(async (tx) => {
    await tx.insert(settings).values({ ownerId }).onConflictDoNothing();
    const [current] = await tx
      .select()
      .from(settings)
      .where(eq(settings.ownerId, ownerId))
      .limit(1);

    const existingNotes = (current as { notes?: string | null } | undefined)?.notes;
    const fyStore = extractFyStoreFromText(existingNotes);
    const nextNotes = fyStore
      ? embedFyStoreInText(existingNotes, fyStore)
      : (existingNotes ?? null);

    const rateWithFood =
      input.defaultRateWithFood !== undefined
        ? Math.max(0, round2(input.defaultRateWithFood))
        : num(current?.defaultRateWithFood);
    const rateWithoutFood =
      input.defaultRateWithoutFood !== undefined
        ? Math.max(0, round2(input.defaultRateWithoutFood))
        : num(current?.defaultRateWithoutFood);

    await tx
      .insert(settings)
      .values({
        ownerId,
        clinicName: input.clinicName.trim() || "Clinic",
        currency: input.currency.trim() || "NPR",
        defaultRateWithFood: str(rateWithFood),
        defaultRateWithoutFood: str(rateWithoutFood),
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: settings.ownerId,
        set: {
          clinicName: input.clinicName.trim() || "Clinic",
          currency: input.currency.trim() || "NPR",
          defaultRateWithFood: str(rateWithFood),
          defaultRateWithoutFood: str(rateWithoutFood),
          ...(nextNotes !== null ? ({ notes: nextNotes } as Record<string, unknown>) : {}),
          updatedAt: new Date(),
        },
      });

    const [updated] = await tx
      .select()
      .from(settings)
      .where(eq(settings.ownerId, ownerId))
      .limit(1);
    return updated;
  }, ownerId);
  invalidateReadCache(ownerId);
  return updated;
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

async function allocateNextPatientCode(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({ code: patients.code })
    .from(patients)
    .where(eq(patients.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.code),
    "PT",
    4,
  );
}

async function allocateNextBillNo(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({ billNo: bills.billNo })
    .from(bills)
    .where(eq(bills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.billNo),
    "INV",
    4,
  );
}

async function allocateNextAdvanceReceiptNo(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({
      receiptNo: receipts.receiptNo,
      isAdvance: receipts.isAdvance,
      billId: receipts.billId,
    })
    .from(receipts)
    .where(eq(receipts.ownerId, ownerId));

  const advanceReceiptNos = rows
    .filter((r) => Boolean(r.isAdvance) || !r.billId)
    .map((r) => r.receiptNo);

  return allocateNextFormattedCode(advanceReceiptNos, "REC", 3);
}

async function listUnbilledOpdItemsWith(exec: DbExecutor, ownerId: string, patientId: string) {
  const rows = await exec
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

export async function listPatients(
  ownerId: string,
  opts: { stage?: Stage; search?: string } = {},
): Promise<PatientRow[]> {
  const cacheKey = `${ownerId}:patients:${opts.stage ?? "all"}:${opts.search?.trim() ?? ""}`;
  return readCached(cacheKey, 15_000, () => listPatientsUncached(ownerId, opts));
}

async function listPatientsUncached(
  ownerId: string,
  opts: { stage?: Stage; search?: string } = {},
): Promise<PatientRow[]> {
  const clauses = [eq(patients.ownerId, ownerId)];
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

  const [admRows, billRows, receiptRows, opdRows, opdItemRows] = await Promise.all([
    db
      .select()
      .from(admissions)
      .where(and(eq(admissions.ownerId, ownerId), eq(admissions.status, "active"))),
    db.select().from(bills).where(eq(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    db.select().from(opdVisits).where(eq(opdVisits.ownerId, ownerId)),
    db
      .select({
        patientId: opdPatientItems.patientId,
        billId: opdPatientItems.billId,
      })
      .from(opdPatientItems)
      .where(eq(opdPatientItems.ownerId, ownerId)),
  ]);

  const admByPatient = new Map(admRows.map((a) => [a.patientId, a]));
  const unbilledOpdPatients = new Set(
    opdItemRows.filter((i) => !i.billId).map((i) => i.patientId),
  );
  const opdBilledPatients = new Set(
    billRows.filter((b) => b.billType === "opd").map((b) => b.patientId),
  );

  const billed = new Map<string, number>();
  const paid = new Map<string, number>();
  const lastBill = new Map<string, { id: string; at: number }>();
  for (const b of billRows) {
    billed.set(b.patientId, round2((billed.get(b.patientId) ?? 0) + num(b.total)));
    const at = toDateInput(b.issuedAt)?.getTime() ?? 0;
    const prev = lastBill.get(b.patientId);
    if (!prev || at > prev.at) lastBill.set(b.patientId, { id: b.id, at });
  }
  for (const r of receiptRows) {
    paid.set(r.patientId, round2((paid.get(r.patientId) ?? 0) + num(r.amount)));
  }
  const opd = new Map<string, number>();
  for (const v of opdRows) {
    opd.set(v.patientId, round2((opd.get(v.patientId) ?? 0) + num(v.fee)));
  }

  const today = todayISO();
  const mapped: PatientRow[] = rows.map((p) => {
    const adm = admByPatient.get(p.id);
    const billedTotal = round2(billed.get(p.id) ?? 0);
    const paidTotal = round2(paid.get(p.id) ?? 0);
    const effectiveStage = normalizeStage(p.stage, Boolean(adm), {
      hasUnbilledOpd: unbilledOpdPatients.has(p.id),
      hasOpdBill: opdBilledPatients.has(p.id),
      hasAnyBill: billedTotal > 0,
    });
    return {
      id: p.id,
      code: p.code,
      fullName: p.fullName,
      age: p.age,
      sex: p.sex,
      phone: p.phone,
      complaint: p.complaint,
      stage: effectiveStage,
      registeredAt: toIsoOrNow(p.registeredAt),
      updatedAt: toIsoOrNow(p.updatedAt),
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

  if (opts.stage) {
    return mapped.filter((p) => p.stage === opts.stage);
  }
  return mapped;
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

  const hasActiveAdmission = admRows.some((a) => a.status === "active");
  const hasUnbilledOpd = opdItemRows.some((item) => !item.billId);
  const hasOpdBill = billRows.some((b) => b.billType === "opd");
  const hasAnyBill = billRows.some((b) => num(b.total) > 0);
  const hasAnyOpdOrPackageBill = billRows.some(
    (b) => b.billType === "opd" || num(b.packageTotal) > 0 || num(b.total) > 0,
  );
  const effectiveStage = normalizeStage(patient.stage, hasActiveAdmission, {
    hasUnbilledOpd,
    hasOpdBill,
    hasAnyBill,
  });

  if (patient.stage !== effectiveStage) {
    await db
      .update(patients)
      .set({ stage: effectiveStage, updatedAt: new Date() })
      .where(and(eq(patients.id, patient.id), eq(patients.ownerId, ownerId)));
  }

  const paidByBill = new Map<string, number>();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, round2((paidByBill.get(r.billId) ?? 0) + num(r.amount)));
    }
  }

  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));

  const packageByVisitId = new Map<string, { packageId: string | null; packageName: string }>();
  const itemsByVisitId = new Map<string, string[]>();
  const visitsWithServices = new Set<string>();

  const groupedPackages = new Map<
    string,
    {
      id: string;
      packageId: string | null;
      packageName: string;
      totalSessions: number;
      visitIds: string[];
      createdAt: Date | string;
      billedItemIds: string[];
      hasBilledItem: boolean;
    }
  >();

  for (const item of opdItemRows) {
    const pkg = item.packageId ? pkgById.get(item.packageId) : undefined;
    const fallbackSessions = parsePackageSessionsFromName(item.itemName) || 1;
    const baseName =
      (pkg?.name ?? item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "")).trim() ||
      "OPD Package";

    if (item.opdVisitId) {
      if (item.itemType === "service") {
        visitsWithServices.add(item.opdVisitId);
      }
      const rawLabel =
        item.itemType === "package"
          ? baseName
          : item.itemName.trim().toLowerCase() === "opd session fee"
            ? "OPD Consultation"
            : item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "").trim();
      if (rawLabel) {
        const list = itemsByVisitId.get(item.opdVisitId) ?? [];
        if (!list.includes(rawLabel)) list.push(rawLabel);
        itemsByVisitId.set(item.opdVisitId, list);
      }
    }

    if (item.itemType !== "package") continue;

    const key = item.packageId ?? `name:${baseName.toLowerCase()}`;
    const rawSessions = pkg?.sessionsIncluded ?? fallbackSessions;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);

    let entry = groupedPackages.get(key);
    if (!entry) {
      entry = {
        id: item.id,
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt,
        billedItemIds: item.billId ? [item.billId] : [],
        hasBilledItem: Boolean(item.billId),
      };
      groupedPackages.set(key, entry);
    } else {
      if (num(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
      }
      if (item.billId) {
        entry.hasBilledItem = true;
        if (!entry.billedItemIds.includes(item.billId)) {
          entry.billedItemIds.push(item.billId);
        }
      }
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
    const firstVisit = entry.visitIds.length > 0 ? visitById.get(entry.visitIds[0]) : opdRows[0];
    const startDate =
      firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayISO();
    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const sessionVisits = opdRows
      .filter((visit) => {
        if (visit.sessionNumber != null) {
          return entry.packageId != null && visit.packageId === entry.packageId;
        }
        if (visit.packageId != null || !visitsWithServices.has(visit.id)) return false;
        const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
        return visitMs !== null && (startMs === null || visitMs >= startMs);
      })
      .sort((a, b) => a.visitAt.getTime() - b.visitAt.getTime());
    const completedSessions = Math.min(entry.totalSessions, sessionVisits.length);
    const sessionsRemaining = Math.max(0, entry.totalSessions - completedSessions);
    const allSessionsCompleted = sessionsRemaining === 0;

    const hasBillIssued = entry.hasBilledItem || hasAnyOpdOrPackageBill;
    const isFullyCompleted = allSessionsCompleted && hasBillIssued;

    const visits = sessionVisits.map((visit, idx) => {
      const completed = Math.min(entry.totalSessions, Math.max(1, visit.sessionNumber ?? idx + 1));
      const remaining = Math.max(0, entry.totalSessions - completed);
      return {
        visitId: visit.id,
        visitAt: toIsoOrNow(visit.visitAt),
        sessionNumber: completed,
        sessionsCompleted: completed,
        sessionsRemaining: remaining,
      };
    });

    return {
      id: entry.id,
      packageId: entry.packageId,
      packageName: entry.packageName,
      totalSessions: entry.totalSessions,
      sessionsCompleted: completedSessions,
      sessionsRemaining,
      allSessionsCompleted,
      isCompleted: isFullyCompleted,
      hasBillIssued,
      billId: entry.billedItemIds[0] ?? null,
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
      issuedAt: toIsoOrNow(b.issuedAt),
      paid,
      due: dueOf(total, paid),
    };
  });

  const advanceReceipts = receiptRows
    .filter((r) => Boolean(r.isAdvance) || !r.billId)
    .sort((a, b) => (toDateInput(a.receivedAt)?.getTime() ?? 0) - (toDateInput(b.receivedAt)?.getTime() ?? 0));
  const recNoById = new Map<string, string>();
  advanceReceipts.forEach((r, idx) => {
    recNoById.set(r.id, r.receiptNo || `REC-${String(idx + 1).padStart(3, "0")}`);
  });

  return {
    patient: {
      ...patient,
      stage: effectiveStage,
      registeredAt: toIsoOrNow(patient.registeredAt),
      updatedAt: toIsoOrNow(patient.updatedAt),
      createdAt: toIsoOrNow(patient.createdAt),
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
        visitAt: toIsoOrNow(v.visitAt),
        fee: num(v.fee),
        treatmentNotes: v.treatmentNotes,
        sessionsPlanned: v.sessionsPlanned,
        packageId: v.packageId ?? linkedPkg?.packageId ?? null,
        sessionNumber: v.sessionNumber,
        packageName: linkedPkg?.packageName ?? null,
        serviceNames: itemsByVisitId.get(v.id) ?? [],
        hasServices: visitsWithServices.has(v.id),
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
      receivedAt: toIsoOrNow(r.receivedAt),
    })),
    settings: s,
  };
}

export async function getPackageReport(ownerId: string) {
  const [patientRows, pkgItemRows, pkgRows, opdRows, billRows, serviceItemRows] =
    await Promise.all([
      db.select().from(patients).where(eq(patients.ownerId, ownerId)),
      db
        .select()
        .from(opdPatientItems)
        .where(
          and(eq(opdPatientItems.ownerId, ownerId), eq(opdPatientItems.itemType, "package")),
        )
        .orderBy(asc(opdPatientItems.createdAt)),
      db.select().from(opdPackages).where(eq(opdPackages.ownerId, ownerId)),
      db
        .select()
        .from(opdVisits)
        .where(and(eq(opdVisits.ownerId, ownerId)))
        .orderBy(asc(opdVisits.visitAt)),
      db.select().from(bills).where(eq(bills.ownerId, ownerId)),
      db
        .select()
        .from(opdPatientItems)
        .where(
          and(eq(opdPatientItems.ownerId, ownerId), eq(opdPatientItems.itemType, "service")),
        ),
    ]);

  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const pkgById = new Map(pkgRows.map((pkg) => [pkg.id, pkg]));
  const visitById = new Map(opdRows.map((v) => [v.id, v]));
  const visitsByPatient = new Map<string, typeof opdRows>();
  const todayStr = todayISO();

  const patientsWithOpdOrPackageBill = new Set(
    billRows
      .filter((b) => b.billType === "opd" || num(b.packageTotal) > 0 || num(b.total) > 0)
      .map((b) => b.patientId),
  );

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
      totalSessions: number;
      visitIds: string[];
      createdAt: Date | string;
      billedItemIds: string[];
      hasBilledItem: boolean;
    }
  >();

  for (const item of pkgItemRows) {
    const patient = patientById.get(item.patientId);
    if (!patient) continue;

    const pkg = item.packageId ? pkgById.get(item.packageId) : undefined;
    const fallbackSessions = parsePackageSessionsFromName(item.itemName) || 1;
    const baseName =
      (pkg?.name ?? item.itemName.replace(/\s*\(\s*\d+\s*(?:d|sessions?)\s*\)\s*$/i, "")).trim() ||
      "OPD Package";
    const key = `${item.patientId}::${item.packageId ?? `name:${baseName.toLowerCase()}`}`;

    const rawSessions = pkg?.sessionsIncluded ?? fallbackSessions;
    const sessionsPerUnit = Math.max(1, Number(rawSessions) || 1);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const itemSessions = Math.max(1, sessionsPerUnit * qty);

    let entry = grouped.get(key);
    if (!entry) {
      entry = {
        patientId: item.patientId,
        packageId: item.packageId,
        packageName: baseName,
        totalSessions: itemSessions,
        visitIds: [],
        createdAt: item.createdAt,
        billedItemIds: item.billId ? [item.billId] : [],
        hasBilledItem: Boolean(item.billId),
      };
      grouped.set(key, entry);
    } else {
      if (num(item.unitPrice) > 0) {
        entry.totalSessions += itemSessions;
      }
      if (item.billId) {
        entry.hasBilledItem = true;
        if (!entry.billedItemIds.includes(item.billId)) {
          entry.billedItemIds.push(item.billId);
        }
      }
    }

    if (item.opdVisitId && !entry.visitIds.includes(item.opdVisitId)) {
      entry.visitIds.push(item.opdVisitId);
    }
  }

  const rows = [...grouped.values()].map((entry) => {
    const patient = patientById.get(entry.patientId)!;
    const patientVisits = visitsByPatient.get(entry.patientId) ?? [];

    const sortedVisitIds = [...entry.visitIds].sort((a, b) => {
      const timeA = toDateInput(visitById.get(a)?.visitAt)?.getTime() ?? 0;
      const timeB = toDateInput(visitById.get(b)?.visitAt)?.getTime() ?? 0;
      return timeA - timeB;
    });

    const firstVisit =
      sortedVisitIds.length > 0 ? visitById.get(sortedVisitIds[0]) : patientVisits[0];
    const startDate =
      firstVisit?.visitAt ?? entry.createdAt ?? patient.registeredAt ?? todayStr;

    const startMs = toDateInput(startDate)?.getTime() ?? null;
    const serviceVisitIds = new Set(
      serviceItemRows
        .filter((item) => item.patientId === entry.patientId && item.opdVisitId)
        .map((item) => item.opdVisitId!),
    );
    const completedSessionVisits = patientVisits.filter((visit) => {
      if (visit.sessionNumber != null) {
        return entry.packageId != null && visit.packageId === entry.packageId;
      }
      if (visit.packageId != null || !serviceVisitIds.has(visit.id)) return false;
      const visitMs = toDateInput(visit.visitAt)?.getTime() ?? null;
      return visitMs !== null && (startMs === null || visitMs >= startMs);
    });
    const progress = computePackageSessions({
      totalSessions: entry.totalSessions,
      completedSessionCount: completedSessionVisits.length,
    });
    const sessionsCompleted = progress.sessionsCompleted;
    const sessionsRemaining = progress.sessionsRemaining;
    const computedStatus = progress.status;

    const hasBillIssued =
      entry.hasBilledItem || patientsWithOpdOrPackageBill.has(entry.patientId);

    const status =
      computedStatus === "completed" && hasBillIssued
        ? "completed"
        : computedStatus === "completed" && !hasBillIssued
          ? "expiring"
          : computedStatus;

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
      totalSessions: entry.totalSessions,
      sessionsCompleted,
      sessionsRemaining,
      status,
      hasBillIssued,
      billId: entry.billedItemIds[0] ?? null,
      lastVisitAt,
    };
  });

  rows.sort((a, b) => {
    const order = { expiring: 0, active: 1, completed: 2 };
    if (order[a.status] !== order[b.status]) return order[a.status] - order[b.status];
    return a.sessionsRemaining - b.sessionsRemaining;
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
  const cleanName = input.fullName.trim();
  if (!cleanName) throw new Error("Patient full name is required.");

  return await runTx(async (tx) => {
    const code = await allocateNextPatientCode(ownerId, tx);
    const [row] = await tx
      .insert(patients)
      .values({
        ownerId,
        code,
        fullName: cleanName,
        age: input.age ?? null,
        sex: input.sex ?? null,
        phone: input.phone ?? null,
        address: input.address ?? null,
        complaint: input.complaint ?? null,
        notes: input.notes ?? null,
        stage: "registered",
      })
      .returning();
    await syncRegisteredPatientLedgers(ownerId, tx);
    return { ...row, registeredAt: toIsoOrNow(row.registeredAt) };
  }, ownerId);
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
  const patch: Partial<typeof patients.$inferInsert> = { updatedAt: new Date() };
  if (input.fullName !== undefined) {
    const trimmed = input.fullName.trim();
    if (!trimmed) throw new Error("Patient full name cannot be empty.");
    patch.fullName = trimmed;
  }
  if (input.age !== undefined) patch.age = input.age;
  if (input.sex !== undefined) patch.sex = input.sex;
  if (input.phone !== undefined) patch.phone = input.phone;
  if (input.address !== undefined) patch.address = input.address;
  if (input.complaint !== undefined) patch.complaint = input.complaint;
  if (input.notes !== undefined) patch.notes = input.notes;

  const [row] = await db
    .update(patients)
    .set(patch)
    .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
    .returning();
  return row ?? null;
}

export async function deletePatient(ownerId: string, patientId: string) {
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select({ id: patients.id, fullName: patients.fullName })
      .from(patients)
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
      .limit(1);
    if (!patient) return null;

    const matchingPatients = await findPatientsByCustomerName(tx, ownerId, patient.fullName);
    const customerLedgers = await tx
      .select({
        id: ledgers.id,
        name: ledgers.name,
        group: ledgers.group,
        isSystem: ledgers.isSystem,
      })
      .from(ledgers)
      .where(eq(ledgers.ownerId, ownerId));
    const matchingLedgers = customerLedgers.filter(
      (ledger) =>
        !ledger.isSystem &&
        (ledger.group?.trim().toLowerCase() === "customer" ||
          /^customer\s*-/i.test(ledger.name)) &&
        normalizeCustomerIdentity(ledger.name) ===
          normalizeCustomerIdentity(patient.fullName),
    );
    const ledgerIds = matchingLedgers.map((ledger) => ledger.id);

    if (await customerHasHistory(tx, ownerId, patient.fullName, matchingPatients, ledgerIds)) {
      throw new Error(
        `Cannot delete "${patient.fullName}" because linked clinical or financial history exists. The customer and ledger were kept to preserve those records.`,
      );
    }

    if (ledgerIds.length > 0) {
      await tx.delete(ledgers).where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.id, ledgerIds)));
    }
    if (matchingPatients.length > 0) {
      await tx
        .delete(patients)
        .where(and(eq(patients.ownerId, ownerId), inArray(patients.id, matchingPatients.map((p) => p.id))));
    }

    return patient;
  }, ownerId);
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
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Service name is required.");

  const [row] = await db
    .insert(opdServices)
    .values({
      ownerId,
      name: cleanName,
      description: input.description ?? null,
      rate: str(Math.max(0, round2(input.rate))),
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
  if (input.name !== undefined) {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error("Service name cannot be empty.");
    patch.name = cleanName;
  }
  if (input.description !== undefined) patch.description = input.description;
  if (input.rate !== undefined) patch.rate = str(Math.max(0, round2(input.rate)));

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
  const cleanName = input.name.trim();
  if (!cleanName) throw new Error("Package name is required.");

  const [row] = await db
    .insert(opdPackages)
    .values({
      ownerId,
      name: cleanName,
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
  if (input.name !== undefined) {
    const cleanName = input.name.trim();
    if (!cleanName) throw new Error("Package name cannot be empty.");
    patch.name = cleanName;
  }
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
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, input.patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return null;

    const qty = Math.max(1, Math.min(200, Math.floor(Number(input.quantity) || 1)));
    let itemName = "OPD Item";
    let unitPrice = Math.max(0, round2(num(input.customUnitPrice ?? 0)));

    if (input.itemType === "package") {
      if (!input.packageId) throw new Error("Select an OPD package.");
      await assertNotAdmittedForOpdPackage(ownerId, input.patientId, patient.stage, tx);
      await assertCanAssignPackage(
        ownerId,
        input.patientId,
        input.packageId,
        patient.registeredAt,
        tx,
      );
      const [pkg] = await tx
        .select()
        .from(opdPackages)
        .where(and(eq(opdPackages.id, input.packageId), eq(opdPackages.ownerId, ownerId)))
        .limit(1);
      if (!pkg) return null;
      itemName = `${pkg.name} (${pkg.sessionsIncluded} sessions)`;
      if (input.customUnitPrice === undefined) unitPrice = num(pkg.price);
    } else {
      if (!input.serviceId) throw new Error("Select an OPD service.");
      const [svc] = await tx
        .select()
        .from(opdServices)
        .where(and(eq(opdServices.id, input.serviceId), eq(opdServices.ownerId, ownerId)))
        .limit(1);
      if (!svc) return null;
      itemName = svc.name;
      if (input.customUnitPrice === undefined) unitPrice = num(svc.rate);
    }

    const lineTotal = round2(unitPrice * qty);
    const [row] = await tx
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
  }, ownerId);
}

export async function listUnbilledOpdItems(ownerId: string, patientId: string) {
  return listUnbilledOpdItemsWith(db as unknown as DbExecutor, ownerId, patientId);
}

export async function removeOpdPatientItem(ownerId: string, itemId: string) {
  return await runTx(async (tx) => {
    const [target] = await tx
      .select()
      .from(opdPatientItems)
      .where(and(eq(opdPatientItems.id, itemId), eq(opdPatientItems.ownerId, ownerId)))
      .limit(1);

    if (!target) return false;

    if (!target.billId) {
      await tx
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

    const [row] = await tx
      .delete(opdPatientItems)
      .where(and(eq(opdPatientItems.id, itemId), eq(opdPatientItems.ownerId, ownerId)))
      .returning();
    return Boolean(row);
  }, ownerId);
}

export async function sendToOpd(
  ownerId: string,
  patientId: string,
  input: {
    fee?: number;
    treatmentNotes?: string | null;
    sessionsPlanned?: number | null;
    packageId?: string | null;
    completeSession?: boolean;
    entryDate?: string;
    serviceIds?: string[];
    serviceTimes?: Record<string, number>;
    serviceRates?: Record<string, number>;
    keepInIpd?: boolean;
  },
) {
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return null;

    const [activeAdm] = await tx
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

    const currentStage = normalizeStage(patient.stage, Boolean(activeAdm));
    const isIpdContext = Boolean(input.keepInIpd || activeAdm || currentStage === "ipd");

    if (input.packageId) {
      await assertNotAdmittedForOpdPackage(ownerId, patientId, patient.stage, tx);
    }

    const pkgProgressList = await getPatientPackageProgressList(
      ownerId,
      patientId,
      patient.registeredAt,
      tx,
    );
    const activeIncompletePkg = pkgProgressList.find((p) => !p.isCompleted) ?? null;

    if (input.completeSession && isIpdContext) {
      throw new Error("OPD package sessions cannot be completed while the patient is admitted in IPD.");
    }
    if (input.completeSession && !activeIncompletePkg) {
      throw new Error("There is no active OPD package session to complete.");
    }

    if (input.packageId) {
      await assertCanAssignPackage(
        ownerId,
        patientId,
        input.packageId,
        patient.registeredAt,
        tx,
      );
    }

    const resolvedPackageId = isIpdContext
      ? null
      : (input.packageId ?? activeIncompletePkg?.packageId ?? null);
    const completedSessionNumber = input.completeSession
      ? (activeIncompletePkg?.sessionsCompleted ?? 0) + 1
      : null;
    if (
      input.completeSession &&
      activeIncompletePkg &&
      completedSessionNumber !== null &&
      completedSessionNumber > activeIncompletePkg.totalSessions
    ) {
      throw new Error("All sessions in this OPD package have already been completed.");
    }
    const isContinuingExistingPackage = Boolean(
      !isIpdContext &&
        activeIncompletePkg &&
        (!input.packageId || input.packageId === activeIncompletePkg.packageId),
    );

    let packagePrice = 0;
    let packageSessions = input.sessionsPlanned ?? null;
    let selectedPkg: typeof opdPackages.$inferSelect | undefined;

    if (resolvedPackageId) {
      const [pkg] = await tx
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
        ? Math.max(0, round2(input.fee !== undefined ? input.fee : packagePrice))
        : 0;

    const selectedServices: { svc: typeof opdServices.$inferSelect; qty: number }[] = [];
    if (input.serviceIds && input.serviceIds.length > 0) {
      const uniqueIds = [...new Set(input.serviceIds)];
      const svcRows = await tx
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
      selectedServices.reduce(
        (sum, entry) =>
          sum +
          round2(
            Math.max(0, round2(num(input.serviceRates?.[entry.svc.id] ?? entry.svc.rate))) *
              entry.qty,
          ),
        0,
      ),
    );
    const totalVisitCharge = round2(packageCharge + servicesTotal);
    const nextStage: Stage = isIpdContext ? "ipd" : "opd";

    const [visit] = await tx
      .insert(opdVisits)
      .values({
        ownerId,
        patientId,
        visitAt: input.entryDate
          ? new Date(`${input.entryDate}T12:00:00`)
          : undefined,
        fee: str(totalVisitCharge),
        treatmentNotes: input.treatmentNotes ?? null,
        sessionsPlanned: packageSessions,
        packageId: resolvedPackageId,
        sessionNumber: completedSessionNumber,
      })
      .returning();

    if (selectedPkg && !isContinuingExistingPackage) {
      await tx.insert(opdPatientItems).values({
        ownerId,
        patientId,
        opdVisitId: visit.id,
        itemType: "package",
        serviceId: null,
        packageId: selectedPkg.id,
        itemName: `${selectedPkg.name} (${selectedPkg.sessionsIncluded} sessions)`,
        quantity: 1,
        unitPrice: str(packageCharge),
        lineTotal: str(packageCharge),
        billId: null,
      });
    }

    for (const { svc, qty } of selectedServices) {
      const unitPrice = Math.max(
        0,
        round2(num(input.serviceRates?.[svc.id] ?? svc.rate)),
      );
      await tx.insert(opdPatientItems).values({
        ownerId,
        patientId,
        opdVisitId: visit.id,
        itemType: "service",
        serviceId: svc.id,
        packageId: null,
        itemName: svc.name,
        quantity: qty,
        unitPrice: str(unitPrice),
        lineTotal: str(round2(unitPrice * qty)),
        billId: null,
      });
    }

    if (patient.stage !== nextStage) {
      await tx
        .update(patients)
        .set({ stage: nextStage, updatedAt: new Date() })
        .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)));
    }

    return {
      ...visit,
      stage: nextStage,
      patientStage: nextStage,
    };
  }, ownerId);
}

async function applyAdvanceReceiptsToBillWith(
  exec: DbExecutor,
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

  const allPatientReceipts = await exec
    .select()
    .from(receipts)
    .where(and(eq(receipts.ownerId, ownerId), eq(receipts.patientId, patientId)))
    .orderBy(asc(receipts.receivedAt), asc(receipts.createdAt))
    .for("update");

  const unallocated = allPatientReceipts.filter((r) => !r.billId);

  for (let i = 0; i < unallocated.length && remainingToApply > 0; i++) {
    const adv = unallocated[i];
    const advAmt = round2(num(adv.amount));
    if (advAmt <= 0) continue;

    const recLabel = adv.receiptNo || `REC-${String(i + 1).padStart(3, "0")}`;

    if (advAmt <= remainingToApply) {
      const [claimed] = await exec
        .update(receipts)
        .set({
          billId,
          isAdvance: false,
          notes: adv.notes ? `${adv.notes} (applied to bill)` : "Advance applied to bill",
        })
        .where(
          and(
            eq(receipts.id, adv.id),
            eq(receipts.ownerId, ownerId),
            isNull(receipts.billId),
          ),
        )
        .returning({ id: receipts.id });

      if (!claimed) continue;

      applied.push({
        id: adv.id,
        receiptNo: recLabel,
        amount: advAmt,
        method: adv.method,
      });
      remainingToApply = round2(remainingToApply - advAmt);
    } else {
      const usedPortion = remainingToApply;
      const leftoverPortion = round2(advAmt - usedPortion);

      const [claimed] = await exec
        .update(receipts)
        .set({
          billId,
          isAdvance: false,
          amount: str(usedPortion),
          notes: adv.notes ? `${adv.notes} (partial advance applied)` : "Partial advance applied",
        })
        .where(
          and(
            eq(receipts.id, adv.id),
            eq(receipts.ownerId, ownerId),
            isNull(receipts.billId),
          ),
        )
        .returning({ id: receipts.id });

      if (!claimed) continue;

      await exec.insert(receipts).values({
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
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, input.patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return null;

    await assertPackageBillingAllowed(
      ownerId,
      input.patientId,
      patient.registeredAt,
      tx,
    );

    const [activeAdm] = await tx
      .select({ id: admissions.id })
      .from(admissions)
      .where(
        and(
          eq(admissions.ownerId, ownerId),
          eq(admissions.patientId, input.patientId),
          eq(admissions.status, "active"),
        ),
      )
      .limit(1);

    const [visitRows, unbilledItems] = await Promise.all([
      tx
        .select()
        .from(opdVisits)
        .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, input.patientId)))
        .orderBy(desc(opdVisits.visitAt)),
      listUnbilledOpdItemsWith(tx, ownerId, input.patientId),
    ]);

    const targetVisit =
      (input.opdVisitId ? visitRows.find((v) => v.id === input.opdVisitId) : undefined) ??
      visitRows[0];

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
      const requested = Math.max(0, round2(input.opdFee));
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
    const otherCharges = Math.max(0, round2(input.otherCharges ?? 0));
    const discount = Math.max(0, round2(input.discount ?? 0));

    const totals = calcBill({
      days: 0,
      ratePerDay: 0,
      foodIncluded: false,
      foodRatePerDay: 0,
      opdFee: combinedOpdAndPackage,
      otherCharges,
      discount,
    });

    const billNo = await allocateNextBillNo(ownerId, tx);
    const billId = crypto.randomUUID();
    const issuedAt = new Date().toISOString();
    const itemIds = unbilledItems.flatMap((i) =>
      "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id],
    );

    const currentStage = normalizeStage(patient.stage, Boolean(activeAdm));
    const shouldMoveToDischarged = !activeAdm && currentStage !== "ipd";
    const resultingStage: Stage = shouldMoveToDischarged ? "discharged" : currentStage;

    const [insertedBill] = await tx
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
      .returning();

    if (itemIds.length > 0) {
      await tx
        .update(opdPatientItems)
        .set({ billId: insertedBill.id })
        .where(
          and(
            eq(opdPatientItems.ownerId, ownerId),
            inArray(opdPatientItems.id, itemIds),
            isNull(opdPatientItems.billId),
          ),
        );
    }

    if (shouldMoveToDischarged && patient.stage !== resultingStage) {
      await tx
        .update(patients)
        .set({ stage: resultingStage, updatedAt: new Date() })
        .where(and(eq(patients.id, input.patientId), eq(patients.ownerId, ownerId)));
    }

    const adv = await applyAdvanceReceiptsToBillWith(
      tx,
      ownerId,
      input.patientId,
      insertedBill.id,
      totals.total,
    );

    await postInvoice(
      ownerId,
      {
        id: insertedBill.id,
        total: totals.total,
        billNo,
        patientName: patient.fullName,
        issuedAt,
      },
      tx,
    );

    const netDue = dueOf(totals.total, adv.advanceApplied);

    return {
      billId: insertedBill.id,
      billNo,
      total: totals.total,
      grossTotal: totals.total,
      advanceApplied: adv.advanceApplied,
      netDue,
      appliedReceipts: adv.applied,
      opdFee: combinedOpdAndPackage,
      packageTotal,
      stage: resultingStage,
      patientStage: resultingStage,
      bill: insertedBill,
    };
  }, ownerId);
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
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return null;

    await assertNoActiveOpdPackageForAdmission(
      ownerId,
      patientId,
      patient.registeredAt,
      tx,
    );

    const existing = await tx
      .select()
      .from(admissions)
      .where(
        and(
          eq(admissions.ownerId, ownerId),
          eq(admissions.patientId, patientId),
          eq(admissions.status, "active"),
        ),
      )
      .for("update")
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

    const [adm] = await tx
      .insert(admissions)
      .values({
        ownerId,
        patientId,
        admittedAt: input.admittedAt || todayISO(),
        roomType,
        ratePerDay: str(Math.max(0, round2(input.ratePerDay))),
        foodIncluded: input.foodIncluded,
        foodRatePerDay: str(
          input.foodIncluded ? Math.max(0, round2(input.foodRatePerDay ?? 0)) : 0,
        ),
        bedWard: input.bedWard ?? null,
        admittingNotes: finalAdmittingNotes,
        status: "active",
      })
      .returning();

    await tx
      .update(patients)
      .set({ stage: "ipd", updatedAt: new Date() })
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)));

    return adm;
  }, ownerId);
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
  return await runTx(async (tx) => {
    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return { error: "not_found" as const };

    await assertPackageBillingAllowed(
      ownerId,
      patientId,
      patient.registeredAt,
      tx,
    );

    const [adm] = await tx
      .select()
      .from(admissions)
      .where(
        and(
          eq(admissions.ownerId, ownerId),
          eq(admissions.patientId, patientId),
          eq(admissions.status, "active"),
        ),
      )
      .for("update")
      .limit(1);

    const dischargedAt = input.dischargedAt || todayISO();

    if (adm) {
      const [closedAdm] = await tx
        .update(admissions)
        .set({
          dischargedAt,
          status: "closed",
          ratePerDay: str(
            Math.max(
              0,
              round2(input.ratePerDay !== undefined ? input.ratePerDay : num(adm.ratePerDay)),
            ),
          ),
        })
        .where(
          and(
            eq(admissions.id, adm.id),
            eq(admissions.ownerId, ownerId),
            eq(admissions.status, "active"),
          ),
        )
        .returning({ id: admissions.id });

      if (!closedAdm) {
        throw new Error("This admission was already discharged concurrently.");
      }
    }

    const [opdRows, unbilledItems] = await Promise.all([
      tx
        .select()
        .from(opdVisits)
        .where(and(eq(opdVisits.ownerId, ownerId), eq(opdVisits.patientId, patientId))),
      listUnbilledOpdItemsWith(tx, ownerId, patientId),
    ]);
    const unbilledItemsTotal = round2(
      unbilledItems.reduce((s, item) => s + num(item.lineTotal), 0),
    );
    const opdVisitTotal = round2(opdRows.reduce((s, v) => s + num(v.fee), 0));
    const derivedOpdTotal = unbilledItemsTotal > 0 ? unbilledItemsTotal : opdVisitTotal;

    const days = adm ? billingDays(adm.admittedAt, dischargedAt) : 0;
    const ratePerDay = Math.max(
      0,
      round2(
        input.ratePerDay !== undefined
          ? input.ratePerDay
          : adm
            ? num(adm.ratePerDay)
            : 0,
      ),
    );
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
      ? Math.max(
          0,
          round2(
            input.foodRatePerDay !== undefined
              ? input.foodRatePerDay
              : adm
                ? num(adm.foodRatePerDay)
                : 0,
          ),
        )
      : 0;
    const opdFee = Math.max(
      0,
      round2(input.opdFee !== undefined ? input.opdFee : derivedOpdTotal),
    );
    const otherCharges = Math.max(0, round2(input.otherCharges ?? 0));
    const discount = Math.max(0, round2(input.discount ?? 0));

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
      otherCharges,
      discount,
    });

    const billNo = await allocateNextBillNo(ownerId, tx);
    const billId = crypto.randomUUID();
    const issuedAt = new Date().toISOString();
    const itemIds = unbilledItems.flatMap((i) =>
      "mergedIds" in i && Array.isArray(i.mergedIds) ? i.mergedIds : [i.id],
    );

    const [insertedBill] = await tx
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
        otherCharges: str(otherCharges),
        discount: str(discount),
        total: str(totals.total),
        notes: finalBillNotes,
      })
      .returning();

    if (itemIds.length > 0) {
      await tx
        .update(opdPatientItems)
        .set({ billId: insertedBill.id })
        .where(
          and(
            eq(opdPatientItems.ownerId, ownerId),
            inArray(opdPatientItems.id, itemIds),
            isNull(opdPatientItems.billId),
          ),
        );
    }

    await tx
      .update(patients)
      .set({ stage: "discharged", updatedAt: new Date() })
      .where(and(eq(patients.id, patientId), eq(patients.ownerId, ownerId)));

    const adv = await applyAdvanceReceiptsToBillWith(
      tx,
      ownerId,
      patientId,
      insertedBill.id,
      totals.total,
    );

    await postInvoice(
      ownerId,
      {
        id: insertedBill.id,
        total: totals.total,
        billNo,
        patientName: patient.fullName,
        issuedAt,
      },
      tx,
    );

    const netDue = dueOf(totals.total, adv.advanceApplied);

    return {
      billId,
      billNo,
      days,
      total: totals.total,
      grossTotal: totals.total,
      advanceApplied: adv.advanceApplied,
      netDue,
      appliedReceipts: adv.applied,
    };
  }, ownerId);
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
      paid.set(r.billId, round2((paid.get(r.billId) ?? 0) + num(r.amount)));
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
      issuedAt: toIsoOrNow(b.issuedAt),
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
      issuedAt: toIsoOrNow(b.issuedAt),
      opdItems: dedupedOpdItems,
    },
    opdVisits: opdVisitRows.map((v) => ({
      id: v.id,
      visitAt: toIsoOrNow(v.visitAt),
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
      receivedAt: toIsoOrNow(r.receivedAt),
    })),
    paid,
    due: dueOf(total, paid),
    settings: s,
  };
}

export async function deleteClinicBill(ownerId: string, billId: string) {
  const cleanId = billId.trim();
  if (!cleanId) return null;

  return await runTx(async (tx) => {
    const [bill] = await tx
      .select({ id: bills.id, billNo: bills.billNo })
      .from(bills)
      .where(and(eq(bills.id, cleanId), eq(bills.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!bill) return null;

    const linkedReceipts = await tx
      .select({ id: receipts.id })
      .from(receipts)
      .where(and(eq(receipts.billId, bill.id), eq(receipts.ownerId, ownerId)))
      .for("update");

    await deleteEntryForWith(tx, ownerId, "invoice", bill.id);
    await tx
      .update(opdPatientItems)
      .set({ billId: null })
      .where(
        and(
          eq(opdPatientItems.ownerId, ownerId),
          eq(opdPatientItems.billId, bill.id),
        ),
      );

    if (linkedReceipts.length > 0) {
      await tx
        .update(receipts)
        .set({ billId: null, isAdvance: true })
        .where(
          and(
            eq(receipts.ownerId, ownerId),
            eq(receipts.billId, bill.id),
          ),
        );
    }

    const [deleted] = await tx
      .delete(bills)
      .where(and(eq(bills.id, bill.id), eq(bills.ownerId, ownerId)))
      .returning({ id: bills.id, billNo: bills.billNo });

    return deleted ?? null;
  }, ownerId);
}

export async function addReceipt(
  ownerId: string,
  input: {
    billId: string;
    amount: number;
    method: string;
    accountLedgerId?: string | null;
    reference?: string | null;
    notes?: string | null;
    receivedAt?: string;
  },
  tx?: DbExecutor,
) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }

  const addReceiptInTransaction = async (tx: DbExecutor) => {
    let accountCode: string | null = null;
    if (input.accountLedgerId) {
      const [accountLedger] = await tx
        .select({
          code: ledgers.code,
          type: ledgers.type,
          subgroup: ledgers.subgroup,
          isCashBank: ledgers.isCashBank,
          isBlocked: ledgers.isBlocked,
        })
        .from(ledgers)
        .where(and(eq(ledgers.id, input.accountLedgerId), eq(ledgers.ownerId, ownerId)))
        .limit(1);
      if (
        !accountLedger ||
        accountLedger.isBlocked ||
        !isCashBankLedger(accountLedger)
      ) {
        throw new Error("Selected receipt account is not an active cash or bank ledger.");
      }
      accountCode = accountLedger.code;
    }

    const [bill] = await tx
      .select()
      .from(bills)
      .where(and(eq(bills.id, input.billId), eq(bills.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!bill) return null;

    const existingBillReceipts = await tx
      .select({ amount: receipts.amount })
      .from(receipts)
      .where(and(eq(receipts.billId, bill.id), eq(receipts.ownerId, ownerId)));

    const totalBill = round2(num(bill.total));
    const currentPaid = round2(existingBillReceipts.reduce((s, r) => s + num(r.amount), 0));
    const remainingDue = dueOf(totalBill, currentPaid);
    if (remainingDue <= 0) {
      throw new Error("This bill has no remaining due.");
    }
    if (receiptAmount > remainingDue + 0.005) {
      throw new Error(`Receipt amount (${receiptAmount}) exceeds remaining due (${remainingDue}).`);
    }

    const [row] = await tx
      .insert(receipts)
      .values({
        ownerId,
        billId: bill.id,
        patientId: bill.patientId,
        isAdvance: false,
        amount: str(receiptAmount),
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes ?? null,
        receivedAt: input.receivedAt ? new Date(input.receivedAt) : new Date(),
      })
      .returning();

    const [p] = await tx
      .select({ fullName: patients.fullName })
      .from(patients)
      .where(and(eq(patients.id, bill.patientId), eq(patients.ownerId, ownerId)))
      .limit(1);

    await postReceipt(
      ownerId,
      {
        id: row.id,
        amount: num(row.amount),
        method: row.method,
        accountCode,
        billNo: bill.billNo,
        patientName: p?.fullName ?? "Patient",
        receivedAt: toIsoOrNow(row.receivedAt),
      },
      tx,
    );

    return row;
  };

  return tx
    ? await addReceiptInTransaction(tx)
    : await runTx(addReceiptInTransaction, ownerId);
}

export async function recordCustomerReceivableReceipt(
  ownerId: string,
  input: {
    customerName: string;
    customerPhone?: string | null;
    patientId?: string | null;
    amount: number;
    account: "cash" | "bank";
    paidAt: string;
    notes?: string | null;
  },
) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Receipt amount must be greater than zero.");
  }

  const customerName = input.customerName.trim();
  if (!customerName) {
    throw new Error("Customer name is required.");
  }

  return await runTx(async (tx) => {
    const clinicBills = input.patientId
      ? await tx
          .select()
          .from(bills)
          .where(and(eq(bills.ownerId, ownerId), eq(bills.patientId, input.patientId)))
          .for("update")
      : [];
    const clinicBillIds = clinicBills.map((bill) => bill.id);
    const clinicReceipts =
      clinicBillIds.length > 0
        ? await tx
            .select({ billId: receipts.billId, amount: receipts.amount })
            .from(receipts)
            .where(
              and(
                eq(receipts.ownerId, ownerId),
                inArray(receipts.billId, clinicBillIds),
              ),
            )
        : [];
    const paidByClinicBill = new Map<string, number>();
    for (const receipt of clinicReceipts) {
      if (!receipt.billId) continue;
      paidByClinicBill.set(
        receipt.billId,
        round2((paidByClinicBill.get(receipt.billId) ?? 0) + num(receipt.amount)),
      );
    }

    const saleMatchConditions = [
      sql`lower(trim(${salesBills.customerName})) = ${customerName.toLowerCase()}`,
    ];
    const customerPhone = input.customerPhone?.trim().toLowerCase();
    if (customerPhone) {
      saleMatchConditions.push(
        sql`lower(trim(coalesce(${salesBills.customerPhone}, ''))) = ${customerPhone}`,
      );
    }
    const saleMatch = or(...saleMatchConditions);
    if (!saleMatch) {
      throw new Error("Could not identify customer sales bills.");
    }
    const customerSales = await tx
      .select()
      .from(salesBills)
      .where(and(eq(salesBills.ownerId, ownerId), saleMatch))
      .for("update");

    const allocations: {
      kind: "clinic" | "sales";
      id: string;
      date: Date | string;
      due: number;
    }[] = [];
    for (const bill of clinicBills) {
      const due = dueOf(num(bill.total), paidByClinicBill.get(bill.id) ?? 0);
      if (due > 0.005) {
        allocations.push({ kind: "clinic", id: bill.id, date: bill.issuedAt, due });
      }
    }
    for (const sale of customerSales) {
      const due = dueOf(num(sale.total), num(sale.paidAmount));
      if (due > 0.005) {
        allocations.push({ kind: "sales", id: sale.id, date: sale.soldAt, due });
      }
    }

    const allocationPlan = allocateOldestReceivables(receiptAmount, allocations);
    if (allocationPlan.totalDue <= 0) {
      throw new Error("This customer has no remaining due.");
    }
    if (allocationPlan.remaining > 0.005) {
      throw new Error(
        `Receipt amount (${receiptAmount}) exceeds outstanding due (${allocationPlan.totalDue}).`,
      );
    }

    const applied: { kind: "clinic" | "sales"; id: string; amount: number }[] = [];
    for (const allocation of allocationPlan.allocations) {
      const { kind, id, amount } = allocation;

      if (kind === "clinic") {
        const row = await addReceipt(
          ownerId,
          {
            billId: id,
            amount,
            method: input.account,
            notes: input.notes,
            receivedAt: input.paidAt,
          },
          tx,
        );
        if (!row) {
          throw new Error("Clinic bill not found while applying receipt.");
        }
      } else {
        await recordSalePayment(
          ownerId,
          {
            salesId: id,
            amount,
            method: input.account,
            paidAt: input.paidAt,
            notes: input.notes,
          },
          tx,
        );
      }

      applied.push({ kind, id, amount });
    }

    return { amount: receiptAmount, allocations: applied };
  }, ownerId);
}

export async function addAdvanceReceipt(
  ownerId: string,
  input: {
    patientId: string;
    amount: number;
    method: string;
    accountLedgerId?: string | null;
    reference?: string | null;
    notes?: string | null;
    receivedAt?: string;
  },
) {
  const receiptAmount = round2(Number(input.amount) || 0);
  if (receiptAmount <= 0) {
    throw new Error("Advance receipt amount must be greater than zero.");
  }

  return await runTx(async (tx) => {
    let accountCode: string | null = null;
    if (input.accountLedgerId) {
      const [accountLedger] = await tx
        .select({
          code: ledgers.code,
          type: ledgers.type,
          subgroup: ledgers.subgroup,
          isCashBank: ledgers.isCashBank,
          isBlocked: ledgers.isBlocked,
        })
        .from(ledgers)
        .where(and(eq(ledgers.id, input.accountLedgerId), eq(ledgers.ownerId, ownerId)))
        .limit(1);
      if (
        !accountLedger ||
        accountLedger.isBlocked ||
        !isCashBankLedger(accountLedger)
      ) {
        throw new Error("Selected receipt account is not an active cash or bank ledger.");
      }
      accountCode = accountLedger.code;
    }

    const [patient] = await tx
      .select()
      .from(patients)
      .where(and(eq(patients.id, input.patientId), eq(patients.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!patient) return null;

    const receiptNo = await allocateNextAdvanceReceiptNo(ownerId, tx);
    const receivedAtDate = input.receivedAt ? new Date(input.receivedAt) : new Date();

    const [row] = await tx
      .insert(receipts)
      .values({
        ownerId,
        billId: null,
        patientId: input.patientId,
        receiptNo,
        isAdvance: true,
        amount: str(receiptAmount),
        method: input.method,
        reference: input.reference ?? null,
        notes: input.notes?.trim() ? input.notes.trim() : "Advance payment",
        receivedAt: receivedAtDate,
      })
      .returning();

    await postReceipt(
      ownerId,
      {
        id: row.id,
        amount: num(row.amount),
        method: row.method,
        accountCode,
        billNo: receiptNo,
        patientName: patient.fullName,
        receivedAt: toIsoOrNow(row.receivedAt),
      },
      tx,
    );

    return row;
  }, ownerId);
}

export async function removeReceipt(ownerId: string, receiptId: string) {
  return await runTx(async (tx) => {
    const [row] = await tx
      .delete(receipts)
      .where(and(eq(receipts.id, receiptId), eq(receipts.ownerId, ownerId)))
      .returning();
    if (!row) return null;
    await deleteEntryForWith(tx, ownerId, "receipt", receiptId);
    return row;
  }, ownerId);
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
    createdAt: toIsoOrNow(e.createdAt),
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
    expenseLedgerId?: string | null;
    liabilityLedgerId?: string | null;
    payeeLedgerId?: string | null;
    payeeName?: string | null;
  },
) {
  const amount = round2(Number(input.amount) || 0);
  if (amount <= 0) {
    throw new Error("Expense amount must be greater than zero.");
  }

  const isCredit = input.paidFrom === "credit" || input.settlementType === "credit";
  const resolvedLiabilityId = input.liabilityLedgerId ?? input.payeeLedgerId ?? null;
  const storedPaidFrom = isCredit ? "credit" : input.paidFrom === "bank" ? "bank" : "cash";

  return await runTx(async (tx) => {
    const [row] = await tx
      .insert(expenses)
      .values({
        ownerId,
        spentAt: input.spentAt || todayISO(),
        category: input.category.trim() || "General",
        description: input.description ?? null,
        amount: str(amount),
        paidFrom: storedPaidFrom,
      })
      .returning();

    await postExpense(
      ownerId,
      {
        id: row.id,
        amount: num(row.amount),
        category: row.category,
        description: row.description,
        spentAt: row.spentAt,
        paidFrom: storedPaidFrom,
        expenseLedgerId: input.expenseLedgerId ?? null,
        liabilityLedgerId: resolvedLiabilityId,
      },
      tx,
    );

    return row;
  }, ownerId);
}

export async function removeExpense(ownerId: string, id: string) {
  return await runTx(async (tx) => {
    const [row] = await tx
      .delete(expenses)
      .where(and(eq(expenses.id, id), eq(expenses.ownerId, ownerId)))
      .returning();
    if (!row) return null;
    await deleteEntryForWith(tx, ownerId, "expense", id);
    return row;
  }, ownerId);
}

export async function removeAllExpenses(
  ownerId: string,
  opts?: { allFiscalYears?: boolean; from?: string; to?: string },
) {
  const fyWindow = opts?.allFiscalYears ? null : await getActiveFyWindow(ownerId);

  return await runTx(async (tx) => {
    const clauses = [eq(expenses.ownerId, ownerId)];

    if (fyWindow) {
      const effectiveFrom =
        opts?.from && opts.from > fyWindow.startDateAd ? opts.from : fyWindow.startDateAd;
      clauses.push(sql`${expenses.spentAt} >= ${effectiveFrom}`);
      if (opts?.to) {
        clauses.push(sql`${expenses.spentAt} <= ${opts.to}`);
      } else if (fyWindow.endDateAd) {
        clauses.push(sql`${expenses.spentAt} < ${fyWindow.endDateAd}`);
      }
    } else {
      if (opts?.from) clauses.push(sql`${expenses.spentAt} >= ${opts.from}`);
      if (opts?.to) clauses.push(sql`${expenses.spentAt} <= ${opts.to}`);
    }

    const deletedRows = await tx
      .delete(expenses)
      .where(and(...clauses))
      .returning({ id: expenses.id, amount: expenses.amount });

    for (const row of deletedRows) {
      await deleteEntryForWith(tx, ownerId, "expense", row.id);
    }

    const totalRemoved = round2(deletedRows.reduce((sum, r) => sum + num(r.amount), 0));

    return {
      ok: true,
      deletedCount: deletedRows.length,
      deletedIds: deletedRows.map((r) => r.id),
      totalRemoved,
    };
  }, ownerId);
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
    byCategoryMap.set(e.category, round2((byCategoryMap.get(e.category) ?? 0) + num(e.amount)));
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
    const parsed = toDateInput(r.receivedAt);
    const m = parsed ? index.get(monthKey(parsed)) : undefined;
    if (m) m.income = round2(m.income + num(r.amount));
  }
  for (const e of expenseRows) {
    const parsed = toDateInput(`${e.spentAt}T00:00:00`);
    const m = parsed ? index.get(monthKey(parsed)) : undefined;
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

async function allocateNextTradeItemSku(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({ sku: tradeItems.sku })
    .from(tradeItems)
    .where(eq(tradeItems.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.sku),
    "ITM",
    4,
  );
}

async function allocateNextPurchaseNo(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({ purchaseNo: purchaseBills.purchaseNo })
    .from(purchaseBills)
    .where(eq(purchaseBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.purchaseNo),
    "PUR",
    4,
  );
}

async function allocateNextSalesNo(
  ownerId: string,
  runner: DbExecutor,
  reservedNumbers?: Set<number>,
): Promise<string> {
  const rows = await runner
    .select({ salesNo: salesBills.salesNo })
    .from(salesBills)
    .where(eq(salesBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.salesNo),
    "SAL",
    4,
    reservedNumbers,
  );
}

async function allocateNextProvisionNo(ownerId: string, runner: DbExecutor): Promise<string> {
  const rows = await runner
    .select({ provisionNo: provisionBills.provisionNo })
    .from(provisionBills)
    .where(eq(provisionBills.ownerId, ownerId));
  return allocateNextFormattedCode(
    rows.map((r) => r.provisionNo),
    "PRV",
    4,
  );
}

function parseFiniteNumber(value: unknown): number | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function readStoredOpeningStock(
  row: Record<string, unknown>,
  fallbackStock: number,
): number {
  const raw = row.openingStock ?? row.opening_stock;
  const parsed = parseFiniteNumber(raw);
  if (parsed !== undefined && Number.isFinite(parsed) && parsed >= 0) {
    return Math.max(0, Math.floor(parsed));
  }
  return Math.max(0, Math.floor(fallbackStock));
}

function formatTradeItemRow(r: Record<string, unknown>) {
  const stockQty = Math.max(0, Math.floor(num(r.stockQty as string | number)));
  const openingStock = readStoredOpeningStock(r, stockQty);
  const rawThreshold = r.lowStockThreshold ?? r.low_stock_threshold ?? r.reorderLevel;
  const parsedThreshold = parseFiniteNumber(rawThreshold);
  const lowStockThreshold =
    parsedThreshold !== undefined && Number.isFinite(parsedThreshold) && parsedThreshold >= 0
      ? Math.max(0, Math.floor(parsedThreshold))
      : 0;
  const buyRate = num((r.purchasePrice ?? r.purchase_price ?? 0) as string | number);
  const sellPrice = num((r.salePrice ?? r.sale_price ?? 0) as string | number);

  return {
    id: String(r.id ?? ""),
    sku: (r.sku ?? null) as string | null,
    name: String(r.name ?? ""),
    unit: String(r.unit ?? "pcs"),
    openingStock,
    purchasePrice: buyRate,
    buyRate,
    salePrice: sellPrice,
    sellPrice,
    stockQty,
    currentStock: stockQty,
    lowStockThreshold,
    notes: typeof r.notes === "string" ? r.notes : null,
  };
}

async function selectTradeItemsSafe(
  runner: DbExecutor,
  ownerId: string,
  extraWhere?: ReturnType<typeof and>,
): Promise<Record<string, unknown>[]> {
  const baseWhere = extraWhere
    ? and(eq(tradeItems.ownerId, ownerId), eq(tradeItems.isActive, true), extraWhere)
    : and(eq(tradeItems.ownerId, ownerId), eq(tradeItems.isActive, true));

  try {
    return (await runner
      .select()
      .from(tradeItems)
      .where(baseWhere)
      .orderBy(asc(tradeItems.name))) as unknown as Record<string, unknown>[];
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    return (await runner
      .select({
        id: tradeItems.id,
        ownerId: tradeItems.ownerId,
        sku: tradeItems.sku,
        name: tradeItems.name,
        unit: tradeItems.unit,
        purchasePrice: tradeItems.purchasePrice,
        salePrice: tradeItems.salePrice,
        stockQty: tradeItems.stockQty,
        isActive: tradeItems.isActive,
        createdAt: tradeItems.createdAt,
        updatedAt: tradeItems.updatedAt,
      })
      .from(tradeItems)
      .where(baseWhere)
      .orderBy(asc(tradeItems.name))) as unknown as Record<string, unknown>[];
  }
}

export async function listTradeItems(ownerId: string) {
  const rows = await selectTradeItemsSafe(db as unknown as DbExecutor, ownerId);
  return rows.map(formatTradeItemRow);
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

  const openingStock = Math.max(0, Math.floor(Number(input.openingStock ?? 0) || 0));

  return await runTx(async (tx) => {
    const sku = input.sku?.trim() || (await allocateNextTradeItemSku(ownerId, tx));
    const baseValues = {
      ownerId,
      sku,
      name: cleanName,
      unit: (input.unit || "pcs").trim() || "pcs",
      purchasePrice: str(Math.max(0, round2(input.purchasePrice))),
      salePrice: str(Math.max(0, round2(input.salePrice))),
      stockQty: openingStock,
      isActive: true,
    };

    try {
      const [row] = await tx
        .insert(tradeItems)
        .values({
          ...baseValues,
          openingStock,
        } as typeof tradeItems.$inferInsert)
        .returning();
      return formatTradeItemRow(row as unknown as Record<string, unknown>);
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;
      const [row] = await tx
        .insert(tradeItems)
        .values(baseValues)
        .returning({
          id: tradeItems.id,
          ownerId: tradeItems.ownerId,
          sku: tradeItems.sku,
          name: tradeItems.name,
          unit: tradeItems.unit,
          purchasePrice: tradeItems.purchasePrice,
          salePrice: tradeItems.salePrice,
          stockQty: tradeItems.stockQty,
          isActive: tradeItems.isActive,
          createdAt: tradeItems.createdAt,
          updatedAt: tradeItems.updatedAt,
        });
      return formatTradeItemRow(row as unknown as Record<string, unknown>);
    }
  }, ownerId);
}

export async function updateTradeItem(
  ownerId: string,
  itemId: string,
  input: {
    name?: string;
    unit?: string;
    purchasePrice?: number | string;
    salePrice?: number | string;
    openingStock?: number | string;
    stockQty?: number | string;
    currentStock?: number | string;
    stock?: number | string;
    lowStockThreshold?: number | string;
    buyRate?: number | string;
    sellPrice?: number | string;
    notes?: string | null;
  },
) {
  const trimmedId = String(itemId ?? "").trim();
  if (!trimmedId) {
    throw new Error("Item ID is required.");
  }

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select({
        id: tradeItems.id,
        ownerId: tradeItems.ownerId,
        sku: tradeItems.sku,
        name: tradeItems.name,
        unit: tradeItems.unit,
        purchasePrice: tradeItems.purchasePrice,
        salePrice: tradeItems.salePrice,
        stockQty: tradeItems.stockQty,
        isActive: tradeItems.isActive,
      })
      .from(tradeItems)
      .where(and(eq(tradeItems.id, trimmedId), eq(tradeItems.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!existing) return null;

    const patch: Record<string, unknown> = { updatedAt: new Date() };
    let hasFieldChange = false;

    if (input.name !== undefined) {
      const cleanName = String(input.name).trim();
      if (!cleanName) throw new Error("Item name cannot be empty.");
      patch.name = cleanName;
      hasFieldChange = true;
    }

    if (input.unit !== undefined) {
      patch.unit = String(input.unit).trim() || "pcs";
      hasFieldChange = true;
    }

    const rawBuyRate = input.purchasePrice !== undefined ? input.purchasePrice : input.buyRate;
    if (rawBuyRate !== undefined) {
      const parsedBuy = parseFiniteNumber(rawBuyRate);
      if (parsedBuy === undefined || !Number.isFinite(parsedBuy) || parsedBuy < 0) {
        throw new Error("Enter a valid non-negative purchase rate.");
      }
      patch.purchasePrice = str(Math.max(0, round2(parsedBuy)));
      hasFieldChange = true;
    }

    const rawSalePrice = input.salePrice !== undefined ? input.salePrice : input.sellPrice;
    if (rawSalePrice !== undefined) {
      const parsedSale = parseFiniteNumber(rawSalePrice);
      if (parsedSale === undefined || !Number.isFinite(parsedSale) || parsedSale < 0) {
        throw new Error("Enter a valid non-negative sale price.");
      }
      patch.salePrice = str(Math.max(0, round2(parsedSale)));
      hasFieldChange = true;
    }

    if (input.openingStock !== undefined) {
      const parsedOpening = parseFiniteNumber(input.openingStock);
      if (parsedOpening === undefined || !Number.isFinite(parsedOpening) || parsedOpening < 0) {
        throw new Error("Enter a valid non-negative opening stock quantity.");
      }
      patch.openingStock = Math.max(0, Math.floor(parsedOpening));
      hasFieldChange = true;
    }

    const rawStock =
      input.currentStock !== undefined
        ? input.currentStock
        : input.stockQty !== undefined
          ? input.stockQty
          : input.stock;
    if (rawStock !== undefined) {
      const parsedStock = parseFiniteNumber(rawStock);
      if (parsedStock === undefined || !Number.isFinite(parsedStock) || parsedStock < 0) {
        throw new Error("Enter a valid non-negative stock quantity.");
      }
      patch.stockQty = Math.max(0, Math.floor(parsedStock));
      hasFieldChange = true;
    }

    if (input.lowStockThreshold !== undefined) {
      const parsedThreshold = parseFiniteNumber(input.lowStockThreshold);
      if (parsedThreshold === undefined || !Number.isFinite(parsedThreshold) || parsedThreshold < 0) {
        throw new Error("Enter a valid non-negative low stock threshold.");
      }
      patch.lowStockThreshold = Math.max(0, Math.floor(parsedThreshold));
      hasFieldChange = true;
    }

    if (input.notes !== undefined) {
      patch.notes = input.notes;
      hasFieldChange = true;
    }

    if (!hasFieldChange) {
      return formatTradeItemRow(existing as unknown as Record<string, unknown>);
    }

    try {
      const [row] = await tx
        .update(tradeItems)
        .set(patch as Partial<typeof tradeItems.$inferInsert>)
        .where(and(eq(tradeItems.id, trimmedId), eq(tradeItems.ownerId, ownerId)))
        .returning();
      return row ? formatTradeItemRow(row as unknown as Record<string, unknown>) : null;
    } catch (err) {
      if (!isMissingColumnError(err)) throw err;

      const corePatch: Partial<typeof tradeItems.$inferInsert> = { updatedAt: new Date() };
      if (typeof patch.name === "string") corePatch.name = patch.name;
      if (typeof patch.unit === "string") corePatch.unit = patch.unit;
      if (typeof patch.purchasePrice === "string") corePatch.purchasePrice = patch.purchasePrice;
      if (typeof patch.salePrice === "string") corePatch.salePrice = patch.salePrice;
      if (typeof patch.stockQty === "number") corePatch.stockQty = patch.stockQty;

      const [row] = await tx
        .update(tradeItems)
        .set(corePatch)
        .where(and(eq(tradeItems.id, trimmedId), eq(tradeItems.ownerId, ownerId)))
        .returning({
          id: tradeItems.id,
          ownerId: tradeItems.ownerId,
          sku: tradeItems.sku,
          name: tradeItems.name,
          unit: tradeItems.unit,
          purchasePrice: tradeItems.purchasePrice,
          salePrice: tradeItems.salePrice,
          stockQty: tradeItems.stockQty,
          isActive: tradeItems.isActive,
        });

      if (!row) return null;
      return formatTradeItemRow({
        ...(row as unknown as Record<string, unknown>),
        openingStock: patch.openingStock ?? row.stockQty,
        lowStockThreshold: patch.lowStockThreshold ?? 0,
        notes: patch.notes ?? null,
      });
    }
  }, ownerId);
}

export async function updateTradeItemStock(
  ownerId: string,
  itemId: string,
  input: {
    currentStock?: number | string;
    stockQty?: number | string;
    stock?: number | string;
    openingStock?: number | string;
    lowStockThreshold?: number | string;
    buyRate?: number | string;
    purchasePrice?: number | string;
    notes?: string | null;
  },
) {
  const rawStock =
    input.currentStock !== undefined
      ? input.currentStock
      : input.stockQty !== undefined
        ? input.stockQty
        : input.stock;
  const parsedStock = parseFiniteNumber(rawStock);
  if (parsedStock === undefined || !Number.isFinite(parsedStock) || parsedStock < 0) {
    throw new Error("Enter a valid non-negative stock quantity.");
  }

  return await updateTradeItem(ownerId, itemId, {
    currentStock: Math.floor(parsedStock),
    openingStock: input.openingStock,
    lowStockThreshold: input.lowStockThreshold,
    purchasePrice: input.buyRate !== undefined ? input.buyRate : input.purchasePrice,
    notes: input.notes,
  });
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

  const purchaseId = crypto.randomUUID();
  const purchasedAt = input.purchasedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));

  const { purchaseNo, subtotal, total, normalizedLines } = await runTx(async (tx) => {
    const qtyDeltaByItem = new Map<string, number>();
    const rawLines: {
      itemId: string;
      quantity: number;
      unitCost: number;
    }[] = [];

    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitCost = round2(Number(line.unitCost) || 0);
      if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
      if (unitCost < 0) throw new Error("Unit cost cannot be negative.");
      rawLines.push({ itemId: line.itemId, quantity: qty, unitCost });
      qtyDeltaByItem.set(line.itemId, (qtyDeltaByItem.get(line.itemId) ?? 0) + qty);
    }

    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltaByItem, {
      enforceNonNegativeOnDeduct: false,
    });

    const lines = rawLines.map((line) => {
      const item = itemById.get(line.itemId)!;
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitCost: line.unitCost,
        lineTotal: round2(line.quantity * line.unitCost),
      };
    });

    for (const line of lines) {
      await tx
        .update(tradeItems)
        .set({
          purchasePrice: str(line.unitCost),
          updatedAt: new Date(),
        })
        .where(and(eq(tradeItems.id, line.itemId), eq(tradeItems.ownerId, ownerId)));
    }

    const generatedPurchaseNo = await allocateNextPurchaseNo(ownerId, tx);
    const sub = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    if (discount > sub) {
      throw new Error("Discount cannot exceed purchase subtotal.");
    }
    const tot = Math.max(0, round2(sub - discount));

    await tx.insert(purchaseBills).values({
      id: purchaseId,
      ownerId,
      purchaseNo: generatedPurchaseNo,
      supplierName,
      supplierPhone: input.supplierPhone?.trim() || null,
      supplierInvoiceNo: input.supplierInvoiceNo?.trim() || null,
      purchasedAt,
      paymentMethod,
      subtotal: str(sub),
      discount: str(discount),
      total: str(tot),
      notes: input.notes?.trim() || null,
    });

    await tx.insert(purchaseItems).values(
      lines.map((l) => ({
        ownerId,
        purchaseId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitCost: str(l.unitCost),
        lineTotal: str(l.lineTotal),
      })),
    );

    await postPurchase(
      ownerId,
      {
        id: purchaseId,
        purchaseNo: generatedPurchaseNo,
        supplierName,
        total: tot,
        purchasedAt,
        paymentMethod,
        liabilityLedgerId: input.liabilityLedgerId ?? null,
      },
      tx,
    );

    return {
      purchaseNo: generatedPurchaseNo,
      subtotal: sub,
      total: tot,
      normalizedLines: lines,
    };
  }, ownerId);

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

export async function updatePurchaseBillWithStock(
  ownerId: string,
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
    items?: {
      itemId: string;
      quantity: number;
      unitCost: number;
    }[];
  },
) {
  const targetId = String(input.purchaseId ?? "").trim();
  if (!targetId) {
    throw new Error("Purchase bill ID is required.");
  }

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select()
      .from(purchaseBills)
      .where(and(eq(purchaseBills.id, targetId), eq(purchaseBills.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!existing) return null;

    const recordedReturns = await tx
      .select({ id: purchaseReturns.id })
      .from(purchaseReturns)
      .where(and(eq(purchaseReturns.purchaseId, targetId), eq(purchaseReturns.ownerId, ownerId)))
      .limit(1);
    if (recordedReturns.length > 0) {
      throw new Error("This purchase bill has returns recorded and can no longer be edited.");
    }

    const existingItems = await tx
      .select()
      .from(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, targetId), eq(purchaseItems.ownerId, ownerId)));

    let subtotal = round2(num(existing.subtotal));
    let normalizedLines = existingItems.map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitCost: num(it.unitCost),
      lineTotal: num(it.lineTotal),
    }));

    if (input.items) {
      if (input.items.length === 0) {
        throw new Error("Add at least one item to the purchase bill.");
      }

      const oldQtyByItem = new Map<string, number>();
      for (const oldItem of existingItems) {
        if (!oldItem.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(oldItem.quantity) || 0));
        if (qty > 0) {
          oldQtyByItem.set(oldItem.itemId, (oldQtyByItem.get(oldItem.itemId) ?? 0) + qty);
        }
      }

      const newQtyByItem = new Map<string, number>();
      const rawLines: { itemId: string; quantity: number; unitCost: number }[] = [];

      for (const line of input.items) {
        const qty = Math.floor(Number(line.quantity) || 0);
        const unitCost = round2(Number(line.unitCost) || 0);
        if (qty <= 0) throw new Error("Purchase item quantity must be at least 1.");
        if (unitCost < 0) throw new Error("Unit cost cannot be negative.");

        rawLines.push({ itemId: line.itemId, quantity: qty, unitCost });
        newQtyByItem.set(line.itemId, (newQtyByItem.get(line.itemId) ?? 0) + qty);
      }

      const allItemIds = new Set([...oldQtyByItem.keys(), ...newQtyByItem.keys()]);
      const deltasByItem = new Map<string, number>();
      for (const itemId of allItemIds) {
        const delta = (newQtyByItem.get(itemId) ?? 0) - (oldQtyByItem.get(itemId) ?? 0);
        if (delta !== 0) {
          deltasByItem.set(itemId, delta);
        }
      }

      const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltasByItem, {
        enforceNonNegativeOnDeduct: true,
      });

      normalizedLines = rawLines.map((line) => {
        const catalogItem = itemById.get(line.itemId);
        const oldMatch = existingItems.find((e) => e.itemId === line.itemId);
        const itemName = catalogItem?.name ?? oldMatch?.itemName ?? "Item";
        const unit = catalogItem?.unit ?? oldMatch?.unit ?? "pcs";
        return {
          id: crypto.randomUUID(),
          itemId: line.itemId,
          itemName,
          unit,
          quantity: line.quantity,
          unitCost: line.unitCost,
          lineTotal: round2(line.quantity * line.unitCost),
        };
      });

      for (const line of normalizedLines) {
        if (!line.itemId) continue;
        await tx
          .update(tradeItems)
          .set({
            purchasePrice: str(line.unitCost),
            updatedAt: new Date(),
          })
          .where(and(eq(tradeItems.id, line.itemId), eq(tradeItems.ownerId, ownerId)));
      }

      await tx
        .delete(purchaseItems)
        .where(and(eq(purchaseItems.purchaseId, targetId), eq(purchaseItems.ownerId, ownerId)));

      await tx.insert(purchaseItems).values(
        normalizedLines.map((l) => ({
          id: l.id,
          ownerId,
          purchaseId: targetId,
          itemId: l.itemId,
          itemName: l.itemName,
          unit: l.unit,
          quantity: l.quantity,
          unitCost: str(l.unitCost),
          lineTotal: str(l.lineTotal),
        })),
      );

      subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    }

    const nextSupplierName =
      input.supplierName !== undefined ? input.supplierName.trim() : existing.supplierName;
    if (!nextSupplierName) {
      throw new Error("Supplier name is required.");
    }

    const nextDiscount =
      input.discount !== undefined
        ? Math.max(0, round2(input.discount))
        : Math.max(0, round2(num(existing.discount)));
    if (nextDiscount > subtotal) {
      throw new Error("Discount cannot exceed purchase subtotal.");
    }
    const nextTotal = Math.max(0, round2(subtotal - nextDiscount));

    const nextPaymentMethod =
      input.paymentMethod ??
      (existing.paymentMethod === "bank" || existing.paymentMethod === "credit"
        ? existing.paymentMethod
        : "cash");
    const nextPurchasedAt = input.purchasedAt || existing.purchasedAt;
    const nextSupplierPhone =
      input.supplierPhone !== undefined
        ? input.supplierPhone?.trim() || null
        : existing.supplierPhone;
    const nextSupplierInvoiceNo =
      input.supplierInvoiceNo !== undefined
        ? input.supplierInvoiceNo?.trim() || null
        : existing.supplierInvoiceNo;
    const nextNotes =
      input.notes !== undefined ? input.notes?.trim() || null : existing.notes;

    const [updated] = await tx
      .update(purchaseBills)
      .set({
        supplierName: nextSupplierName,
        supplierPhone: nextSupplierPhone,
        supplierInvoiceNo: nextSupplierInvoiceNo,
        purchasedAt: nextPurchasedAt,
        paymentMethod: nextPaymentMethod,
        subtotal: str(subtotal),
        discount: str(nextDiscount),
        total: str(nextTotal),
        notes: nextNotes,
      })
      .where(and(eq(purchaseBills.id, targetId), eq(purchaseBills.ownerId, ownerId)))
      .returning();

    if (!updated) return null;

    await deleteEntryForWith(tx, ownerId, "purchase", targetId);
    await postPurchase(
      ownerId,
      {
        id: targetId,
        purchaseNo: updated.purchaseNo,
        supplierName: nextSupplierName,
        total: nextTotal,
        purchasedAt: nextPurchasedAt,
        paymentMethod: nextPaymentMethod,
        liabilityLedgerId: input.liabilityLedgerId ?? null,
      },
      tx,
    );

    return {
      id: updated.id,
      purchaseNo: updated.purchaseNo,
      supplierName: nextSupplierName,
      supplierPhone: nextSupplierPhone,
      supplierInvoiceNo: nextSupplierInvoiceNo,
      purchasedAt: nextPurchasedAt,
      paymentMethod: nextPaymentMethod,
      subtotal,
      discount: nextDiscount,
      total: nextTotal,
      notes: nextNotes,
      items: normalizedLines,
    };
  }, ownerId);
}

export async function deletePurchaseBillWithStock(ownerId: string, purchaseId: string) {
  const targetId = String(purchaseId ?? "").trim();
  if (!targetId) {
    throw new Error("Purchase bill ID is required.");
  }

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select()
      .from(purchaseBills)
      .where(and(eq(purchaseBills.id, targetId), eq(purchaseBills.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!existing) return null;

    const recordedReturns = await tx
      .select({ id: purchaseReturns.id })
      .from(purchaseReturns)
      .where(and(eq(purchaseReturns.purchaseId, targetId), eq(purchaseReturns.ownerId, ownerId)))
      .limit(1);
    if (recordedReturns.length > 0) {
      throw new Error("This purchase bill has returns recorded and can no longer be deleted.");
    }

    const lineRows = await tx
      .select()
      .from(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, targetId), eq(purchaseItems.ownerId, ownerId)));

    const deductQtyByItem = new Map<string, number>();
    for (const line of lineRows) {
      if (!line.itemId) continue;
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty > 0) {
        deductQtyByItem.set(line.itemId, -(Math.abs(deductQtyByItem.get(line.itemId) ?? 0) + qty));
      }
    }

    if (deductQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, deductQtyByItem, {
        enforceNonNegativeOnDeduct: true,
      });
    }

    await tx
      .delete(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, targetId), eq(purchaseItems.ownerId, ownerId)));

    const [deleted] = await tx
      .delete(purchaseBills)
      .where(and(eq(purchaseBills.id, targetId), eq(purchaseBills.ownerId, ownerId)))
      .returning();

    if (!deleted) return null;

    await deleteEntryForWith(tx, ownerId, "purchase", targetId);

    return deleted;
  }, ownerId);
}

export async function listPurchaseBills(ownerId: string) {
  const [billsRows, itemRows, returnRows, returnItemRows] = await Promise.all([
    db
      .select()
      .from(purchaseBills)
      .where(eq(purchaseBills.ownerId, ownerId))
      .orderBy(desc(purchaseBills.purchasedAt), desc(purchaseBills.createdAt)),
    db.select().from(purchaseItems).where(eq(purchaseItems.ownerId, ownerId)),
    db.select().from(purchaseReturns).where(eq(purchaseReturns.ownerId, ownerId)),
    db.select().from(purchaseReturnItems).where(eq(purchaseReturnItems.ownerId, ownerId)),
  ]);

  const itemsByPurchase = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    const list = itemsByPurchase.get(it.purchaseId) ?? [];
    list.push(it);
    itemsByPurchase.set(it.purchaseId, list);
  }

  const returnedQtyByPurchaseItem = new Map<string, number>();
  for (const item of returnItemRows) {
    returnedQtyByPurchaseItem.set(
      item.purchaseItemId,
      (returnedQtyByPurchaseItem.get(item.purchaseItemId) ?? 0) + item.quantity,
    );
  }
  const returnedTotalByPurchase = new Map<string, number>();
  const purchaseIdsWithReturns = new Set<string>();
  for (const returned of returnRows) {
    purchaseIdsWithReturns.add(returned.purchaseId);
    returnedTotalByPurchase.set(
      returned.purchaseId,
      round2((returnedTotalByPurchase.get(returned.purchaseId) ?? 0) + num(returned.total)),
    );
  }

  return billsRows.map((b) => {
    const returnedAmount = returnedTotalByPurchase.get(b.id) ?? 0;
    return {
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
      returnedAmount,
      hasReturns: purchaseIdsWithReturns.has(b.id),
      notes: b.notes,
      items: (itemsByPurchase.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        returnedQuantity: returnedQtyByPurchaseItem.get(it.id) ?? 0,
        unitCost: num(it.unitCost),
        lineTotal: num(it.lineTotal),
      })),
    };
  });
}

export async function createPurchaseReturn(
  ownerId: string,
  input: {
    purchaseId: string;
    returnedAt?: string;
    items: { purchaseItemId: string; quantity: number }[];
  },
) {
  if (input.items.length === 0) throw new Error("Select at least one item to return.");

  const returnId = crypto.randomUUID();
  const returnedAt = input.returnedAt || todayISO();

  return await runTx(async (tx) => {
    const [purchase] = await tx
      .select()
      .from(purchaseBills)
      .where(and(eq(purchaseBills.id, input.purchaseId), eq(purchaseBills.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!purchase) throw new Error("Purchase bill not found.");
    if (returnedAt < purchase.purchasedAt) {
      throw new Error("Return date cannot be before the original purchase bill.");
    }

    const originalItems = await tx
      .select()
      .from(purchaseItems)
      .where(and(eq(purchaseItems.purchaseId, purchase.id), eq(purchaseItems.ownerId, ownerId)));
    const priorReturns = await tx
      .select({ id: purchaseReturns.id, total: purchaseReturns.total })
      .from(purchaseReturns)
      .where(and(eq(purchaseReturns.purchaseId, purchase.id), eq(purchaseReturns.ownerId, ownerId)));
    const priorReturnItems =
      priorReturns.length > 0
        ? await tx
            .select({
              purchaseItemId: purchaseReturnItems.purchaseItemId,
              quantity: purchaseReturnItems.quantity,
            })
            .from(purchaseReturnItems)
            .where(
              and(
                eq(purchaseReturnItems.ownerId, ownerId),
                inArray(
                  purchaseReturnItems.returnId,
                  priorReturns.map((row) => row.id),
                ),
              ),
            )
        : [];
    const returnedQtyByPurchaseItem = new Map<string, number>();
    for (const returned of priorReturnItems) {
      returnedQtyByPurchaseItem.set(
        returned.purchaseItemId,
        (returnedQtyByPurchaseItem.get(returned.purchaseItemId) ?? 0) + returned.quantity,
      );
    }

    const itemById = new Map(originalItems.map((item) => [item.id, item]));
    const requestedIds = new Set<string>();
    const selected = input.items.map((requested) => {
      if (requestedIds.has(requested.purchaseItemId)) {
        throw new Error("An invoice item can only be selected once per return.");
      }
      requestedIds.add(requested.purchaseItemId);
      const original = itemById.get(requested.purchaseItemId);
      if (!original) throw new Error("A selected item does not belong to this purchase bill.");
      if (!original.itemId) {
        throw new Error(`"${original.itemName}" is no longer linked to inventory and cannot be returned.`);
      }

      const quantity = Math.floor(Number(requested.quantity) || 0);
      const remaining = original.quantity - (returnedQtyByPurchaseItem.get(original.id) ?? 0);
      if (quantity <= 0 || quantity > remaining) {
        throw new Error(
          `Return quantity for "${original.itemName}" must be between 1 and ${Math.max(0, remaining)}.`,
        );
      }
      return { original, quantity, unitCost: num(original.unitCost) };
    });

    const returnedGross = round2(
      selected.reduce((sum, line) => sum + line.quantity * line.unitCost, 0),
    );
    const subtotal = num(purchase.subtotal);
    const purchaseTotal = num(purchase.total);
    const alreadyReturned = round2(priorReturns.reduce((sum, row) => sum + num(row.total), 0));
    const returnTotal =
      subtotal > 0
        ? Math.min(
            round2(Math.max(0, purchaseTotal - alreadyReturned)),
            round2((returnedGross * purchaseTotal) / subtotal),
          )
        : 0;

    let remainingReturnTotal = returnTotal;
    let remainingGross = returnedGross;
    const lineTotals = selected.map((line, index) => {
      if (index === selected.length - 1) return remainingReturnTotal;
      const gross = line.quantity * line.unitCost;
      const amount =
        remainingGross > 0
          ? Math.min(remainingReturnTotal, round2((remainingReturnTotal * gross) / remainingGross))
          : 0;
      remainingReturnTotal = round2(remainingReturnTotal - amount);
      remainingGross = round2(remainingGross - gross);
      return amount;
    });

    const qtyDeltas = new Map<string, number>();
    for (const { original, quantity } of selected) {
      const itemId = original.itemId!;
      qtyDeltas.set(itemId, (qtyDeltas.get(itemId) ?? 0) - quantity);
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltas, {
      allowInactive: true,
      enforceNonNegativeOnDeduct: true,
    });

    const returnRows = await tx
      .select({ returnNo: purchaseReturns.returnNo })
      .from(purchaseReturns)
      .where(eq(purchaseReturns.ownerId, ownerId));
    const returnNo = allocateNextFormattedCode(
      returnRows.map((row) => row.returnNo),
      "PR",
      4,
    );
    const refundMethod =
      purchase.paymentMethod === "credit"
        ? "credit"
        : purchase.paymentMethod === "bank"
          ? "bank"
          : "cash";

    await tx.insert(purchaseReturns).values({
      id: returnId,
      ownerId,
      returnNo,
      purchaseId: purchase.id,
      supplierName: purchase.supplierName,
      returnedAt,
      refundMethod,
      total: str(returnTotal),
      notes: `Return against ${purchase.purchaseNo}`,
    });
    await tx.insert(purchaseReturnItems).values(
      selected.map(({ original, quantity }, index) => ({
        ownerId,
        returnId,
        purchaseItemId: original.id,
        itemId: original.itemId,
        itemName: original.itemName,
        unit: original.unit,
        quantity,
        unitCost: str(num(original.unitCost)),
        lineTotal: str(lineTotals[index] ?? 0),
      })),
    );
    await postPurchaseReturn(
      ownerId,
      {
        id: returnId,
        returnNo,
        purchaseId: purchase.id,
        purchaseNo: purchase.purchaseNo,
        supplierName: purchase.supplierName,
        total: returnTotal,
        returnedAt,
        refundMethod,
      },
      tx,
    );

    return {
      id: returnId,
      returnNo,
      purchaseId: purchase.id,
      purchaseNo: purchase.purchaseNo,
      supplierName: purchase.supplierName,
      returnedAt,
      refundMethod,
      total: returnTotal,
      items: selected.map(({ original, quantity }, index) => ({
        purchaseItemId: original.id,
        itemName: original.itemName,
        quantity,
        lineTotal: lineTotals[index] ?? 0,
      })),
    };
  }, ownerId);
}

export async function deletePurchaseReturn(ownerId: string, returnId: string) {
  const cleanId = returnId.trim();
  if (!cleanId) return null;

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select({ purchaseId: purchaseReturns.purchaseId })
      .from(purchaseReturns)
      .where(and(eq(purchaseReturns.id, cleanId), eq(purchaseReturns.ownerId, ownerId)))
      .limit(1);
    if (!existing) return null;

    const [purchase] = await tx
      .select({ id: purchaseBills.id })
      .from(purchaseBills)
      .where(
        and(
          eq(purchaseBills.id, existing.purchaseId),
          eq(purchaseBills.ownerId, ownerId),
        ),
      )
      .for("update")
      .limit(1);
    if (!purchase) return null;

    const [returned] = await tx
      .select({ id: purchaseReturns.id, returnNo: purchaseReturns.returnNo })
      .from(purchaseReturns)
      .where(and(eq(purchaseReturns.id, cleanId), eq(purchaseReturns.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!returned) return null;

    const returnedItems = await tx
      .select({
        itemId: purchaseReturnItems.itemId,
        quantity: purchaseReturnItems.quantity,
      })
      .from(purchaseReturnItems)
      .where(
        and(
          eq(purchaseReturnItems.ownerId, ownerId),
          eq(purchaseReturnItems.returnId, returned.id),
        ),
      )
      .orderBy(asc(purchaseReturnItems.id))
      .for("update");

    const stockDeltas = new Map<string, number>();
    for (const item of returnedItems) {
      if (!item.itemId) continue;
      stockDeltas.set(
        item.itemId,
        (stockDeltas.get(item.itemId) ?? 0) + Math.max(0, Math.floor(Number(item.quantity) || 0)),
      );
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, stockDeltas, { allowInactive: true });

    await deleteEntryForWith(tx, ownerId, "purchase_return", returned.id);
    await tx
      .delete(purchaseReturnItems)
      .where(
        and(
          eq(purchaseReturnItems.ownerId, ownerId),
          eq(purchaseReturnItems.returnId, returned.id),
        ),
      );
    const [deleted] = await tx
      .delete(purchaseReturns)
      .where(and(eq(purchaseReturns.id, returned.id), eq(purchaseReturns.ownerId, ownerId)))
      .returning({ id: purchaseReturns.id, returnNo: purchaseReturns.returnNo });

    return deleted ?? null;
  }, ownerId);
}

export async function listPurchaseReturns(ownerId: string) {
  const [returnRows, purchaseRows, returnItemRows] = await Promise.all([
    db
      .select()
      .from(purchaseReturns)
      .where(eq(purchaseReturns.ownerId, ownerId))
      .orderBy(desc(purchaseReturns.returnedAt), desc(purchaseReturns.createdAt)),
    db
      .select({ id: purchaseBills.id, purchaseNo: purchaseBills.purchaseNo })
      .from(purchaseBills)
      .where(eq(purchaseBills.ownerId, ownerId)),
    db
      .select({
        returnId: purchaseReturnItems.returnId,
        itemName: purchaseReturnItems.itemName,
        unit: purchaseReturnItems.unit,
        quantity: purchaseReturnItems.quantity,
      })
      .from(purchaseReturnItems)
      .where(eq(purchaseReturnItems.ownerId, ownerId)),
  ]);
  const purchaseNoById = new Map(purchaseRows.map((purchase) => [purchase.id, purchase.purchaseNo]));
  const itemsByReturnId = new Map<string, typeof returnItemRows>();
  for (const item of returnItemRows) {
    const items = itemsByReturnId.get(item.returnId) ?? [];
    items.push(item);
    itemsByReturnId.set(item.returnId, items);
  }
  return returnRows.map((returned) => ({
    id: returned.id,
    returnNo: returned.returnNo,
    purchaseId: returned.purchaseId,
    purchaseNo: purchaseNoById.get(returned.purchaseId) ?? "",
    supplierName: returned.supplierName,
    returnedAt: returned.returnedAt,
    purchasedAt: returned.returnedAt,
    refundMethod: returned.refundMethod,
    total: num(returned.total),
    subtotal: num(returned.total),
    entryKind: "return",
    notes: returned.notes,
    items: itemsByReturnId.get(returned.id) ?? [],
  }));
}

export async function createSalesBill(
  ownerId: string,
  input: {
    customerName: string;
    customerPhone?: string | null;
    provisionBillId?: string | null;
    soldAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
    discount?: number;
    notes?: string | null;
    deductStock?: boolean;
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

  const shouldDeductStock = input.deductStock ?? true;
  const salesId = crypto.randomUUID();
  const soldAt = input.soldAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));

  const { salesNo, subtotal, total, paidAmount, normalizedLines } = await runTx(async (tx) => {
    const requestedQtyByItem = new Map<string, number>();
    const rawLines: {
      itemId: string;
      quantity: number;
      unitPrice: number;
    }[] = [];

    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitPrice = round2(Number(line.unitPrice) || 0);
      if (qty <= 0) throw new Error("Sold item quantity must be at least 1.");
      if (unitPrice < 0) throw new Error("Sale price cannot be negative.");

      rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
      requestedQtyByItem.set(line.itemId, (requestedQtyByItem.get(line.itemId) ?? 0) + qty);
    }

    const deltas = new Map<string, number>();
    if (shouldDeductStock) {
      for (const [itemId, qty] of requestedQtyByItem.entries()) {
        deltas.set(itemId, -qty);
      }
    }

    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltas, {
      enforceNonNegativeOnDeduct: shouldDeductStock,
    });

    const lines = rawLines.map((line) => {
      const item = itemById.get(line.itemId)!;
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: round2(line.quantity * line.unitPrice),
      };
    });

    const generatedSalesNo = await allocateNextSalesNo(ownerId, tx);
    const sub = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    const tot = Math.max(0, round2(sub - discount));
    const rawPaid =
      input.paidAmount !== undefined
        ? Math.max(0, round2(input.paidAmount))
        : paymentMethod === "credit"
          ? 0
          : tot;
    const paid = Math.min(tot, rawPaid);

    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo: generatedSalesNo,
      provisionBillId: input.provisionBillId ?? null,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      soldAt,
      paymentMethod,
      paidAmount: str(paid),
      subtotal: str(sub),
      discount: str(discount),
      total: str(tot),
      notes: input.notes?.trim() || null,
    });

    await tx.insert(salesItems).values(
      lines.map((l) => ({
        ownerId,
        salesId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str(l.unitPrice),
        lineTotal: str(l.lineTotal),
      })),
    );

    await postSale(
      ownerId,
      {
        id: salesId,
        salesNo: generatedSalesNo,
        customerName,
        total: tot,
        paidAmount: paid,
        soldAt,
        paymentMethod,
      },
      tx,
    );

    return {
      salesNo: generatedSalesNo,
      subtotal: sub,
      total: tot,
      paidAmount: paid,
      normalizedLines: lines,
    };
  }, ownerId);

  return {
    id: salesId,
    salesNo,
    provisionBillId: input.provisionBillId ?? null,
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

export async function createProvisionBill(
  ownerId: string,
  input: {
    patientId?: string | null;
    admissionId?: string | null;
    customerCode?: string | null;
    customerName: string;
    customerPhone?: string | null;
    provisionedAt?: string;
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
  if (!customerName) throw new Error("Customer or patient name is required.");
  if (!input.items || input.items.length === 0) {
    throw new Error("Add at least one item to transfer to a provision bill.");
  }

  const provisionId = crypto.randomUUID();
  const provisionedAt = input.provisionedAt || todayISO();
  const paymentMethod = input.paymentMethod ?? "cash";
  const discount = Math.max(0, round2(input.discount ?? 0));

  return await runTx(async (tx) => {
    const requestedQtyByItem = new Map<string, number>();
    const rawLines: {
      itemId: string;
      quantity: number;
      unitPrice: number;
    }[] = [];

    for (const line of input.items) {
      const qty = Math.floor(Number(line.quantity) || 0);
      const unitPrice = round2(Number(line.unitPrice) || 0);
      if (qty <= 0) throw new Error("Item quantity must be at least 1.");
      if (unitPrice < 0) throw new Error("Price cannot be negative.");

      rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
      requestedQtyByItem.set(line.itemId, (requestedQtyByItem.get(line.itemId) ?? 0) + qty);
    }

    const deltas = new Map<string, number>();
    for (const [itemId, qty] of requestedQtyByItem.entries()) {
      deltas.set(itemId, -qty);
    }

    const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltas, {
      enforceNonNegativeOnDeduct: true,
    });

    const resolvedPatientId: string | null = input.patientId ?? null;
    let resolvedAdmissionId: string | null = input.admissionId ?? null;
    let resolvedCustomerCode: string | null = input.customerCode?.trim() || null;

    if (resolvedPatientId) {
      const [p] = await tx
        .select()
        .from(patients)
        .where(and(eq(patients.id, resolvedPatientId), eq(patients.ownerId, ownerId)))
        .limit(1);
      if (p && !resolvedCustomerCode) {
        resolvedCustomerCode = p.code;
      }
      if (!resolvedAdmissionId) {
        const [activeAdm] = await tx
          .select({ id: admissions.id })
          .from(admissions)
          .where(
            and(
              eq(admissions.ownerId, ownerId),
              eq(admissions.patientId, resolvedPatientId),
              eq(admissions.status, "active"),
            ),
          )
          .limit(1);
        if (activeAdm) resolvedAdmissionId = activeAdm.id;
      }
    }

    const normalizedLines = rawLines.map((line) => {
      const item = itemById.get(line.itemId)!;
      return {
        itemId: item.id,
        itemName: item.name,
        unit: item.unit,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        lineTotal: round2(line.quantity * line.unitPrice),
      };
    });

    const provisionNo = await allocateNextProvisionNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const total = Math.max(0, round2(subtotal - discount));
    const paidAmount = Math.min(total, Math.max(0, round2(input.paidAmount ?? 0)));

    await tx.insert(provisionBills).values({
      id: provisionId,
      ownerId,
      patientId: resolvedPatientId,
      admissionId: resolvedAdmissionId,
      provisionNo,
      customerCode: resolvedCustomerCode,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      provisionedAt,
      paymentMethod,
      paidAmount: str(paidAmount),
      subtotal: str(subtotal),
      discount: str(discount),
      total: str(total),
      notes: input.notes?.trim() || null,
      status: "open",
    });

    await tx.insert(provisionBillItems).values(
      normalizedLines.map((l) => ({
        ownerId,
        provisionBillId: provisionId,
        itemId: l.itemId,
        itemName: l.itemName,
        unit: l.unit,
        quantity: l.quantity,
        unitPrice: str(l.unitPrice),
        lineTotal: str(l.lineTotal),
      })),
    );

    return {
      id: provisionId,
      provisionNo,
      patientId: resolvedPatientId,
      admissionId: resolvedAdmissionId,
      customerCode: resolvedCustomerCode,
      customerName,
      customerPhone: input.customerPhone?.trim() || null,
      provisionedAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      status: "open" as const,
      items: normalizedLines,
    };
  }, ownerId);
}

export async function updateProvisionBillWithStock(
  ownerId: string,
  input: {
    provisionBillId: string;
    customerName?: string;
    customerPhone?: string | null;
    provisionedAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
    discount?: number;
    notes?: string | null;
    items?: {
      itemId: string;
      quantity: number;
      unitPrice: number;
    }[];
  },
) {
  const targetId = String(input.provisionBillId ?? "").trim();
  if (!targetId) {
    throw new Error("Provision bill ID is required.");
  }

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select()
      .from(provisionBills)
      .where(and(eq(provisionBills.id, targetId), eq(provisionBills.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!existing) return null;
    if (existing.status === "issued" || existing.issuedSalesBillId) {
      throw new Error(
        `Provision bill ${existing.provisionNo} has already been issued or consolidated and cannot be edited.`,
      );
    }

    const existingItems = await tx
      .select()
      .from(provisionBillItems)
      .where(
        and(
          eq(provisionBillItems.provisionBillId, targetId),
          eq(provisionBillItems.ownerId, ownerId),
        ),
      );

    let subtotal = round2(num(existing.subtotal));
    let normalizedLines = existingItems.map((it) => ({
      id: it.id,
      itemId: it.itemId,
      itemName: it.itemName,
      unit: it.unit,
      quantity: it.quantity,
      unitPrice: num(it.unitPrice),
      lineTotal: num(it.lineTotal),
    }));

    if (input.items) {
      if (input.items.length === 0) {
        throw new Error("Add at least one item to the provision bill.");
      }

      const oldQtyByItem = new Map<string, number>();
      for (const oldItem of existingItems) {
        if (!oldItem.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(oldItem.quantity) || 0));
        if (qty > 0) {
          oldQtyByItem.set(oldItem.itemId, (oldQtyByItem.get(oldItem.itemId) ?? 0) + qty);
        }
      }

      const newQtyByItem = new Map<string, number>();
      const rawLines: { itemId: string; quantity: number; unitPrice: number }[] = [];

      for (const line of input.items) {
        const qty = Math.floor(Number(line.quantity) || 0);
        const unitPrice = round2(Number(line.unitPrice) || 0);
        if (qty <= 0) throw new Error("Item quantity must be at least 1.");
        if (unitPrice < 0) throw new Error("Price cannot be negative.");

        rawLines.push({ itemId: line.itemId, quantity: qty, unitPrice });
        newQtyByItem.set(line.itemId, (newQtyByItem.get(line.itemId) ?? 0) + qty);
      }

      const allItemIds = new Set([...oldQtyByItem.keys(), ...newQtyByItem.keys()]);
      const deltasByItem = new Map<string, number>();
      for (const itemId of allItemIds) {
        const delta = (oldQtyByItem.get(itemId) ?? 0) - (newQtyByItem.get(itemId) ?? 0);
        if (delta !== 0) {
          deltasByItem.set(itemId, delta);
        }
      }

      const itemById = await lockCatalogAndAdjustStockWith(tx, ownerId, deltasByItem, {
        enforceNonNegativeOnDeduct: true,
      });

      normalizedLines = rawLines.map((line) => {
        const catalogItem = itemById.get(line.itemId);
        const oldMatch = existingItems.find((e) => e.itemId === line.itemId);
        const itemName = catalogItem?.name ?? oldMatch?.itemName ?? "Item";
        const unit = catalogItem?.unit ?? oldMatch?.unit ?? "pcs";
        return {
          id: crypto.randomUUID(),
          itemId: line.itemId,
          itemName,
          unit,
          quantity: line.quantity,
          unitPrice: line.unitPrice,
          lineTotal: round2(line.quantity * line.unitPrice),
        };
      });

      await tx
        .delete(provisionBillItems)
        .where(
          and(
            eq(provisionBillItems.provisionBillId, targetId),
            eq(provisionBillItems.ownerId, ownerId),
          ),
        );

      await tx.insert(provisionBillItems).values(
        normalizedLines.map((l) => ({
          id: l.id,
          ownerId,
          provisionBillId: targetId,
          itemId: l.itemId,
          itemName: l.itemName,
          unit: l.unit,
          quantity: l.quantity,
          unitPrice: str(l.unitPrice),
          lineTotal: str(l.lineTotal),
        })),
      );

      subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    }

    const nextCustomerName =
      input.customerName !== undefined ? input.customerName.trim() : existing.customerName;
    if (!nextCustomerName) {
      throw new Error("Customer or patient name is required.");
    }

    const nextDiscount =
      input.discount !== undefined
        ? Math.max(0, round2(input.discount))
        : Math.max(0, round2(num(existing.discount)));
    const nextTotal = Math.max(0, round2(subtotal - nextDiscount));

    const rawPaid =
      input.paidAmount !== undefined
        ? Math.max(0, round2(input.paidAmount))
        : Math.max(0, round2(num(existing.paidAmount)));
    const nextPaidAmount = Math.min(nextTotal, rawPaid);

    const nextPaymentMethod = input.paymentMethod ?? existing.paymentMethod;
    const nextProvisionedAt = input.provisionedAt || existing.provisionedAt;
    const nextCustomerPhone =
      input.customerPhone !== undefined
        ? input.customerPhone?.trim() || null
        : existing.customerPhone;
    const nextNotes =
      input.notes !== undefined ? input.notes?.trim() || null : existing.notes;

    const [updated] = await tx
      .update(provisionBills)
      .set({
        customerName: nextCustomerName,
        customerPhone: nextCustomerPhone,
        provisionedAt: nextProvisionedAt,
        paymentMethod: nextPaymentMethod,
        paidAmount: str(nextPaidAmount),
        subtotal: str(subtotal),
        discount: str(nextDiscount),
        total: str(nextTotal),
        notes: nextNotes,
        updatedAt: new Date(),
      })
      .where(and(eq(provisionBills.id, targetId), eq(provisionBills.ownerId, ownerId)))
      .returning();

    if (!updated) return null;

    return {
      id: updated.id,
      provisionNo: updated.provisionNo,
      patientId: updated.patientId,
      admissionId: updated.admissionId,
      customerCode: updated.customerCode,
      customerName: updated.customerName,
      customerPhone: updated.customerPhone,
      provisionedAt: updated.provisionedAt,
      paymentMethod: updated.paymentMethod,
      subtotal,
      discount: nextDiscount,
      total: nextTotal,
      paidAmount: nextPaidAmount,
      dueAmount: dueOf(nextTotal, nextPaidAmount),
      notes: updated.notes,
      status: (updated.status === "issued" ? "issued" : "open") as "open" | "issued",
      items: normalizedLines,
    };
  }, ownerId);
}

export async function deleteProvisionBillWithStock(ownerId: string, provisionBillId: string) {
  const targetId = String(provisionBillId ?? "").trim();
  if (!targetId) {
    throw new Error("Provision bill ID is required.");
  }

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select()
      .from(provisionBills)
      .where(and(eq(provisionBills.id, targetId), eq(provisionBills.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!existing) return null;
    if (existing.status === "issued" || existing.issuedSalesBillId) {
      throw new Error(
        `Provision bill ${existing.provisionNo} has already been issued or consolidated into a sales bill. Delete the sales bill first if you need to reverse it.`,
      );
    }

    const lineRows = await tx
      .select()
      .from(provisionBillItems)
      .where(
        and(
          eq(provisionBillItems.provisionBillId, targetId),
          eq(provisionBillItems.ownerId, ownerId),
        ),
      );

    const restoreQtyByItem = new Map<string, number>();
    for (const line of lineRows) {
      if (!line.itemId) continue;
      const qty = Math.max(0, Math.floor(Number(line.quantity) || 0));
      if (qty > 0) {
        restoreQtyByItem.set(line.itemId, (restoreQtyByItem.get(line.itemId) ?? 0) + qty);
      }
    }

    await tx
      .delete(provisionBillItems)
      .where(
        and(
          eq(provisionBillItems.provisionBillId, targetId),
          eq(provisionBillItems.ownerId, ownerId),
        ),
      );

    const [deleted] = await tx
      .delete(provisionBills)
      .where(and(eq(provisionBills.id, targetId), eq(provisionBills.ownerId, ownerId)))
      .returning();

    if (!deleted) return null;

    if (restoreQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, restoreQtyByItem, {
        enforceNonNegativeOnDeduct: false,
      });
    }

    return deleted;
  }, ownerId);
}

export async function listProvisionBills(
  ownerId: string,
  opts?: { role?: string },
) {
  const isStaff = opts?.role === "staff";

  const [rows, itemRows] = await Promise.all([
    db
      .select()
      .from(provisionBills)
      .where(
        and(
          eq(provisionBills.ownerId, ownerId),
          ...(isStaff
            ? [
                eq(provisionBills.status, "open"),
                isNull(provisionBills.issuedSalesBillId),
              ]
            : []),
        ),
      )
      .orderBy(desc(provisionBills.provisionedAt), desc(provisionBills.createdAt)),
    db
      .select()
      .from(provisionBillItems)
      .where(eq(provisionBillItems.ownerId, ownerId)),
  ]);

  const visibleIds = new Set(rows.map((r) => r.id));
  const itemsByProvision = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    if (!visibleIds.has(it.provisionBillId)) continue;
    const list = itemsByProvision.get(it.provisionBillId) ?? [];
    list.push(it);
    itemsByProvision.set(it.provisionBillId, list);
  }

  return rows.map((b) => {
    const total = num(b.total);
    const paidAmount = num(b.paidAmount);
    return {
      id: b.id,
      provisionNo: b.provisionNo,
      patientId: b.patientId,
      admissionId: b.admissionId,
      customerCode: b.customerCode,
      customerName: b.customerName,
      customerPhone: b.customerPhone,
      provisionedAt: b.provisionedAt,
      paymentMethod: b.paymentMethod,
      subtotal: num(b.subtotal),
      discount: num(b.discount),
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes: b.notes,
      status: (b.status === "issued" ? "issued" : "open") as "open" | "issued",
      issuedSalesBillId: b.issuedSalesBillId,
      issuedAt: b.issuedAt ? toIsoOrNow(b.issuedAt) : null,
      items: (itemsByProvision.get(b.id) ?? []).map((it) => ({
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

export async function issueSalesBillFromProvision(
  ownerId: string,
  input: {
    provisionBillId: string;
    soldAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
  },
) {
  const salesId = crypto.randomUUID();
  const soldAt = input.soldAt || todayISO();

  return await runTx(async (tx) => {
    const [prov] = await tx
      .select()
      .from(provisionBills)
      .where(and(eq(provisionBills.id, input.provisionBillId), eq(provisionBills.ownerId, ownerId)))
      .for("update")
      .limit(1);

    if (!prov) {
      throw new Error("Provision bill not found.");
    }
    if (prov.status === "issued" || prov.issuedSalesBillId) {
      throw new Error("Sales bill has already been issued for this provision bill.");
    }

    const provItems = await tx
      .select()
      .from(provisionBillItems)
      .where(
        and(
          eq(provisionBillItems.provisionBillId, prov.id),
          eq(provisionBillItems.ownerId, ownerId),
        ),
      );

    const normalizedLines = provItems.map((it) => {
      const qty = Math.max(1, Number(it.quantity) || 1);
      const unitPrice = Math.max(0, round2(num(it.unitPrice)));
      const lineTotal = round2(num(it.lineTotal) || qty * unitPrice);
      return {
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: qty,
        unitPrice,
        lineTotal,
      };
    });

    if (normalizedLines.length === 0) {
      throw new Error("Provision bill has no items to issue.");
    }

    const salesNo = await allocateNextSalesNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const discount = Math.max(0, round2(num(prov.discount)));
    const total = Math.max(0, round2(subtotal - discount));
    const paymentMethod =
      input.paymentMethod ??
      (prov.paymentMethod === "bank" || prov.paymentMethod === "credit"
        ? prov.paymentMethod
        : "cash");
    const rawPaid =
      input.paidAmount !== undefined
        ? Math.max(0, round2(input.paidAmount))
        : paymentMethod === "credit"
          ? 0
          : total;
    const paidAmount = Math.min(total, rawPaid);
    const notes = prov.notes
      ? `${prov.notes} (From ${prov.provisionNo})`
      : `Issued from provision bill ${prov.provisionNo}`;

    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      provisionBillId: prov.id,
      customerName: prov.customerName,
      customerPhone: prov.customerPhone ?? null,
      soldAt,
      paymentMethod,
      paidAmount: str(paidAmount),
      subtotal: str(subtotal),
      discount: str(discount),
      total: str(total),
      notes,
    });

    await tx.insert(salesItems).values(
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
    );

    const [updatedProv] = await tx
      .update(provisionBills)
      .set({
        status: "issued",
        issuedSalesBillId: salesId,
        issuedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(provisionBills.id, prov.id),
          eq(provisionBills.ownerId, ownerId),
          eq(provisionBills.status, "open"),
        ),
      )
      .returning({ id: provisionBills.id });

    if (!updatedProv) {
      throw new Error("Provision bill was already issued concurrently.");
    }

    const salesBillPayload = {
      id: salesId,
      salesNo,
      provisionBillId: prov.id,
      customerName: prov.customerName,
      customerPhone: prov.customerPhone ?? null,
      soldAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes,
      items: normalizedLines,
    };

    await postSale(
      ownerId,
      {
        id: salesBillPayload.id,
        salesNo: salesBillPayload.salesNo,
        customerName: salesBillPayload.customerName,
        total: salesBillPayload.total,
        paidAmount: salesBillPayload.paidAmount,
        soldAt: salesBillPayload.soldAt,
        paymentMethod: salesBillPayload.paymentMethod,
      },
      tx,
    );

    return {
      provisionBillId: prov.id,
      provisionNo: prov.provisionNo,
      salesBill: salesBillPayload,
    };
  }, ownerId);
}

const CONSOLIDATED_TAG_PREFIX = "[CONSOLIDATED_PROVISIONS:";
const CONSOLIDATED_TAG_SUFFIX = "]";

function buildConsolidatedNotes(
  provisionNos: string[],
  provisionIds: string[],
  customNotes?: string | null,
): string {
  const marker = `${CONSOLIDATED_TAG_PREFIX}${provisionIds.join(",")}${CONSOLIDATED_TAG_SUFFIX}`;
  const base =
    customNotes?.trim() ||
    `Consolidated from provision bills ${provisionNos.join(", ")}`;
  return base.includes(CONSOLIDATED_TAG_PREFIX) ? base : `${base} ${marker}`;
}

function extractConsolidatedProvisionIds(notes: string | null | undefined): string[] {
  if (!notes) return [];
  const start = notes.indexOf(CONSOLIDATED_TAG_PREFIX);
  if (start < 0) return [];
  const end = notes.indexOf(CONSOLIDATED_TAG_SUFFIX, start + CONSOLIDATED_TAG_PREFIX.length);
  if (end < 0) return [];
  return notes
    .slice(start + CONSOLIDATED_TAG_PREFIX.length, end)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Consolidates one or more open provision bills (with stock already deducted on creation)
 * into a single customer sales bill without touching patient discharge or stock again.
 */
export async function consolidateBill(
  ownerId: string,
  input: {
    provisionBillIds: string[];
    customerName?: string | null;
    customerPhone?: string | null;
    soldAt?: string;
    paymentMethod?: "cash" | "bank" | "credit";
    paidAmount?: number;
    discount?: number;
    notes?: string | null;
  },
) {
  const uniqueIds = Array.from(
    new Set((input.provisionBillIds ?? []).map((id) => String(id).trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0) {
    throw new Error("Select at least one open provision bill to consolidate.");
  }

  const salesId = crypto.randomUUID();
  const soldAt = input.soldAt || todayISO();

  return await runTx(async (tx) => {
    const [provs, allProvItems] = await Promise.all([
      tx
        .select()
        .from(provisionBills)
        .where(and(eq(provisionBills.ownerId, ownerId), inArray(provisionBills.id, uniqueIds)))
        .for("update"),
      tx
        .select()
        .from(provisionBillItems)
        .where(
          and(
            eq(provisionBillItems.ownerId, ownerId),
            inArray(provisionBillItems.provisionBillId, uniqueIds),
          ),
        ),
    ]);

    const provById = new Map(provs.map((p) => [p.id, p]));
    const orderedProvs = uniqueIds
      .map((id) => provById.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    if (orderedProvs.length !== uniqueIds.length) {
      throw new Error("One or more selected provision bills could not be found.");
    }

    for (const p of orderedProvs) {
      if (p.status === "issued" || p.issuedSalesBillId) {
        throw new Error(
          `Provision bill ${p.provisionNo} has already been issued or consolidated into a sales bill.`,
        );
      }
    }

    const mergedLinesMap = new Map<
      string,
      {
        itemId: string | null;
        itemName: string;
        unit: string;
        quantity: number;
        lineTotal: number;
      }
    >();

    for (const it of allProvItems) {
      const qty = Math.max(1, Math.floor(Number(it.quantity) || 1));
      const unitPrice = Math.max(0, round2(num(it.unitPrice)));
      const lineTotal = round2(num(it.lineTotal) || qty * unitPrice);
      const key = `${it.itemId ?? "custom"}::${it.itemName.trim().toLowerCase()}::${it.unit.trim().toLowerCase()}::${unitPrice.toFixed(2)}`;

      const existing = mergedLinesMap.get(key);
      if (existing) {
        existing.quantity += qty;
        existing.lineTotal = round2(existing.lineTotal + lineTotal);
      } else {
        mergedLinesMap.set(key, {
          itemId: it.itemId ?? null,
          itemName: it.itemName,
          unit: it.unit || "pcs",
          quantity: qty,
          lineTotal,
        });
      }
    }

    const normalizedLines = [...mergedLinesMap.values()].map((l) => ({
      itemId: l.itemId,
      itemName: l.itemName,
      unit: l.unit,
      quantity: l.quantity,
      unitPrice: l.quantity > 0 ? round2(l.lineTotal / l.quantity) : 0,
      lineTotal: l.lineTotal,
    }));

    if (normalizedLines.length === 0) {
      throw new Error("Selected provision bills have no items to consolidate.");
    }

    const primaryProv = orderedProvs[0];
    const customerName = (
      input.customerName?.trim() ||
      primaryProv.customerName ||
      ""
    ).trim();
    if (!customerName) {
      throw new Error("Customer name is required to issue a consolidated sales bill.");
    }

    const customerPhone =
      input.customerPhone?.trim() ||
      orderedProvs.find((p) => Boolean(p.customerPhone?.trim()))?.customerPhone?.trim() ||
      null;

    const salesNo = await allocateNextSalesNo(ownerId, tx);
    const subtotal = round2(normalizedLines.reduce((s, l) => s + l.lineTotal, 0));
    const provisionDiscounts = round2(
      orderedProvs.reduce((s, p) => s + Math.max(0, round2(num(p.discount))), 0),
    );
    const discount =
      input.discount !== undefined
        ? Math.max(0, round2(input.discount))
        : provisionDiscounts;
    const total = Math.max(0, round2(subtotal - discount));

    const paymentMethod =
      input.paymentMethod ??
      (primaryProv.paymentMethod === "bank" || primaryProv.paymentMethod === "credit"
        ? primaryProv.paymentMethod
        : "cash");

    const priorPaid = round2(
      orderedProvs.reduce((s, p) => s + Math.max(0, round2(num(p.paidAmount))), 0),
    );
    const rawPaid =
      input.paidAmount !== undefined
        ? Math.max(0, round2(input.paidAmount))
        : paymentMethod === "credit"
          ? Math.min(total, priorPaid)
          : total;
    const paidAmount = Math.min(total, rawPaid);

    const provisionNos = orderedProvs.map((p) => p.provisionNo);
    const notes = buildConsolidatedNotes(provisionNos, uniqueIds, input.notes);

    await tx.insert(salesBills).values({
      id: salesId,
      ownerId,
      salesNo,
      provisionBillId: uniqueIds.length === 1 ? primaryProv.id : null,
      customerName,
      customerPhone,
      soldAt,
      paymentMethod,
      paidAmount: str(paidAmount),
      subtotal: str(subtotal),
      discount: str(discount),
      total: str(total),
      notes,
    });

    await tx.insert(salesItems).values(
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
    );

    const updatedProvs = await tx
      .update(provisionBills)
      .set({
        status: "issued",
        issuedSalesBillId: salesId,
        issuedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(provisionBills.ownerId, ownerId),
          inArray(provisionBills.id, uniqueIds),
          eq(provisionBills.status, "open"),
        ),
      )
      .returning({ id: provisionBills.id });

    if (updatedProvs.length !== uniqueIds.length) {
      throw new Error(
        "One or more selected provision bills were already consolidated or issued concurrently.",
      );
    }

    const consolidatedResult = {
      id: salesId,
      salesNo,
      provisionBillIds: uniqueIds,
      provisionNos,
      consolidatedCount: uniqueIds.length,
      customerName,
      customerPhone,
      soldAt,
      paymentMethod,
      subtotal,
      discount,
      total,
      paidAmount,
      dueAmount: dueOf(total, paidAmount),
      notes,
      items: normalizedLines,
    };

    await postSale(
      ownerId,
      {
        id: consolidatedResult.id,
        salesNo: consolidatedResult.salesNo,
        customerName: consolidatedResult.customerName,
        total: consolidatedResult.total,
        paidAmount: consolidatedResult.paidAmount,
        soldAt: consolidatedResult.soldAt,
        paymentMethod: consolidatedResult.paymentMethod,
      },
      tx,
    );

    return consolidatedResult;
  }, ownerId);
}

export const consolidateProvisionBills = consolidateBill;

export async function createSalesReturn(
  ownerId: string,
  input: {
    salesId: string;
    returnedAt?: string;
    notes?: string | null;
    items: { salesItemId: string; quantity: number }[];
  },
) {
  if (input.items.length === 0) throw new Error("Select at least one item to return.");

  const returnId = crypto.randomUUID();
  const returnedAt = input.returnedAt || todayISO();

  return await runTx(async (tx) => {
    const [sale] = await tx
      .select()
      .from(salesBills)
      .where(and(eq(salesBills.id, input.salesId), eq(salesBills.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!sale) throw new Error("Sales bill not found.");
    if (returnedAt < sale.soldAt) {
      throw new Error("Return date cannot be before the original sales bill.");
    }

    const originalItems = await tx
      .select()
      .from(salesItems)
      .where(and(eq(salesItems.salesId, sale.id), eq(salesItems.ownerId, ownerId)));
    const priorReturns = await tx
      .select({ id: salesReturns.id, total: salesReturns.total })
      .from(salesReturns)
      .where(and(eq(salesReturns.salesId, sale.id), eq(salesReturns.ownerId, ownerId)));
    const priorReturnItems =
      priorReturns.length > 0
        ? await tx
            .select({
              salesItemId: salesReturnItems.salesItemId,
              quantity: salesReturnItems.quantity,
            })
            .from(salesReturnItems)
            .where(
              and(
                eq(salesReturnItems.ownerId, ownerId),
                inArray(
                  salesReturnItems.returnId,
                  priorReturns.map((r) => r.id),
                ),
              ),
            )
        : [];

    const returnedQtyBySaleItem = new Map<string, number>();
    for (const returned of priorReturnItems) {
      returnedQtyBySaleItem.set(
        returned.salesItemId,
        (returnedQtyBySaleItem.get(returned.salesItemId) ?? 0) + returned.quantity,
      );
    }

    const saleItemById = new Map(originalItems.map((item) => [item.id, item]));
    const requestedIds = new Set<string>();
    const selected = input.items.map((requested) => {
      if (requestedIds.has(requested.salesItemId)) {
        throw new Error("An invoice item can only be selected once per return.");
      }
      requestedIds.add(requested.salesItemId);
      const original = saleItemById.get(requested.salesItemId);
      if (!original) throw new Error("A selected item does not belong to this sales bill.");
      if (!original.itemId) {
        throw new Error(`"${original.itemName}" is no longer linked to inventory and cannot be returned.`);
      }

      const quantity = Math.floor(Number(requested.quantity) || 0);
      const remaining =
        original.quantity - (returnedQtyBySaleItem.get(original.id) ?? 0);
      if (quantity <= 0 || quantity > remaining) {
        throw new Error(
          `Return quantity for "${original.itemName}" must be between 1 and ${Math.max(0, remaining)}.`,
        );
      }
      return { original, quantity, unitPrice: num(original.unitPrice) };
    });

    const returnedGross = round2(
      selected.reduce((sum, line) => sum + line.quantity * line.unitPrice, 0),
    );
    const subtotal = num(sale.subtotal);
    const saleTotal = num(sale.total);
    const alreadyReturned = round2(priorReturns.reduce((sum, row) => sum + num(row.total), 0));
    const returnTotal =
      subtotal > 0
        ? Math.min(
            round2(Math.max(0, saleTotal - alreadyReturned)),
            round2((returnedGross * saleTotal) / subtotal),
          )
        : 0;

    let remainingReturnTotal = returnTotal;
    let remainingGross = returnedGross;
    const lineTotals = selected.map((line, index) => {
      if (index === selected.length - 1) return remainingReturnTotal;
      const gross = line.quantity * line.unitPrice;
      const amount =
        remainingGross > 0
          ? Math.min(remainingReturnTotal, round2((remainingReturnTotal * gross) / remainingGross))
          : 0;
      remainingReturnTotal = round2(remainingReturnTotal - amount);
      remainingGross = round2(remainingGross - gross);
      return amount;
    });

    const qtyDeltas = new Map<string, number>();
    for (const { original, quantity } of selected) {
      const itemId = original.itemId!;
      qtyDeltas.set(itemId, (qtyDeltas.get(itemId) ?? 0) + quantity);
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, qtyDeltas, { allowInactive: true });

    const returnRows = await tx
      .select({ returnNo: salesReturns.returnNo })
      .from(salesReturns)
      .where(eq(salesReturns.ownerId, ownerId));
    const returnNo = allocateNextFormattedCode(
      returnRows.map((row) => row.returnNo.replace(/^RET[-_]?/i, "SR-")),
      "SR",
      3,
    );
    const refundMethod =
      sale.paymentMethod === "credit"
        ? "credit"
        : sale.paymentMethod === "bank"
          ? "bank"
          : "cash";

    await tx.insert(salesReturns).values({
      id: returnId,
      ownerId,
      returnNo,
      salesId: sale.id,
      customerName: sale.customerName,
      returnedAt,
      refundMethod,
      total: str(returnTotal),
      notes: input.notes?.trim() || `Return against ${sale.salesNo}`,
    });
    await tx.insert(salesReturnItems).values(
      selected.map(({ original, quantity }, index) => ({
        ownerId,
        returnId,
        salesItemId: original.id,
        itemId: original.itemId,
        itemName: original.itemName,
        unit: original.unit,
        quantity,
        unitPrice: str(num(original.unitPrice)),
        lineTotal: str(lineTotals[index] ?? 0),
      })),
    );
    await postSalesReturn(
      ownerId,
      {
        id: returnId,
        returnNo,
        salesNo: sale.salesNo,
        customerName: sale.customerName,
        total: returnTotal,
        returnedAt,
        refundMethod,
      },
      tx,
    );

    return {
      id: returnId,
      returnNo,
      salesId: sale.id,
      salesNo: sale.salesNo,
      customerName: sale.customerName,
      returnedAt,
      refundMethod,
      total: returnTotal,
      items: selected.map(({ original, quantity }, index) => ({
        salesItemId: original.id,
        itemName: original.itemName,
        quantity,
        lineTotal: lineTotals[index] ?? 0,
      })),
    };
  }, ownerId);
}

export async function deleteSalesReturn(ownerId: string, returnId: string) {
  const cleanId = returnId.trim();
  if (!cleanId) return null;

  return await runTx(async (tx) => {
    const [existing] = await tx
      .select({ salesId: salesReturns.salesId })
      .from(salesReturns)
      .where(and(eq(salesReturns.id, cleanId), eq(salesReturns.ownerId, ownerId)))
      .limit(1);
    if (!existing) return null;

    const [sale] = await tx
      .select({ id: salesBills.id })
      .from(salesBills)
      .where(and(eq(salesBills.id, existing.salesId), eq(salesBills.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!sale) return null;

    const [returned] = await tx
      .select({ id: salesReturns.id, returnNo: salesReturns.returnNo })
      .from(salesReturns)
      .where(and(eq(salesReturns.id, cleanId), eq(salesReturns.ownerId, ownerId)))
      .for("update")
      .limit(1);
    if (!returned) return null;

    const returnedItems = await tx
      .select({
        itemId: salesReturnItems.itemId,
        quantity: salesReturnItems.quantity,
      })
      .from(salesReturnItems)
      .where(
        and(
          eq(salesReturnItems.ownerId, ownerId),
          eq(salesReturnItems.returnId, returned.id),
        ),
      )
      .orderBy(asc(salesReturnItems.id))
      .for("update");

    const stockDeltas = new Map<string, number>();
    for (const item of returnedItems) {
      if (!item.itemId) continue;
      stockDeltas.set(
        item.itemId,
        (stockDeltas.get(item.itemId) ?? 0) - Math.max(0, Math.floor(Number(item.quantity) || 0)),
      );
    }
    await lockCatalogAndAdjustStockWith(tx, ownerId, stockDeltas, {
      allowInactive: true,
      enforceNonNegativeOnDeduct: true,
    });

    await deleteEntryForWith(tx, ownerId, "sales_return", returned.id);
    await tx
      .delete(salesReturnItems)
      .where(
        and(
          eq(salesReturnItems.ownerId, ownerId),
          eq(salesReturnItems.returnId, returned.id),
        ),
      );
    const [deleted] = await tx
      .delete(salesReturns)
      .where(and(eq(salesReturns.id, returned.id), eq(salesReturns.ownerId, ownerId)))
      .returning({ id: salesReturns.id, returnNo: salesReturns.returnNo });

    return deleted ?? null;
  }, ownerId);
}

export async function listSalesBills(ownerId: string) {
  const [billsRows, itemRows, returnRows, returnItemRows] = await Promise.all([
    db
      .select()
      .from(salesBills)
      .where(eq(salesBills.ownerId, ownerId))
      .orderBy(desc(salesBills.soldAt), desc(salesBills.createdAt)),
    db.select().from(salesItems).where(eq(salesItems.ownerId, ownerId)),
    db.select().from(salesReturns).where(eq(salesReturns.ownerId, ownerId)),
    db.select().from(salesReturnItems).where(eq(salesReturnItems.ownerId, ownerId)),
  ]);

  const itemsBySale = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    const list = itemsBySale.get(it.salesId) ?? [];
    list.push(it);
    itemsBySale.set(it.salesId, list);
  }

  const returnItemsBySalesItem = new Map<string, number>();
  for (const item of returnItemRows) {
    returnItemsBySalesItem.set(
      item.salesItemId,
      (returnItemsBySalesItem.get(item.salesItemId) ?? 0) + item.quantity,
    );
  }
  const returnTotalsBySale = new Map<string, number>();
  for (const returned of returnRows) {
    returnTotalsBySale.set(
      returned.salesId,
      round2((returnTotalsBySale.get(returned.salesId) ?? 0) + num(returned.total)),
    );
  }

  return billsRows.map((b) => {
    const total = num(b.total);
    const paidAmount = num(b.paidAmount);
    const returnedAmount = returnTotalsBySale.get(b.id) ?? 0;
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
      dueAmount: dueOf(Math.max(0, total - returnedAmount), paidAmount),
      returnedAmount,
      notes: b.notes,
      items: (itemsBySale.get(b.id) ?? []).map((it) => ({
        id: it.id,
        itemId: it.itemId,
        itemName: it.itemName,
        unit: it.unit,
        quantity: it.quantity,
        returnedQuantity: returnItemsBySalesItem.get(it.id) ?? 0,
        unitPrice: num(it.unitPrice),
        lineTotal: num(it.lineTotal),
      })),
    };
  });
}

export async function listSalesReturns(ownerId: string) {
  const [returnRows, saleRows, returnItemRows] = await Promise.all([
    db
      .select()
      .from(salesReturns)
      .where(eq(salesReturns.ownerId, ownerId))
      .orderBy(desc(salesReturns.returnedAt), desc(salesReturns.createdAt)),
    db
      .select({ id: salesBills.id, salesNo: salesBills.salesNo })
      .from(salesBills)
      .where(eq(salesBills.ownerId, ownerId)),
    db
      .select({
        returnId: salesReturnItems.returnId,
        itemName: salesReturnItems.itemName,
        unit: salesReturnItems.unit,
        quantity: salesReturnItems.quantity,
      })
      .from(salesReturnItems)
      .where(eq(salesReturnItems.ownerId, ownerId)),
  ]);
  const salesNoById = new Map(saleRows.map((sale) => [sale.id, sale.salesNo]));
  const itemsByReturnId = new Map<string, typeof returnItemRows>();
  for (const item of returnItemRows) {
    const items = itemsByReturnId.get(item.returnId) ?? [];
    items.push(item);
    itemsByReturnId.set(item.returnId, items);
  }
  return returnRows.map((returned) => ({
    id: returned.id,
    returnNo: returned.returnNo,
    salesId: returned.salesId,
    salesNo: salesNoById.get(returned.salesId) ?? "",
    customerName: returned.customerName,
    returnedAt: returned.returnedAt,
    soldAt: returned.returnedAt,
    refundMethod: returned.refundMethod,
    total: num(returned.total),
    subtotal: num(returned.total),
    entryKind: "return",
    notes: returned.notes,
    items: itemsByReturnId.get(returned.id) ?? [],
  }));
}

export async function deleteSalesBill(ownerId: string, salesId: string) {
  const trimmedId = salesId?.trim();
  if (!trimmedId) return null;

  return await runTx(async (tx) => {
    const [sale] = await tx
      .select()
      .from(salesBills)
      .where(
        and(
          eq(salesBills.ownerId, ownerId),
          or(eq(salesBills.id, trimmedId), eq(salesBills.salesNo, trimmedId)),
        ),
      )
      .for("update")
      .limit(1);

    if (!sale) return null;

    const existingReturns = await tx
      .select({ id: salesReturns.id })
      .from(salesReturns)
      .where(and(eq(salesReturns.salesId, sale.id), eq(salesReturns.ownerId, ownerId)))
      .limit(1);
    if (existingReturns.length > 0) {
      throw new Error("This sales bill has returns recorded and can no longer be deleted.");
    }

    const linkedProvisionIds = Array.from(
      new Set([
        ...(sale.provisionBillId ? [sale.provisionBillId] : []),
        ...extractConsolidatedProvisionIds(sale.notes),
      ]),
    );

    const shouldRestoreStock = linkedProvisionIds.length === 0;

    await deleteEntryForWith(tx, ownerId, "sale", sale.id);
    await deleteEntryForWith(tx, ownerId, "sale_receipt", sale.id);

    const restoreQtyByItem = new Map<string, number>();
    if (shouldRestoreStock) {
      const saleLineItems = await tx
        .select()
        .from(salesItems)
        .where(and(eq(salesItems.salesId, sale.id), eq(salesItems.ownerId, ownerId)));

      for (const item of saleLineItems) {
        if (!item.itemId) continue;
        const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
        if (qty > 0) {
          restoreQtyByItem.set(item.itemId, (restoreQtyByItem.get(item.itemId) ?? 0) + qty);
        }
      }
    }

    await tx
      .delete(salesItems)
      .where(and(eq(salesItems.salesId, sale.id), eq(salesItems.ownerId, ownerId)));

    const [deletedSale] = await tx
      .delete(salesBills)
      .where(and(eq(salesBills.id, sale.id), eq(salesBills.ownerId, ownerId)))
      .returning();

    if (linkedProvisionIds.length > 0) {
      await tx
        .update(provisionBills)
        .set({
          status: "open",
          issuedSalesBillId: null,
          issuedAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(provisionBills.ownerId, ownerId),
            inArray(provisionBills.id, linkedProvisionIds),
          ),
        );
    }

    if (restoreQtyByItem.size > 0) {
      await lockCatalogAndAdjustStockWith(tx, ownerId, restoreQtyByItem, {
        enforceNonNegativeOnDeduct: false,
      });
    }

    return deletedSale ?? null;
  }, ownerId);
}

export async function getDashboard(ownerId: string) {
  return readCached(`${ownerId}:dashboard`, 15_000, () => getDashboardUncached(ownerId));
}

async function getDashboardUncached(ownerId: string) {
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
  const patientsBilledEver = new Set(
    billRows.filter((b) => num(b.total) > 0).map((b) => b.patientId),
  );

  const activeOpdPatients = bucket("opd").filter(
    (p) =>
      p.stage === "opd" &&
      !(patientsBilledEver.has(p.id) && !patientsWithUnbilledOpd.has(p.id)),
  );
  const activeOpdPatientIds = new Set(activeOpdPatients.map((p) => p.id));

  const todayOpdVisits = opdVisitRows.filter(
    (v) => sameDay(v.visitAt) && activeOpdPatientIds.has(v.patientId),
  );
  const opdTodayPatientIds = activeOpdPatients.map((p) => p.id);
  const totalSales = round2(billRows.reduce((s, b) => s + num(b.total), 0));

  return {
    stages: {
      registered: bucket("registered"),
      opd: activeOpdPatients,
      ipd: bucket("ipd"),
      discharged: bucket("discharged"),
    },
    stats: {
      registeredToday: rows.filter((r) => r.stage === "registered" && sameDay(r.registeredAt)).length,
      opdToday: activeOpdPatients.length,
      admittedToday: admRows.filter((a) => sameDay(a.admittedAt)).length,
      dischargedToday: admRows.filter((a) => sameDay(a.dischargedAt)).length,
      activeIpd: bucket("ipd").length,
      totalPatients: rows.length,
      totalSales,
      totalDue: round2(rows.reduce((s, r) => s + r.due, 0)),
      receivedToday: round2(
        receiptsToday
          .filter((r) => sameDay(r.receivedAt))
          .reduce((s, r) => s + num(r.amount), 0),
      ),
    },
    opdTodayPatientIds,
    todayOpdActivitiesCount: todayOpdVisits.length,
  };
}