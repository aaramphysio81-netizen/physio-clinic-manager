"# Physio Clinic Manager

Full-stack clinic operations app for patient, OPD/IPD, billing, inventory,
sales, purchase, accounting, and fiscal-year management.

## Stack

- React 19 + Vite + Tailwind CSS
- tRPC + React Query
- Hono
- PostgreSQL + Drizzle ORM
- Vitest

## Prerequisites

- Node.js 22 or newer
- pnpm 11
- PostgreSQL database

## Local setup

1. Install dependencies:

   ```powershell
   pnpm install --frozen-lockfile
   ```

2. Create `.env` with the required platform variables:

   ```env
   DATABASE_URL=postgres://...
   JWT_SECRET=replace-with-a-long-random-secret
   AUTH_PROVIDER=local
   DB_DRIVER=tcp
   DB_POOL_MAX=5
   PORT=3000
   API_PORT=3001
   RESEND_API_KEY=re_...
   RESEND_FROM_EMAIL="Clinic Manager <recovery@your-verified-domain.com>"
   ```

3. Apply database migrations:

   ```powershell
   pnpm db:migrate
   ```

4. Start the web and API servers:

   ```powershell
   pnpm dev
   ```

## Start automatically on Windows

Run this once from the repository to add the app to your Windows Startup folder:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-startup.ps1
```

At sign-in, the app starts in the background and opens in a new Chrome window.
The startup launcher expects dependencies and `.env` to be configured as above.
Startup logs are written under `%LOCALAPPDATA%\PhysioClinicManager`.

## Owner password recovery

Forgot-password codes are sent through Resend. Create a Resend API key and
verify the sender domain, then configure `RESEND_API_KEY` as a secret and
`RESEND_FROM_EMAIL` as the verified sender in the deployment environment.
For local development, set both in `.env`. Recovery codes expire after 10
minutes and allow up to five attempts.

## Verification

```powershell
pnpm typecheck
pnpm test
pnpm build
```

## Scripts

- `pnpm dev` - start Vite and the Hono API
- `pnpm typecheck` - run TypeScript without emitting files
- `pnpm test` - run the Vitest suite
- `pnpm build` - build the client and server
- `pnpm start` - run the production build
- `pnpm db:generate` - generate a Drizzle migration
- `pnpm db:migrate` - apply migrations"
