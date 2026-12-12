// File: src/lib/payableSummary.ts
export type PayableBreakdown = {
  liabilitiesTotal: number;
  suppliersDueTotal: number;
  totalPayable: number;
  unpaidSupplierCount: number;
};

function toNum(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

export function computeSuppliersDueTotal(
  purchasesOrSuppliers?: Array<Record<string, any>> | null,
): { dueTotal: number; unpaidCount: number } {
  const list = Array.isArray(purchasesOrSuppliers) ? purchasesOrSuppliers : [];
  let dueTotal = 0;
  let unpaidCount = 0;

  for (const row of list) {
    if (!row || typeof row !== "object") continue;

    const explicitDue =
      row.due ?? row.balanceDue ?? row.dueAmount ?? row.amountDue ?? row.payable ?? null;

    let itemDue = 0;
    if (explicitDue !== null && explicitDue !== undefined && explicitDue !== "") {
      itemDue = Math.max(0, toNum(explicitDue));
    } else {
      const total = toNum(row.total ?? row.grandTotal ?? row.amount ?? row.subtotal ?? 0);
      const paid = toNum(
        row.paid ?? row.paidTotal ?? row.paidAmount ?? row.amountPaid ?? row.received ?? 0,
      );
      itemDue = Math.max(0, total - paid);
    }

    if (itemDue > 0.005) {
      dueTotal += itemDue;
      unpaidCount += 1;
    }
  }

  return {
    dueTotal: Math.round(dueTotal * 100) / 100,
    unpaidCount,
  };
}

export function buildPayableBreakdown({
  basePayableOrLiabilities,
  purchasesList,
  suppliersList,
}: {
  basePayableOrLiabilities?: number | null;
  purchasesList?: Array<Record<string, any>> | null;
  suppliersList?: Array<Record<string, any>> | null;
}): PayableBreakdown {
  const liabilitiesTotal = Math.max(0, toNum(basePayableOrLiabilities));
  const sourceList =
    Array.isArray(purchasesList) && purchasesList.length > 0
      ? purchasesList
      : Array.isArray(suppliersList)
        ? suppliersList
        : [];

  const { dueTotal: suppliersDueTotal, unpaidCount: unpaidSupplierCount } =
    computeSuppliersDueTotal(sourceList);

  const totalPayable = Math.round((liabilitiesTotal + suppliersDueTotal) * 100) / 100;

  return {
    liabilitiesTotal,
    suppliersDueTotal,
    totalPayable,
    unpaidSupplierCount,
  };
}