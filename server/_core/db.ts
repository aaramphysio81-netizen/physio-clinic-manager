import { neon } from "@neondatabase/serverless";
import { drizzle as drizzleHttp, type NeonHttpDatabase } from "drizzle-orm/neon-http";
import { drizzle as drizzleTcp } from "drizzle-orm/node-postgres";
import type { BatchItem, BatchResponse } from "drizzle-orm/batch";
import pg from "pg";
import * as schema from "../../drizzle/schema";
import { env } from "./env";

export type AppDB = Omit<NeonHttpDatabase<typeof schema>, "transaction" | "batch">;

function makeTcp() {
  const isSupabaseOrSsl =
    /supabase\.co|pooler\.supabase\.com|sslmode=require/i.test(env.databaseUrl);
  const pool = new pg.Pool({
    connectionString: env.databaseUrl,
    max: env.dbPoolMax,
    ...(isSupabaseOrSsl ? { ssl: { rejectUnauthorized: false } } : {}),
  });
  pool.on("error", (err) => console.error("[db] idle client error", err));
  return drizzleTcp(pool, { schema });
}

let cachedDriver: ReturnType<typeof makeTcp> | NeonHttpDatabase<typeof schema> | null = null;

function getDriver() {
  if (cachedDriver) return cachedDriver;
  if (env.dbDriver === "http") {
    cachedDriver = drizzleHttp(neon(env.databaseUrl), { schema });
  } else {
    cachedDriver = makeTcp();
  }
  return cachedDriver;
}

export const db: AppDB = new Proxy({} as AppDB, {
  get(_target, prop, receiver) {
    const target = getDriver() as unknown as Record<PropertyKey, unknown>;
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});

export async function atomic<T extends Readonly<[BatchItem<"pg">, ...BatchItem<"pg">[]]>>(
  build: (d: AppDB) => T,
): Promise<BatchResponse<T>> {
  const activeDriver = getDriver();
  if (env.dbDriver === "http") {
    return (activeDriver as NeonHttpDatabase<typeof schema>).batch(build(db));
  }
  const out: unknown[] = [];
  await (activeDriver as ReturnType<typeof makeTcp>).transaction(async (tx) => {
    for (const q of build(tx as unknown as AppDB)) out.push(await q);
  });
  return out as BatchResponse<T>;
}

export { schema };
export type DB = AppDB;
export { isUniqueViolation } from "./db-errors";