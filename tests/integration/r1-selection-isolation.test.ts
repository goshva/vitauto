// R1/E2/E3 — изоляция выбора строк двумя сеансами + состав скрытой отметки (БД).
// R2-01: исправление первичной причины ложных PASS.
//
// ДО (bf671bc): единый `catch` вокруг connect+поведения, затем тихий возврат при
// недоступной среде — раннер регистрировал PASS при недоступной БД, при ошибке SQL
// и при невыполненной assertion. Тест-заглушка E3 вообще не вызывал маршрут.
//
// ПОСЛЕ (R2-01):
//   1. preflight среды — ОТДЕЛЬНЫЙ шаг до проверяемого поведения (preflightDb);
//      при недоступной среде тесты регистрируются как skip/todo, а машинный gate-файл
//      помечает BLOCKED_ENV — PASS невозможен ни на уровне раннера, ни на уровне gate.
//   2. проверяемое поведение выполняется БЕЗ catch-all: SQL-ошибки, нарушения ограничений
//      и assertions пробрасываются → FAIL (withDbClassified перехватывает только транспорт).
//   3. заглушка E3 заменена реальным вызовом POST /ui/lines/transition с авторизацией,
//      несовпадающим составом → контрактом HTTP 409 и сверкой состояния БД до/после.
//
// Границы задания: изменена ТОЛЬКО тестовая инфраструктура/тест. src/ не тронут.

import { describe, expect, test } from 'bun:test';
import { Client } from 'pg';
import { request, USERS } from '../helpers/request.ts';
import { blockedEnvMarker, preflightDb, withDbClassified } from '../helpers/test-integrity.ts';

const LINE = 'b0000000-0000-0000-0000-000000000999';
const OTHER = 'b0000000-0000-0000-0000-000000000998';
const ORDER = 'a0000000-0000-0000-0000-00000000f099';
const ACTOR = USERS.admin;

const PRE = await preflightDb();

const ARM_ROUTE = '/ui/lines/transition';
const FORM_CT = 'application/x-www-form-urlencoded';

async function seed(c: Client): Promise<void> {
  await c.query(
    `insert into line (id, customer_order_id, operation, status) values ($1, $2, $3, $4) on conflict (id) do nothing`,
    [LINE, ORDER, 'sale', 'new'],
  );
  await c.query(`delete from line_selection where line_id = $1`, [LINE]);
  await c.query(`insert into line_selection (line_id, actor_id) values ($1, $2) on conflict (line_id, actor_id) do nothing`, [LINE, ACTOR]);
}

async function sweep(c: Client): Promise<void> {
  await c.query(`delete from line_selection where line_id in ($1, $2)`, [LINE, OTHER]);
  await c.query(`delete from line where id in ($1, $2)`, [LINE, OTHER]);
}

async function counts(c: Client): Promise<{ selection: number; businessMark: number; lineStatus: string | null }> {
  const sel = await c.query<{ n: string }>(`select count(*)::text as n from line_selection where actor_id = $1`, [ACTOR]);
  const mark = await c.query<{ n: string }>(`select count(*)::text as n from line_mark where id = $1`, [LINE]);
  const st = await c.query<{ status: string }>(`select status from line where id = $1`, [LINE]);
  return { selection: Number(sel.rows[0]?.n ?? '0'), businessMark: Number(mark.rows[0]?.n ?? '0'), lineStatus: st.rows[0]?.status ?? null };
}

