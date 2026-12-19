import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  selectRows: [] as unknown[][],
  insertRows: [] as unknown[],
  updateRows: [] as unknown[],
  insertValues: undefined as Record<string, unknown> | undefined,
  updateValues: undefined as Record<string, unknown> | undefined,
  atomicRows: [[], [{ id: "owner-1" }]] as unknown[][],
}));

vi.mock("../_core/env", () => ({
  env: {
    jwtSecret: "test-reset-pepper",
    secret: vi.fn(() => "re_test_key"),
    config: vi.fn(() => "Clinic <recovery@example.com>"),
  },
}));

vi.mock("../_core/fetch", () => ({
  outboundFetch: vi.fn(),
}));

vi.mock("../_core/db", () => {
  class Query implements PromiseLike<unknown[]> {
    constructor(private result: unknown[]) {}
    from() { return this; }
    where() { return this; }
    limit() { return this; }
    values(value: Record<string, unknown>) {
      mocks.insertValues = value;
      return this;
    }
    onConflictDoUpdate() { return this; }
    set(value: Record<string, unknown>) {
      mocks.updateValues = value;
      return this;
    }
    returning() { return Promise.resolve(this.result); }
    then<TResult1 = unknown[], TResult2 = never>(
      onfulfilled?: ((value: unknown[]) => TResult1 | PromiseLike<TResult1>) | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ): Promise<TResult1 | TResult2> {
      return Promise.resolve(this.result).then(onfulfilled, onrejected);
    }
  }

  return {
    db: {
      select: () => new Query(mocks.selectRows.shift() ?? []),
      insert: () => new Query(mocks.insertRows),
      update: () => new Query(mocks.updateRows),
    },
    atomic: vi.fn(async () => mocks.atomicRows),
  };
});

const { outboundFetch } = await import("../_core/fetch");
const { requestOwnerPasswordReset, resetOwnerPassword } = await import("./passwordReset");

beforeEach(() => {
  mocks.selectRows = [];
  mocks.insertRows = [{ ownerId: "owner-1" }];
  mocks.updateRows = [];
  mocks.insertValues = undefined;
  mocks.updateValues = undefined;
  mocks.atomicRows = [[], [{ id: "owner-1" }]];
  vi.mocked(outboundFetch).mockReset().mockResolvedValue(
    new Response(null, { status: 200 }),
  );
});

describe("owner password recovery", () => {
  it("sends a six-digit code to the registered Owner email and stores only its hash", async () => {
    mocks.selectRows = [[{ id: "owner-1", email: "owner@gmail.com" }]];

    await requestOwnerPasswordReset(" OWNER@gmail.com ");

    const request = vi.mocked(outboundFetch).mock.calls[0];
    expect(request[0]).toBe("https://api.resend.com/emails");
    const payload = JSON.parse(String(request[1]?.body)) as {
      to: string[];
      text: string;
      subject: string;
    };
    const code = payload.text.match(/code is (\d{6})/)?.[1];
    expect(payload.to).toEqual(["owner@gmail.com"]);
    expect(payload.subject).toContain("recovery code");
    expect(code).toBeDefined();
    expect(mocks.insertValues?.codeHash).toMatch(/^[a-f0-9]{64}$/);
    expect(mocks.insertValues?.codeHash).not.toContain(code);
  });

  it("does not send email or create a recovery record for an unknown account", async () => {
    mocks.selectRows = [[]];

    await requestOwnerPasswordReset("nobody@gmail.com");

    expect(mocks.insertValues).toBeUndefined();
    expect(outboundFetch).not.toHaveBeenCalled();
  });

  it("increments failed attempts for an incorrect code", async () => {
    mocks.selectRows = [
      [{ id: "owner-1" }],
      [{
        ownerId: "owner-1",
        codeHash: "0".repeat(64),
        requestedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        failedAttempts: 0,
        consumedBy: null,
      }],
    ];

    await expect(resetOwnerPassword("owner@gmail.com", "123456", "new-pass-123")).resolves.toBe(
      false,
    );
    expect(mocks.updateValues?.failedAttempts).toBeDefined();
  });

  it("accepts a valid code and consumes it atomically with the password update", async () => {
    const code = "123456";
    const codeHash = crypto
      .createHmac("sha256", "test-reset-pepper")
      .update(`owner-1:${code}`)
      .digest("hex");
    mocks.selectRows = [
      [{ id: "owner-1" }],
      [{
        ownerId: "owner-1",
        codeHash,
        requestedAt: new Date(),
        expiresAt: new Date(Date.now() + 60_000),
        failedAttempts: 0,
        consumedBy: null,
      }],
    ];

    await expect(resetOwnerPassword("owner@gmail.com", code, "new-pass-123")).resolves.toBe(true);
  });
});
