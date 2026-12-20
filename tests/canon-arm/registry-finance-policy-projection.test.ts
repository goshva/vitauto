import { canonTableHtml } from '../../src/views/canon-lines.ts';
import { test, expect } from 'bun:test';
import { CANON_COLUMNS, VERIFY_REGISTRY } from '../../src/domain/canon-columns.ts';
import { salePriceFromRrc, goodsSaleSum, serviceSaleSum, markupPercent } from '../../src/domain/decimal.ts';
import { effectiveCell, computeAdminMatrix, ADMIN_MATRIX_COUNT, SIGNED_MATRIX_COUNT } from '../../src/domain/cell-policy.ts';
import { projectCanonLine, stripRestrictedRow } from '../../src/domain/canon-projection.ts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const STATUSES = JSON.parse(readFileSync(resolve(process.cwd(), 'spec', 'canon', 'statuses.json'), 'utf8')).statuses as { id: string; order: number }[];
const stIds = STATUSES.map((s) => s.id).slice(0, 15);

const rowL1: Record<string, unknown> = { id: 'L1', factName: 'Шкив ГАЗ-3302', fact_name: 'Шкив ГАЗ-3302', nomenclature: 'Шкив ГАЗ-3302 24V', factArticle: '4216.1005074', fact_article: '4216.1005074', nomenclatureArticle: '4216.1005074-X', quantity: '1', stockQty: null, stock_qty: null };
const rowL9: Record<string, unknown> = { id: 'L9', factName: 'Шкив', fact_name: 'Шкив', factArticle: null, fact_article: null, nomenclature: null, nomenclatureArticle: null };

test('SV-D01 registry: 58/unique/order from spec/canon/columns.json (single canon source)', () => {
  expect(CANON_COLUMNS.length).toBe(58);
  expect(new Set(CANON_COLUMNS.map((c) => c.id)).size).toBe(58);
  expect(CANON_COLUMNS.every((c, i) => c.order === i + 1)).toBe(true);
  expect(VERIFY_REGISTRY()).toEqual([]);
});

test('SV-F03 OD-ARM-03: sale_price=rrc×coefficient (множитель), markup%, не подменяем отсутствие операндов', () => {
  expect(salePriceFromRrc('2048.00', '1.15')).toBe('2355.20');
  expect(salePriceFromRrc('4800.00', '1.15')).toBe('5520.00');
  expect(goodsSaleSum('1', '2355.20')).toBe('2355.20');
  expect(serviceSaleSum('2.50', '5520.00')).toBe('13800.00');
  expect(markupPercent('1.15')).toBe('15.00');
  expect(salePriceFromRrc(null, '1.15')).toBeNull();
  expect(salePriceFromRrc('4800.00', null)).toBeNull();
});

