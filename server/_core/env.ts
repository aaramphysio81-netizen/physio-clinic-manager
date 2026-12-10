import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";

const envPath = path.resolve(process.cwd(), ".env");
if (fs.existsSync(envPath)) {
  dotenv.config({ path: envPath, override: true });
}

function required(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env var: ${name}`);
  return v;
}

const isProd = process.env.NODE_ENV === "production";

const RESERVED_ENV_KEYS = new Set([
  "DATABASE_URL", "DB_DRIVER", "DB_POOL_MAX", "JWT_SECRET", "AUTH_PROVIDER",
  "APP_SLUG", "APP_STORAGE_PRESIGN_URL", "APP_STORAGE_TOKEN",
  "NODE_ENV", "PORT", "API_PORT",
]);

const SETTINGS_HINT =
  `Add it in Web Admin → Secrets (${isProd ? "prod" : "dev"})${isProd ? ", then click Apply to production" : ""}`;

function userVar(name: string): string | undefined {
  if (RESERVED_ENV_KEYS.has(name)) {
    throw new Error(
      `${name} is a platform variable — read it from env.* instead of env.config/env.secret`,
    );
  }
  return process.env[name];
}

function resolveDbDriver(): "tcp" | "http" {
  const raw = process.env.DB_DRIVER?.trim().toLowerCase();
  if (raw === "http") return "http";
  if (raw === "tcp" || !raw) return "tcp";
  return "tcp";
}

function resolveAuthProvider(): "none" | "local" | "sso" {
  const raw = process.env.AUTH_PROVIDER?.trim().toLowerCase();
  if (raw === "none" || raw === "sso" || raw === "local") return raw;
  return "local";
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

export const env = {
  isProd,
  get databaseUrl(): string {
    return required("DATABASE_URL");
  },
  get dbDriver(): "tcp" | "http" {
    return resolveDbDriver();
  },
  get dbPoolMax(): number {
    return parsePositiveInt(process.env.DB_POOL_MAX, 5);
  },
  get jwtSecret(): string {
    return required("JWT_SECRET");
  },
  get authProvider(): "none" | "local" | "sso" {
    return resolveAuthProvider();
  },
  get appSlug(): string {
    return process.env.APP_SLUG?.trim() || "app";
  },
  get port(): number {
    return parsePositiveInt(process.env.PORT, 3000);
  },
  get apiPort(): number {
    return parsePositiveInt(process.env.API_PORT, 3001);
  },
  storage: {
    get presignUrl(): string {
      return process.env.APP_STORAGE_PRESIGN_URL?.trim() ?? "";
    },
    get token(): string {
      return process.env.APP_STORAGE_TOKEN?.trim() ?? "";
    },
  },

  config(name: string, fallback?: string): string {
    const v = userVar(name);
    if (v === undefined || v === "") {
      if (fallback !== undefined) return fallback;
      throw new Error(`Missing configuration: ${name}. ${SETTINGS_HINT}.`);
    }
    return v;
  },

  secret(name: string): string {
    const v = userVar(name);
    if (!v) {
      throw new Error(`Missing secret: ${name}. ${SETTINGS_HINT}.`);
    }
    return v;
  },
};