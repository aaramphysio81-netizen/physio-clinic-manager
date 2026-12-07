import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { users } from "../../drizzle/schema";
import type { AppContext } from "./context";

/** All a client ever learns about an unhandled server failure. */
export const OPAQUE_SERVER_ERROR = "Something went wrong. Please try again.";

export const APP_ROLES = ["owner", "admin", "staff", "viewer"] as const;
export type AppRole = (typeof APP_ROLES)[number];

export function normalizeAppRole(role?: string | null): AppRole {
  if (role === "owner" || role === "admin" || role === "staff" || role === "viewer") {
    return role;
  }
  return "viewer";
}

export function canPerformActivityRole(role?: string | null): boolean {
  const r = normalizeAppRole(role);
  return r === "owner" || r === "admin" || r === "staff";
}

export function canEditPostedEntriesRole(role?: string | null): boolean {
  const r = normalizeAppRole(role);
  return r === "owner" || r === "admin";
}

export function canManageOwnerRole(role?: string | null): boolean {
  return normalizeAppRole(role) === "owner";
}

async function resolveClinicOwnerId(userId: string, role: AppRole): Promise<string> {
  if (role === "owner") return userId;
  const [owner] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "owner"))
    .orderBy(asc(users.createdAt))
    .limit(1);
  return owner?.id ?? userId;
}

const t = initTRPC.context<AppContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    if (error.code !== "INTERNAL_SERVER_ERROR") return shape;
    // eslint-disable-next-line no-console
    console.error("[trpc] unhandled error", error.cause ?? error); // detail stays server-side
    // `stack` (dev only) starts with the same message — drop it with the rest.
    const { stack: _stack, ...data } = shape.data;
    return { ...shape, message: OPAQUE_SERVER_ERROR, data };
  },
});

export const router = t.router;
export const middleware = t.middleware;

/** Open to anyone. */
export const publicProcedure = t.procedure;

/** Requires an authenticated user; narrows ctx.user to non-null for downstream
 *  middleware/procedures and resolves ctx.clinicOwnerId for shared clinic records. */
export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
  const role = normalizeAppRole(ctx.user.role);
  const clinicOwnerId = await resolveClinicOwnerId(ctx.user.id, role);
  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
      role,
      clinicOwnerId,
    },
  });
});

/** Allows 'owner', 'admin', and 'staff'; blocks 'viewer' from taking actions/mutations. */
export const activeMemberProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canPerformActivityRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Viewers have read-only access and cannot perform actions on the app.",
    });
  }
  return next({ ctx });
});

/** Allows 'owner' and 'admin' to edit or delete posted accounting entries or bills; blocks 'staff' and 'viewer'. */
export const accountingEditorProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canEditPostedEntriesRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only Owner or Admin can edit or delete posted accounting entries or bills.",
    });
  }
  return next({ ctx });
});

/** Requires role === 'admin'. Builds on protectedProcedure, so ctx.user is non-null. */
export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin") throw new TRPCError({ code: "FORBIDDEN" });
  return next({ ctx });
});

/** Requires role === 'owner' for user creation, role assignment, and owner settings. */
export const ownerProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canManageOwnerRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the Owner can manage users, assign roles, or update owner settings.",
    });
  }
  return next({ ctx });
});