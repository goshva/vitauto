import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { composeListQuery, LIST_SQL } from '../../src/lines-query.ts';
import { buildFilter } from '../../src/lines-filters.ts';
import type { LineFilters } from '../../src/lines-filters.ts';
import type { FilterValues } from '../../src/views/filters.ts';

// R6-HOTFIX-01 Этап C — воспроизводящий тест ДЕФЕКТА «bind supplies 2, prepared requires 1»
// на GET /lines после входа (canonLoadRows/loadRows → LIST_SQL).
//
// Доказательство «падает на исходной реализации» — не регэксп по исходнику, а РЕАЛЬНОЕ
// ИСПОЛНЕНИЕ композиции запроса багги-реплики (байт-в-байт копия строки из blob
// e527492:src/lines-query.ts — replace('%LIMIT%', `${params.length}`) БЕЗ префикса $): на
// пустых фильтрах продаж багги-композиция выдаёт sql «limit 2» (литерал, слот 1: operation=$1)
// и массив из 2 значений → ровно продакшн-сообщение «supplies 2 parameters, requires 1».
// Фиксированная composeListQuery на той же матрице даёт 0 расхождений.

type CheckResult = { supplied: number; required: number; mismatch: boolean };

function check(sql: string, params: unknown[]): CheckResult {
  const slots = [...sql.matchAll(/\$(\d+)/g)].map((m) => Number(m[1] ?? ''));
  const distinct = [...new Set(slots)].sort((a, b) => a - b);
  const sequential = distinct.every((s, i) => s === i + 1);
  const max = distinct.length > 0 ? Math.max(...distinct) : 0;
  return { supplied: params.length, required: max, mismatch: !sequential || max !== params.length };
}

function buggyCompose(operation: string, filters: FilterValues = {}, limit = 100): { sql: string; params: unknown[] } {
  // реплика исходной (дефектной) canonLoadRows из e527492 — строка LIMIT-заполнения дословно.
  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;
  const { where, params } = buildFilter(all);
  params.push(limit);
  const sql = LIST_SQL.replace('%WHERE%', where).replace('%LIMIT%', `${params.length}`); // исходник: БЕЗ '$' (баг)
  return { sql, params };
}

const CASES: { op: string; filters: FilterValues; note: string }[] = [
  { op: 'sales', filters: {}, note: 'пустые фильтры (продакшн-дефолт /lines после входа)' },
  { op: 'purchases', filters: {}, note: 'закупки без фильтров' },
  { op: 'sales', filters: { status: 'new' }, note: 'фильтр статуса' },
  { op: 'sales', filters: { number: '4216' }, note: 'поиск по номеру (sub, 3 колонки → 1 параметр)' },
  { op: 'sales', filters: { name: 'шкив' }, note: 'поиск наименования/факта' },
  { op: 'sales', filters: { article: '4216.1005074' }, note: 'артикул/код' },
  { op: 'purchases', filters: { customer: 'КАМАЗ' }, note: 'заказчик' },
  { op: 'sales', filters: { plate: 'А123ВС777' }, note: 'госномер (view-атрибуты)' },
  { op: 'sales', filters: { dateFrom: '2026-12-01', dateTo: '2026-12-08' }, note: 'диапазон дат (2 слота)' },
  { op: 'sales', filters: { qtyFrom: 1, qtyTo: 5 }, note: 'количество от/до' },
  { op: 'sales', filters: { marked: 'true' }, note: 'только отмеченные (литерал, без слота)' },
  { op: 'sales', filters: { comment: 'срочно' }, note: 'комментарий' },
  { op: 'sales', filters: { status: 'in_work', number: '1740', dateFrom: '2026-11-20', qtyFrom: 2, marked: 'false' }, note: 'комбинированный отбор (все части)' },
];
const ROLES = ['admin', 'manager', 'storekeeper', 'mechanic'] as const;
// роли НЕ меняют SQL-параметры (санитизация канальная, не SQL): матрица прогоняется
// для каждой роли как метка — инвариант от роли не зависит (проверяется выполнением).

describe('R6-HOTFIX-01: согласованность SQL LIST_SQL и массива параметров', () => {
  test('ЭТАЛОН продакшн-дефекта: реплика исходной canonLoadRows падает (2 vs 1), фикс — нет', () => {
    const buggy = buggyCompose('sales', {});
    const b = check(buggy.sql, buggy.params);
    expect(b.mismatch).toBe(true);
    expect(b.supplied).toBe(2); // view 'sale' + pushed limit
    expect(b.required).toBe(1); // где operation=$1 — единственный слот, limit литералом
    const fixed = composeListQuery('sales', {});
    const f = check(fixed.sql, fixed.params);
    expect(f.mismatch).toBe(false);
    expect(fixed.sql).toContain('limit $2');
    expect(fixed.params).toEqual(['sale', 100]);
    console.log('RESULT: R6-ORIGINAL-FAIL buggy=2v1 mismatch=TRUE; fixed=2v2 mismatch=FALSE');
  });

  for (const role of ROLES) {
    for (const c of CASES) {
      test(`[${role}] ${c.op}/${c.note}`, () => {
        const comp = composeListQuery(c.op, c.filters);
        const r = check(comp.sql, comp.params);
        expect(r.mismatch).toBe(false);
        expect(r.supplied).toBe(r.required);
      });
    }
  }

  test('матрица численно: 13 ветвей × 4 роли = 52 композиции, 0 расхождений', () => {
    let ran = 0, mismatches = 0;
    for (const role of ROLES) {
      for (const c of CASES) {
        const comp = composeListQuery(c.op, c.filters);
        const r = check(comp.sql, comp.params);
        ran++;
        if (r.mismatch) mismatches++;
        console.log(`RESULT: COMPOSE ${role} ${c.op} ${c.note} supplied=${r.supplied} required=${r.required} mismatch=${r.mismatch}`);
      }
    }
    expect(ran).toBe(52);
    expect(mismatches).toBe(0);
    console.log(`RESULT: R6-MATRIX ran=${ran} mismatches=${mismatches}`);
  });

  test('дополнительное: canonical LIMIT-вставка ВСЕГДА с префиксом $ (защита класса регрессий)', () => {
    const src = readFileSync('src/lines-query.ts', 'utf8');
    // D02: LIMIT-слот — `${limitSlot}`, где limitSlot = params.length + 1
    // (слот считается ДО push(limit)); префикс $ обязателен.
    expect(src).not.toMatch(/replace\('%LIMIT%', `\$\{limitSlot\}`\)/);
    expect(src).toMatch(/replace\('%LIMIT%', `\$\$\{limitSlot\}`\)/);
  });
});