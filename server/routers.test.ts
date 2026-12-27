import { describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { makeCaller } from "./_core/test-caller";

// Full rationale for what gets mocked below (and why ./_core/trpc doesn't
// need to be) lives on server/_core/test-caller.ts, next to makeCaller —
// mock every _core module routers.ts touches.
vi.mock("./_core/auth", () => {
  class AuthError extends Error {}
  return {
    authProvider: () => ({ login: vi.fn(), logout: vi.fn(), getSession: vi.fn() }),
    registerLocalUser: vi.fn(),
    AuthError,
    EmailTakenError: class EmailTakenError extends AuthError {},
  };
});

vi.mock("./_core/storage", () => ({
  storageCommit: vi.fn(),
  storageDeleteOwned: vi.fn(),
  storageListByOwner: vi.fn(),
  storagePutUrl: vi.fn(),
  StorageError: class StorageError extends Error {
    code: string;
    constructor(message: string, code: string) {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock("./db", () => ({
  db: {
    select: () => ({
      from: () => ({
        where: () => ({
          limit: () => Promise.resolve([]),
        }),
      }),
    }),
  },
  listItemsByOwner: vi.fn(),
  createItem: vi.fn(),
  deleteItem: vi.fn(),
  listSalesReturns: vi.fn(),
  createSalesReturn: vi.fn(),
  createPurchaseReturn: vi.fn(),
  deleteClinicBill: vi.fn(),
  deleteCustomerLedger: vi.fn(),
  deletePurchaseReturn: vi.fn(),
  deleteSalesBill: vi.fn(),
  deleteSalesReturn: vi.fn(),
  recordCustomerReceivableReceipt: vi.fn(),
  updateLedger: vi.fn(),
}));

const { sanitizeBasename } = await import("./routers");
const {
  createPurchaseReturn,
  createSalesReturn,
  deleteClinicBill,
  deleteCustomerLedger,
  deletePurchaseReturn,
  deleteSalesBill,
  deleteSalesReturn,
  listSalesReturns,
  recordCustomerReceivableReceipt,
  updateLedger,
} = await import("./db");
const { storageDeleteOwned, StorageError } = await import("./_core/storage");
const { registerLocalUser, EmailTakenError } = await import("./_core/auth");

// C1c: uploadUrl's key is `${uuid}-${sanitizeBasename(name)}`. The uuid prefix
// only makes the key unguessable if the REST of the key isn't
// attacker-controlled — sanitizeBasename is what stops a caller-supplied
// `name` like "/../report.pdf" from steering path segments into someone
// else's key (which canonicalKey in storage.ts would then reject outright,
// but the point of sanitizing here is to never construct that key at all).
describe("sanitizeBasename", () => {
  it("passes a normal filename through unchanged", () => {
    expect(sanitizeBasename("report.pdf")).toBe("report.pdf");
  });

  it("takes only the last path segment, dropping any directory traversal", () => {
    expect(sanitizeBasename("/../report.pdf")).toBe("report.pdf");
    expect(sanitizeBasename("a/b/../evil.png")).toBe("evil.png");
    expect(sanitizeBasename("../../etc/passwd")).toBe("passwd");
  });

  it("strips characters outside [A-Za-z0-9._-]", () => {
    expect(sanitizeBasename("my file (final)!.png")).toBe("myfilefinal.png");
    expect(sanitizeBasename("héllo.png")).toBe("hllo.png");
  });

  it("collapses leading dots so a bare '.' or '..' basename can't survive", () => {
    expect(sanitizeBasename("..")).toBe("upload");
    expect(sanitizeBasename(".")).toBe("upload");
    // "upload.hidden", not "hidden": the leading dots are still gone (that is
    // the security property), but the last dot is now read as the extension
    // separator rather than deleted along with them.
    expect(sanitizeBasename("...hidden")).toBe("upload.hidden");
  });

  // Regression (observed 2026-08, published app gallery-app-gpkd51ak): a file
  // named 风景.png landed in storage as "<uuid>-png" — no dot, no extension.
  // Two rules compounded. The allowlist is ASCII-only, so a stem written
  // entirely in CJK is deleted, leaving ".png"; the leading-dot strip that
  // follows then ate the dot, because by that point the only dot left in the
  // string is the extension separator, not a dotfile prefix.
  //
  // The trigger is a stem with NO surviving ASCII, which is the common case for
  // Chinese/Japanese/Korean filenames — "微信图片_2026.png" was always fine,
  // because "_2026" survives and keeps a stem in front of the dot. That is why
  // this went unnoticed.
  it("keeps the extension when the stem is entirely non-ASCII", () => {
    expect(sanitizeBasename("风景.png")).toBe("upload.png");
    expect(sanitizeBasename("日本語.jpeg")).toBe("upload.jpeg");
    expect(sanitizeBasename("한글.png")).toBe("upload.png");
    expect(sanitizeBasename("相册/风景.png")).toBe("upload.png");
  });

  it("keeps the extension on names that already sanitized cleanly", () => {
    expect(sanitizeBasename("微信图片_2026.png")).toBe("_2026.png");
    expect(sanitizeBasename("IMG_1234.PNG")).toBe("IMG_1234.PNG");
    expect(sanitizeBasename("archive.tar.gz")).toBe("archive.tar.gz");
  });

  // A dotfile has no extension to preserve — the whole name is the stem.
  it("treats a leading-dot name as a stem, not as a bare extension", () => {
    expect(sanitizeBasename(".png")).toBe("png");
    expect(sanitizeBasename(".gitignore")).toBe("gitignore");
  });

  // The key is `${uuid}-${basename}`, so a "/" or "\\" surviving here would
  // steer path segments; an over-long extension would pad the key for no gain.
  it("never emits a path separator, and caps the extension", () => {
    expect(sanitizeBasename("C:\\photos\\风景.png")).toBe("upload.png");
    expect(sanitizeBasename("x." + "a".repeat(40))).toBe("x." + "a".repeat(10));
  });

  it("falls back to a constant when nothing survives sanitization", () => {
    expect(sanitizeBasename("???")).toBe("upload");
    expect(sanitizeBasename("")).toBe("upload");
    expect(sanitizeBasename("///")).toBe("upload");
  });
});

// C1d (regression): storageDeleteOwned runs the key through canonicalKey,
// which throws StorageError("forbidden") for a malformed key (e.g. a
// "../"-traversal segment) BEFORE any db/network access. files.remove had no
// try/catch, so that throw used to escape as a raw StorageError, which tRPC
// wraps as an opaque INTERNAL_SERVER_ERROR (500) for what is plainly bad
// client input. Exercise the real router (only auth/storage/db are mocked —
// ./_core/trpc is real) via makeCaller so this asserts the actual error the
// client would receive, not a re-implementation of the mapping.
describe("files.remove", () => {
  it("maps a malformed key (StorageError forbidden) to TRPCError BAD_REQUEST, not a raw throw", async () => {
    vi.mocked(storageDeleteOwned).mockRejectedValueOnce(
      new StorageError("unsafe storage key (diverges from platform normalization): ../evil.pdf", "forbidden"),
    );
    const caller = makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "user-1", role: "owner" } as never,
    });

    const err = await caller.files.remove({ key: "../evil.pdf" }).catch((e) => e);

    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("BAD_REQUEST");
  });
});

describe("salesPurchase.createSalesReturn", () => {
  const ownerCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });

  it("records a validated return against the signed-in clinic owner", async () => {
    const salesId = "11111111-1111-4111-8111-111111111111";
    const salesItemId = "22222222-2222-4222-8222-222222222222";
    const input = {
      salesId,
      returnedAt: "2026-12-20",
      notes: "Item damaged",
      items: [{ salesItemId, quantity: 1 }],
      idempotencyKey: "return-test-1",
    };
    vi.mocked(createSalesReturn).mockResolvedValueOnce({
      id: "33333333-3333-4333-8333-333333333333",
      returnNo: "SR-001",
      salesId,
      salesNo: "SAL-0001",
      customerName: "Test customer",
      returnedAt: input.returnedAt,
      refundMethod: "cash",
      total: 250,
      items: [{ salesItemId, itemName: "Bandage", quantity: 1, lineTotal: 250 }],
    });

    const result = await ownerCaller().salesPurchase.createSalesReturn(input);

    expect(createSalesReturn).toHaveBeenCalledWith("clinic-owner", input);
    expect(result.returnNo).toBe("SR-001");
    expect(result.refundMethod).toBe("cash");
  });

  it("rejects a return without item quantities before touching sales data", async () => {
    vi.mocked(createSalesReturn).mockClear();
    const error = await ownerCaller()
      .salesPurchase.createSalesReturn({
        salesId: "11111111-1111-4111-8111-111111111111",
        items: [],
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("BAD_REQUEST");
    expect(createSalesReturn).not.toHaveBeenCalled();
  });
});

describe("salesPurchase.listSalesReturns", () => {
  it("lists returns for the signed-in clinic owner", async () => {
    const returns = [
      {
        id: "33333333-3333-4333-8333-333333333333",
        returnNo: "SR-001",
        salesId: "11111111-1111-4111-8111-111111111111",
        salesNo: "SAL-0001",
        customerName: "Test customer",
        returnedAt: "2026-12-20",
        soldAt: "2026-12-20",
        refundMethod: "cash",
        total: 250,
        subtotal: 250,
        entryKind: "return",
        notes: "Item damaged",
        items: [
          {
            returnId: "33333333-3333-4333-8333-333333333333",
            itemName: "Bandage",
            unit: "pcs",
            quantity: 1,
          },
        ],
      },
    ];
    vi.mocked(listSalesReturns).mockResolvedValueOnce(returns);
    const caller = makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });

    await expect(caller.salesPurchase.listSalesReturns()).resolves.toEqual(returns);
    expect(listSalesReturns).toHaveBeenCalledWith("clinic-owner");
  });
});

describe("invoice deletion permissions", () => {
  const billId = "11111111-1111-4111-8111-111111111111";
  const ownerCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });
  const adminCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-admin", role: "admin" } as never,
    });

  it("allows the owner to delete a clinic invoice", async () => {
    vi.mocked(deleteClinicBill).mockResolvedValueOnce({
      id: billId,
      billNo: "INV-0001",
    } as never);

    await expect(ownerCaller().bills.delete({ id: billId })).resolves.toEqual({
      ok: true,
      id: billId,
      billNo: "INV-0001",
    });
    expect(deleteClinicBill).toHaveBeenCalledWith("clinic-owner", billId);
  });

  it("denies admins from deleting clinic invoices before accessing the database", async () => {
    vi.mocked(deleteClinicBill).mockClear();
    const error = await adminCaller().bills.delete({ id: billId }).catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("FORBIDDEN");
    expect(deleteClinicBill).not.toHaveBeenCalled();
  });

  it("denies admins from deleting sales invoices before accessing the database", async () => {
    vi.mocked(deleteSalesBill).mockClear();
    const error = await adminCaller()
      .salesPurchase.deleteSalesBill({ salesId: billId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("FORBIDDEN");
    expect(deleteSalesBill).not.toHaveBeenCalled();
  });

  it("allows the owner to reach the sales invoice deletion", async () => {
    vi.mocked(deleteSalesBill).mockResolvedValueOnce(null);
    const error = await ownerCaller()
      .salesPurchase.deleteSalesBill({ salesId: billId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("NOT_FOUND");
    expect(deleteSalesBill).toHaveBeenCalledWith("clinic-owner", billId);
  });
});

describe("return deletion permissions", () => {
  const returnId = "22222222-2222-4222-8222-222222222222";
  const ownerCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });
  const adminCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-admin", role: "admin" } as never,
    });

  it("allows the owner to reach sales return deletion", async () => {
    vi.mocked(deleteSalesReturn).mockResolvedValueOnce(null);
    const error = await ownerCaller()
      .salesPurchase.deleteSalesReturn({ returnId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("NOT_FOUND");
    expect(deleteSalesReturn).toHaveBeenCalledWith("clinic-owner", returnId);
  });

  it("denies admins from deleting sales returns before accessing the database", async () => {
    vi.mocked(deleteSalesReturn).mockClear();
    const error = await adminCaller()
      .salesPurchase.deleteSalesReturn({ returnId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("FORBIDDEN");
    expect(deleteSalesReturn).not.toHaveBeenCalled();
  });

  it("allows the owner to reach purchase return deletion", async () => {
    vi.mocked(deletePurchaseReturn).mockResolvedValueOnce(null);
    const error = await ownerCaller()
      .salesPurchase.deletePurchaseReturn({ returnId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("NOT_FOUND");
    expect(deletePurchaseReturn).toHaveBeenCalledWith("clinic-owner", returnId);
  });

  it("denies admins from deleting purchase returns before accessing the database", async () => {
    vi.mocked(deletePurchaseReturn).mockClear();
    const error = await adminCaller()
      .salesPurchase.deletePurchaseReturn({ returnId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("FORBIDDEN");
    expect(deletePurchaseReturn).not.toHaveBeenCalled();
  });
});

describe("customer ledger deletion permissions", () => {
  const ledgerId = "33333333-3333-4333-8333-333333333333";
  const ownerCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });
  const adminCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-admin", role: "admin" } as never,
    });

  it("allows the owner to reach customer ledger deletion", async () => {
    vi.mocked(deleteCustomerLedger).mockResolvedValueOnce(null);
    const error = await ownerCaller()
      .accounting.deleteCustomerLedger({ ledgerId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("NOT_FOUND");
    expect(deleteCustomerLedger).toHaveBeenCalledWith("clinic-owner", ledgerId);
  });

  it("denies admins from deleting customer ledgers before accessing the database", async () => {
    vi.mocked(deleteCustomerLedger).mockClear();
    const error = await adminCaller()
      .accounting.deleteCustomerLedger({ ledgerId })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("FORBIDDEN");
    expect(deleteCustomerLedger).not.toHaveBeenCalled();
  });
});

describe("accounting.updateLedger", () => {
  it("updates a ledger for the signed-in clinic owner", async () => {
    const ledgerId = "33333333-3333-4333-8333-333333333333";
    const changes = { name: "Staff Advances", type: "asset", subgroup: "Staff" };
    vi.mocked(updateLedger).mockResolvedValueOnce({
      id: ledgerId,
      ...changes,
    });

    const caller = makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });
    const result = await caller.accounting.updateLedger({ ledgerId, ...changes });

    expect(result).toEqual({ id: ledgerId, ...changes });
    expect(updateLedger).toHaveBeenCalledWith("clinic-owner", ledgerId, changes);
  });
});

describe("accounting.recordReceipt", () => {
  it("records an owner-scoped customer receipt", async () => {
    const input = {
      customerName: "Test customer",
      customerPhone: "9800000000",
      patientId: "11111111-1111-4111-8111-111111111111",
      amount: 2600,
      account: "cash" as const,
      paidAt: "2026-12-27",
      notes: "Settlement",
      idempotencyKey: "receipt-test-1",
    };
    const result = {
      amount: 2600,
      allocations: [{ kind: "clinic" as const, id: "bill-1", amount: 2600 }],
    };
    vi.mocked(recordCustomerReceivableReceipt).mockResolvedValueOnce(result);
    const caller = makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });

    await expect(caller.accounting.recordReceipt(input)).resolves.toEqual(result);
    expect(recordCustomerReceivableReceipt).toHaveBeenCalledWith("clinic-owner", {
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      patientId: input.patientId,
      amount: input.amount,
      account: input.account,
      paidAt: input.paidAt,
      notes: input.notes,
    });
  });

  it("rejects a zero receipt before writing it", async () => {
    vi.mocked(recordCustomerReceivableReceipt).mockClear();
    const caller = makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });
    const error = await caller.accounting
      .recordReceipt({
        customerName: "Test customer",
        amount: 0,
        account: "cash",
        paidAt: "2026-12-27",
        idempotencyKey: "receipt-test-2",
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("BAD_REQUEST");
    expect(recordCustomerReceivableReceipt).not.toHaveBeenCalled();
  });
});

