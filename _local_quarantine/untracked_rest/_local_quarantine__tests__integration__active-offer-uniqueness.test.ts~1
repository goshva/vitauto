import {expect,test} from 'bun:test';
import {pool} from '../../src/db.ts';
import {seedRefs} from '../../db/seed.ts';

test('Одинаковые активные предложения запрещены, архив и разные сроки сохраняются',async()=>{
  await seedRefs();
  const db=await pool.connect();
  try{
    await db.query('begin');
    const insert=async(days:number|null,price=123.45)=>db.query(`
      insert into supplier_offer(nomenclature_id,supplier_id,price,delivery_days)
      select nomenclature_id,supplier_id,$1,$2 from supplier_offer
      where id='aa000000-0000-0000-0000-000000000001'
      on conflict do nothing returning id`,[price,days]);
    for (const days of [null,0,2]) {
      const created=await insert(days);
      expect(created.rowCount).toBe(1);
      expect((await insert(days)).rowCount).toBe(0);
      expect((await insert(days,123.46)).rowCount).toBe(1);
      await db.query('update supplier_offer set deleted_at=now() where id=$1',[created.rows[0].id]);
      expect((await insert(days)).rowCount).toBe(1);
    }
  }finally{await db.query('rollback');db.release();}
});
