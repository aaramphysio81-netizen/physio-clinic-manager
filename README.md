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
   ```

3. Apply database migrations:

   ```powershell
   pnpm db:migrate
   ```

4. Start the web and API servers:

   ```powershell
   pnpm dev
   ```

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
