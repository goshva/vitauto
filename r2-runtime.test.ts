import { beforeAll, describe, expect, test } from 'bun:test';
import { request } from './tests/helpers/request.ts';
import { pool } from './src/db.ts';
import { resetTo, seedProcess, seedRefs } from './db/seed.ts';

const HAPPY = 'b0000000-0000-0000-0000-000000000001';
const ACTOR = '00000000-0000-0000-0000-000000000001';

const form = (url: string, data: Record<string, string>) =>
  request(url, {
    method: 'POST',
    headers: { accept: 'text/html', 'hx-request': 'true', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data).toString(),
  });

const countSel = async () => Number((await pool.query(`select count(*)::int c from line_selection where line_id = $1`, [HAPPY])).rows[0].c);
const markSnap = async () => (await pool.query(`select coalesce(string_agg(marked::text, ',' order by id), '') s from line_mark`)).rows[0].s as string;

describe('R2-04A.2 runtime: одна запись выбора', () => {
  beforeAll(async () => { await seedRefs(); await resetTo('happy'); await seedProcess('stock'); });

  test('T02/T03 selected=true: одна запись, повтор не дублирует', async () => {
    const r1 = await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' });
    expect(r1.status).toBe(200);
    const b1 = await r1.text();
    expect(b1).toContain(`mark-canon-${HAPPY}" checked`);
    expect(b1).toContain('data-count="1"');
    expect(await countSel()).toBe(1);
    const r2 = await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' });
    expect(r2.status).toBe(200);
    expect(await countSel()).toBe(1);
  });

  test('T04/T05 selected=false: записи нет, повтор — нет', async () => {
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'false', view: 'sales' });
    expect(await countSel()).toBe(0);
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'false', view: 'sales' });
    expect(await countSel()).toBe(0);
  });

  test('T06/T07 нет или некорректный selected: 400 без мутации', async () => {
    const before = await countSel();
    const rMiss = await form(`/ui/lines/${HAPPY}/toggle`, { view: 'sales' });
    expect(rMiss.status).toBe(400);
    const rBad = await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'invalid', view: 'sales' });
    expect(rBad.status).toBe(400);
    expect(await countSel()).toBe(before);
  });

  test('T10 line_mark не меняется после серии toggle', async () => {
    const before = await markSnap();
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' });
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'false', view: 'sales' });
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' });
    expect(await markSnap()).toBe(before);
  });

  test('T13 чекбокс снабжения шлёт selected и отражает выбор', async () => {
    const page = await (await request('/lines', { headers: { accept: 'text/html' } })).text();
    expect(page).toContain('name="selected"');
    expect(page).toContain("hx-vals='js:{selected: this.checked}'");
    expect(page).toContain('hx-trigger="change"');
    await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' });
    const panel = await (await form(`/ui/lines/${HAPPY}/toggle`, { selected: 'true', view: 'sales' })).text();
    expect(panel).toContain(`mark-canon-${HAPPY}" checked`);
  });

  test('T14 неавторизованный запрос отклоняется без мутации', async () => {
    const { app } = await import('./src/server.ts');
    const before = await countSel();
    const res = await app.request(`/ui/lines/${HAPPY}/toggle`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ selected: 'true', view: 'sales' }).toString(),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await countSel()).toBe(before);
  });
});
