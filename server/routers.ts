import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { compare, hash as bcryptHash } from "bcryptjs";
import { asc, eq } from "drizzle-orm";
import { db } from "./_core/db";
import { users } from "../drizzle/schema";
import {
  router,
  publicProcedure,
  protectedProcedure,
  activeMemberProcedure,
  accountingEditorProcedure,
  ownerProcedure,
} from "./_core/trpc";
import {
  authProvider,
  registerLocalUser,
  createUserByOwner,
  hasExistingOwnerOrUser,
  AuthError,
  RegistrationClosedError,
  UsernameTakenError,
} from "./_core/auth";
import {
  storageCommit,
  storageDeleteOwned,
  storageListByOwner,
  storagePutUrl,
  StorageError,
} from "./_core/storage";
import * as q from "./db";

const execFileAsync = promisify(execFile);

async function pushCodeToGitHub(commitMessage?: string) {
  const cwd = process.cwd();

  await execFileAsync("git", ["add", "-A"], { cwd });

  const { stdout: statusOut } = await execFileAsync("git", ["status", "--porcelain"], { cwd });
  const hasChanges = statusOut.trim().length > 0;

  if (hasChanges) {
    const message =
      commitMessage?.trim() || `chore: push to live (${new Date().toISOString()})`;
    await execFileAsync("git", ["commit", "-m", message], { cwd });
  }

  const { stdout: branchOut } = await execFileAsync(
    "git",
    ["rev-parse", "--abbrev-ref", "HEAD"],
    { cwd },
  );
  const branch = branchOut.trim() || "main";

  const { stdout: pushOut, stderr: pushErr } = await execFileAsync(
    "git",
    ["push", "origin", branch],
    { cwd, timeout: 60_000 },
  );

  return {
    ok: true,
    pushed: true,
    branch,
    hadNewCommit: hasChanges,
    message: hasChanges
      ? `Committed and pushed code to ${branch}. Vercel deployment triggered.`
      : `Working tree already committed; pushed ${branch} to GitHub.`,
    output: (pushOut || pushErr).trim(),
  };
}

const roleEnum = z.enum(["owner", "admin", "staff", "viewer"]);

const usernameSchema = z
  .string()
  .trim()
  .min(2, "Username must be at least 2 characters")
  .max(40, "Username must be at most 40 characters")
  .regex(/^[a-zA-Z0-9._-]+$/, "Use letters, numbers, dots, underscores, or hyphens");

function buildBaseUsername(username?: string | null, email?: string | null): string {
  const cleanedExplicit = (username ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  if (cleanedExplicit.length >= 2) {
    return cleanedExplicit.slice(0, 32);
  }

  const emailPrefix = (email ?? "").split("@")[0] ?? "user";
  const cleanedEmail = emailPrefix
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "");
  return (cleanedEmail || "user").slice(0, 28);
}

async function assertNotLastOwner(userId: string, nextRole?: string) {
  if (nextRole === undefined || nextRole === "owner") return;
  const [target] = await db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!target) {
    throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
  }
  if (target.role === "owner") {
    const owners = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, "owner"));
    if (owners.length <= 1) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "At least one Owner account must remain.",
      });
    }
  }
}

