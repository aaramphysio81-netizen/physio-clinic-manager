import pg from 'pg';

const { Client } = pg;

const LOCAL_URL =
  process.env.LOCAL_DATABASE_URL ||
  'postgresql://postgres:Badimalika%4077@localhost:5432/physio_clinic_local';

const OLD_OWNER = '920da424-39a7-4d95-8347-f964bfa799e1';
const TARGET_EMAIL = 'aaramphysio81@gmail.com';

async function run() {
  const client = new Client({ connectionString: LOCAL_URL });
  await client.connect();

  try {
    await client.query('BEGIN');

    const userRes = await client.query(
      `SELECT id FROM users WHERE lower(email) = lower($1) LIMIT 1`,
      [TARGET_EMAIL],
    );
    if (userRes.rows.length === 0) {
      throw new Error(`No user found with email ${TARGET_EMAIL}`);
    }
    const newOwner = userRes.rows[0].id;
    console.log(`Target owner (${TARGET_EMAIL}): ${newOwner}`);

    // 1. Reassign journal_entries without colliding on (owner_id, source_type, source_id)
    const jeUpdated = await client.query(
      `
      UPDATE journal_entries je
      SET owner_id = $1
      WHERE je.owner_id = $2
        AND NOT EXISTS (
          SELECT 1
          FROM journal_entries existing
          WHERE existing.owner_id = $1
            AND existing.source_type IS NOT DISTINCT FROM je.source_type
            AND existing.source_id IS NOT DISTINCT FROM je.source_id
        )
      `,
      [newOwner, OLD_OWNER],
    );
    console.log(`Updated ${jeUpdated.rowCount} rows in journal_entries`);

    const fkRes = await client.query(`
      SELECT kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
       AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name
       AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND tc.table_name = 'journal_lines'
        AND ccu.table_name = 'journal_entries'
        AND ccu.column_name = 'id'
      LIMIT 1
    `);

    if (fkRes.rows.length > 0) {
      const fkCol = fkRes.rows[0].column_name;
      const delLines = await client.query(
        `
        DELETE FROM journal_lines
        WHERE "${fkCol}" IN (
          SELECT id FROM journal_entries WHERE owner_id = $1
        )
        `,
        [OLD_OWNER],
      );
      console.log(`Deleted ${delLines.rowCount} duplicate journal_lines rows`);
    }

    const delJe = await client.query(
      `DELETE FROM journal_entries WHERE owner_id = $1`,
      [OLD_OWNER],
    );
    console.log(`Deleted ${delJe.rowCount} duplicate journal_entries rows`);

    // 2. Reassign ledgers without colliding on (owner_id, code)
    const ledUpdated = await client.query(
      `
      UPDATE ledgers l
      SET owner_id = $1
      WHERE l.owner_id = $2
        AND NOT EXISTS (
          SELECT 1
          FROM ledgers existing
          WHERE existing.owner_id = $1
            AND existing.code IS NOT DISTINCT FROM l.code
        )
      `,
      [newOwner, OLD_OWNER],
    );
    console.log(`Updated ${ledUpdated.rowCount} rows in ledgers`);

    const ledFkRes = await client.query(`
      SELECT kcu.column_name
      FROM information_schema.table_constraints tc
      JOIN information_schema.key_column_usage kcu
        ON tc.constraint_name = kcu.constraint_name
       AND tc.table_schema = kcu.table_schema
      JOIN information_schema.constraint_column_usage ccu
        ON ccu.constraint_name = tc.constraint_name
       AND ccu.table_schema = tc.table_schema
      WHERE tc.constraint_type = 'FOREIGN KEY'
        AND tc.table_schema = 'public'
        AND tc.table_name = 'journal_lines'
        AND ccu.table_name = 'ledgers'
        AND ccu.column_name = 'id'
      LIMIT 1
    `);

    if (ledFkRes.rows.length > 0) {
      const ledFkCol = ledFkRes.rows[0].column_name;
      await client.query(
        `
        UPDATE journal_lines jl
        SET "${ledFkCol}" = target_l.id
        FROM ledgers old_l
        JOIN ledgers target_l
          ON target_l.owner_id = $1
         AND target_l.code IS NOT DISTINCT FROM old_l.code
        WHERE old_l.owner_id = $2
          AND jl."${ledFkCol}" = old_l.id
        `,
        [newOwner, OLD_OWNER],
      );
    }

    const delLed = await client.query(
      `DELETE FROM ledgers WHERE owner_id = $1`,
      [OLD_OWNER],
    );
    console.log(`Deleted ${delLed.rowCount} duplicate ledgers rows`);

    // 3. Reassign owner_id on remaining public tables (excluding settings due to settings_pkey)
    const tablesRes = await client.query(`
      SELECT table_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND column_name = 'owner_id'
        AND table_name NOT IN ('journal_entries', 'ledgers', 'settings')
      ORDER BY table_name
    `);

    for (const { table_name } of tablesRes.rows) {
      const res = await client.query(
        `UPDATE "${table_name}" SET owner_id = $1 WHERE owner_id = $2`,
        [newOwner, OLD_OWNER],
      );
      console.log(`Updated ${res.rowCount} rows in ${table_name}`);
    }

    // 4. Clean up any extra settings row under OLD_OWNER if newOwner already has one
    const hasNewSettings = await client.query(
      `SELECT 1 FROM settings WHERE owner_id = $1 LIMIT 1`,
      [newOwner],
    );
    if (hasNewSettings.rows.length > 0) {
      const delSettings = await client.query(
        `DELETE FROM settings WHERE owner_id = $1`,
        [OLD_OWNER],
      );
      console.log(`Deleted ${delSettings.rowCount} extra rows in settings`);
    } else {
      const updSettings = await client.query(
        `UPDATE settings SET owner_id = $1 WHERE owner_id = $2`,
        [newOwner, OLD_OWNER],
      );
      console.log(`Updated ${updSettings.rowCount} rows in settings`);
    }

    await client.query('COMMIT');
    console.log('Committed all updates successfully!');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('Failed:', err.message);
  process.exitCode = 1;
});