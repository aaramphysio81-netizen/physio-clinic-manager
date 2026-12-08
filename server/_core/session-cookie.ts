import type { Context } from "hono";

const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

const HTTPS_HOST_SUFFIXES = [
  ".teamily.run",
  ".chainopera.run",
  ".chainopera.io",
  ".vercel.app",
] as const;

export type SessionCookieOptions = {
  httpOnly: true;
  path: "/";
  maxAge: number;
  sameSite: "None" | "Lax";
  secure: boolean;
  partitioned?: true;
};

export function sessionCookieOptions(https: boolean): SessionCookieOptions {
  if (https) {
    return {
      httpOnly: true,
      path: "/",
      maxAge: SESSION_MAX_AGE,
      sameSite: "None",
      secure: true,
      partitioned: true,
    };
  }
  return {
    httpOnly: true,
    path: "/",
    maxAge: SESSION_MAX_AGE,
    sameSite: "Lax",
    secure: false,
  };
}

export function sessionCookieClearOptions(): Array<
  Pick<SessionCookieOptions, "path" | "sameSite" | "secure"> & { partitioned?: true }
> {
  return [
    { path: "/", sameSite: "None", secure: true, partitioned: true },
    { path: "/", sameSite: "None", secure: true },
    { path: "/", sameSite: "Lax", secure: true },
    { path: "/", sameSite: "Lax", secure: false },
  ];
}

export function requestIsSecure(c: Context): boolean {
  if (urlIsHttps(c.req.url)) return true;

  const forwardedHost = firstHop(c.req.header("x-forwarded-host"));
  const host = firstHop(c.req.header("host"));
  if (hostIsHttpsApp(forwardedHost) || hostIsHttpsApp(host)) return true;

  if (firstHop(c.req.header("x-forwarded-proto"))?.toLowerCase() === "https") return true;
  if ((c.req.header("x-forwarded-ssl") ?? "").trim().toLowerCase() === "on") return true;

  if (urlIsHttps(c.req.header("origin")) || urlIsHttps(c.req.header("referer"))) return true;

  return false;
}

function firstHop(raw: string | undefined): string | undefined {
  const hop = raw?.split(",")[0]?.trim();
  return hop || undefined;
}

function hostIsHttpsApp(host: string | undefined): boolean {
  if (!host) return false;
  const hostname = host.split(":")[0]?.trim().toLowerCase() ?? "";
  return HTTPS_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

function urlIsHttps(raw: string | undefined): boolean {
  if (!raw || !raw.includes("://")) return false;
  try {
    return new URL(raw).protocol === "https:";
  } catch {
    return false;
  }
}