const authRouter = router({
  me: publicProcedure.query(({ ctx }) => ctx.user),

  hasOwner: publicProcedure.query(async () => {
    return { hasOwner: await hasExistingOwnerOrUser() };
  }),

  signup: publicProcedure
    .input(
      z
        .object({
          username: usernameSchema.optional().or(z.literal("")),
          password: z.string().min(6, "Use at least 6 characters"),
          name: z.string().trim().max(120).optional(),
          email: z.string().trim().email().nullable().optional(),
        })
        .refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
          message: "Enter a username or email address",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const baseUsername = buildBaseUsername(input.username, input.email);
        let finalUsername = baseUsername;

        if (!input.username?.trim()) {
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidate =
              attempt === 0
                ? baseUsername
                : `${baseUsername.slice(0, 26)}_${Math.floor(100 + Math.random() * 900)}`;
            const [existing] = await db
              .select({ id: users.id })
              .from(users)
              .where(eq(users.username, candidate))
              .limit(1);
            if (!existing) {
              finalUsername = candidate;
              break;
            }
          }
        }

        const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
        const user = await registerLocalUser(
          finalUsername,
          input.password,
          input.name,
          normalizedEmail,
        );
        await authProvider().login(ctx.c, finalUsername, input.password);
        return user;
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof RegistrationClosedError) {
          throw new TRPCError({ code: "FORBIDDEN", message: e.message });
        }
        if (e instanceof UsernameTakenError) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        if (e instanceof AuthError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw e;
      }
    }),

  login: publicProcedure
    .input(
      z
        .object({
          username: z.string().trim().optional(),
          email: z.string().trim().optional(),
          password: z.string().min(1, "Enter your password"),
        })
        .refine((val) => Boolean(val.email?.trim()) || Boolean(val.username?.trim()), {
          message: "Enter your email or username",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const identifier = (input.email || input.username || "").trim();
        return await authProvider().login(ctx.c, identifier, input.password);
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof AuthError) {
          throw new TRPCError({ code: "UNAUTHORIZED", message: e.message });
        }
        throw e;
      }
    }),

  createUser: ownerProcedure
    .input(
      z
        .object({
          username: usernameSchema.optional().or(z.literal("")),
          password: z.string().min(6, "Use at least 6 characters"),
          name: z.string().trim().max(120).nullable().optional(),
          email: z.string().trim().email().nullable().optional(),
          role: roleEnum.default("viewer"),
        })
        .refine((val) => Boolean(val.username?.trim()) || Boolean(val.email?.trim()), {
          message: "Enter a username or email address",
          path: ["username"],
        }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const baseUsername = buildBaseUsername(input.username, input.email);
        let finalUsername = baseUsername;

        if (!input.username?.trim()) {
          for (let attempt = 0; attempt < 5; attempt++) {
            const candidate =
              attempt === 0
                ? baseUsername
                : `${baseUsername.slice(0, 26)}_${Math.floor(100 + Math.random() * 900)}`;
            const [existing] = await db
              .select({ id: users.id })
              .from(users)
              .where(eq(users.username, candidate))
              .limit(1);
            if (!existing) {
              finalUsername = candidate;
              break;
            }
          }
        }

        const normalizedEmail = input.email ? input.email.trim().toLowerCase() : null;
        return await createUserByOwner(ctx.user.role, {
          ...input,
          username: finalUsername,
          email: normalizedEmail,
        });
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof UsernameTakenError) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        if (e instanceof AuthError) {
          throw new TRPCError({ code: "BAD_REQUEST", message: e.message });
        }
        throw e;
      }
    }),

  updateRole: ownerProcedure
    .input(
      z.object({
        userId: z.uuid(),
        role: roleEnum,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId && input.role !== "owner") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot remove your own Owner role.",
        });
      }
      await assertNotLastOwner(input.userId, input.role);
      const [updated] = await db
        .update(users)
        .set({ role: input.role })
        .where(eq(users.id, input.userId))
        .returning({
          id: users.id,
          username: users.username,
          name: users.name,
          email: users.email,
          role: users.role,
          createdAt: users.createdAt,
        });
      if (!updated) {
        throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
      }
      return updated;
    }),

  updateUser: ownerProcedure
    .input(
      z.object({
        userId: z.uuid(),
        username: usernameSchema.optional(),
        name: z.string().trim().max(120).nullable().optional(),
        email: z.string().trim().email().nullable().optional(),
        role: roleEnum.optional(),
        newPassword: z.string().min(6, "Use at least 6 characters").optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId && input.role && input.role !== "owner") {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot remove your own Owner role.",
        });
      }
      await assertNotLastOwner(input.userId, input.role);

      const normalizedEmail =
        input.email === undefined
          ? undefined
          : input.email
            ? input.email.trim().toLowerCase()
            : null;

      const patch: Partial<typeof users.$inferInsert> = {};
      if (input.username !== undefined) patch.username = input.username;
      if (input.name !== undefined) patch.name = input.name;
      if (normalizedEmail !== undefined) patch.email = normalizedEmail;
      if (input.role !== undefined) patch.role = input.role;
      if (input.newPassword !== undefined) {
        patch.passwordHash = await bcryptHash(input.newPassword, 10);
      }

      try {
        const [updated] = await db
          .update(users)
          .set(patch)
          .where(eq(users.id, input.userId))
          .returning({
            id: users.id,
            username: users.username,
            name: users.name,
            email: users.email,
            role: users.role,
            createdAt: users.createdAt,
          });
        if (!updated) {
          throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
        }
        return updated;
      } catch (e: unknown) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof Error && /unique|duplicate/i.test(e.message)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "That username or email is already in use.",
          });
        }
        throw e;
      }
    }),

  deleteUser: ownerProcedure
    .input(z.object({ userId: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.user.id === input.userId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "You cannot delete your own account while signed in.",
        });
      }

      const [target] = await db
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.id, input.userId))
        .limit(1);
      if (!target) {
        throw new TRPCError({ code: "NOT_FOUND", message: "User not found." });
      }

      if (target.role === "owner") {
        const owners = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.role, "owner"));
        if (owners.length <= 1) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Cannot delete the last remaining Owner account.",
          });
        }
      }

      try {
        await db.delete(users).where(eq(users.id, input.userId));
        return { ok: true, id: input.userId };
      } catch (e: unknown) {
        if (e instanceof Error && /foreign key|constraint/i.test(e.message)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "This user has linked records and cannot be deleted directly. Change their role instead.",
          });
        }
        throw e;
      }
    }),

  listUsers: ownerProcedure.query(async () => {
    return await db
      .select({
        id: users.id,
        username: users.username,
        name: users.name,
        email: users.email,
        role: users.role,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(asc(users.createdAt));
  }),

  logout: publicProcedure.mutation(async ({ ctx }) => {
    await authProvider().logout(ctx.c);
    return { ok: true };
  }),

  changePassword: protectedProcedure
    .input(
      z.object({
        currentPassword: z.string().min(1, "Enter your current password"),
        newPassword: z.string().min(6, "Use at least 6 characters"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const [row] = await db.select().from(users).where(eq(users.id, ctx.user.id)).limit(1);
      if (!row?.passwordHash) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "This account has no password to change.",
        });
      }
      const ok = await compare(input.currentPassword, row.passwordHash);
      if (!ok) {
        throw new TRPCError({
          code: "UNAUTHORIZED",
          message: "Your current password is not correct.",
        });
      }
      if (input.currentPassword === input.newPassword) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Choose a password different from the current one.",
        });
      }
      const passwordHash = await bcryptHash(input.newPassword, 10);
      await db.update(users).set({ passwordHash }).where(eq(users.id, ctx.user.id));
      return { ok: true };
    }),
});

