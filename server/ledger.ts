// ── AGENT-OWNED: double-entry ledger engine ───────────────────────────────────
// Every money event posts ONE journal entry whose debit lines equal its credit
// lines. Balances are always derived from the lines, never stored, so the
// dashboard, the trial balance and a ledger statement cannot disagree.
import crypto from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { atomic, db } from "./_core/db";
import {
  bills,
  expenses,
  journalEntries,
  journalLines,
  ledgers,
  patients,
  receipts,
  salesBills,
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

const num = (v: string | number | null | undefined): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const str = (n: number): string => (round2(n) || 0).toFixed(2);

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

// ── chart of accounts ────────────────────────────────────────────────────────

/** Idempotent: a clinic always has its default system accounts. */
export async function ensureChart(ownerId: string) {
  await db
    .insert(ledgers)
    .values(DEFAULT_CHART.map((a) => ({ ownerId, ...a })))
    .onConflictDoNothing();
}

export async function listLedgers(ownerId: string) {
  await ensureChart(ownerId);
  const rows = await db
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
async function ensurePartyLedger(ownerId: string, partyName: string) {
  await ensureChart(ownerId);
  const cleanName = (partyName || "Customer").trim() || "Customer";
  const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
  const plainTarget = cleanName.toLowerCase();

  const existing = await db
    .select()
    .from(ledgers)
    .where(eq(ledgers.ownerId, ownerId));

  const matched =
    existing.find((l) => l.name.trim().toLowerCase() === prefixedTarget) ??
    existing.find((l) => l.name.trim().toLowerCase() === plainTarget);

  if (matched) {
    return matched;
  }

  const used = new Set(existing.map((r) => r.code));
  let n = 1001;
  while (used.has(String(n))) n += 1;
  const code = String(n);

  const [created] = await db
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
    .returning();

  return created;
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
) {
  await ensureChart(ownerId);

  const normalizedType = input.type.trim().toLowerCase() as LedgerType;
  const { start, defaultGroup } = defaultCodeRangeForType(normalizedType);

  const existingCodes = await db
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

  const [row] = await db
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
    const entryDate = input.openedAt || todayISO();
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

    await postEntry(ownerId, {
      entryDate,
      description: `Opening balance — ${row.name} (${code})`,
      sourceType: "opening",
      sourceId: row.id,
      lines,
    });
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
    | "sale";
  sourceId: string;
  lines: PostLine[];
};

/**
 * Post one balanced journal entry. Refuses an unbalanced entry outright — a
 * ledger that accepts one is not double-entry. Idempotent per
 * (sourceType, sourceId): re-posting the same bill or receipt is a no-op.
 */
export async function postEntry(ownerId: string, input: PostInput): Promise<string | null> {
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

  await ensureChart(ownerId);

  const existing = await db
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
  const ledgerRows = await db
    .select({ id: ledgers.id, code: ledgers.code })
    .from(ledgers)
    .where(and(eq(ledgers.ownerId, ownerId), inArray(ledgers.code, codes)));
  const byCode = new Map(ledgerRows.map((l) => [l.code, l.id]));
  for (const c of codes) {
    if (!byCode.has(c)) throw new Error(`Ledger ${c} is missing from the chart of accounts.`);
  }

  const [countRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(journalEntries)
    .where(eq(journalEntries.ownerId, ownerId));
  const entryNo = `JV-${String((countRow?.n ?? 0) + 1).padStart(4, "0")}`;
  const entryId = crypto.randomUUID();

  await atomic((d) => [
    d.insert(journalEntries).values({
      id: entryId,
      ownerId,
      entryNo,
      entryDate: input.entryDate,
      description: input.description,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
    }),
    d.insert(journalLines).values(
      lines.map((l) => ({
        ownerId,
        entryId,
        ledgerId: byCode.get(l.code)!,
        debit: str(l.debit),
        credit: str(l.credit),
        memo: l.memo ?? null,
      })),
    ),
  ]);

  return entryId;
}

async function replaceJournalEntryForSource(
  ownerId: string,
  sourceType: PostInput["sourceType"],
  sourceId: string,
) {
  const existing = await db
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
  await atomic((d) => [
    d
      .delete(journalLines)
      .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.entryId, ids))),
    d
      .delete(journalEntries)
      .where(and(eq(journalEntries.ownerId, ownerId), inArray(journalEntries.id, ids))),
  ]);
}

