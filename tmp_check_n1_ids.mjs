import { Pool } from 'pg';
const p = new Pool({ connectionString: process.env.DATABASE_URL });
const ids = ['77777777-7777-7777-7777-777777777701','77777777-7777-7777-7777-777777777702','77777777-7777-7777-7777-777777777706','77777777-7777-7777-7777-777777777707','77777777-7777-7777-7777-777777777705'];
const r = await p.query(`select id from nomenclature where id = any($1::uuid[]) and kind='good' and deleted_at is null`, [ids]);
console.log('found in db:', r.rowCount, 'of', ids.length);
for (const row of r.rows) console.log(' ', row.id);
await p.end();