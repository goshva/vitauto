import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const dir = 'db/migrations';
const sha = (f: string) => createHash('sha256').update(readFileSync(`${dir}/${f}`, 'utf8')).digest('hex');
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();

// 1) строки журнала, где hash уже не совпадает с файлом (после правки fallback) — привести hash к файлу
const fixes: [string, number][] = [
  ['0006_line_view.sql', 6],
  ['0020_loud_shotgun.sql', 20],
  ['0042_line_mix.sql', 42],
  ['0046_line_service_names.sql', 46],
  ['0051_line_document_dates.sql', 51],
  ['0053_line_movements.sql', 53],
];
// id в журнале = idx+1 (проверено: rows[55].id=57)
const client = await db.connect();
try {
  await client.query('begin');
  for (const [f, idx] of fixes) {
    const id = idx + 1;
    const h = sha(f);
    await client.query('update drizzle.__drizzle_migrations set hash=$1 where id=$2', [h, id]);
    console.log('updated id', id, 'hash', h.slice(0, 10));
  }
  // 2) 0056: ещё нет в журнале БД — вставить (id=max+1, hash=sha файла)
  const mx = await client.query('select max(id) m from drizzle.__drizzle_migrations');
  const newId = Number(mx.rows[0].m) + 1;
  const h56 = sha('0056_line_car_id.sql');
  await client.query('insert into drizzle.__drizzle_migrations(id,hash,created_at) values($1,$2,now())', [newId, h56]);
  console.log('inserted 0056 id', newId, 'hash', h56.slice(0, 10));
  await client.query('commit');
  const after = await client.query('select count(*) c from drizzle.__drizzle_migrations');
  console.log('journal rows now:', after.rows[0].c);
} catch (e) {
  await client.query('rollback');
  console.log('ERR', (e as Error).message);
} finally { client.release(); await db.end(); }

function readdirSync(d: string): string[] { return require('node:fs').readdirSync(d); }