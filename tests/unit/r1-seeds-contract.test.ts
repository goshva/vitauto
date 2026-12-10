// R1 (ADMIN-UX-00/01-R1). Контракт сгенерированных сидов — БЕЗ обращения к БД: текст SQL,
// который пишут генераторы (db/seed/processes/*.sql, db/seed/nodes.sql): B3 (поставщик —
// строке закупки, не процессу), B4 (вид услуги — явный признак работы, не автомобиль и
// не нормо-часы; статикой проверяем исходник генератора), C1 (итог заказа согласован;
// нулевой итог убран из узлов), D3 (on conflict обновляет финансовые колонки строки).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const SEED_DIR = resolve(import.meta.dir, '../../db/seed/processes');
const NODES = resolve(import.meta.dir, '../../db/seed/nodes.sql');
const GEN_SOURCE = resolve(import.meta.dir, '../../scripts/gen-process-seeds.ts');

const sqlOf = (id: string): string => readFileSync(resolve(SEED_DIR, `${id}.sql`), 'utf8');

/** n-е утверждение «insert into line …» целиком (значения строки внутри, без carNote). */
const lineRow = (sql: string, n: number): string => {
  const parts = sql.split(/(?=insert into line \()/i);
  let seen = -1;
  for (const part of parts) {
    if (!/^insert into line \(/i.test(part.trim())) continue;
    seen++;
    if (seen === n) return part.split(';')[0]!;
  }
  return '';
};

const SUPPLIER_GUID = '66666666-6666-6666-6666-666666666604';
const SERVICE_GUID = '22222222-2222-2222-2222-222222222201';
const WAREHOUSE_GUID = '44444444-4444-4444-4444-444444444401';

const orderTotalIn = (sql: string, hasStatus: boolean): number | null => {
  const m = hasStatus
    ? sql.match(/insert into customer_order[\s\S]*?,\s*(-?\d+)\s*,\s*'new'\)/i)
    : sql.match(/insert into customer_order[\s\S]*?,\s*(-?\d+)\s*\)\s*;/i);
  return m ? Number(m[1]) : null;
};

describe('R1/B3 смешанный заказ: поставщик назначается строке, а не процессу', () => {
  test('первая строка (склад M3) — поставщика НЕТ; вторая (закупка M4) — поставщик есть', () => {
    const row0 = lineRow(sqlOf('mixed_order'), 0);
    const row1 = lineRow(sqlOf('mixed_order'), 1);
    expect(row0, 'строка 0 не разобрана').toContain('values (');
    expect(row1, 'строка 1 не разобрана').toContain('values (');
    expect(row0, 'складская строка получила поставщика (B3-регрессия)').not.toContain(SUPPLIER_GUID);
    expect(row1, 'строка закупки осталась без поставщика').toContain(SUPPLIER_GUID);
    expect(row0, 'складская строка без ячейки склада').toContain(WAREHOUSE_GUID);
    expect(row1, 'строка закупки получила ячейку склада').not.toContain(WAREHOUSE_GUID);
  });

  test('happy (закупка целиком) — поставщик у единственной строки сохраняется', () => {
    expect(lineRow(sqlOf('happy'), 0), 'happy потерял поставщика').toContain(SUPPLIER_GUID);
  });

  test('stock (без закупки) — поставщика нет у строки', () => {
    expect(lineRow(sqlOf('stock'), 0), 'stock-строка получила поставщика').not.toContain(SUPPLIER_GUID);
  });
});

describe('R1/B4 вид услуги: явный признак работы, не привязка к автомобилю, не нормо-часы', () => {
  test('car_repair_in (работа) — вид услуги у строки сохраняется', () => {
    expect(lineRow(sqlOf('car_repair_in'), 0), 'работа потеряла вид услуги').toContain(SERVICE_GUID);
  });

  test('repair_stock (запчасть с автомобилем) — вид услуги НЕ назначен по автомобилю', () => {
    expect(lineRow(sqlOf('repair_stock'), 0), 'запчасть получила service_type_id по признаку car (B4-регрессия)')
      .not.toContain(SERVICE_GUID);
  });

  test('генератор не использует автомобиль/нормо-часы как признак услуги (статический контракт исходника)', () => {
    const gen = readFileSync(GEN_SOURCE, 'utf8');
    expect(gen, 'в генераторе остался fallback «car → вид услуги»').not.toMatch(/serviceKindId\s*\?\?\s*\(p\.car\s*\?\s*SERVICE_KIND/);
    const carRepair = lineRow(sqlOf('car_repair_in'), 0);
    expect(carRepair, 'у работы norm_hours остался null/0 (нормо-часы как единственный признак услуги)').toMatch(/1\.5,\s*1\.25/);
    const repairStock = lineRow(sqlOf('repair_stock'), 0);
    expect(repairStock, 'у repair_stock нормо-часы назначены автомобилю').not.toMatch(/values\s*\(.*1\.5,\s*1\.25/);
  });
});

describe('R1/C1 финансовая согласованность: итог заказа = Σ(sale_price × qty)', () => {
  test('mixed_order: total = 2250×1 + 2250×2 = 6750 (строки с разным количеством)', () => {
    expect(orderTotalIn(sqlOf('mixed_order'), false)).toBe(6750);
  });

  test('happy: total = 500×1 = 500 (а не 1200 «строка×цена» предыдущей версии)', () => {
    expect(orderTotalIn(sqlOf('happy'), false)).toBe(500);
  });

  test('узлы: ни один заказ не остаётся с total=0 при цене строки 1200 и qty 1', () => {
    const sql = readFileSync(NODES, 'utf8');
    const count = (sql.match(/insert into customer_order[\s\S]*?'new'\)/gi) ?? []).filter(
      (ins) => /,\s*0\s*,\s*'new'\)/i.test(ins),
    ).length;
    expect(count, `в узлах остались заказы с total=0: ${count}`).toBe(0);
  });
});

describe('R1/D3 повторное заполнение сходится (on conflict обновляет финансовые колонки строки)', () => {
  test('line-вставки mixed_order: цена/себестоимость/РРЦ/поставщик/вид услуги при конфликте', () => {
    const mixed = lineRow(sqlOf('mixed_order'), 1);
    expect(mixed, 'нет on conflict у строки').toMatch(/on conflict \(id\) do update set/);
    expect(mixed).toMatch(/sale_price = excluded\.sale_price/);
    expect(mixed).toMatch(/cost_price = excluded\.cost_price/);
    expect(mixed).toMatch(/rrc = excluded\.rrc/);
    expect(mixed).toMatch(/supplier_id = excluded\.supplier_id/);
    expect(mixed).toMatch(/service_type_id = excluded\.service_type_id/);
  });

  test('nodes.sql: повтор сходен по sale_price/rrc/коэффициенту/территории строки', () => {
    const nodes = readFileSync(NODES, 'utf8');
    const line = nodes.split(/(?=insert into line \()/i).find((p) => /^insert into line \(/i.test(p.trim())) ?? '';
    expect(line, 'нет line-вставки в узлах').toMatch(/on conflict \(id\) do update set[\s\S]*sale_price = excluded\.sale_price/);
    expect(line).toMatch(/rrc = excluded\.rrc/);
    expect(line).toMatch(/coefficient = excluded\.coefficient/);
    expect(line).toMatch(/territory = excluded\.territory/);
  });
});