import { Pool } from 'pg';
const p = new Pool({ connectionString: process.env.DATABASE_URL });
const r = await p.query(`select id,kind,deleted_at from nomenclature where id='77777777-7777-7777-7777-777777777702'`);
console.log('02 row:', JSON.stringify(r.rows[0]));
const r2 = await p.query(`select count(*) c from nomenclature where id like '77777777-7777-7777-7777-7777777777%' and kind='good' and deleted_at is null`);
console.log('good non-deleted total:', r2.rows[0].c);
await p.end();