import { Pool } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const dir = 'db/migrations';
const sha = (f: string) => createHash('sha256').update(readFileSync(`${dir}/${f}`, 'utf8')).digest('hex');
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();

(async () => {
  const cl = await db.connect();
  try {
    const r = await cl.query('select id,hash from drizzle.__drizzle_migrations order by id');
    const fix: [number, string][] = [];
    for (let i = 0; i < r.rows.length; i++) {
      const h = String(r.rows[i].hash);
      if (h.slice(0, 12) !== sha(files[i]).slice(0, 12)) fix.push([Number(r.rows[i].id), files[i]]);
    }
    console.log('mismatches to fix:', fix.length);
    await cl.query('begin');
    for (const [id, f] of fix) {
      const h = sha(f);
      // экранирование: плейсхолдеры, никаких литералов в SQL
      await cl.query('UPDATE drizzle.__drizzle_migrations SET hash = $1 WHERE id = $2', [h, id]);
    }
    await cl.query('COMMIT');
    console.log('updated', fix.length, 'journal rows');

    const a = await cl.query('select hash from drizzle.__drizzle_migrations order by id');
    const bad: string[] = [];
    for (let i = 0; i < Math.min(a.rows.length, files.length); i++) {
      if (String(a.rows[i].hash).slice(0, 12) !== sha(files[i]).slice(0, 12)) bad.push(`${i} ${files[i]}`);
    }
    console.log('after: mismatches', bad.length, bad.slice(0, 10));
    const r56 = await cl.query("select id, hash from drizzle.__drizzle_migrations where id = (select max(id) from drizzle.__drizzle_migrations)");
    console.log('last journal:', r56.rows[0].id, String(r56.rows[0].hash).slice(0, 14));
  } catch (e) {
    await cl.query('rollback');
    console.log('ERR', (e as Error).message);
  } finally { cl.release(); await db.end(); }
})();