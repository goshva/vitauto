import {test, expect, beforeEach} from 'bun:test';
import {request,cookieOf} from '../helpers/request.ts';
import {resetTo,seedProcess,seedRefs} from '../../db/seed.ts';
import {pool} from '../../src/db.ts';

const sale='b0000000-0000-0000-0000-000000000001';
const purchase='b0000000-0000-0000-0000-000000000002';

beforeEach(async()=>{
  await seedRefs();
  await resetTo('happy');
  await seedProcess('stock');
  await pool.query("update line set operation='purchase' where id=$1",[purchase]);
});

async function list(query='',cookie='',role='admin'){
  const r=await request('/lines?tasks=all'+query,{headers:{accept:'text/html',cookie:cookieOf(role)+'; '+cookie}},role);
  expect(r.status).toBe(200);
  return r.text();
}

test('АРМ показывает обе операции и сохраняет общий режим после отметки закупки',async()=>{
  const html=await list();
  expect(html).toContain('data-view="all"');
  expect(html).toContain(sale);
  expect(html).toContain(purchase);
  const r=await request('/ui/lines/'+purchase+'/toggle',{method:'POST',
    body:new URLSearchParams({selected:'true',view:'all',tasks:'all'})});
  expect(r.status).toBe(200);
  const fragment=await r.text();
  expect(fragment).toContain('data-view="all"');
  expect(fragment).toContain('data-marked-count="1"');
});

test('выбор раздела сохраняется отдельно для пользователя, ссылка имеет приоритет',async()=>{
  for (const view of ['sales','purchases','all']) {
    const r=await request('/ui/lines/panel?rememberView=1&tasks=all&view='+view);
    expect(r.status).toBe(200);
    const cookie=r.headers.get('set-cookie')!.split(';')[0]!;
    const html=await list('',cookie);
    expect(html).toContain('data-view="'+view+'"');
    expect(html.includes(sale)).toBe(view!=='purchases');
    expect(html.includes(purchase)).toBe(view!=='sales');
    expect(await list('&view=sales',cookie)).toContain('data-view="sales"');
    expect(await list('',cookie,'manager')).toContain('data-view="all"');
  }
});
