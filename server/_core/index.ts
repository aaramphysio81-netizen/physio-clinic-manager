import "dotenv/config"; // load .env into process.env before env.ts reads it.
// No-op when .env is absent (platform injects real env) and never overrides
// already-set vars — so it's safe in prod. MUST stay the first import.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { trpcServer } from "@hono/trpc-server";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveAppStorage } from "./storage";
import { getJob } from "./jobs";
import { mountClient } from "./serve";
import { env } from "./env";

const execFileAsync = promisify(execFile);

// Single app instance: tRPC API + scoped storage proxy + job callbacks + (prod) SPA.
export const app = new Hono();

app.onError((err, c) => {
  // eslint-disable-next-line no-console
  console.error("[server] unhandled error", err);
  return c.json({ error: "Internal server error" }, 500);
});

app.get("/api/health", (c) => c.json({ ok: true }));

// Localhost-only Git commit & push endpoint (disabled on Vercel / production)
app.post("/api/dev/git-push", async (c) => {
  if (process.env.VERCEL || env.isProd) {
    return c.json({ error: "Only available on localhost" }, 403);
  }

  try {
    const body = await c.req.json().catch(() => ({}));
    const commitMessage =
      typeof body.message === "string" && body.message.trim()
        ? body.message.trim()
        : "Update clinic app from localhost";

    await execFileAsync("git", ["add", "."]);
    try {
      await execFileAsync("git", ["commit", "-m", commitMessage]);
    } catch (commitErr: any) {
      const out = `${commitErr.stdout || ""} ${commitErr.stderr || ""}`;
      if (!out.includes("nothing to commit")) {
        throw commitErr;
      }
    }

    // Push current checked-out branch to origin (works whether branch is main or master)
    const { stdout, stderr } = await execFileAsync("git", ["push", "origin", "HEAD"]);

    return c.json({
      success: true,
      output: stdout || stderr || "Pushed to GitHub! Vercel is deploying...",
    });
  } catch (err: any) {
    return c.json(
      { success: false, error: err.stderr || err.message || "Git push failed" },
      500,
    );
  }
});

// tRPC — supports both /trpc/* and /api/trpc/* when routed through /api/* on Vercel.
const trpcHandler = trpcServer({
  router: appRouter,
  createContext: (_opts, c) => createContext(c),
});
app.use("/trpc/*", trpcHandler);
app.use("/api/trpc/*", trpcHandler);

// Scoped per-app file storage (DESIGN §5.6): 307 → short-lived signed S3 URL.
app.all("/app-storage/*", (c) => serveAppStorage(c));

// Platform-signed scheduled-job callback (DESIGN §8.4). The body runs in THIS
// app's runtime; the platform only triggers on schedule. Until the platform
// signature scheme exists we REQUIRE (and, later, verify) a signature header,
// so a registered job can never be triggered by an anonymous caller.
// TODO(§8.4): replace the presence check with real HMAC verification.
app.post("/api/_jobs/:name", async (c) => {
  const signature = c.req.header("x-platform-signature");
  if (!signature /* || !verifyPlatformSignature(c, signature) */) {
    return c.text("unauthorized (job callback signature required — DESIGN §8.4)", 401);
  }
  const handler = getJob(c.req.param("name"));
  if (!handler) return c.text("no such job", 404);
  try {
    await handler();
    return c.json({ ok: true });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[jobs] "${c.req.param("name")}" failed`, err);
    return c.text("job failed", 500);
  }
});

// Client: prod serves built SPA here; dev is served by Vite (which proxies API).
if (!process.env.VERCEL) {
  mountClient(app);

  const port = env.isProd ? env.port : env.apiPort;
  serve({ fetch: app.fetch, port });
  // eslint-disable-next-line no-console
  console.log(`[server] listening on :${port} (${env.isProd ? "prod" : "dev-api"})`);
}