const stageEnum = z.enum(["registered", "opd", "ipd", "discharged"]);
const money = z.number().min(0).max(100_000_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");
const fyCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{4}\/\d{2}$/, "Use BS financial year format like 2084/85");

const patientsRouter = router({
  list: protectedProcedure
    .input(z.object({ stage: stageEnum.optional(), search: z.string().optional() }).optional())
    .query(({ ctx, input }) =>
      q.listPatients(ctx.clinicOwnerId, { stage: input?.stage, search: input?.search }),
    ),

  get: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const detail = await q.getPatientDetail(ctx.clinicOwnerId, input.id);
      if (!detail) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      return detail;
    }),

  create: activeMemberProcedure
    .input(
      z.object({
        fullName: z.string().trim().min(2, "Enter the patient's full name").max(120),
        age: z.number().int().min(0).max(130).nullable().optional(),
        sex: z.string().max(20).nullable().optional(),
        phone: z.string().trim().max(30).nullable().optional(),
        address: z.string().trim().max(300).nullable().optional(),
        complaint: z.string().trim().max(300).nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => q.createPatient(ctx.clinicOwnerId, input)),

  update: activeMemberProcedure
    .input(
      z.object({
        id: z.uuid(),
        fullName: z.string().trim().min(2).max(120).optional(),
        age: z.number().int().min(0).max(130).nullable().optional(),
        sex: z.string().max(20).nullable().optional(),
        phone: z.string().trim().max(30).nullable().optional(),
        address: z.string().trim().max(300).nullable().optional(),
        complaint: z.string().trim().max(300).nullable().optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...rest } = input;
      const row = await q.updatePatient(ctx.clinicOwnerId, id, rest);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      return row;
    }),

  delete: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deletePatient(ctx.clinicOwnerId, input.id);
        if (!deleted) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
        }
        return { ok: true, id: deleted.id };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not delete patient.",
        });
      }
    }),
});

