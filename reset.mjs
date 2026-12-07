import fs from 'fs';
import pg from 'pg';
import bcrypt from 'bcryptjs';
const env = fs.readFileSync('.env','utf8');
const url = env.match(/^DATABASE_URL=(.*)$/m)[1].trim().replace(/^['"]|['"]$/g,'');
const pw = 'Physio-Temp-4827';
const hash = await bcrypt.hash(pw, 10);
const c = new pg.Client({connectionString: url, ssl:{rejectUnauthorized:false}});
await c.connect();
const r = await c.query('update users set password_hash=$1 where lower(email)=lower($2) returning id, email', [hash, 'aaramphysio81@gmail.com']);
console.log('updated rows:', r.rowCount, JSON.stringify(r.rows));
// verify
const v = await c.query('select password_hash from users where lower(email)=lower($1)', ['aaramphysio81@gmail.com']);
console.log('verify match:', await bcrypt.compare(pw, v.rows[0].password_hash));
await c.end();
