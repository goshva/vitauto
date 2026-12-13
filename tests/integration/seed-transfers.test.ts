import {test,expect} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs,seedExtra} from '../../db/seed.ts';
import {seedTransfers} from '../../db/seed-transfers.ts';
import {request} from '../helpers/request.ts';

async function seed(){
  const db=await pool.connect();
  try {
    await db.query('begin');
    const count=await seedTransfers(db);
    await db.query('commit');
    return count;
  } catch(e) {await db.query('rollback');throw e;}
  finally {db.release();}
}

test('Демо · новые и просмотренные перемещения проходят до конца без дублей',async()=>{
  await seedRefs();
  await seedExtra.clear();
  expect(await seed()).toBe(8);
  const {rows}=await pool.query(`select t.*,l.version from zone_task t join line l on l.id=t.line_id
    order by t.seen_at nulls first,t.process_step`);
  expect(rows.map(t=>t.process_step)).toEqual([4,6,7,8,4,6,7,8]);
  expect(rows.filter(t=>t.seen_at)).toHaveLength(4);
  for (const t of rows) {
    for(const action of t.seen_at?['done']:['seen','done']) {
      const r=await request('/ui/lines/'+t.line_id+'/transfer',{method:'POST',
        headers:{'content-type':'application/json'},
        body:JSON.stringify({taskId:t.id,version:t.version,action,confirmed:true})},'storekeeper');
      expect(r.status,await r.text()).toBe(200);
    }
  }
  expect(await seed()).toBe(0);
  const done=await pool.query(`select t.id from zone_task t join stock_balance s on s.batch_id=t.batch_id
    and s.nomenclature_id=t.nomenclature_id and s.cell_id=t.target_cell
    where t.done_at is not null and s.on_hand=t.quantity and s.reserved=t.quantity`);
  expect(done.rowCount).toBe(8);
});