const opdRouter = router({
  send: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        fee: money.optional(),
        treatmentNotes: z.string().trim().max(2000).nullable().optional(),
        sessionsPlanned: z.number().int().min(0).max(200).nullable().optional(),
        packageId: z.uuid().nullable().optional(),
        serviceIds: z.array(z.uuid()).optional(),
        serviceTimes: z.record(z.string(), z.number().int().min(1).max(200)).optional(),
        keepInIpd: z.boolean().optional(),
        issueBillImmediately: z.boolean().default(false),
        otherCharges: money.optional(),
        discount: money.optional(),
        billNotes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const normalizedInput = {
        ...input,
        fee: !input.packageId && (input.serviceIds?.length ?? 0) > 0 ? 0 : input.fee,
      };

      let visit: Awaited<ReturnType<typeof q.sendToOpd>>;
      try {
        visit = await q.sendToOpd(
          ctx.clinicOwnerId,
          normalizedInput.patientId,
          normalizedInput as Parameters<typeof q.sendToOpd>[2],
        );
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not start OPD visit.",
        });
      }
      if (!visit) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });

      let bill = null;
      if (normalizedInput.issueBillImmediately) {
        const visitId =
          typeof visit === "object" && visit !== null && "id" in visit && typeof visit.id === "string"
            ? visit.id
            : null;
        try {
          bill = await q.createOpdBill(ctx.clinicOwnerId, {
            patientId: normalizedInput.patientId,
            opdVisitId: visitId,
            opdFee: normalizedInput.fee,
            otherCharges: normalizedInput.otherCharges,
            discount: normalizedInput.discount,
            notes: normalizedInput.billNotes ?? normalizedInput.treatmentNotes ?? null,
          });
        } catch (e) {
          if (e instanceof TRPCError) throw e;
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: e instanceof Error ? e.message : "Could not issue OPD bill immediately.",
          });
        }
      }

      return { visit, bill };
    }),

  listServices: protectedProcedure.query(({ ctx }) => q.listOpdServices(ctx.clinicOwnerId)),

  createService: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a service name").max(120),
        description: z.string().trim().max(500).nullable().optional(),
        rate: money,
      }),
    )
    .mutation(({ ctx, input }) => q.createOpdService(ctx.clinicOwnerId, input)),

  updateService: ownerProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(2, "Enter a service name").max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        rate: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, ...rest } = input;
        const row = await q.updateOpdService(ctx.clinicOwnerId, id, rest);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Service not found." });
        return row;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not update service.",
        });
      }
    }),

  deleteService: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteOpdService(ctx.clinicOwnerId, input.id);
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Service not found." });
        return { ok: true, id: input.id };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not delete service.",
        });
      }
    }),

  listPackages: protectedProcedure.query(({ ctx }) => q.listOpdPackages(ctx.clinicOwnerId)),

  createPackage: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a package name").max(120),
        description: z.string().trim().max(500).nullable().optional(),
        sessionsIncluded: z.number().int().min(1).max(500).default(1),
        price: money,
      }),
    )
    .mutation(({ ctx, input }) => q.createOpdPackage(ctx.clinicOwnerId, input)),

  updatePackage: ownerProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(2, "Enter a package name").max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        sessionsIncluded: z.number().int().min(1).max(500).optional(),
        price: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const { id, ...rest } = input;
        const row = await q.updateOpdPackage(ctx.clinicOwnerId, id, rest);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Package not found." });
        return row;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not update package.",
        });
      }
    }),

  deletePackage: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const deleted = await q.deleteOpdPackage(ctx.clinicOwnerId, input.id);
        if (!deleted) throw new TRPCError({ code: "NOT_FOUND", message: "Package not found." });
        return { ok: true, id: input.id };
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not delete package.",
        });
      }
    }),

  addItem: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        opdVisitId: z.uuid().nullable().optional(),
        itemType: z.enum(["service", "package"]),
        serviceId: z.uuid().nullable().optional(),
        packageId: z.uuid().nullable().optional(),
        quantity: z.number().int().min(1).max(200).default(1),
        customUnitPrice: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const row = await q.addOpdPatientItem(ctx.clinicOwnerId, input);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Patient or item not found." });
        return row;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not add OPD item.",
        });
      }
    }),

  listUnbilledItems: protectedProcedure
    .input(z.object({ patientId: z.uuid() }))
    .query(({ ctx, input }) => q.listUnbilledOpdItems(ctx.clinicOwnerId, input.patientId)),

  deleteItem: ownerProcedure
    .input(
      z.object({
        id: z.uuid().optional(),
        itemId: z.uuid().optional(),
        patientId: z.uuid().optional(),
        itemName: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const targetId = input.id ?? input.itemId;
      if (!targetId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Item id is required." });
      }
      const ok = await q.removeOpdPatientItem(ctx.clinicOwnerId, targetId);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "OPD charge item not found." });
      return { ok: true, id: targetId };
    }),

  removeItem: ownerProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const ok = await q.removeOpdPatientItem(ctx.clinicOwnerId, input.id);
      if (!ok) throw new TRPCError({ code: "NOT_FOUND", message: "OPD charge item not found." });
      return { ok: true };
    }),
});

const ipdRouter = router({
  admit: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        admittedAt: isoDate.optional(),
        roomType: z.enum(["ac", "non_ac"]).optional(),
        ratePerDay: money,
        foodIncluded: z.boolean(),
        foodRatePerDay: money.optional(),
        visitorFood: z.boolean().optional(),
        bedWard: z.string().trim().max(80).nullable().optional(),
        admittingNotes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const row = await q.admitToIpd(ctx.clinicOwnerId, input.patientId, input);
        if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
        return row;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        if (e instanceof Error && /already has an active admission/.test(e.message)) {
          throw new TRPCError({ code: "CONFLICT", message: e.message });
        }
        throw e;
      }
    }),
});

