import { Pool } from 'pg';
const p = new Pool({ connectionString: process.env.DATABASE_URL });
(async () => {
  const r = await p.query("select id from car where name like '%FULL%'");
  if (!r.rows[0]) { console.log('no FULL car'); await p.end(); return; }
  const id = r.rows[0].id;
  // FK из line/ work_order на car — удалить строки line с этим car, иначе ON DELETE SET NULL достаточно (line.car_id nullable). Но car_attribute уже чистим.
  try {
    await p.query('delete from car_attribute where car_id=$1', [id]);
    await p.query('delete from car where id=$1', [id]);
    console.log('deleted FULL car', id);
  } catch (e) { console.log('ERR delete', (e as Error).message); }
  const n = await p.query('select count(*) c from car');
  console.log('cars now:', n.rows[0].c);
  await p.end();
})();