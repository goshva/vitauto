// §4.3-интеграция: матрица «сценарий × шаг» гоняется через реальные сид+БД (раннер, не ожидания в теле).
// Ожидания живут в каноне (матрица db/process-map.json) и словаре статусов; тест только:
//   1. seedProcess(id) для каждого из 12 id карты (паритет сид↔карта уже проверен unit-тестом — тут реальный прогон);
//   2. каждая строка сида: process_step в пределах шагов сценария карты, status принадлежит
//      словарю карты ∪ {to_stock} (словарь статусов строк БД ⊆ карта∪{to_stock} — D2 гейт на реальных данных).
// Зеркало unit-матрицы: раннер другой (БД и SQL), утверждения — те же источник (карта) и тот же словарь.
import { describe, expect, test } from 'bun:test';
import { Pool } from 'pg';

import { seedProcess } from '../../db/seed.ts';
import { pool } from '../../src/db.ts';
import { PROCESSES, processById } from '../../src/domain/process-map.ts';

const MAP_STATUSES = new Set([
  'acceptance', 'assembly', 'closed', 'in_transit', 'new', 'ordered',
  'paid', 'ready_to_ship', 'reserve', 'return', 'shipped',
]);
const DB_EXTRA_STATUSES = new Set(['to_stock']); // D2: живёт в статусе строки, в карте отсутствует (по дизайну)

describe('§4.3 canon step runner — 12 сценариев карты через seedProcess (реальная БД)', () => {
  test('карта и сиды: 12/12 id прогоняются сидом, строки в границах шагов карты и словаря статусов', async () => {
    const failures: string[] = [];
    for (const p of PROCESSES) {
      let rows: { process_step: number; status: string }[] = [];
      try {
        await seedProcess(p.id);
        const r = await pool.query(
          `SELECT process_step, status FROM line WHERE process_id = $1 AND process_step IS NOT NULL`,
          [p.id],
        );
        rows = (r.rows ?? []) as { process_step: number; status: string }[];
      } catch (e) {
        failures.push(`${p.id}: seed/select упал — ${(e as Error).message}`);
        continue;
      }
      if (rows.length === 0) {
        failures.push(`${p.id}: сид не дал ни одной строки line (пустой сценарий или непокрытый сид)`);
        continue;
      }
      const steps = processById(p.id)?.steps ?? [];
      const maxStep = steps.length;
      for (const row of rows) {
        if (row.process_step < 1 || row.process_step > maxStep) {
          failures.push(`${p.id}: строка на process_step=${row.process_step} вне шагов карты (1..${maxStep})`);
        }
        if (!MAP_STATUSES.has(row.status) && !DB_EXTRA_STATUSES.has(row.status)) {
          failures.push(`${p.id}: строка status='${row.status}' не из словаря карты ∪ {to_stock}`);
        }
      }
    }
    expect(failures).toEqual([]); // список конкретных (сценарий, шаг/статус) провалов — выводится в лог
  });
});