const billsRouter = router({
  list: protectedProcedure.query(({ ctx }) => q.listBills(ctx.clinicOwnerId)),

  get: protectedProcedure
    .input(z.object({ id: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const result = await q.getBill(ctx.clinicOwnerId, input.id);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Bill not found." });

      const resultObj =
        typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
      const billRow =
        resultObj.bill && typeof resultObj.bill === "object"
          ? (resultObj.bill as Record<string, unknown>)
          : {};
      const patientId =
        typeof billRow.patientId === "string"
          ? billRow.patientId
          : typeof resultObj.patient === "object" &&
              resultObj.patient !== null &&
              "id" in resultObj.patient &&
              typeof (resultObj.patient as { id?: unknown }).id === "string"
            ? (resultObj.patient as { id: string }).id
            : null;

      let opdItems = Array.isArray(billRow.opdItems)
        ? billRow.opdItems
        : Array.isArray(billRow.items)
          ? billRow.items
          : Array.isArray(resultObj.opdItems)
            ? resultObj.opdItems
            : [];

      let opdVisits = Array.isArray(resultObj.opdVisits) ? resultObj.opdVisits : [];

      if (patientId) {
        if (opdItems.length === 0 && typeof q.listUnbilledOpdItems === "function") {
          opdItems = await q.listUnbilledOpdItems(ctx.clinicOwnerId, patientId);
        }
        if (opdVisits.length === 0 || opdItems.length === 0) {
          const patientDetail = await q.getPatientDetail(ctx.clinicOwnerId, patientId);
          const detailObj =
            patientDetail && typeof patientDetail === "object"
              ? (patientDetail as Record<string, unknown>)
              : null;
          if (opdVisits.length === 0 && detailObj && Array.isArray(detailObj.opdVisits)) {
            opdVisits = detailObj.opdVisits;
          }
          if (opdItems.length === 0 && detailObj && Array.isArray(detailObj.opdItems)) {
            opdItems = detailObj.opdItems;
          }
        }
      }

      return {
        ...result,
        bill: {
          ...billRow,
          opdItems,
        },
        opdVisits,
      };
    }),

  createOpdBill: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        opdVisitId: z.uuid().nullable().optional(),
        opdFee: money.optional(),
        otherCharges: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const res = await q.createOpdBill(ctx.clinicOwnerId, input);
        if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
        return res;
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not generate OPD bill.",
        });
      }
    }),

  discharge: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        dischargedAt: isoDate.optional(),
        ratePerDay: money.optional(),
        otherCharges: money.optional(),
        discount: money.optional(),
        opdFee: money.optional(),
        visitorFood: z.boolean().optional(),
        foodRatePerDay: money.optional(),
        notes: z.string().trim().max(2000).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const res = await q.dischargeAndBill(ctx.clinicOwnerId, input.patientId, input);
      if ("error" in res) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      return res;
    }),

  addReceipt: activeMemberProcedure
    .input(
      z.object({
        billId: z.uuid(),
        amount: money,
        method: z.enum(["cash", "card", "upi", "bank", "other"]),
        reference: z.string().trim().max(120).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        receivedAt: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await q.addReceipt(ctx.clinicOwnerId, input);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Bill not found." });
      return row;
    }),

  addAdvanceReceipt: activeMemberProcedure
    .input(
      z.object({
        patientId: z.uuid(),
        amount: money,
        method: z.enum(["cash", "card", "upi", "bank", "other"]),
        reference: z.string().trim().max(120).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        receivedAt: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const row = await q.addAdvanceReceipt(ctx.clinicOwnerId, input);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Patient not found." });
      return row;
    }),

  removeReceipt: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const row = await q.removeReceipt(ctx.clinicOwnerId, input.id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Receipt not found." });
      return { ok: true };
    }),
});