// ── the business events ──────────────────────────────────────────────────────

/** Invoice issued → Dr Customer/Patient Ledger, Cr Patient Revenue. */
export async function postInvoice(
  ownerId: string,
  bill: { id: string; total: number; billNo: string; patientName: string; issuedAt: string },
) {
  if (round2(bill.total) <= 0) return null;
  const partyLedger = await ensurePartyLedger(ownerId, bill.patientName);
  const entryDate = toLocalDateISO(bill.issuedAt) ?? todayISO();
  return postEntry(ownerId, {
    entryDate,
    description: `Invoice ${bill.billNo} — ${bill.patientName}`,
    sourceType: "invoice",
    sourceId: bill.id,
    lines: [
      { code: partyLedger.code, debit: bill.total, memo: `${bill.billNo} — ${bill.patientName}` },
      { code: REVENUE_CODE, credit: bill.total, memo: bill.billNo },
    ],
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
) {
  if (round2(receipt.amount) <= 0) return null;
  const partyLedger = await ensurePartyLedger(ownerId, receipt.patientName);
  const description =
    receipt.description ??
    (receipt.isAdvance
      ? `Advance — ${receipt.patientName}`
      : `Receipt (${receipt.billNo}) — ${receipt.patientName}`);
  const entryDate = toLocalDateISO(receipt.receivedAt) ?? todayISO();
  return postEntry(ownerId, {
    entryDate,
    description,
    sourceType: "receipt",
    sourceId: receipt.id,
    lines: [
      { code: accountForMethod(receipt.method), debit: receipt.amount, memo: receipt.method },
      { code: partyLedger.code, credit: receipt.amount, memo: receipt.patientName },
    ],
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
) {
  if (round2(expense.amount) <= 0) return null;
  await ensureChart(ownerId);

  const isCredit = expense.paidFrom === "credit";
  let creditCode: string;
  let payeeLabel: string | null = null;

  if (isCredit) {
    if (!expense.liabilityLedgerId) {
      throw new Error("Select a party, staff, or liability ledger for credit expenses.");
    }
    const [targetLedger] = await db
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

  return postEntry(ownerId, {
    entryDate: toLocalDateISO(expense.spentAt) ?? todayISO(),
    description,
    sourceType: "expense",
    sourceId: expense.id,
    lines: [
      { code: EXPENSE_CODE, debit: expense.amount, memo: expense.category },
      { code: creditCode, credit: expense.amount, memo: payeeLabel ?? expense.category },
    ],
  });
}

/** Purchase bill → Dr Purchases/Expenses, Cr Cash/Bank OR chosen Liability Ledger (when on credit). */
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
) {
  const amount = round2(purchase.total);
  if (amount <= 0) return null;
  await ensureChart(ownerId);

  const isCredit = purchase.paymentMethod === "credit";
  let creditCode: string;
  let payeeLabel: string | null = null;

  if (isCredit) {
    if (!purchase.liabilityLedgerId) {
      throw new Error("Select a supplier/liability ledger for credit purchases.");
    }
    const [targetLedger] = await db
      .select({
        id: ledgers.id,
        code: ledgers.code,
        name: ledgers.name,
        type: ledgers.type,
      })
      .from(ledgers)
      .where(and(eq(ledgers.id, purchase.liabilityLedgerId), eq(ledgers.ownerId, ownerId)))
      .limit(1);

    if (!targetLedger) {
      throw new Error("Selected supplier liability ledger was not found.");
    }
    if (targetLedger.type !== "liability") {
      throw new Error("Credit purchase supplier must be a ledger under Liability.");
    }

    creditCode = targetLedger.code;
    payeeLabel = `${targetLedger.name} (${targetLedger.code})`;
  } else {
    creditCode = accountForPaidFrom(purchase.paymentMethod);
  }

  return postEntry(ownerId, {
    entryDate: toLocalDateISO(purchase.purchasedAt) ?? todayISO(),
    description: `Purchase ${purchase.purchaseNo} — ${purchase.supplierName}${payeeLabel ? ` [Payable: ${payeeLabel}]` : ""}`,
    sourceType: "purchase",
    sourceId: purchase.id,
    lines: [
      { code: EXPENSE_CODE, debit: amount, memo: `Purchase ${purchase.purchaseNo}` },
      { code: creditCode, credit: amount, memo: purchase.supplierName },
    ],
  });
}

/** Customer sales bill → Dr Customer Ledger, Cr Revenue; plus Dr Cash/Bank, Cr Customer Ledger if paidAmount > 0. */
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
  },
) {
  const total = round2(sale.total);
  if (total <= 0) return null;
  const customerLedger = await ensurePartyLedger(ownerId, sale.customerName);
  const paid = Math.min(total, Math.max(0, round2(sale.paidAmount)));
  const due = round2(Math.max(0, total - paid));

  const lines: PostLine[] = [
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
  ];

  if (paid > 0) {
    const methodCode =
      sale.paymentMethod === "credit"
        ? accountForMethod("cash")
        : accountForMethod(sale.paymentMethod);
    lines.push(
      {
        code: methodCode,
        debit: paid,
        memo: `Payment received on ${sale.salesNo}`,
      },
      {
        code: customerLedger.code,
        credit: paid,
        memo: `Payment received on ${sale.salesNo}`,
      },
    );
  }

  return postEntry(ownerId, {
    entryDate: toLocalDateISO(sale.soldAt) ?? todayISO(),
    description: `Sales Bill ${sale.salesNo} — ${sale.customerName}${due > 0 ? ` (Due: ${due})` : ""}`,
    sourceType: "sale",
    sourceId: sale.id,
    lines,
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
) {
  await ensureChart(ownerId);

  const existing = await db
    .select({ code: ledgers.code })
    .from(ledgers)
    .where(and(eq(ledgers.ownerId, ownerId), eq(ledgers.type, "liability")));
  const used = new Set(existing.map((r) => r.code));
  let n = 2001;
  while (used.has(String(n))) n += 1;
  const code = String(n);

  const [row] = await db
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
    await postEntry(ownerId, {
      entryDate: input.openedAt,
      description: `Liability opened — ${input.name} (${input.kind})`,
      sourceType: "liability",
      sourceId: row.id,
      lines: [
        { code: accountForPaidFrom(input.account), debit: amount, memo: input.kind },
        { code, credit: amount, memo: input.name },
      ],
    });
  }

  return { id: row.id, code: row.code, name: row.name };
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
) {
  await ensureChart(ownerId);

  const amount = round2(input.amount);
  if (amount <= 0) {
    throw new Error("Enter a payment amount greater than zero.");
  }

  const [target] = await db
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

  const entryDate = input.paidAt || todayISO();
  const creditCode = accountForPaidFrom(input.account);
  const paymentId = crypto.randomUUID();

  await postEntry(ownerId, {
    entryDate,
    description: `Liability payment — ${target.name} (${input.account})${input.notes ? `: ${input.notes.trim()}` : ""}`,
    sourceType: "liability",
    sourceId: paymentId,
    lines: [
      { code: target.code, debit: amount, memo: `Paid via ${input.account}` },
      { code: creditCode, credit: amount, memo: `To ${target.name}` },
    ],
  });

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
}

/** Move money between Cash in Hand and Bank. Dr destination, Cr source. */
export async function transferCashBank(
  ownerId: string,
  input: { from: "cash" | "bank"; to: "cash" | "bank"; amount: number; movedAt: string; notes?: string | null },
) {
  if (input.from === input.to) throw new Error("Choose two different accounts to transfer between.");
  const amount = round2(input.amount);
  if (amount <= 0) throw new Error("Enter an amount greater than zero.");

  await ensureChart(ownerId);
  const fromCode = accountForPaidFrom(input.from);
  const toCode = accountForPaidFrom(input.to);

  const id = crypto.randomUUID();
  await postEntry(ownerId, {
    entryDate: input.movedAt,
    description: `Transfer ${input.from} → ${input.to}${input.notes ? `: ${input.notes}` : ""}`,
    sourceType: "transfer",
    sourceId: id,
    lines: [
      { code: toCode, debit: amount, memo: `from ${input.from}` },
      { code: fromCode, credit: amount, memo: `to ${input.to}` },
    ],
  });
  return { ok: true, id };
}

// ── backfill: books for data recorded before double-entry existed ────────────

export async function syncBooks(ownerId: string) {
  await ensureChart(ownerId);

  const [
    billRows,
    receiptRows,
    expenseRows,
    saleRows,
    allLedgers,
    existingEntries,
    patientRows,
  ] = await Promise.all([
    db.select().from(bills).where(eq(bills.ownerId, ownerId)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    db.select().from(expenses).where(eq(expenses.ownerId, ownerId)),
    db.select().from(salesBills).where(eq(salesBills.ownerId, ownerId)),
    db.select().from(ledgers).where(eq(ledgers.ownerId, ownerId)),
    db
      .select({
        id: journalEntries.id,
        sourceType: journalEntries.sourceType,
        sourceId: journalEntries.sourceId,
      })
      .from(journalEntries)
      .where(eq(journalEntries.ownerId, ownerId)),
    db
      .select({ id: patients.id, fullName: patients.fullName })
      .from(patients)
      .where(eq(patients.ownerId, ownerId)),
  ]);

  const entryIds = existingEntries.map((e) => e.id);
  const existingLines =
    entryIds.length > 0
      ? await db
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

  const entriesBySource = new Map<string, string[]>();
  for (const e of existingEntries) {
    const key = `${e.sourceType}:${e.sourceId}`;
    const list = entriesBySource.get(key) ?? [];
    list.push(e.id);
    entriesBySource.set(key, list);
  }

  const partyLedgerCache = new Map<string, (typeof allLedgers)[number]>();
  const getOrCreatePartyLedger = async (partyName: string) => {
    const cleanName = (partyName || "Customer").trim() || "Customer";
    const prefixedTarget = `customer - ${cleanName}`.toLowerCase();
    const plainTarget = cleanName.toLowerCase();

    const cached = partyLedgerCache.get(prefixedTarget);
    if (cached) return cached;

    const matched =
      allLedgers.find((l) => l.name.trim().toLowerCase() === prefixedTarget) ??
      allLedgers.find((l) => l.name.trim().toLowerCase() === plainTarget);

    if (matched) {
      partyLedgerCache.set(prefixedTarget, matched);
      return matched;
    }

    let n = 1001;
    while (usedCodes.has(String(n))) n += 1;
    const code = String(n);
    usedCodes.add(code);

    const [created] = await db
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
      .returning();

    allLedgers.push(created);
    partyLedgerCache.set(prefixedTarget, created);
    return created;
  };

  const entryTargetsParty = async (
    sourceType: "invoice" | "receipt" | "sale",
    sourceId: string,
    partyLedgerId: string,
  ): Promise<boolean> => {
    const eIds = entriesBySource.get(`${sourceType}:${sourceId}`);
    if (!eIds || eIds.length === 0) return false;
    for (const eid of eIds) {
      if (ledgersInEntry.get(eid)?.has(partyLedgerId)) {
        return true;
      }
    }
    await replaceJournalEntryForSource(ownerId, sourceType, sourceId);
    entriesBySource.delete(`${sourceType}:${sourceId}`);
    return false;
  };

  const nameOf = new Map(patientRows.map((p) => [p.id, p.fullName]));
  const billById = new Map(billRows.map((b) => [b.id, b]));

  for (const b of billRows) {
    const patientName = nameOf.get(b.patientId) ?? "Patient";
    try {
      const partyLedger = await getOrCreatePartyLedger(patientName);
      if (await entryTargetsParty("invoice", b.id, partyLedger.id)) continue;
      await postInvoice(ownerId, {
        id: b.id,
        total: num(b.total),
        billNo: b.billNo,
        patientName,
        issuedAt: toLocalDateISO(b.issuedAt) ?? todayISO(),
      });
    } catch (err) {
      console.error(`[syncBooks] skipped invoice ${b.id}:`, err);
    }
  }

  for (const r of receiptRows) {
    const patientName = nameOf.get(r.patientId) ?? "Patient";
    const bill = r.billId ? billById.get(r.billId) : undefined;
    try {
      const partyLedger = await getOrCreatePartyLedger(patientName);
      if (await entryTargetsParty("receipt", r.id, partyLedger.id)) continue;
      await postReceipt(ownerId, {
        id: r.id,
        amount: num(r.amount),
        method: r.method,
        billNo: r.receiptNo || bill?.billNo || "—",
        patientName,
        receivedAt: toLocalDateISO(r.receivedAt) ?? todayISO(),
        isAdvance: r.isAdvance,
      });
    } catch (err) {
      console.error(`[syncBooks] skipped receipt ${r.id}:`, err);
    }
  }

  for (const e of expenseRows) {
    if (entriesBySource.has(`expense:${e.id}`)) continue;
    if (e.paidFrom === "credit") continue;
    try {
      await postExpense(ownerId, {
        id: e.id,
        amount: num(e.amount),
        category: e.category,
        description: e.description,
        spentAt: toLocalDateISO(e.spentAt) ?? todayISO(),
        paidFrom: e.paidFrom ?? "cash",
      });
    } catch (err) {
      console.error(`[syncBooks] skipped expense ${e.id}:`, err);
    }
  }

  for (const s of saleRows) {
    try {
      const partyLedger = await getOrCreatePartyLedger(s.customerName);
      if (await entryTargetsParty("sale", s.id, partyLedger.id)) continue;
      await postSale(ownerId, {
        id: s.id,
        salesNo: s.salesNo,
        customerName: s.customerName,
        total: num(s.total),
        paidAmount: num(s.paidAmount),
        soldAt: toLocalDateISO(s.soldAt) ?? todayISO(),
        paymentMethod: s.paymentMethod,
      });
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
      await db
        .delete(ledgers)
        .where(and(eq(ledgers.id, legacyAr.id), eq(ledgers.ownerId, ownerId)));
    }
  }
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

export async function ledgerBalances(ownerId: string): Promise<LedgerBalance[]> {
  await syncBooks(ownerId);
  const rows = await db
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

export async function trialBalance(ownerId: string) {
  const rows = await ledgerBalances(ownerId);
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

export async function journal(ownerId: string, limit = 200) {
  const entries = await db
    .select()
    .from(journalEntries)
    .where(eq(journalEntries.ownerId, ownerId))
    .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
    .limit(limit);
  if (entries.length === 0) return [];

  const lines = await db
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

export async function ledgerStatement(ownerId: string, ledgerId: string) {
  const [ledger] = await db
    .select()
    .from(ledgers)
    .where(and(eq(ledgers.id, ledgerId), eq(ledgers.ownerId, ownerId)))
    .limit(1);
  if (!ledger) return null;

  const rows = await db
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
    .orderBy(asc(journalEntries.entryDate), asc(journalEntries.createdAt));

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

export async function accountingOverview(ownerId: string) {
  const [balances, billRows, receiptRows, expenseRows, patientRows] = await Promise.all([
    ledgerBalances(ownerId),
    db.select().from(bills).where(eq(bills.ownerId, ownerId)).orderBy(desc(bills.issuedAt)),
    db.select().from(receipts).where(eq(receipts.ownerId, ownerId)),
    db
      .select()
      .from(expenses)
      .where(eq(expenses.ownerId, ownerId))
      .orderBy(desc(expenses.spentAt), desc(expenses.createdAt)),
    db
      .select({ id: patients.id, fullName: patients.fullName, code: patients.code, phone: patients.phone })
      .from(patients)
      .where(eq(patients.ownerId, ownerId)),
  ]);

  const patientById = new Map(patientRows.map((p) => [p.id, p]));
  const paidByBill = new Map<string, number>();
  for (const r of receiptRows) {
    if (r.billId) {
      paidByBill.set(r.billId, (paidByBill.get(r.billId) ?? 0) + num(r.amount));
    }
  }

  const salesRows = billRows.map((b) => {
    const p = patientById.get(b.patientId);
    const paid = round2(paidByBill.get(b.id) ?? 0);
    const total = num(b.total);
    return {
      id: b.id,
      billNo: b.billNo,
      patientId: b.patientId,
      patientName: p?.fullName ?? "Unknown patient",
      patientCode: p?.code ?? "—",
      issuedAt: b.issuedAt ? new Date(b.issuedAt).toISOString() : new Date().toISOString(),
      total,
      paid,
      due: dueOf(total, paid),
    };
  });
  const sales = round2(salesRows.reduce((s, r) => s + r.total, 0));

  const dueByPatient = new Map<string, { total: number; paid: number; due: number; bills: number }>();
  for (const r of salesRows) {
    const cur = dueByPatient.get(r.patientId) ?? { total: 0, paid: 0, due: 0, bills: 0 };
    cur.total = round2(cur.total + r.total);
    cur.paid = round2(cur.paid + r.paid);
    cur.due = round2(cur.due + r.due);
    cur.bills += 1;
    dueByPatient.set(r.patientId, cur);
  }
  const receivableRows = [...dueByPatient.entries()]
    .map(([patientId, v]) => {
      const p = patientById.get(patientId);
      return {
        patientId,
        patientName: p?.fullName ?? "Unknown patient",
        patientCode: p?.code ?? "—",
        phone: p?.phone ?? null,
        ...v,
      };
    })
    .filter((r) => r.due > 0.005)
    .sort((a, b) => b.due - a.due);
  const receivable = round2(receivableRows.reduce((s, r) => s + r.due, 0));

  const expenseList = expenseRows.map((e) => ({
    id: e.id,
    spentAt: e.spentAt,
    category: e.category,
    description: e.description,
    amount: num(e.amount),
    paidFrom: e.paidFrom ?? "cash",
  }));
  const totalExpenses = round2(expenseList.reduce((s, e) => s + e.amount, 0));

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
  const totalPayable = round2(payableRows.reduce((s, b) => s + b.balance, 0));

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
    const rows = await db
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
      .where(and(eq(journalLines.ownerId, ownerId), inArray(journalLines.ledgerId, cashBankIds)))
      .orderBy(desc(journalEntries.entryDate), desc(journalEntries.createdAt))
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
  const todayIncome = round2(
    receiptRows
      .filter((r) => toLocalDateISO(r.receivedAt) === today)
      .reduce((s, r) => s + num(r.amount), 0),
  );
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
      cashBankBalance,
    },
    salesRows,
    receivableRows,
    expenseList,
    payableRows,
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
      movements: cashBankMovements.length,
    },
  };
}