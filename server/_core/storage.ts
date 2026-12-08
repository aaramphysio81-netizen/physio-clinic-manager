import type { Context } from "hono";
import { and, count, desc, eq, isNull, type SQL } from "drizzle-orm";
import { env } from "./env";
import { db } from "./db";
import { files } from "../../drizzle/schema";

type Op = "put" | "get" | "head" | "delete";

export type StorageErrorCode = "not_found" | "forbidden" | "not_configured" | "failed";

export class StorageError extends Error {
  constructor(message: string, readonly code: StorageErrorCode) {
    super(message);
    this.name = "StorageError";
  }
}

export type FileRecord = typeof files.$inferSelect;

function canonicalKey(relKey: string): string {
  const stripped = relKey.replace(/^\/+/, "");
  if (!stripped) throw new StorageError("empty storage key", "forbidden");
  for (const segment of stripped.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new StorageError(`unsafe storage key (diverges from platform normalization): ${relKey}`, "forbidden");
    }
  }
  return stripped;
}

async function callStorage<T>(op: Op, path: string, contentType?: string): Promise<T> {
  if (!env.storage.presignUrl || !env.storage.token) {
    throw new StorageError(
      "App storage not configured (APP_STORAGE_PRESIGN_URL / APP_STORAGE_TOKEN).",
      "not_configured",
    );
  }
  const res = await fetch(env.storage.presignUrl, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.storage.token}` },
    body: JSON.stringify({ op, path, contentType }),
  });
  if (res.status === 404) throw new StorageError(`no such object: ${path}`, "not_found");
  if (!res.ok) throw new StorageError(`storage ${op} failed: ${res.status}`, "failed");
  const body = (await res.json()) as T & { path?: string };

  if (typeof body.path === "string" && body.path !== path) {
    throw new StorageError(
      `storage key normalization disagrees with the platform: sent ${path}, platform used ${body.path}`,
      "forbidden",
    );
  }
  return body;
}

export async function storageGet(relKey: string): Promise<FileRecord | null> {
  const [row] = await db.select().from(files).where(eq(files.key, canonicalKey(relKey))).limit(1);
  return row ?? null;
}

async function assertNotOwnedByOther(relKey: string, ownerId?: string | null): Promise<void> {
  if (!ownerId) return;
  const existing = await storageGet(relKey);
  if (existing?.ownerId && existing.ownerId !== ownerId) {
    throw new StorageError(`key already owned by another user: ${canonicalKey(relKey)}`, "forbidden");
  }
}

export async function storageCommit(
  relKey: string,
  opts: { ownerId?: string | null; name?: string } = {},
): Promise<FileRecord> {
  const key = canonicalKey(relKey);
  await assertNotOwnedByOther(key, opts.ownerId);
  const meta = await callStorage<{ size: number; contentType: string | null }>("head", key);
  const values = {
    key,
    ownerId: opts.ownerId ?? null,
    name: opts.name ?? key.split("/").pop() ?? key,
    size: meta.size,
    contentType: meta.contentType,
  };
  const [row] = await db
    .insert(files)
    .values(values)
    .onConflictDoUpdate({
      target: files.key,
      set: { name: values.name, size: values.size, contentType: values.contentType },
    })
    .returning();
  return row;
}

const MAX_LIMIT = 200;

function page(opts: { limit?: number; offset?: number }) {
  return {
    limit: Math.max(1, Math.min(opts.limit ?? 50, MAX_LIMIT)),
    offset: Math.max(0, opts.offset ?? 0),
  };
}

export async function storageListByOwner(
  ownerId: string,
  opts: { limit?: number; offset?: number } = {},
): Promise<FileRecord[]> {
  const { limit, offset } = page(opts);
  return db.select().from(files).where(eq(files.ownerId, ownerId))
    .orderBy(desc(files.createdAt)).limit(limit).offset(offset);
}

export async function storageListAll(
  opts: { limit?: number; offset?: number } = {},
): Promise<FileRecord[]> {
  const { limit, offset } = page(opts);
  return db.select().from(files).orderBy(desc(files.createdAt)).limit(limit).offset(offset);
}

export async function storageCountByOwner(ownerId: string): Promise<number> {
  const [row] = await db.select({ value: count() }).from(files).where(eq(files.ownerId, ownerId));
  return row?.value ?? 0;
}

export async function storageCountAll(): Promise<number> {
  const [row] = await db.select({ value: count() }).from(files);
  return row?.value ?? 0;
}

async function deleteRowThenObject(key: string, where: SQL | undefined): Promise<boolean> {
  const removed = await db.delete(files).where(where).returning();
  if (removed.length === 0) return false;
  await callStorage<{ deleted: boolean }>("delete", key);
  return true;
}

export async function storageDeleteOwned(ownerId: string, relKey: string): Promise<boolean> {
  const key = canonicalKey(relKey);
  return deleteRowThenObject(key, and(eq(files.key, key), eq(files.ownerId, ownerId)));
}

export async function storageDeleteAny(relKey: string): Promise<boolean> {
  const key = canonicalKey(relKey);
  return deleteRowThenObject(key, eq(files.key, key));
}

export async function storageDeleteAnonymous(relKey: string): Promise<boolean> {
  const key = canonicalKey(relKey);
  return deleteRowThenObject(key, and(eq(files.key, key), isNull(files.ownerId)));
}

export async function storagePutUrl(
  relKey: string,
  contentType?: string,
  opts: { ownerId?: string | null } = {},
): Promise<{ uploadUrl: string; publicPath: string }> {
  const key = canonicalKey(relKey);
  await assertNotOwnedByOther(key, opts.ownerId);
  const { url } = await callStorage<{ url: string }>("put", key, contentType);
  return { uploadUrl: url, publicPath: `/app-storage/${key}` };
}

export async function serveAppStorage(c: Context): Promise<Response> {
  const raw = c.req.path.replace(/^\/app-storage\//, "");
  try {
    const key = canonicalKey(raw);
    const { url } = await callStorage<{ url: string }>("get", key);
    c.header("Cache-Control", "no-store");
    return c.redirect(url, 307);
  } catch {
    return c.text("Not found", 404);
  }
}