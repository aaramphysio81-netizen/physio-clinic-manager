import type { Context } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { SignJWT, jwtVerify } from "jose";
import { compare, hash as bcryptHash } from "bcryptjs";
import { count, eq, or, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { db } from "./db";
import { isUniqueViolation } from "./db-errors";
import { users } from "../../drizzle/schema";
import { env } from "./env";
import { sessionCookieName, type UserRole } from "../../shared/constants";
import type { SessionUser } from "../../shared/types";
import {
  requestIsSecure,
  sessionCookieClearOptions,
  sessionCookieOptions,
} from "./session-cookie";

export interface AuthProvider {
  getSession(c: Context): Promise<SessionUser | null>;
  login(c: Context, username: string, password: string): Promise<SessionUser>;
  logout(c: Context): Promise<void>;
}

export type AssignableUserRole = "owner" | "admin" | "staff" | "viewer";

type DbExecutor = typeof db;

export function isAdminOrOwnerRole(role?: string | null): boolean {
  if (!role) return false;
  const normalized = role.trim().toLowerCase();
  return normalized === "owner" || normalized === "admin";
}

export function assertAdminOrOwnerRole(
  role: string | undefined | null,
  message = "Only the owner or admin can perform this action.",
): void {
  if (!isAdminOrOwnerRole(role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message,
    });
  }
}

function normalizeAssignableRole(role?: string | null): AssignableUserRole {
  if (role === "owner" || role === "admin" || role === "staff" || role === "viewer") {
    return role;
  }
  return "viewer";
}

function getCookieName(): string {
  return sessionCookieName(env.appSlug);
}

function getSecretKey(): Uint8Array {
  return new TextEncoder().encode(env.jwtSecret);
}

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function isEmailUniqueViolation(err: unknown, normalizedEmail: string | null): boolean {
  if (!normalizedEmail || !isUniqueViolation(err)) return false;
  const seen = new Set<unknown>();
  for (let current: unknown = err; current && typeof current === "object" && !seen.has(current); ) {
    seen.add(current);
    const record = current as {
      detail?: unknown;
      constraint?: unknown;
      message?: unknown;
      params?: unknown;
      cause?: unknown;
    };
    const parts = [record.detail, record.constraint, record.message]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
      .toLowerCase();
    const paramsIncludeEmail =
      Array.isArray(record.params) &&
      record.params.some(
        (value) => typeof value === "string" && value.toLowerCase() === normalizedEmail,
      );
    if (parts.includes("email") || parts.includes(normalizedEmail) || paramsIncludeEmail) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

async function runInTransaction<T>(fn: (executor: DbExecutor) => Promise<T>): Promise<T> {
  const txFn = (db as unknown as {
    transaction?: (cb: (tx: unknown) => Promise<T>) => Promise<T>;
  }).transaction;
  if (typeof txFn === "function") {
    return await txFn.call(db, async (tx) => await fn(tx as unknown as DbExecutor));
  }
  return await fn(db);
}

function toSessionUser(row: typeof users.$inferSelect): SessionUser {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    name: row.name,
    role: normalizeAssignableRole(row.role) as UserRole,
  } as SessionUser;
}

class LocalAuthProvider implements AuthProvider {
  async getSession(c: Context): Promise<SessionUser | null> {
    const token = getCookie(c, getCookieName());
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, getSecretKey());
      const userId = payload.sub;
      if (!userId) return null;
      const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      return row ? toSessionUser(row) : null;
    } catch {
      return null;
    }
  }

  async login(c: Context, username: string, password: string): Promise<SessionUser> {
    const rawIdentifier = username.trim();
    const cleanUsername = normalizeUsername(rawIdentifier);
    const cleanEmail = normalizeEmail(rawIdentifier);

    const [row] = await db
      .select()
      .from(users)
      .where(
        or(
          eq(users.username, cleanUsername),
          sql`lower(${users.email}) = ${cleanEmail}`,
        ),
      )
      .limit(1);

    const hash = row?.passwordHash ?? "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv";
    const ok = await compare(password, hash);
    if (!row || !row.passwordHash || !ok) {
      throw new AuthError("Invalid username or password");
    }
    await this.#setSession(c, row.id);
    return toSessionUser(row);
  }

  async logout(c: Context): Promise<void> {
    for (const opt of sessionCookieClearOptions()) {
      deleteCookie(c, getCookieName(), opt);
    }
  }

  async #setSession(c: Context, userId: string): Promise<void> {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(getSecretKey());
    setCookie(c, getCookieName(), token, sessionCookieOptions(env.isProd || requestIsSecure(c)));
  }
}

