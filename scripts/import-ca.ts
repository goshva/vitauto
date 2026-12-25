import { load } from './analyze-ca';
import { DATABASE_URL } from '../src/db';
import { Pool } from 'pg';

const {parts} = await load('docs/ca.xlsx');
if (!parts.length || parts.some(p=>!p.code || !p.name || !p.article || p.brand===undefined ||
  p.manufacturerArticle===undefined || p.weight===undefined)) throw Error('Проверьте поля ca.xlsx');
const pool = new Pool({connectionString:DATABASE_URL,statement_timeout:300000,query_timeout:310000});
const db = await pool.connect();
try {
  await db.query('begin');
  await db.query("select pg_advisory_xact_lock(hashtext('vitauto-stock-parts-v1'))");
  await db.query(`create temp table ca(code text primary key, analog text, name text, article text,
    factory text, brand text, weight text, id uuid) on commit drop`);
  for (let i=0;i<parts.length;i+=5000) {
    await db.query(`insert into ca select r->>'code',nullif(r->>'analog',''),r->>'name',r->>'article',
      nullif(r->>'manufacturerArticle',''),nullif(r->>'brand',''),nullif(r->>'weight',''),
      md5('vitauto-stock-parts-v1/' || (r->>'code'))::uuid from jsonb_array_elements($1::jsonb) r`,
      [JSON.stringify(parts.slice(i,i+5000))]);
  }
  await db.query('analyze ca');
  await db.query('lock table brand,nomenclature in share row exclusive mode');
  const conflicts = await db.query(`select c.code from ca c join nomenclature n on n.code=c.code
    where n.article is distinct from c.article or n.deleted_at is not null or n.kind is distinct from 'good'
    union all select n.code from nomenclature n join ca c using(code) group by n.code having count(*)>1 limit 10`);
  if (conflicts.rowCount) throw Error('Конфликт кодов '+JSON.stringify(conflicts.rows));
  const existing = await db.query('update ca c set id=n.id from nomenclature n where n.code=c.code');
  console.log({total:parts.length,existing:existing.rowCount});
  if (Bun.argv.includes('--apply')) {
    const brands = await db.query(`insert into brand(name) select distinct c.brand from ca c where c.brand is not null
      and not exists(select from brand b where b.name=c.brand and b.deleted_at is null)`);
    await db.query(`create temp table mapped on commit drop as
      select c.*,a.id target,b.id brand_id from ca c left join ca a on a.code=c.analog and a.id<>c.id
      left join (select distinct on (name) id,name from brand where deleted_at is null order by name,inactive,id) b
        on b.name=c.brand`);
    await db.query('analyze mapped');
    const added = await db.query(`insert into nomenclature(id,code,name,article,manufacturer_article,brand_id,
      analog_code,analog_id,source_weight,kind,unit_id)
      select m.id,m.code,m.name,m.article,m.factory,m.brand_id,m.analog,m.target,m.weight,'good',
        '77777777-7777-7777-7777-7777777777a1' from mapped m where not exists(select from nomenclature n where n.id=m.id)`);
    const changed = await db.query(`update nomenclature n set
      manufacturer_article=coalesce(n.manufacturer_article,m.factory), brand_id=coalesce(n.brand_id,m.brand_id),
      source_weight=coalesce(n.source_weight,m.weight),analog_code=coalesce(n.analog_code,m.analog),
      analog_id=coalesce(n.analog_id,m.target),version=version+1,updated_at=now()
      from mapped m where m.id=n.id and (n.analog_code is null or n.analog_code=m.analog)
      and ((n.manufacturer_article is null and m.factory is not null) or (n.brand_id is null and m.brand_id is not null)
        or (n.source_weight is null and m.weight is not null) or (n.analog_code is null and m.analog is not null)
        or (n.analog_id is null and m.target is not null))`);
    if (Number(existing.rowCount)+Number(added.rowCount)!==parts.length) throw Error('Неполная загрузка');
    await db.query('commit');
    console.log({brands:brands.rowCount,changed:changed.rowCount,added:added.rowCount});
    await db.query('analyze nomenclature');
  } else await db.query('rollback');
} catch (e) {
  await db.query('rollback');
  throw e;
} finally { db.release(); await pool.end(); }