test('SV-G04 admin matrix 870 + 1740 реальной функцией политики; подписание НЕ открывает расчётные/складские (OD-ARM-02/04/07)', () => {
  expect(computeAdminMatrix(stIds, false).length).toBe(ADMIN_MATRIX_COUNT);
  expect(computeAdminMatrix(stIds, true).length).toBe(ADMIN_MATRIX_COUNT);
  expect(ADMIN_MATRIX_COUNT * 2).toBe(SIGNED_MATRIX_COUNT);
  for (const m of [...computeAdminMatrix(stIds, false), ...computeAdminMatrix(stIds, true)]) {
    expect(['VISIBLE_EDITABLE', 'VISIBLE_READONLY', 'VISIBLE_RESTRICTED', 'VISIBLE_UNAVAILABLE', 'ACTION_REQUIRED']).toContain(m.state);
  }
  for (const col of ['sum', 'extra_field_2', 'stock_qty', 'reserve_qty', 'ordered_in_transit_qty']) {
    for (const s of stIds) {
      const r = effectiveCell({ role: 'admin', actorId: 'admin', columnId: col, status: s, authorId: 'admin', signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
      expect(r.state).not.toBe('VISIBLE_EDITABLE');
    }
  }
  const cost = effectiveCell({ role: 'storekeeper', actorId: null, columnId: 'price', status: 'new', authorId: null, signedOriginal: true, lineClosed: false, documentRegistered: false, operation: 'direct_edit' });
  expect(cost.state).toBe('VISIBLE_RESTRICTED');
});

test('SV-E03/OD-ARM-06: ФАКТ и номенклатура РАЗДЕЛЬНО, без factName??nomenclature; состояния источников (OD-ARM-08)', () => {
  const p = projectCanonLine(rowL1, 'admin');
  const nameFact = p.cells.find((c) => c.id === 'name_fact')!;
  const name = p.cells.find((c) => c.id === 'name')!;
  const artFact = p.cells.find((c) => c.id === 'article_fact')!;
  expect(nameFact.state).toBe('VALUE'); expect(nameFact.value).toBe('Шкив ГАЗ-3302');
  expect(name.state).toBe('VALUE'); expect(name.value).toBe('Шкив ГАЗ-3302 24V'); // две разные ячейки
  expect(artFact.state).toBe('VALUE'); expect(artFact.value).toBe('4216.1005074');
  expect(p.cells.find(c=>c.id==='assembly_sent_date')!.state).toBe('NULL_VALUE');
  const miss = p.cells.find((c) => c.id === 'payment_form')!;
  expect(miss.state).toBe('SOURCE_NOT_IMPLEMENTED'); expect(miss.value).toBeNull();
  const zero = projectCanonLine({ id: 'L2', quantity: 0, stock_qty: 0, stockQty: 0 }, 'admin');
  expect(zero.cells.find((c) => c.id === 'qty')!.state).toBe('ZERO_VALUE');
  expect(zero.cells.find((c) => c.id === 'stock_qty')!.state).toBe('ZERO_VALUE');
  const restricted = projectCanonLine({ id: 'L3', cost_price: '1164.49', costPrice: '1164.49' }, 'storekeeper');
  const pc = restricted.cells.find((c) => c.id === 'price')!;
  expect(pc.state).toBe('RESTRICTED_VALUE'); expect(pc.value).toBeNull();
  expect(JSON.stringify(restricted)).not.toContain('1164.49'); // серверная граница: значение не покидает проекцию (не атрибут)
});

test('OD-ARM-08 nullfact: отсутствующая номенклатура = NULL_VALUE отдельной ячейкой; factName остаётся VALUE', () => {
  const p = projectCanonLine(rowL9, 'admin');
  expect(p.cells.find((c) => c.id === 'name')!.state).toBe('NULL_VALUE');
  expect(p.cells.find((c) => c.id === 'name_fact')!.state).toBe('VALUE');
  expect(p.cells.find((c) => c.id === 'article')!.state).toBe('NULL_VALUE');
});

test('SV-C01/C1 серверная граница stripRestrictedRow: storekeeper/mechanic без cost-полей; admin/manager с полями', () => {
  const row = { cost_price: '1164.49', cost_sum: '2355.20', sale_price: '2355.20', nomenclature: 'x' } as Record<string, unknown>;
  expect(Object.keys(stripRestrictedRow(row, 'storekeeper')).sort()).toEqual(['nomenclature', 'sale_price'].sort());
  expect(Object.keys(stripRestrictedRow(row, 'mechanic')).sort()).toEqual(['nomenclature', 'sale_price'].sort());
  expect(Object.keys(stripRestrictedRow(row, 'admin')).sort()).toEqual(['cost_price', 'cost_sum', 'nomenclature', 'sale_price'].sort());
  expect(Object.keys(stripRestrictedRow(row, 'manager')).sort()).toEqual(['cost_price', 'cost_sum', 'nomenclature', 'sale_price'].sort());
});
test('Цена предложения скрыта в HTML и JSON для механика и кладовщика', () => {
  const offer = {id:'offer', supplier:'Поставщик', days:3, price:'816.43'};
  const row = {id:'line', offers:[offer]};
  for (const role of ['storekeeper','mechanic','admin','manager']) {
    const visible = role === 'admin' || role === 'manager';
    const html = canonTableHtml([row], {role,view:'sales',statuses:[]});
    expect(html).toContain(offer.supplier);
    expect(html.includes(offer.price)).toBe(visible);
    expect(JSON.stringify(stripRestrictedRow(row, role)).includes(offer.price)).toBe(visible);
  }
});
