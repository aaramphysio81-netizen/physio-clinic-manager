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

// ─────────────────────────────────────────────────────────────────────────────
// AuthProvider abstraction (DESIGN §5.1). Business code depends only on the
// SessionUser it yields, NEVER on how the user authenticated. M1 wires only
// LocalAuthProvider; SsoAuthProvider is a reserved stub. Swapping/adding a
// provider later touches only this file + config — zero business-code churn.
// ─────────────────────────────────────────────────────────────────────────────
export interface AuthProvider {
  /** Resolve the current user from the request, or null if unauthenticated. */
  getSession(c: Context): Promise<SessionUser | null>;
  /** Begin a session (sets the auth cookie). Throws on bad credentials. */
  login(c: Context, username: string, password: string): Promise<SessionUser>;
  /** End the current session (clears the auth cookie). */
  logout(c: Context): Promise<void>;
}

export type AssignableUserRole = "owner" | "admin" | "staff" | "viewer";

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

const COOKIE = sessionCookieName(env.appSlug);
const secretKey = new TextEncoder().encode(env.jwtSecret);

function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toSessionUser(row: typeof users.$inferSelect): SessionUser {
  // password_hash is intentionally dropped here — never leaves the auth layer.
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
    const token = getCookie(c, COOKIE);
    if (!token) return null;
    try {
      const { payload } = await jwtVerify(token, secretKey);
      const userId = payload.sub;
      if (!userId) return null;
      const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
      return row ? toSessionUser(row) : null;
    } catch {
      return null; // expired / tampered / wrong key → treat as anonymous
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

    // Constant-ish: still run a compare when the user is missing to blunt timing.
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
      deleteCookie(c, COOKIE, opt);
    }
  }

  async #setSession(c: Context, userId: string): Promise<void> {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime("30d")
      .sign(secretKey);
    setCookie(c, COOKIE, token, sessionCookieOptions(env.isProd || requestIsSecure(c)));
  }
}

// Reserved for post-M1 SSO (OIDC / Teamily IdP). NOT implemented — its presence
// only proves the seam holds; it is never wired in M1 (DESIGN §5.1).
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

// An app built without user accounts: nobody can ever be signed in, and any
// attempt to log in is refused. This throws TRPCError (FORBIDDEN) rather than
// AuthError on purpose: authRouter.signup only translates EmailTakenError and
// rethrows everything else, so an AuthError would surface as a 500.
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
  async logout(): Promise<void> {
    // No session exists, so there is nothing to clear.
  }
}

export class AuthError extends Error {}

/** Thrown when public registration is attempted after an owner already exists. */
export class RegistrationClosedError extends AuthError {}

/** Signup or user creation hit the `users.username` UNIQUE index. */
export class UsernameTakenError extends AuthError {}

let _provider: AuthProvider | undefined;
export function authProvider(): AuthProvider {
  if (!_provider) {
    // Anything other than "none" / "sso" (including a typo) falls back to local.
    _provider =
      env.authProvider === "none"
        ? new NoAuthProvider()
        : env.authProvider === "sso"
          ? new SsoAuthProvider()
          : new LocalAuthProvider();
  }
  return _provider;
}

/** False when the app was built without user accounts (AUTH_PROVIDER=none). */
export function accountsEnabled(): boolean {
  return env.authProvider !== "none";
}

/** Returns true if at least one user account already exists in the database. */
export async function hasExistingOwnerOrUser(): Promise<boolean> {
  const [{ value }] = await db.select({ value: count() }).from(users);
  return Number(value) > 0;
}

/**
 * First-time registration only: if no users exist yet, creates the first account
 * with role "owner". Once any user exists, public signup is disabled.
 */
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

  const passwordHash = await bcryptHash(password, 10);

  return await db.transaction(async (tx) => {
    const [{ value }] = await tx.select({ value: count() }).from(users);
    if (Number(value) > 0) {
      throw new RegistrationClosedError(
        "Public signup is disabled. Ask the clinic owner to create your account.",
      );
    }

    try {
      const [row] = await tx
        .insert(users)
        .values({
          username: cleanUsername,
          email: email ? normalizeEmail(email) : null,
          passwordHash,
          name: name?.trim() || cleanUsername,
          role: "owner",
        })
        .returning();
      return toSessionUser(row);
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new UsernameTakenError("That username is already taken.");
      }
      throw e;
    }
  });
}

/**
 * Owner-only user creation: allows a signed-in clinic owner to create new
 * users with a username, password, and role ("owner" | "admin" | "staff" | "viewer").
 */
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

  const passwordHash = await bcryptHash(input.password, 10);
  const assignedRole = normalizeAssignableRole(input.role);

  try {
    const [row] = await db
      .insert(users)
      .values({
        username: cleanUsername,
        email: input.email ? normalizeEmail(input.email) : null,
        passwordHash,
        name: input.name?.trim() || cleanUsername,
        role: assignedRole,
      })
      .returning();
    return toSessionUser(row);
  } catch (e) {
    if (isUniqueViolation(e)) {
      throw new UsernameTakenError("That username already exists.");
    }
    throw e;
  }
}