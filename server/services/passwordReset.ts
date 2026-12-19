import crypto from "node:crypto";
import { hash as bcryptHash } from "bcryptjs";
import { and, eq, exists, gt, isNull, lt, sql } from "drizzle-orm";
import { passwordResetCodes, users } from "../../drizzle/schema";
import { atomic, db } from "../_core/db";
import { env } from "../_core/env";
import { outboundFetch } from "../_core/fetch";

const CODE_TTL_MS = 10 * 60 * 1000;
const REQUEST_COOLDOWN_MS = 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;

const genericRequestMessage =
  "If an Owner account matches that email, a recovery code has been sent.";
const invalidCodeMessage = "The recovery code is invalid or expired. Request a new code and try again.";

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashCode(ownerId: string, code: string): string {
  return crypto.createHmac("sha256", env.jwtSecret).update(`${ownerId}:${code}`).digest("hex");
}

async function sendRecoveryCode(to: string, code: string): Promise<void> {
  const apiKey = env.secret("RESEND_API_KEY");
  const from = env.config("RESEND_FROM_EMAIL");
  const response = await outboundFetch("https://api.resend.com/emails", {
    method: "POST",
    timeoutMs: 10_000,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject: "Your clinic account recovery code",
      text: `Your recovery code is ${code}. It expires in 10 minutes. If you did not request this code, you can ignore this email.`,
      html: `<p>Your clinic account recovery code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${code}</p><p>This code expires in 10 minutes. If you did not request it, you can ignore this email.</p>`,
    }),
  });

  if (!response.ok) {
    console.error("[password-reset] Resend rejected recovery email", {
      status: response.status,
    });
  }
}

export async function requestOwnerPasswordReset(email: string): Promise<void> {
  const normalizedEmail = normalizeEmail(email);

  // Read configuration before checking the address so setup errors do not reveal
  // whether an Owner account exists.
  env.secret("RESEND_API_KEY");
  env.config("RESEND_FROM_EMAIL");

  const owners = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(and(eq(users.role, "owner"), sql`lower(${users.email}) = ${normalizedEmail}`))
    .limit(2);
  const owner = owners[0];
  if (owners.length !== 1 || !owner?.email) return;

  const code = String(crypto.randomInt(100_000, 1_000_000));
  const now = new Date();
  const [resetRow] = await db
    .insert(passwordResetCodes)
    .values({
      ownerId: owner.id,
      codeHash: hashCode(owner.id, code),
      requestedAt: now,
      expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      failedAttempts: 0,
      consumedBy: null,
    })
    .onConflictDoUpdate({
      target: passwordResetCodes.ownerId,
      set: {
        codeHash: hashCode(owner.id, code),
        requestedAt: now,
        expiresAt: new Date(now.getTime() + CODE_TTL_MS),
        failedAttempts: 0,
        consumedBy: null,
      },
      setWhere: lt(
        passwordResetCodes.requestedAt,
        new Date(now.getTime() - REQUEST_COOLDOWN_MS),
      ),
    })
    .returning({ ownerId: passwordResetCodes.ownerId });

  if (!resetRow) return;

  try {
    await sendRecoveryCode(owner.email, code);
  } catch (error) {
    console.error("[password-reset] Recovery email delivery failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
  }
}

export async function resetOwnerPassword(
  email: string,
  code: string,
  newPassword: string,
): Promise<boolean> {
  const normalizedEmail = normalizeEmail(email);
  const owners = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "owner"), sql`lower(${users.email}) = ${normalizedEmail}`))
    .limit(2);
  if (owners.length !== 1) return false;
  const owner = owners[0];
  if (!owner) return false;

  const [resetRow] = await db
    .select()
    .from(passwordResetCodes)
    .where(eq(passwordResetCodes.ownerId, owner.id))
    .limit(1);
  const now = new Date();
  if (
    !resetRow ||
    resetRow.consumedBy !== null ||
    resetRow.expiresAt <= now ||
    resetRow.failedAttempts >= MAX_FAILED_ATTEMPTS ||
    !/^[a-f0-9]{64}$/i.test(resetRow.codeHash)
  ) {
    return false;
  }

  const submittedHash = hashCode(owner.id, code);
  const matches = crypto.timingSafeEqual(
    Buffer.from(submittedHash, "hex"),
    Buffer.from(resetRow.codeHash, "hex"),
  );
  if (!matches) {
    await db
      .update(passwordResetCodes)
      .set({ failedAttempts: sql`${passwordResetCodes.failedAttempts} + 1` })
      .where(
        and(
          eq(passwordResetCodes.ownerId, owner.id),
          isNull(passwordResetCodes.consumedBy),
          gt(passwordResetCodes.expiresAt, now),
          lt(passwordResetCodes.failedAttempts, MAX_FAILED_ATTEMPTS),
        ),
      );
    return false;
  }

  const passwordHash = await bcryptHash(newPassword, 10);
  const claimId = crypto.randomUUID();
  const [, updatedUsers] = await atomic((batch) => [
    batch
      .update(passwordResetCodes)
      .set({ consumedBy: claimId })
      .where(
        and(
          eq(passwordResetCodes.ownerId, owner.id),
          eq(passwordResetCodes.codeHash, submittedHash),
          isNull(passwordResetCodes.consumedBy),
          gt(passwordResetCodes.expiresAt, now),
          lt(passwordResetCodes.failedAttempts, MAX_FAILED_ATTEMPTS),
        ),
      )
      .returning({ ownerId: passwordResetCodes.ownerId }),
    batch
      .update(users)
      .set({ passwordHash })
      .where(
        and(
          eq(users.id, owner.id),
          exists(
            batch
              .select({ ownerId: passwordResetCodes.ownerId })
              .from(passwordResetCodes)
              .where(
                and(
                  eq(passwordResetCodes.ownerId, owner.id),
                  eq(passwordResetCodes.consumedBy, claimId),
                ),
              ),
          ),
        ),
      )
      .returning({ id: users.id }),
  ]);

  return updatedUsers.length === 1;
}

export { genericRequestMessage, invalidCodeMessage };