const expensesRouter = router({
  list: protectedProcedure
    .input(z.object({ from: isoDate.optional(), to: isoDate.optional() }).optional())
    .query(({ ctx, input }) => q.listExpenses(ctx.clinicOwnerId, input?.from, input?.to)),

  create: activeMemberProcedure
    .input(
      z
        .object({
          spentAt: isoDate,
          category: z.string().trim().min(1).max(60),
          description: z.string().trim().max(300).nullable().optional(),
          amount: money,
          paidFrom: z.enum(["cash", "bank", "credit"]).optional(),
          settlementType: z.enum(["payment", "credit"]).optional(),
          liabilityLedgerId: z.uuid().nullable().optional(),
          payeeLedgerId: z.uuid().nullable().optional(),
          payeeName: z.string().trim().max(120).nullable().optional(),
        })
        .refine(
          (val) => {
            const isCredit = val.paidFrom === "credit" || val.settlementType === "credit";
            return !isCredit || Boolean(val.liabilityLedgerId || val.payeeLedgerId);
          },
          {
            message: "Select a party, staff, or liability ledger for credit expenses.",
            path: ["liabilityLedgerId"],
          },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createExpense(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not save expense.",
        });
      }
    }),

  remove: accountingEditorProcedure
    .input(z.object({ id: z.uuid() }))
    .mutation(async ({ ctx, input }) => {
      const row = await q.removeExpense(ctx.clinicOwnerId, input.id);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Expense not found." });
      return { ok: true };
    }),

  summary: protectedProcedure.query(({ ctx }) => q.accountingSummary(ctx.clinicOwnerId)),
});

const salesPurchaseRouter = router({
  listItems: protectedProcedure.query(({ ctx }) => q.listTradeItems(ctx.clinicOwnerId)),

  createItem: accountingEditorProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter an item name").max(140),
        sku: z.string().trim().max(40).nullable().optional(),
        unit: z.string().trim().min(1).max(24).default("pcs"),
        purchasePrice: money.optional().default(0),
        salePrice: money.optional().default(0),
        openingStock: z.number().int().min(0).max(1_000_000).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createTradeItem(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not create item.",
        });
      }
    }),

  updateItem: accountingEditorProcedure
    .input(
      z.object({
        id: z.uuid(),
        name: z.string().trim().min(2).max(140).optional(),
        unit: z.string().trim().min(1).max(24).optional(),
        purchasePrice: money.optional(),
        salePrice: money.optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, ...rest } = input;
      const row = await q.updateTradeItem(ctx.clinicOwnerId, id, rest);
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "Item not found." });
      return row;
    }),

  listPurchases: protectedProcedure.query(({ ctx }) => q.listPurchaseBills(ctx.clinicOwnerId)),

  createPurchase: activeMemberProcedure
    .input(
      z
        .object({
          supplierName: z.string().trim().min(2, "Enter supplier name").max(140),
          supplierPhone: z.string().trim().max(30).nullable().optional(),
          supplierInvoiceNo: z.string().trim().max(80).nullable().optional(),
          purchasedAt: isoDate.optional(),
          paymentMethod: z.enum(["cash", "bank", "credit"]).default("cash"),
          liabilityLedgerId: z.uuid().nullable().optional(),
          discount: money.optional(),
          notes: z.string().trim().max(1000).nullable().optional(),
          items: z
            .array(
              z.object({
                itemId: z.uuid(),
                quantity: z.number().int().min(1).max(100_000),
                unitCost: money,
              }),
            )
            .min(1, "Add at least one item"),
        })
        .refine(
          (val) => val.paymentMethod !== "credit" || Boolean(val.liabilityLedgerId),
          {
            message: "Select a supplier/liability ledger for credit purchases.",
            path: ["liabilityLedgerId"],
          },
        ),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createPurchaseBill(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not record purchase bill.",
        });
      }
    }),

  listSales: protectedProcedure.query(({ ctx }) => q.listSalesBills(ctx.clinicOwnerId)),

  createSale: activeMemberProcedure
    .input(
      z.object({
        customerName: z.string().trim().min(2, "Enter customer name").max(140),
        customerPhone: z.string().trim().max(30).nullable().optional(),
        soldAt: isoDate.optional(),
        paymentMethod: z.enum(["cash", "bank", "credit"]).default("cash"),
        paidAmount: money.optional(),
        discount: money.optional(),
        notes: z.string().trim().max(1000).nullable().optional(),
        items: z
          .array(
            z.object({
              itemId: z.uuid(),
              quantity: z.number().int().min(1).max(100_000),
              unitPrice: money,
            }),
          )
          .min(1, "Add at least one item"),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createSalesBill(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not issue customer sales bill.",
        });
      }
    }),
});

