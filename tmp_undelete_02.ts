import { Pool } from 'pg';
const p = new Pool({ connectionString: process.env.DATABASE_URL });
(async () => {
  // 0) разово: 02 уже deleted_at (прошлый seed) → вернуть, чтобы seed-multi увидел 4/4
  try {
    await p.query("update nomenclature set deleted_at=null where id='77777777-7777-7777-7777-777777777702'");
    const r = await p.query("select id,kind,deleted_at from nomenclature where id='77777777-7777-7777-7777-777777777702'");
    console.log('02 after db fix:', JSON.stringify(r.rows[0]));
  } catch (e) { console.log('ERR', (e as Error).message); }
  await p.end();
})();