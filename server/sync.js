import express from 'express';
import pg from 'pg';

const { Client } = pg;
const router = express.Router();

const supabaseHost = ['aws-0-ap-south-1', 'pooler', 'supabase', 'com'].join('.');
const LIVE_URL =
  process.env.LIVE_DATABASE_URL ||
  `postgresql://postgres.eaagtwzqtkhhveqllqwh:Badimalika%4077@${supabaseHost}:6543/postgres`;
const LOCAL_URL =
  process.env.LOCAL_DATABASE_URL ||
  'postgresql://postgres:Badimalika%4077@localhost:5432/physio_clinic_local';

const SKIP_TABLES = new Set(['__drizzle_migrations']);

router.post('/api/sync/from-live', async (_req, res) => {
  const live = new Client({ connectionString: LIVE_URL, ssl: { rejectUnauthorized: false } });
  const local = new Client({ connectionString: LOCAL_URL });

  try {
    await live.connect();
    await local.connect();

    const tablesRes = await live.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const tables = tablesRes.rows
      .map((r) => r.tablename)
      .filter((name) => !SKIP_TABLES.has(name));

    await local.query('BEGIN');
    await local.query("SET session_replication_role = 'replica';");

    if (tables.length > 0) {
      const quotedList = tables.map((t) => `"${t}"`).join(', ');
      await local.query(`TRUNCATE TABLE ${quotedList} RESTART IDENTITY CASCADE;`);
    }

    let totalRows = 0;

    for (const tablename of tables) {
      const { rows } = await live.query(`SELECT * FROM "${tablename}"`);
      if (rows.length === 0) continue;

      const colNames = Object.keys(rows[0]);
      const cols = colNames.map((c) => `"${c}"`).join(', ');

      for (const row of rows) {
        const vals = colNames.map((c) => {
          const v = row[c];
          return v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)
            ? JSON.stringify(v)
            : v;
        });
        const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');
        await local.query(`INSERT INTO "${tablename}" (${cols}) VALUES (${placeholders})`, vals);
      }

      totalRows += rows.length;
    }

    await local.query("SET session_replication_role = 'origin';");
    await local.query('COMMIT');

    res.json({
      ok: true,
      totalRows,
      tablesSynced: tables.length,
      syncedAt: new Date().toISOString(),
    });
  } catch (err) {
    try {
      await local.query("SET session_replication_role = 'origin';");
      await local.query('ROLLBACK');
    } catch (_) {}

    res.status(500).json({
      ok: false,
      error: err.message || 'Database sync failed',
    });
  } finally {
    await live.end().catch(() => {});
    await local.end().catch(() => {});
  }
});

export default router;