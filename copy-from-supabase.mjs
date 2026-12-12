import pg from 'pg';

const { Client } = pg;

const host = ['aws-0-ap-south-1', 'pooler', 'supabase', 'com'].join('.');
const LIVE_URL =
  process.env.LIVE_DATABASE_URL ||
  `postgresql://postgres.eaagtwzqtkhhveqllqwh:Badimalika%4077@${host}:6543/postgres`;
const LOCAL_URL =
  process.env.LOCAL_DATABASE_URL ||
  'postgresql://postgres:Badimalika%4077@localhost:5432/physio_clinic_local';

const SKIP_TABLES = new Set(['__drizzle_migrations']);

async function getPrimaryKeyColumns(client, tableName) {
  const res = await client.query(
    `
    SELECT a.attname
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    WHERE i.indrelid = $1::regclass
      AND i.indisprimary
    ORDER BY array_position(i.indkey, a.attnum);
    `,
    [`public."${tableName}"`],
  );
  return res.rows.map((r) => r.attname);
}

async function copyAllDataFromSupabase() {
  const live = new Client({ connectionString: LIVE_URL, ssl: { rejectUnauthorized: false } });
  const local = new Client({ connectionString: LOCAL_URL });

  await live.connect();
  await local.connect();
  console.log('Connected to Live Supabase and Local PostgreSQL.');

  let replicaSet = false;

  try {
    await local.query("SET session_replication_role = 'replica';");
    replicaSet = true;

    const res = await live.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
    );

    let totalRows = 0;

    for (const { tablename } of res.rows) {
      if (SKIP_TABLES.has(tablename)) {
        console.log(`Skipping "${tablename}"...`);
        continue;
      }

      const { rows } = await live.query(`SELECT * FROM "${tablename}"`);
      console.log(`Syncing ${rows.length} rows into "${tablename}"...`);
      if (rows.length === 0) continue;

      const pkCols = await getPrimaryKeyColumns(local, tablename);
      const colNames = Object.keys(rows[0]);
      const cols = colNames.map((c) => `"${c}"`).join(', ');
      const nonPkCols = colNames.filter((c) => !pkCols.includes(c));
      const updateClause =
        nonPkCols.length > 0
          ? nonPkCols.map((c) => `"${c}" = EXCLUDED."${c}"`).join(', ')
          : 'NOTHING';

      for (const row of rows) {
        const vals = colNames.map((c) => {
          const v = row[c];
          return v !== null && typeof v === 'object' && !(v instanceof Date) && !Array.isArray(v)
            ? JSON.stringify(v)
            : v;
        });
        const placeholders = vals.map((_, i) => `$${i + 1}`).join(', ');

        const sql =
          pkCols.length > 0 && updateClause !== 'NOTHING'
            ? `INSERT INTO "${tablename}" (${cols}) VALUES (${placeholders})
               ON CONFLICT (${pkCols.map((c) => `"${c}"`).join(', ')})
               DO UPDATE SET ${updateClause}`
            : `INSERT INTO "${tablename}" (${cols}) VALUES (${placeholders}) ON CONFLICT DO NOTHING`;

        await local.query(sql, vals);
      }

      totalRows += rows.length;
    }

    console.log(`Done! Brought ${totalRows} rows from Supabase into local PostgreSQL.`);
  } finally {
    if (replicaSet) {
      try {
        await local.query("SET session_replication_role = 'origin';");
      } catch (err) {
        console.error('Failed to reset session_replication_role:', err.message);
      }
    }
    await live.end();
    await local.end();
  }
}

copyAllDataFromSupabase().catch((err) => {
  console.error('Import error:', err.message);
  process.exitCode = 1;
});