class SsoAuthProvider implements AuthProvider {
  async getSession(): Promise<SessionUser | null> {
    throw new Error("SsoAuthProvider not implemented (reserved seam — DESIGN §5.1).");
  }
  async login(): Promise<SessionUser> {
    throw new Error("SsoAuthProvider not implemented (reserved seam — DESIGN §5.1).");
  }
  async logout(): Promise<void> {
    throw new Error("SsoAuthProvider not implemented (reserved seam — DESIGN §5.1).");
  }
}

const NO_ACCOUNTS_MESSAGE = "This app does not have user accounts.";
function noAccountsError(): TRPCError {
  return new TRPCError({ code: "FORBIDDEN", message: NO_ACCOUNTS_MESSAGE });
}

class NoAuthProvider implements AuthProvider {
  async getSession(): Promise<SessionUser | null> {
    return null;
  }
  async login(): Promise<SessionUser> {
    throw noAccountsError();
  }
  async logout(): Promise<void> {}
}

export class AuthError extends Error {}
export class RegistrationClosedError extends AuthError {}
export class UsernameTakenError extends AuthError {}
export class EmailTakenError extends AuthError {}

let _provider: AuthProvider | undefined;
export function authProvider(): AuthProvider {
  if (!_provider) {
    _provider =
      env.authProvider === "none"
        ? new NoAuthProvider()
        : env.authProvider === "sso"
          ? new SsoAuthProvider()
          : new LocalAuthProvider();
  }
  return _provider;
}

export function accountsEnabled(): boolean {
  return env.authProvider !== "none";
}

export async function hasExistingOwnerOrUser(): Promise<boolean> {
  const [{ value }] = await db.select({ value: count() }).from(users);
  return Number(value) > 0;
}

export async function registerLocalUser(
  username: string,
  password: string,
  name?: string,
  email?: string | null,
): Promise<SessionUser> {
  if (env.authProvider === "none") throw noAccountsError();

  const cleanUsername = normalizeUsername(username);
  if (!cleanUsername) {
    throw new AuthError("Username is required.");
  }

  const normalizedEmail = email
    ? normalizeEmail(email)
    : cleanUsername.includes("@")
      ? cleanUsername
      : null;
  const passwordHash = await bcryptHash(password, 10);

  return await runInTransaction(async (txDb) => {
    const [{ value }] = await txDb.select({ value: count() }).from(users);
    if (Number(value) > 0) {
      throw new RegistrationClosedError(
        "Public signup is disabled. Ask the clinic owner to create your account.",
      );
    }

    try {
      const [row] = await txDb
        .insert(users)
        .values({
          username: cleanUsername,
          email: normalizedEmail,
          passwordHash,
          name: name?.trim() || cleanUsername,
          role: "owner",
        })
        .returning();
      return toSessionUser(row);
    } catch (e) {
      if (isEmailUniqueViolation(e, normalizedEmail)) {
        throw new EmailTakenError("That email is already registered.");
      }
      if (isUniqueViolation(e)) {
        throw new UsernameTakenError("That username is already taken.");
      }
      throw e;
    }
  });
}

export async function createUserByOwner(
  actorRole: string | undefined,
  input: {
    username: string;
    password: string;
    name?: string | null;
    email?: string | null;
    role?: AssignableUserRole;
  },
): Promise<SessionUser> {
  if (env.authProvider === "none") throw noAccountsError();
  if (actorRole !== "owner") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the owner can create new users.",
    });
  }

  const cleanUsername = normalizeUsername(input.username);
  if (!cleanUsername) {
    throw new AuthError("Username is required.");
  }

  const normalizedEmail = input.email ? normalizeEmail(input.email) : null;
  const passwordHash = await bcryptHash(input.password, 10);
  const assignedRole = normalizeAssignableRole(input.role);

  try {
    const [row] = await db
      .insert(users)
      .values({
        username: cleanUsername,
        email: normalizedEmail,
        passwordHash,
        name: input.name?.trim() || cleanUsername,
        role: assignedRole,
      })
      .returning();
    return toSessionUser(row);
  } catch (e) {
    if (isEmailUniqueViolation(e, normalizedEmail)) {
      throw new EmailTakenError("That email already exists.");
    }
    if (isUniqueViolation(e)) {
      throw new UsernameTakenError("That username already exists.");
    }
    throw e;
  }
}