const accountingRouter = router({
  overview: protectedProcedure.query(({ ctx }) => q.accountingOverview(ctx.clinicOwnerId)),

  ledgers: protectedProcedure.query(({ ctx }) => q.listLedgers(ctx.clinicOwnerId)),

  balances: protectedProcedure.query(({ ctx }) => q.ledgerBalances(ctx.clinicOwnerId)),

  trial: protectedProcedure.query(({ ctx }) => q.trialBalance(ctx.clinicOwnerId)),

  journal: protectedProcedure
    .input(z.object({ limit: z.number().int().min(1).max(500).optional() }).optional())
    .query(({ ctx, input }) => q.journal(ctx.clinicOwnerId, input?.limit ?? 200)),

  statement: protectedProcedure
    .input(z.object({ ledgerId: z.uuid() }))
    .query(async ({ ctx, input }) => {
      const res = await q.ledgerStatement(ctx.clinicOwnerId, input.ledgerId);
      if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Ledger not found." });
      return res;
    }),

  createLedger: activeMemberProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Enter a ledger name").max(100),
        type: z.string().trim().min(1, "Select or enter an account type").max(50),
        group: z.string().trim().max(60).nullable().optional(),
        openingBalance: money.optional(),
        openedAt: isoDate.optional(),
        contraAccount: z.enum(["equity", "bank", "cash"]).optional(),
        isCashBank: z.boolean().optional(),
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.createLedger(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not create ledger.",
        });
      }
    }),

  createLiability: activeMemberProcedure
    .input(
      z.object({
        name: z.string().trim().min(2, "Give the liability a name").max(80),
        kind: z.string().trim().min(1).max(40),
        openingBalance: money,
        openedAt: isoDate,
        account: z.enum(["cash", "bank"]),
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .mutation(({ ctx, input }) => q.createLiability(ctx.clinicOwnerId, input)),

  settleLiability: activeMemberProcedure
    .input(
      z.object({
        liabilityId: z.uuid(),
        amount: money.refine((val) => val > 0, "Enter a payment amount greater than zero"),
        account: z.enum(["cash", "bank"]).default("cash"),
        paidAt: isoDate.optional(),
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.settleLiability(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not record liability payment.",
        });
      }
    }),

  transfer: activeMemberProcedure
    .input(
      z.object({
        from: z.enum(["cash", "bank"]),
        to: z.enum(["cash", "bank"]),
        amount: money,
        movedAt: isoDate,
        notes: z.string().trim().max(300).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.transferCashBank(ctx.clinicOwnerId, input);
      } catch (e) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Transfer failed.",
        });
      }
    }),
});

const fiscalYearRouter = router({
  list: protectedProcedure.query(({ ctx }) => q.listFiscalYears(ctx.clinicOwnerId)),

  previewRollover: accountingEditorProcedure
    .input(
      z.object({
        sourceFiscalYear: fyCodeSchema.default("2083/84"),
        targetFiscalYear: fyCodeSchema.default("2084/85"),
        startDateAd: isoDate.optional(),
        carryStock: z.boolean().optional(),
        carryReceivables: z.boolean().optional(),
        closeNetProfitToEquity: z.boolean().optional(),
      }),
    )
    .query(async ({ ctx, input }) => {
      if (input.sourceFiscalYear === input.targetFiscalYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "New financial year must be different from the current financial year.",
        });
      }
      try {
        return await q.previewFiscalYearRollover(ctx.clinicOwnerId, input);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not preview financial year rollover.",
        });
      }
    }),

  createAndTransfer: accountingEditorProcedure
    .input(
      z.object({
        sourceFiscalYear: fyCodeSchema.default("2083/84"),
        targetFiscalYear: fyCodeSchema.default("2084/85"),
        startDateAd: isoDate.optional(),
        carryStock: z.boolean().default(true),
        carryReceivables: z.boolean().default(true),
        closeNetProfitToEquity: z.boolean().default(true),
        switchActive: z.boolean().default(true),
        notes: z.string().trim().max(500).nullable().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      if (input.sourceFiscalYear === input.targetFiscalYear) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Target financial year must be different from the source financial year.",
        });
      }
      try {
        return await q.createAndTransferFiscalYear(ctx.clinicOwnerId, {
          ...input,
          actorId: ctx.user.id,
        });
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not create or transfer financial year.",
        });
      }
    }),

  setActive: accountingEditorProcedure
    .input(z.object({ fiscalYear: fyCodeSchema }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await q.setActiveFiscalYear(ctx.clinicOwnerId, input.fiscalYear);
      } catch (e) {
        if (e instanceof TRPCError) throw e;
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: e instanceof Error ? e.message : "Could not switch financial year.",
        });
      }
    }),
});

const reportsRouter = router({
  packages: protectedProcedure.query(({ ctx }) => q.getPackageReport(ctx.clinicOwnerId)),
  clinicSummary: protectedProcedure
    .input(
      z
        .object({
          period: z.enum(["today", "month", "all"]).optional(),
        })
        .optional(),
    )
    .query(({ ctx, input }) => q.getClinicReport(ctx.clinicOwnerId, input?.period ?? "all")),
});

