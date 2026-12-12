import pg from 'pg';

const { Client } = pg;

const host = ['aws-0-ap-south-1', 'pooler', 'supabase', 'com'].join('.');
const LIVE_URL =
  process.env.LIVE_DATABASE_URL ||
  `postgresql://postgres.eaagtwzqtkhhveqllqwh:Badimalika%4077@${host}:6543/postgres`;
const LOCAL_URL =
  process.env.LOCAL_DATABASE_URL ||
  'postgresql://postgres:Badimalika%4077@localhost:5432/physio_clinic_local';

// Optional: set TARGET_OWNER_ID or TARGET_OWNER_EMAIL in env if live data uses a different owner_id
// than the user account you log in with locally. Leave blank to keep exact live owner_ids.
const TARGET_OWNER_ID = process.env.TARGET_OWNER_ID?.trim() || '';
const TARGET_OWNER_EMAIL = process.env.TARGET_OWNER_EMAIL?.trim() || '';

const SKIP_TABLES = new Set(['__drizzle_migrations']);

function quoteIdent(name) {
  return `"${String(name).replaceAll('"', '""')}"`;
}

function serializeValue(val) {
  if (
    val !== null &&
    typeof val === 'object' &&
    !(val instanceof Date) &&
    !Array.isArray(val) &&
    !Buffer.isBuffer(val)
  ) {
    return JSON.stringify(val);
  }
  return val;
}

async function resolveTargetOwnerId(localClient) {
  if (TARGET_OWNER_ID) {
    return TARGET_OWNER_ID;
  }
  if (!TARGET_OWNER_EMAIL) {
    return null;
  }
  const res = await localClient.query(
    `SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1`,
    [TARGET_OWNER_EMAIL],
  );
  return res.rows[0]?.id || null;
}

async function alignLocalOwnerIfRequested(localClient) {
  const newOwnerId = await resolveTargetOwnerId(localClient);
  if (!newOwnerId) return;

  const ownerTablesRes = await localClient.query(`
    SELECT table_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name = 'owner_id'
      AND table_name <> 'settings'
    ORDER BY table_name
  `);

  for (const { table_name } of ownerTablesRes.rows) {
    await localClient.query(
      `UPDATE ${quoteIdent(table_name)} SET owner_id = $1 WHERE owner_id <> $1`,
      [newOwnerId],
    );
  }

  // Keep target owner's settings row if present; otherwise assign existing settings row
  const hasTargetSettings = await localClient.query(
    `SELECT 1 FROM settings WHERE owner_id = $1 LIMIT 1`,
    [newOwnerId],
  );
  if (hasTargetSettings.rows.length > 0) {
    await localClient.query(`DELETE FROM settings WHERE owner_id <> $1`, [newOwnerId]);
  } else {
    await localClient.query(`UPDATE settings SET owner_id = $1 WHERE owner_id <> $1`, [newOwnerId]);
  }
}

async function syncFromSupabase() {
  const live = new Client({
    connectionString: LIVE_URL,
    ssl: { rejectUnauthorized: false },
  });
  const local = new Client({
    connectionString: LOCAL_URL,
  });

  await live.connect();
  await local.connect();
  console.log('Connected to Live Supabase and Local PostgreSQL.');

  try {
    const tablesRes = await live.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );
    const tables = tablesRes.rows
      .map((r) => r.tablename)
      .filter((name) => !SKIP_TABLES.has(name));

    await local.query('BEGIN');
    await local.query("SET session_replication_role = 'replica';");

    // Truncate local public tables (except migrations) so local matches live data without stale/conflicting rows
    if (tables.length > 0) {
      const quotedList = tables.map(quoteIdent).join(', ');
      await local.query(`TRUNCATE TABLE ${quotedList} RESTART IDENTITY CASCADE;`);
    }

    let totalRows = 0;

    for (const tablename of tables) {
      const { rows } = await live.query(`SELECT * FROM ${quoteIdent(tablename)}`);
      console.log(`Copying ${rows.length} rows into "${tablename}"...`);
      if (rows.length === 0) continue;

      const colNames = Object.keys(rows[0]);
      const cols = colNames.map(quoteIdent).join(', ');
      const placeholders = colNames.map((_, i) => `$${i + 1}`).join(', ');
      const insertSql = `INSERT INTO ${quoteIdent(tablename)} (${cols}) VALUES (${placeholders})`;

      for (const row of rows) {
        const vals = colNames.map((c) => serializeValue(row[c]));
        await local.query(insertSql, vals);
      }

      totalRows += rows.length;
    }

    await alignLocalOwnerIfRequested(local);

    await local.query("SET session_replication_role = 'origin';");
    await local.query('COMMIT');
    console.log(
      `Done! Local PostgreSQL now matches Live Supabase (${totalRows} total rows across ${tables.length} tables).`,
    );
  } catch (err) {
    try {
      await local.query("SET session_replication_role = 'origin';");
      await local.query('ROLLBACK');
    } catch (_) {}
    throw err;
  } finally {
    await live.end().catch(() => {});
    await local.end().catch(() => {});
  }
}

syncFromSupabase().catch((err) => {
  console.error('Sync failed:', err.message);
  process.exitCode = 1;
});