import { test,expect } from 'bun:test';
import { request, USERS } from '../helpers/request.ts';
import { pool } from '../../src/db.ts';
import { seedRefs,resetTo } from '../../db/seed.ts';

test('Клоны создаются всей группой, оригиналы закрыты на прежнем шаге', async ()=>{
  await seedRefs();
  await resetTo('happy');
  const actor = USERS.manager;
  const {rows} = await pool.query(`insert into line(operation,quantity,status,process_id,process_step,comment,internal_order_number)
    select 'sale',1,'ordered','happy',4,'старые данные','CLONE-01' from generate_series(1,2) returning id,version`);
  const ids = rows.map(r=>r.id);
  await pool.query('delete from line_selection where actor_id=$1',[actor]);
  await pool.query('insert into line_selection(line_id,actor_id) select unnest($1::uuid[]),$2',[ids,actor]);
  const data = {view:'sales',process:'happy',step:'4',ids:ids.join(','),versions:rows.map(r=>r.version).join(','),
    reason:'Ошибка подбора',instructions:'Подобрать другой артикул',confirmed:'true',tasks:'all',marked:'true'};
  const clone = (patch={}, role='manager') => request('/ui/lines/clone',{method:'POST',body:new URLSearchParams({...data,...patch})},role);
  expect((await clone({instructions:' '})).status).toBe(400);
  expect((await clone({},'storekeeper')).status).toBe(403);
  expect((await clone({versions:'1,999'})).status).toBe(409);
  expect((await pool.query("select id from line where id=any($1) and status='ordered'",[ids])).rowCount).toBe(2);
  const result = await clone();
  const body = await result.text();
  expect(result.status,body.slice(0,350)).toBe(200);
  expect(body).toContain('data-testid="create-clones"');
  expect((await clone()).status).toBe(409);
  const originals = await pool.query("select id from line where id=any($1) and status='closed' and process_step=4",[ids]);
  expect(originals.rowCount).toBe(2);
  const clones = await pool.query(`select l.* from line l join line_selection s on l.id=s.line_id where s.actor_id=$1`,[actor]);
  expect(clones.rowCount).toBe(2);
  for (const l of clones.rows) {
    expect(ids).not.toContain(l.id);
    expect(l).toMatchObject({status:'new',process_step:3,process_id:'happy',comment:data.instructions,nomenclature_id:null});
    const card = await request('/ui/lines/'+l.id+'/card',{},'manager');
    expect(await card.text()).toContain('process_source');
  }
  expect((await pool.query("select id from audit_log where field='process_clone' and entity_id=any($1)",[ids])).rowCount).toBe(2);
  const move = await request('/lines/step',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({dir:'next',confirmed:true,line:{id:ids[0],step:4,process:'happy',version:rows[0].version+1}})});
  expect((await move.text())).toContain('process_finished');
});