describe("salesPurchase.createPurchaseReturn", () => {
  const ownerCaller = () =>
    makeCaller({
      c: {} as never,
      db: {} as never,
      user: { id: "clinic-owner", role: "owner" } as never,
    });

  it("records a validated return against the signed-in clinic owner", async () => {
    const purchaseId = "11111111-1111-4111-8111-111111111111";
    const purchaseItemId = "22222222-2222-4222-8222-222222222222";
    const input = {
      purchaseId,
      returnedAt: "2026-12-20",
      items: [{ purchaseItemId, quantity: 1 }],
      idempotencyKey: "purchase-return-test-1",
    };
    vi.mocked(createPurchaseReturn).mockResolvedValueOnce({
      id: "33333333-3333-4333-8333-333333333333",
      returnNo: "PR-0001",
      purchaseId,
      purchaseNo: "PUR-0001",
      supplierName: "Test supplier",
      returnedAt: input.returnedAt,
      refundMethod: "credit",
      total: 250,
      items: [{ purchaseItemId, itemName: "Bandage", quantity: 1, lineTotal: 250 }],
    });

    const result = await ownerCaller().salesPurchase.createPurchaseReturn(input);

    expect(createPurchaseReturn).toHaveBeenCalledWith("clinic-owner", input);
    expect(result.returnNo).toBe("PR-0001");
    expect(result.refundMethod).toBe("credit");
  });

  it("rejects a return without item quantities before touching purchase data", async () => {
    vi.mocked(createPurchaseReturn).mockClear();
    const error = await ownerCaller()
      .salesPurchase.createPurchaseReturn({
        purchaseId: "11111111-1111-4111-8111-111111111111",
        items: [],
      })
      .catch((e) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("BAD_REQUEST");
    expect(createPurchaseReturn).not.toHaveBeenCalled();
  });
});

// Regression (observed 2026-08-26, published app): signing up twice with the
// same email answered 500 INTERNAL_SERVER_ERROR whose message was the raw
// Drizzle failure — the INSERT statement plus every bound param, bcrypt hash
// included — which the signup form then printed at the user. The mapping now
// hangs off a type (EmailTakenError from _core/auth), not a regex over a
// driver-specific message.
describe("auth.signup", () => {
  const anonymous = { c: {} as never, db: {} as never, user: null };

  it("maps an already-registered email to TRPCError CONFLICT, not a 500", async () => {
    vi.mocked(registerLocalUser).mockRejectedValueOnce(
      new EmailTakenError("That email is already registered — try logging in instead."),
    );
    const caller = makeCaller(anonymous);

    const err = await caller.auth
      .signup({ email: "asce1885@gmail.com", password: "hunter2hunter2", name: "asce" })
      .catch((e) => e);

    expect(err).toBeInstanceOf(TRPCError);
    expect((err as TRPCError).code).toBe("CONFLICT");
    expect((err as TRPCError).message).toMatch(/already registered/i);
    expect((err as TRPCError).message).not.toMatch(/insert into|Failed query|params:|\$2b\$/);
  });
});
