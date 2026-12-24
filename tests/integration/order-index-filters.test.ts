import { expect,test } from 'bun:test';
import { seedRefs,resetTo } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { htmlRequest } from '../helpers/request.ts';

test('Отбор по состоянию и дате выбирает заказ целиком и сохраняется на следующей странице',async()=>{
  await seedRefs();
  await resetTo('happy');
  await pool.query(`with created as (
    insert into customer_order(number,operation)
    select 'FILTER-'||i,'sale' from generate_series(1,41) i returning id
  )
  insert into line(customer_order_id,operation,status,quantity,order_date,process_id,process_step)
  select id,'sale','new',1,'2026-03-10','happy',1 from created`);
  await pool.query(`insert into line(customer_order_id,operation,status,quantity,order_date,process_id,process_step)
    select id,'sale','ordered',1,'2026-03-10','happy',4 from customer_order where number='FILTER-1'`);
  const url='/lines?mode=orders&view=sales&number=FILTER-&dateFrom=2026-03-10&dateTo=2026-03-10';
  const one=await htmlRequest(url+'&status=ordered');
  expect(one.body.match(/data-testid="open-order"/g)).toHaveLength(1);
  expect(one.body).toContain('Разные этапы (2)');
  const first=await htmlRequest(url+'&status=new');
  expect(first.body.match(/data-testid="open-order"/g)).toHaveLength(40);
  const next=first.body.match(/href="([^"]+)">Далее →/)![1]!.replaceAll('&amp;','&');
  expect(next).toContain('status=new');
  expect(next).toContain('dateFrom=2026-03-10');
  expect((await htmlRequest(next)).body.match(/data-testid="open-order"/g)).toHaveLength(1);
  expect((await htmlRequest(url.replace('dateTo=2026-03-10','dateTo=2026-03-09'))).body).not.toContain('data-testid="open-order"');
});
