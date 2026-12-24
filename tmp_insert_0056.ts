import { Pool } from 'pg';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const dir = 'db/migrations';
const sha = (f: string) => createHash('sha256').update(readFileSync(`${dir}/${f}`, 'utf8')).digest('hex');
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();

(async () => {
  const client = await db.connect();
  try {
    const mx = await client.query('select max(id) m from drizzle.__drizzle_migrations');
    const newId = Number(mx.rows[0].m) + 1;
    const h56 = sha('0056_line_car_id.sql');
    const now = Date.now();
    await client.query('insert into drizzle.__drizzle_migrations(id,hash,created_at) values($1,$2,$3)', [newId, h56, now]);
    console.log('inserted 0056 id', newId, 'hash', h56.slice(0, 10), 'created_at', now);

    // сверка: journal vs files (все должны совпасть)
    const after = await client.query('select id,hash from drizzle.__drizzle_migrations order by id');
    let bad: string[] = [];
    for (let i = 0; i < Math.min(after.rows.length, files.length); i++) {
      if (String(after.rows[i].hash).slice(0, 12) !== sha(files[i]).slice(0, 12)) bad.push(`${i} ${files[i]}`);
    }
    console.log('after: journal', after.rows.length, 'files', files.length, 'mismatches:', bad.length, bad.slice(0, 8));
  } catch (e) {
    console.log('ERR', (e as Error).message);
  } finally { client.release(); await db.end(); }
})();