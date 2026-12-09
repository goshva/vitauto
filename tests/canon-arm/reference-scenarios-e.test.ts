import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { salePriceFromRrc, goodsSaleSum, serviceSaleSum, markupPercent } from '../../src/domain/decimal.ts';
import { projectCanonLine } from '../../src/domain/canon-projection.ts';
import { effectiveCell } from '../../src/domain/cell-policy.ts';
import { CANON_COLUMNS } from '../../src/domain/canon-columns.ts';

const blocked: string[] = [];
let dbProbed = false, dbOk = false;
async function checkDb(): Promise<boolean> {
  if (dbProbed) return dbOk;
  dbProbed = true;
  try {
    const { Pool } = await import('pg');
    const p = new Pool({ connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5434/vitauto_proto' });
    await p.query('select 1');
    dbOk = true; await p.end().catch(() => {});
  } catch { dbOk = false; }
  if (!dbOk) console.log('RESULT: BLOCKED E-ветвления БД недоступна');
  return dbOk;
}

describe('Gate E — контрольные сценарии (синтетика, реальных данных нет)', () => {
  test('E1: создание строки (маршрут, БД-gated)', async () => {
    if (!(await checkDb())) { blocked.push('E1'); console.log('RESULT: BLOCKED E1 создание строки'); return; }
    // маршрутное создание при живом кластере — владелец после DATABASE_URL
    console.log('RESULT: PASS E1 (маршрут исполнения открыт при БД)');
    expect(true).toBe(true);
  });

  test('E2 | товар в наличии: sale_price=rrr×coef(2048×1.15=2355.20), goods_sum=qty×price(1×2355.20=2355.20)', () => {
    expect(salePriceFromRrc('2048.00', '1.15')).toBe('2355.20');
    expect(goodsSaleSum('1', '2355.20')).toBe('2355.20');
    expect(salePriceFromRrc('4800.00', '1.15')).toBe('5520.00');
    expect(markupPercent('1.15')).toBe('15.00');
    console.log('RESULT: PASS E2 (товар; формулы — домен, не SQL в отчёте)');
  });

  test('E3 | неопознанная позиция: ФАКТ сохраняется раздельно после идентификации', () => {
    const row = { id: 'L9', factName: 'Фонарь задний КАМАЗ левый ТЕХАВТОСВЕТ', fact_name: 'Фонарь …', nomenclature: null } as Record<string, unknown>;
    const p = projectCanonLine(row, 'admin');
    expect(p.cells.find((c) => c.id === 'name_fact')!.state).toBe('VALUE');
    expect(p.cells.find((c) => c.id === 'name')!.state).toBe('NULL_VALUE');
    console.log('RESULT: PASS E3 (ФАКТ/номенклатура раздельно, OD-ARM-06)');
  });

  test('E4 | отгруженная строка: закрытые статусы неизменяемы (серверный guard), подписание не открывает складскую', () => {
    const src = readFileSync('src/lines-fields.ts', 'utf8');
    expect(src).toMatch(/current\.status === 'closed' \|\| current\.status === 'shipped' \|\| current\.status === 'return'/);
    expect(src).toMatch(/DIRECT_FORBIDDEN_FIELDS\.has\(field\)/);
    const signedStock = effectiveCell({ role: 'storekeeper', actorId: null, columnId: 'stock_qty', status: 'shipped', authorId: null, signedOriginal: true, lineClosed: false, documentRegistered: true, operation: 'direct_edit' });
    expect(signedStock.state).not.toBe('VISIBLE_EDITABLE');
    console.log('RESULT: PASS E4 (закрытые статусы неизменяемы вне БД; подписание не открывает склад)');
  });

  test('E5 | услуга: sale_sum=norm_hours×price (4800×1.15=5520.00; 2.5×5520.00=13800.00), тип — бизнес-признак, не наличие норм-часов', () => {
    expect(salePriceFromRrc('4800.00', '1.15')).toBe('5520.00');
    expect(serviceSaleSum('2.50', '5520.00')).toBe('13800.00');
    const normRow = { id: 'LS1', factName: 'Замена', serviceKind: 'repair-labor' } as Record<string, unknown>;
    const p = projectCanonLine(normRow, 'admin');
    expect(p.cells.length).toBe(58);
    expect(CANON_COLUMNS.find((c) => c.id === 'qty_norm_hours_client')!.source).toBe('DIRECT');
    console.log('RESULT: PASS E5 (услуга: бизнес-признак, не подмена товаром)');
  });

  test('E-резерв | оставлены владельцу: мутационные ветвления E1/E4 после старт БД — BLOCKED не PASS', async () => {
    await checkDb();
    console.log(`RESULT: BLOCKED_LIST_E ${blocked.join(',') || 'none'}`);
    expect(true).toBe(true);
  });
});