import type { Context as HonoContext } from "hono";
import { db } from "./db";
import { authProvider } from "./auth";

export async function createContext(c: HonoContext) {
  const user = await authProvider().getSession(c);
  return { c, db, user };
}

export type AppContext = Awaited<ReturnType<typeof createContext>>;