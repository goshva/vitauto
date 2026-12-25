import { test,expect } from 'bun:test';
import { pool } from '../../src/db';
import { findParts } from '../../src/part-analogs';
import { request } from '../helpers/request';

test('Артикул, кросс-группа без головы, прямая и обратная ссылки без транзитивных замен',async()=>{
  const prefix = '1'+crypto.randomUUID().slice(0,8);
  const a = prefix+'-001';
  const {rows} = await pool.query(`insert into nomenclature(name,kind,code,article,analog_code,
      manufacturer_article,cross_article,additional_article,inactive)
    select 'test','good',$1||c,$1||art,$1||g,$1||factory,$1||crosskey,$1||extra,hidden
    from (values ('1','-001','0','F','X','A',false),('2','002','0',null,null,null,false),
      ('3','003','2',null,null,null,false),('4','004',null,null,'X',null,false),
      ('5','005','0',null,null,null,true)) t(c,art,g,factory,crosskey,extra,hidden)
    returning id,code`,[prefix]);
  try {
    const found = await findParts(a);
    expect(found.map(r=>r.code)).toEqual(['1','2','4'].map(x=>prefix+x));
    expect(found[0]!.priority).toBe(1);
    expect((await findParts(prefix+'.001'))[0]!.priority).toBe(2);
    expect((await findParts(prefix+'F'))[0]!.priority).toBe(4);
    expect((await findParts(prefix+'A'))[0]!.priority).toBe(5);
    expect((await findParts(prefix+'003'))[1]!.priority).toBe(7);
    expect((await findParts(prefix+'002'))[1]!.priority).toBe(8);
    await pool.query("update nomenclature set cross_article='Масло моторное',analog_code='Масло моторное' where id=any($1::uuid[])",[rows.map(r=>r.id)]);
    expect((await findParts(a)).map(r=>r.code)).toEqual([prefix+'1']);
    expect((await findParts('',found[0]!.id)).map(r=>r.code)).toEqual([prefix+'1']);
    await pool.query("update nomenclature set analog_code=$1 where id=any($2::uuid[])",[prefix+'0',rows.map(r=>r.id)]);
    const url = '/directories/part/'+found[0]!.id;
    expect((await request(url,{},'storekeeper')).status).toBe(403);
    for(const role of ['manager','admin']) {
      const response = await request(url,{},role);
      expect(response.status).toBe(200);
      expect(await response.text()).toContain(prefix+'002');
    }
  } finally {
    await pool.query('delete from nomenclature where id=any($1::uuid[])',[rows.map(r=>r.id)]);
  }
});