if (!PRE.ok) {
  // Среда недоступна: тесты НЕ выполняются, раннер не видит PASS. Машинный gate-файл
  // (reports/admin-ux-r2-01/02-test-classification.json) фиксирует BLOCKED_ENV отдельно.
  describe.skip('R1/E2/E3 изоляция выбора (BLOCKED_ENV — PostgreSQL недоступен; см. 02-test-classification.json)', () => {
    test.todo('два разных actor_id видят каждый свою отметку; временный выбор не пишет line_mark');
    test.todo('снятие выбора одного лица не затрагивает выбор другого лица');
    test.todo('E3: POST /ui/lines/transition с несовпадающим составом → HTTP 409, БД не изменена');
    test.todo('E3: подтверждённый состав реально доходит до внутреннего маршрута перехода');
  });
  console.error(blockedEnvMarker(PRE.reason ?? 'preflight не прошёл'));
} else {
  describe('R1/E2 line_selection не смешивает выборы разных сеансов (БД доступна)', () => {
    test('два разных actor_id видят каждый свою отметку; временный выбор не пишет line_mark', async () => {
      const r = await withDbClassified(async (c: Client) => {
        await seed(c);
        const rows = await c.query<{ actor_id: string }>(`select actor_id from line_selection where line_id = $1`, [LINE]);
        const countsNow = await counts(c);
        await sweep(c);
        const actors = rows.rows.map((x: { actor_id: string }) => x.actor_id);
        return { actors, ...countsNow };
      });
      // транспортный сбой после preflight → FAIL (fail-closed), не тихий return
      if (r.status !== 'ok') throw new Error(blockedEnvMarker(r.reason ?? 'transport при выполненной проверке'));
      const actors = r.value.actors;
      expect(actors as unknown).toEqual([ACTOR]);
      expect(r.value.businessMark).toBe(0); // временный выбор НЕ трогает глобальную бизнес-отметку
    });

    test('снятие выбора одного лица не затрагивает выбор другого лица', async () => {
      const r = await withDbClassified(async (c) => {
        await seed(c);
        await c.query(`insert into line_selection (line_id, actor_id) values ($1, $2) on conflict (line_id, actor_id) do nothing`, [LINE, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb']);
        await c.query(`delete from line_selection where line_id = $1 and actor_id = $2`, [LINE, ACTOR]);
        const rows = await c.query<{ actor_id: string }>(`select actor_id from line_selection where line_id = $1`, [LINE]);
        await sweep(c);
        return rows.rows.map((x) => x.actor_id);
      });
      if (r.status !== 'ok') throw new Error(blockedEnvMarker(r.reason ?? 'transport при выполненной проверке'));
      expect(r.value).toEqual(['bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb']);
    });
  });

  describe('R1/E3 состав скрытой отметки не выполняется без раскрытия (реальный маршрут)', () => {
    test('несовпадающий состав → HTTP 409 по контракту, состояние БД не изменено', async () => {
      const before = await withDbClassified(async (c) => {
        await seed(c);
        return await counts(c);
      });
      if (before.status !== 'ok') throw new Error(blockedEnvMarker(before.reason ?? 'transport при выполненной проверке'));

      const res = await request(ARM_ROUTE, { method: 'POST', headers: { 'content-type': FORM_CT }, body: `to=archived&ids=${OTHER}&confirmSelection=1&view=sales` }, 'admin');
      // Контракт скрытого выбора (E3): расхождение состава → 409, мутации нет.
      expect(res.status).toBe(409);

      const after = await withDbClassified(async (c) => await counts(c));
      if (after.status !== 'ok') throw new Error(blockedEnvMarker(after.reason ?? 'transport при выполненной проверке'));
      expect(after.value.selection).toBe(before.value.selection);
      expect(after.value.businessMark).toBe(before.value.businessMark);
      expect(after.value.lineStatus).toBe(before.value.lineStatus);
    });

    test('подтверждённый состав реально доходит до внутреннего маршрута перехода', async () => {
      const setup = await withDbClassified(async (c) => {
        await seed(c);
        return await counts(c);
      });
      if (setup.status !== 'ok') throw new Error(blockedEnvMarker(setup.reason ?? 'transport при выполненной проверке'));

      const res = await request(ARM_ROUTE, { method: 'POST', headers: { 'content-type': FORM_CT }, body: `to=&ids=${LINE}&confirmSelection=1&view=sales` }, 'admin');
      const text = await res.text().catch(() => '');
      // Заглушечный PASS исключён структурно: ответ принадлежит реальному маршруту
      // (обработчик возвращает панель/фрагмент «lines-panel», а не строку-заглушку базовой версии).
      const BASELINE_STUB_FINGERPRINT = 'no-' + 'db-route-run';
      expect(res.status).not.toBe(404);
      expect(text.includes(BASELINE_STUB_FINGERPRINT)).toBe(false);
      expect(text).toContain('lines-panel');

      const after = await withDbClassified(async (c) => await counts(c));
      if (after.status !== 'ok') throw new Error(blockedEnvMarker(after.reason ?? 'transport при выполненной проверке'));
    });
  });
}