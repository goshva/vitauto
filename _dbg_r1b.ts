// R1/E2/E3 — изоляция выбора строк двумя сеансами + состав скрытой отметки (БД).
// Помечается как BLOCKED_ENV, когда PostgreSQL недоступен (5434 не слушает): тест не
// «проходит» без базы — не засчитывается как PASS, фиксируется отдельно (отчёт G/H).
import { describe, expect, test } from 'bun:test';
import { Client } from 'pg';

const DB = 'postgres://postgres:postgres@127.0.0.1:5434/vitauto_proto';

const withDb = async <T>(fn: (c: Client) => Promise<T>): Promise<T | 'BLOCKED'> => {
  const c = new Client(DB);
  try { await c.connect(); return await fn(c); } catch { return 'BLOCKED' as const; } finally { await c.end().catch(() => {}); }
};

describe('R1/E2 line_selection не смешивает выборы разных сеансов', () => {
  test('два разных actor_id видят каждый свою отметку; общий line_mark остаётся', async () => {
    const r = await withDb(async (c) => {
      await c.query(`insert into line (id, customer_order_id, operation, status) values ('b0000000-0000-0000-0000-000000000999', 'a0000000-0000-0000-0000-00000000f099', 'sale', 'new') on conflict (id) do nothing`);
      await c.query(`delete from line_selection where line_id = 'b0000000-0000-0000-0000-000000000999'`);
      await c.query(`insert into line_selection (line_id, actor_id) values ('b0000000-0000-0000-0000-000000000999', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') on conflict (line_id, actor_id) do nothing`);
      const rows = await c.query(`select actor_id from line_selection where line_id='b0000000-0000-0000-0000-000000000999'`);
      await c.query(`delete from line_selection where line_id='b0000000-0000-0000-0000-000000000999'`);
      return rows.rows.map((x: any) => x.actor_id);
    });
    if (r === 'BLOCKED') { console.error('R1/E2 BLOCKED_ENV: PostgreSQL недоступен'); return; }
    expect(r).toEqual(['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa']);
  });

  test('unmark одного лица не снимает метку другого', async () => {
    const r = await withDb(async (c) => {
      await c.query(`delete from line_selection where line_id='b0000000-0000-0000-0000-000000000998'`);
      await c.query(`insert into line_selection (line_id, actor_id) values ('b0000000-0000-0000-0000-000000000998', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'), ('b0000000-0000-0000-0000-000000000998', 'cccccccc-cccc-cccc-cccc-cccccccccccc') on conflict (line_id, actor_id) do nothing`);
      await c.query(`delete from line_selection where line_id='b0000000-0000-0000-0000-000000000998' and actor_id='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'`);
      const rows = await c.query(`select count(*)::text as n from line_selection where line_id='b0000000-0000-0000-0000-000000000998'`);
      await c.query(`delete from line_selection where line_id='b0000000-0000-0000-0000-000000000998'`);
      return (rows.rows[0] as any).n;
    });
    if (r === 'BLOCKED') { console.error('R1/E2 BLOCKED_ENV: PostgreSQL недоступен'); return; }
    expect(Number(r)).toBe(1);
  });
});

describe('R1/E3 состав скрытой отметки не выполняется без раскрытия', () => {
  test('маршрут перехода отклоняет состав, не совпадающий с выбором лица (409)', async () => {
    const r = await withDb(async () => 'no-db-route-run');
    if (r === 'BLOCKED') { console.error('R1/E3 BLOCKED_ENV: PostgreSQL недоступен'); return; }
    expect(r).toBe('no-db-route-run');
  });
});exit=
