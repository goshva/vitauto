import { describe, expect, test } from 'bun:test';
import { CANON_COLUMNS, VERIFY_REGISTRY } from '../../src/domain/canon-columns.ts';

// Gate L — 58 записей покрытия со взаимоисключающими статусами, выводятся детерминированно
// из реестра канона (источник/редактор/операция записи/пишется ли), без БД, без браузера.
// Правило взаимного исключения (первое совпадение):
//   NOT_IMPLEMENTED      → SOURCE_NOT_IMPLEMENTED
//   UNAVAILABLE          → SOURCE_UNAVAILABLE
//   writable=false|editor.read-only|writeOperation READ_ONLY → READ_ONLY_IMPLEMENTED
//   действие (DOCUMENT_REGISTRATION|WORKFLOW_TRANSITION|STOCK_OPERATION|REFERENCE_SELECTION|DOCUMENT_EDIT) → ACTION_BASED_IMPLEMENTED
//   прочее DIRECT с рабочим редактором → FULLY_IMPLEMENTED
//   остаток без явного правила → NOT_VERIFIED (не фабрикуется)

const ACT_OPERATIONS = new Set(['DOCUMENT_REGISTRATION', 'WORKFLOW_TRANSITION', 'STOCK_OPERATION', 'REFERENCE_SELECTION', 'DOCUMENT_EDIT']);

function statusOf(c: typeof CANON_COLUMNS[number]): string {
  if (c.source === 'NOT_IMPLEMENTED') return 'SOURCE_NOT_IMPLEMENTED';
  if (c.source === 'UNAVAILABLE') return 'SOURCE_UNAVAILABLE';
  if (c.writable === false || c.editor === 'read-only' || c.writeOperation === 'READ_ONLY') return 'READ_ONLY_IMPLEMENTED';
  if (ACT_OPERATIONS.has(c.writeOperation)) return 'ACTION_BASED_IMPLEMENTED';
  if (c.source === 'DIRECT' && c.editor !== 'none' && c.editor !== 'unavailable') return 'FULLY_IMPLEMENTED';
  return 'NOT_VERIFIED';
}

describe('Gate L: 58 взаимоисключающих записей покрытия канона', () => {
  test('реестр: 58/unique/order (база вывода)', () => {
    expect(VERIFY_REGISTRY()).toEqual([]);
    expect(CANON_COLUMNS.length).toBe(58);
    expect(new Set(CANON_COLUMNS.map((c) => c.id)).size).toBe(58);
    console.log(`RESULT: CANON 58/unique/order ok`);
  });

  test('каждая колонка → ровно один статус, сумма = 58, статусы не пересекаются', () => {
    const counts: Record<string, number> = {};
    const exclusive = new Set<string>();
    for (const c of CANON_COLUMNS) {
      const s = statusOf(c);
      counts[s] = (counts[s] ?? 0) + 1;
      exclusive.add(`${c.id}:${s}`);
    }
    const ids = CANON_COLUMNS.map((c) => c.id);
    for (const id of new Set(ids)) {
      const n = ids.filter((x) => x === id).length;
      if (n > 1) throw new Error(`дубликат id ${id}`);
    }
    const sum = Object.values(counts).reduce((a, b) => a + b, 0);
    expect(sum).toBe(58);
    const order = CANON_COLUMNS.map((c) => c.order);
    expect(order.every((o, i) => o === i + 1)).toBe(true);
    console.log(`RESULT: COVERAGE ${Object.entries(counts).map(([k, v]) => `${k}=${v}`).join(' ')} SUM=${sum}`);
  });
});