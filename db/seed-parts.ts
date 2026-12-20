import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { PoolClient } from 'pg';
import { pool } from '../src/db.ts';

// «Остатки и операции2 (1).xlsx»: Код, Код аналога, Наименование, Артикул.
// Код аналога может ссылаться на позицию вне выгрузки или совпадать с кодом детали.
type Part = [code: string, analog: string, name: string, article: string];
export async function seedParts(db: PoolClient, keys?:string[]) {
  const file = new URL('./seed/parts-catalog.ndjson.gz',import.meta.url);
  let rows: Part[] = gunzipSync(readFileSync(file)).toString('utf8').trimEnd().split('\n').map(s => JSON.parse(s));
  const candidates=rows.filter(([,analog,,article]) => analog && article);
  if (keys) {
    const codes=new Set(keys.map(key=>partForOrder(candidates,key).code));
    rows=rows.filter(([code])=>codes.has(code));
  }
  await db.query("select pg_advisory_xact_lock(hashtext('vitauto-stock-parts-v1'))");
  await db.query('create temp table seed_parts(code text primary key, analog text, name text, article text, id uuid unique) on commit drop');
  for (let i=0; i<rows.length; i+=5000) {
    await db.query(`insert into seed_parts select r->>0,nullif(r->>1,''),r->>2,nullif(r->>3,''),
      md5('vitauto-stock-parts-v1/' || (r->>0))::uuid from jsonb_array_elements($1::jsonb) r`,
      [JSON.stringify(rows.slice(i,i+5000))]);
  }
  await db.query('analyze seed_parts');
  const conflict = await db.query(`select p.code from seed_parts p join nomenclature n on n.code=p.code
    where n.id<>p.id and n.deleted_at is null limit 1`);
  if (conflict.rowCount) throw Error('Код уже занят другой номенклатурой: '+conflict.rows[0].code);
  const inserted = await db.query(`insert into nomenclature(id,code,analog_code,analog_id,name,article,unit_id,kind)
    select p.id,p.code,p.analog,a.id,p.name,p.article,'77777777-7777-7777-7777-7777777777a1','good'
    from seed_parts p left join seed_parts a on a.code=p.analog and a.id<>p.id
    on conflict (id) do nothing`);
  console.log(`Справочник деталей: ${rows.length}, добавлено: ${inserted.rowCount}`);
  return candidates;
}

export function partForOrder(parts: Part[], key: string) {
  const index = createHash('sha256').update('part-for-order/'+key).digest().readUInt32BE();
  const [code,,name,article] = parts[index % parts.length]!;
  const id = createHash('md5').update('vitauto-stock-parts-v1/'+code).digest('hex');
  return {id,code,name,article};
}

if (import.meta.main) {
  const db = await pool.connect();
  try {
    await db.query('begin');
    await seedParts(db);
    await db.query('commit');
  } catch (e) {
    await db.query('rollback');
    throw e;
  } finally { db.release(); await pool.end(); }
}
