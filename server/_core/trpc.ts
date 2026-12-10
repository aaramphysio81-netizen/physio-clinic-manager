import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { asc, eq } from "drizzle-orm";
import { db } from "./db";
import { users } from "../../drizzle/schema";
import type { AppContext } from "./context";

export const OPAQUE_SERVER_ERROR = "Something went wrong. Please try again.";

export const APP_ROLES = ["owner", "admin", "staff", "viewer"] as const;
export type AppRole = (typeof APP_ROLES)[number];

export function normalizeAppRole(role?: string | null): AppRole {
  const normalized = role?.trim().toLowerCase();
  if (
    normalized === "owner" ||
    normalized === "admin" ||
    normalized === "staff" ||
    normalized === "viewer"
  ) {
    return normalized;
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

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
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
    const underlying = error.cause ?? error;
    console.error("[trpc] unhandled error", underlying);
    const { stack: _stack, ...data } = shape.data;
    const isProduction = process.env.NODE_ENV === "production";
    const detail =
      !isProduction && underlying instanceof Error && underlying.message
        ? `${OPAQUE_SERVER_ERROR} (${underlying.message})`
        : OPAQUE_SERVER_ERROR;
    return { ...shape, message: detail, data };
  },
});

export const router = t.router;
export const middleware = t.middleware;
export const publicProcedure = t.procedure;

export const protectedProcedure = t.procedure.use(async ({ ctx, next }) => {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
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

export const activeMemberProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canPerformActivityRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Viewers have read-only access and cannot perform actions on the app.",
    });
  }
  return next({ ctx });
});

export const accountingEditorProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canEditPostedEntriesRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only Owner or Admin can edit or delete posted accounting entries or bills.",
    });
  }
  return next({ ctx });
});

export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (ctx.role !== "admin") {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return next({ ctx });
});

export const ownerProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!canManageOwnerRole(ctx.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Only the Owner can manage users, assign roles, or update owner settings.",
    });
  }
  return next({ ctx });
});