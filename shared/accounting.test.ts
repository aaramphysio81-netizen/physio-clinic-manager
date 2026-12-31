import { describe, expect, it } from "vitest";
import {
  allocateOldestReceivables,
  isCashBankLedger,
  isQrLedger,
  normalizeCustomerIdentity,
  uniqueCustomerNames,
} from "./accounting";

describe("customer identity names", () => {
  it("normalizes customer ledger prefixes and spacing", () => {
    expect(normalizeCustomerIdentity(" Customer  -  Jane Doe ")).toBe("jane doe");
  });

  it("counts normalized customer and patient names once", () => {
    expect(
      uniqueCustomerNames(["Jane Doe", "Customer - jane doe", "  JANE   DOE ", "Alex Smith"]),
    ).toEqual(["alex smith", "jane doe"]);
  });
});

describe("cash and bank ledger classification", () => {
  it("treats asset ledgers in a bank subgroup as cash/bank ledgers", () => {
    expect(
      isCashBankLedger({
        type: "asset",
        subgroup: "Bank Accounts",
        isCashBank: false,
      }),
    ).toBe(true);
  });

  it("treats asset ledgers in a QR subgroup as cash/bank ledgers", () => {
    expect(
      isCashBankLedger({
        type: "asset",
        subgroup: "QR",
        isCashBank: false,
      }),
    ).toBe(true);
  });

  it("identifies QR ledgers separately from bank ledgers", () => {
    expect(isQrLedger({ name: "QR Account", subgroup: "QR" })).toBe(true);
  });

  it("does not classify non-asset ledgers from a bank subgroup as cash/bank", () => {
    expect(
      isCashBankLedger({
        type: "liability",
        subgroup: "Bank",
        isCashBank: false,
      }),
    ).toBe(false);
  });
});

describe("oldest-first receivable allocation", () => {
  it("applies a partial payment to the oldest dues first across clinic and sales bills", () => {
    const result = allocateOldestReceivables(120, [
      { kind: "sales", id: "sale-1", date: "2026-02-01", due: 50 },
      { kind: "clinic", id: "clinic-1", date: "2026-01-01", due: 100 },
    ]);

    expect(result).toEqual({
      totalDue: 150,
      allocations: [
        { kind: "clinic", id: "clinic-1", amount: 100 },
        { kind: "sales", id: "sale-1", amount: 20 },
      ],
      remaining: 0,
    });
  });

  it("reports any amount above the available balance as unapplied", () => {
    const result = allocateOldestReceivables(120, [
      { kind: "sales", id: "sale-1", date: "2026-02-01", due: 50 },
    ]);

    expect(result.totalDue).toBe(50);
    expect(result.remaining).toBe(70);
  });
});
