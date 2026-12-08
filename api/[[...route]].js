import type { IncomingMessage, ServerResponse } from "node:http";
import { Hono } from "hono";
import { trpcServer } from "@hono/trpc-server";
import { appRouter } from "../server/routers";
import { createContext } from "../server/_core/context";
import { serveAppStorage } from "../server/_core/storage";
import { getJob } from "../server/_core/jobs";

const app = new Hono();

app.onError((err, c) => {
  console.error("[server] unhandled error", err);
  return c.json({ error: "Internal server error" }, 500);
});

app.get("/api/health", (c) => c.json({ ok: true }));

const trpcHandler = trpcServer({
  router: appRouter,
  createContext: (_opts, c) => createContext(c),
});

app.use("/trpc/*", trpcHandler);
app.use("/api/trpc/*", trpcHandler);

app.all("/app-storage/*", (c) => serveAppStorage(c));

app.post("/api/_jobs/:name", async (c) => {
  const signature = c.req.header("x-platform-signature");
  if (!signature) {
    return c.text("unauthorized (job callback signature required — DESIGN §8.4)", 401);
  }
  const handler = getJob(c.req.param("name"));
  if (!handler) return c.text("no such job", 404);
  try {
    await handler();
    return c.json({ ok: true });
  } catch (err) {
    console.error(`[jobs] "${c.req.param("name")}" failed`, err);
    return c.text("job failed", 500);
  }
});

function buildRequestUrl(req: IncomingMessage): string {
  const protocol =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ||
    "https";
  const host =
    (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() ||
    req.headers.host ||
    "localhost";
  return `${protocol}://${host}${req.url || "/"}`;
}

async function readRequestBody(req: IncomingMessage): Promise<BodyInit | undefined> {
  if (req.method === "GET" || req.method === "HEAD") {
    return undefined;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  if (chunks.length === 0) return undefined;
  return new Uint8Array(Buffer.concat(chunks));
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }

  const request = new Request(buildRequestUrl(req), {
    method: req.method || "GET",
    headers,
    body: await readRequestBody(req),
  });

  const response = await app.fetch(request);

  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    res.setHeader(key, value);
  });

  if (response.body) {
    const arrayBuffer = await response.arrayBuffer();
    res.end(Buffer.from(arrayBuffer));
  } else {
    res.end();
  }
}