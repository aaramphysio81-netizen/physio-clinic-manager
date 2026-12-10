import type { Context as HonoContext } from "hono";
import { db } from "./db";
import { authProvider } from "./auth";

export async function createContext(c: HonoContext) {
  let user = null;
  try {
    user = await authProvider().getSession(c);
  } catch (err) {
    console.error("[context] failed to resolve session user:", err);
    user = null;
  }
  return { c, db, user };
}

export type AppContext = Awaited<ReturnType<typeof createContext>>;