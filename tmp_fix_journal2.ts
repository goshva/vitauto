import { Pool } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const dir = 'db/migrations';
const sha = (f: string) => createHash('sha256').update(readFileSync(`${dir}/${f}`, 'utf8')).digest('hex');

// 6 строк, чей hash в журнале БД устарел после правки fallback car_id в line_view
const fixes: [number, string][] = [
  [6, '0006_line_view.sql'],
  [20, '0020_loud_shotgun.sql'],
  [42, '0042_line_mix.sql'],
  [46, '0046_line_service_names.sql'],
  [51, '0051_line_document_dates.sql'],
  [53, '0053_line_movements.sql'],
];

(async () => {
  const cl = await db.connect();
  try {
    await cl.query('begin');
    for (const [id, f] of fixes) {
      const h = sha(f);
      await cl.query('update drizzle.__drizzle_migrations set hash=$1 where id=$2', [h, id]);
      console.log('updated id', id, h.slice(0, 12));
    }
    await cl.query('commit');
    const after = await cl.query('select id, hash from drizzle.__drizzle_migrations order by id');
    const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
    const bad: string[] = [];
    for (let i = 0; i < Math.min(after.rows.length, files.length); i++) {
      if (String(after.rows[i].hash).slice(0, 12) !== sha(files[i]).slice(0, 12)) bad.push(`${i} ${files[i]}`);
    }
    console.log('after update: journal', after.rows.length, 'files', files.length, 'mismatches:', bad.length, bad.slice(0, 8));
    const r56 = await cl.query("select id, hash from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)");
    console.log('last journal row:', r56.rows[0].id, String(r56.rows[0].hash).slice(0, 14));
  } catch (e) {
    await cl.query('rollback');
    console.log('ERR', (e as Error).message);
  } finally { cl.release(); await db.end(); }
})();