const settingsRouter = router({
  get: protectedProcedure.query(({ ctx }) => q.getSettings(ctx.clinicOwnerId)),

  save: accountingEditorProcedure
    .input(
      z.object({
        clinicName: z.string().trim().min(1).max(120),
        currency: z.string().trim().min(1).max(8),
        defaultRateWithFood: money.optional(),
        defaultRateWithoutFood: money.optional(),
      }),
    )
    .mutation(({ ctx, input }) => q.saveSettings(ctx.clinicOwnerId, input)),
});

const dashboardRouter = router({
  clinic: protectedProcedure.query(async ({ ctx }) => {
    const [dash, billRows] = await Promise.all([
      q.getDashboard(ctx.clinicOwnerId),
      q.listBills(ctx.clinicOwnerId),
    ]);

    const totalSales =
      Math.round(
        (billRows as { total?: string | number | null }[]).reduce(
          (sum, b) => {
            const n = Number(b?.total ?? 0);
            return sum + (Number.isFinite(n) ? n : 0);
          },
          0,
        ) * 100,
      ) / 100;

    return {
      ...dash,
      stats: {
        ...(dash?.stats ?? {}),
        totalSales,
      },
    };
  }),
});

const deploymentRouter = router({
  pushToLive: ownerProcedure
    .input(
      z
        .object({
          commitMessage: z.string().trim().max(200).optional(),
        })
        .optional(),
    )
    .mutation(async ({ input }) => {
      try {
        return await pushCodeToGitHub(input?.commitMessage);
      } catch (e: unknown) {
        const err = e as { message?: string; stderr?: string; stdout?: string };
        const detail = (err?.stderr || err?.stdout || err?.message || "Git push failed").trim();
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: detail,
        });
      }
    }),
});

export function sanitizeBasename(name: string): string {
  const last = name.split(/[/\\]/).pop() ?? "";
  const dot = last.lastIndexOf(".");
  const rawStem = dot > 0 ? last.slice(0, dot) : last;
  const rawExt = dot > 0 ? last.slice(dot + 1) : "";
  const stem = rawStem.replace(/[^A-Za-z0-9._-]/g, "").replace(/^\.+/, "") || "upload";
  const ext = rawExt.replace(/[^A-Za-z0-9]/g, "").slice(0, 10);
  return ext ? `${stem}.${ext}` : stem;
}

const filesRouter = router({
  uploadUrl: activeMemberProcedure
    .input(z.object({ name: z.string().min(1), contentType: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const key = `${crypto.randomUUID()}-${sanitizeBasename(input.name)}`;
      try {
        const { uploadUrl, publicPath } = await storagePutUrl(key, input.contentType, {
          ownerId: ctx.clinicOwnerId,
        });
        return { key, uploadUrl, publicPath };
      } catch (e) {
        if (e instanceof StorageError && e.code === "failed") {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "That file type is not supported. Use an image or PDF.",
          });
        }
        throw e;
      }
    }),

  commit: activeMemberProcedure
    .input(z.object({ key: z.string().min(1), name: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await storageCommit(input.key, { ownerId: ctx.clinicOwnerId, name: input.name });
      } catch (e) {
        if (e instanceof StorageError && e.code === "not_found") {
          throw new TRPCError({ code: "NOT_FOUND", message: "Upload not found — please retry." });
        }
        if (e instanceof StorageError && e.code === "forbidden") {
          throw new TRPCError({ code: "FORBIDDEN", message: "That file belongs to another account." });
        }
        throw e;
      }
    }),

  list: protectedProcedure.query(({ ctx }) => storageListByOwner(ctx.clinicOwnerId)),

  remove: accountingEditorProcedure
    .input(z.object({ key: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await storageDeleteOwned(ctx.clinicOwnerId, input.key);
      } catch (e) {
        if (e instanceof StorageError && e.code === "forbidden") {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Malformed file key." });
        }
        throw e;
      }
    }),
});

export const appRouter = router({
  auth: authRouter,
  patients: patientsRouter,
  opd: opdRouter,
  ipd: ipdRouter,
  bills: billsRouter,
  expenses: expensesRouter,
  salesPurchase: salesPurchaseRouter,
  accounting: accountingRouter,
  fiscalYear: fiscalYearRouter,
  reports: reportsRouter,
  settings: settingsRouter,
  dashboard: dashboardRouter,
  deployment: deploymentRouter,
  files: filesRouter,
});

export type AppRouter = typeof appRouter;