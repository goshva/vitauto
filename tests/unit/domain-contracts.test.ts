import { expect, test } from 'bun:test';
import { checkInvoiceTransition, invoiceStatusTitle } from '../../src/domain/invoice-state.ts';
import { checkShipmentTransition } from '../../src/domain/shipment-state.ts';
import { checkSupplierOrderTransition } from '../../src/domain/supplier-order-state.ts';
import { checkReturnTransition } from '../../src/domain/return-state.ts';
import { checkWorkOrderTransition } from '../../src/domain/work-order-state.ts';
import { checkTransition, requiresSignedOriginal } from '../../src/domain/transition.ts';
import { checkLineOrderAuthor, checkOrderAuthor } from '../../src/domain/document-rights.ts';
import { addMoney, goodsSaleSum, isCoefficientMultiplier, markupPercent, salePriceFromRrc, serviceSaleSum } from '../../src/domain/decimal.ts';
import { deniedColumn, hideColumns } from '../../src/domain/columns.ts';
import { cellHasValue, cellState, projectCanonLines } from '../../src/domain/canon-projection.ts';
import { VERIFY_REGISTRY, canonById } from '../../src/domain/canon-columns.ts';
import { canExecuteWork, roleList, roleTitle } from '../../src/domain/roles.ts';
import { sectionAllowed } from '../../src/domain/sections.ts';
import { warehouseZone } from '../../src/domain/warehouse-zone.ts';
import { isStatus } from '../../src/domain/status.ts';

test('Документы проходят обязательные стадии и не открываются из конечного состояния', () => {
  const paths: [typeof checkInvoiceTransition, string[]][] = [
    [checkInvoiceTransition, ['draft', 'sent', 'paid']],
    [checkShipmentTransition, ['new', 'shipped', 'closed']],
    [checkSupplierOrderTransition, ['new', 'confirmed', 'received']],
    [checkReturnTransition, ['new', 'accepted', 'to_supplier', 'closed']],
    [checkWorkOrderTransition, ['new', 'in_work', 'closed']],
  ];
  for (const [check, path] of paths) {
    for (const [i, state] of path.entries()) {
      if (i) expect(check(path[i - 1]!, state)).toBeNull();
      expect(check(state, state)).toBeTruthy();
    }
    expect(check(path.at(-1)!, path[0]!)).toBeTruthy();
    expect(check('unknown', path[0]!)).toBeTruthy();
  }
  expect(checkInvoiceTransition('draft', 'paid')).toBeTruthy();
  expect(invoiceStatusTitle('paid')).toBe('Оплачен');
  expect(checkSupplierOrderTransition('confirmed', 'cancelled')).toBeNull();
  expect(checkWorkOrderTransition('new', 'closed')).toBeNull();
});

test('Отгрузка и размещение зависят от стадии обработки', () => {
  expect(isStatus('shipped')).toBe(true);
  expect(checkTransition('closed', 'shipped')).toBeNull();
  expect(requiresSignedOriginal('closed', 'shipped')).toBe(true);
  expect(checkTransition('reserve', 'partially_ordered')).toBeTruthy();
  expect(warehouseZone('happy', 8, 'Бампер')).toBe('REC');
  expect(warehouseZone('happy', 1, 'Бампер')).toBe('BG');
  expect(warehouseZone('happy', 1, 'Свеча')).toBe('SM');
  expect(() => warehouseZone('unknown', 1, 'Свеча')).toThrow();
});

test('Авторство заказа действует и при редактировании строки', async () => {
  const actor = { role: 'manager', userId: 'a' };
  expect(checkOrderAuthor(actor, 'a')).toBeNull();
  expect(checkOrderAuthor(actor, null)).toBeTruthy();
  expect(checkOrderAuthor({ ...actor, role: 'admin' }, null)).toBeNull();
  const client = { query: async () => ({ rowCount: 1, rows: [{ author_id: 'b', order_exists: true }] }) };
  expect(await checkLineOrderAuthor(client, actor, 'line')).toBeTruthy();
  expect(await checkLineOrderAuthor(client, { ...actor, userId: 'b' }, 'line')).toBeNull();
});

test('Стоимость скрывается и в исходной строке проекции, и в ячейках', () => {
  expect(VERIFY_REGISTRY()).toEqual([]);
  expect(canonById('sum')?.writeOperation).toBe('CALCULATED_ONLY');
  const row = { costSum: 500, costPrice: 250, quantity: 2 };
  expect(hideColumns<Record<string, unknown>>('storekeeper', [row])).toEqual([{ quantity: 2 }]);
  expect(deniedColumn('mechanic', 'costPrice')).toBeTruthy();
  const line = projectCanonLines([{ ...row, sum: 500 }], 'storekeeper')[0]!;
  expect(line.row).not.toHaveProperty('costSum');
  expect(line.row).not.toHaveProperty('sum');
  expect(cellState(line, 'sum')).toBe('RESTRICTED_VALUE');
  expect(cellHasValue(line, 'sum')).toBe(false);
  expect(cellHasValue(projectCanonLines([row], 'manager')[0]!, 'sum')).toBe(true);
  expect(row.costSum).toBe(500);
});

test('Полномочия механика и кладовщика различаются', () => {
  expect(roleList()).toContain('mechanic');
  expect(roleTitle('mechanic')).not.toBe('mechanic');
  expect(canExecuteWork('mechanic')).toBe(true);
  expect(canExecuteWork('storekeeper')).toBe(false);
  expect(sectionAllowed('storekeeper', '/documents/supplier-orders/00000000-0000-0000-0000-000000000001')).toBe(true);
  expect(sectionAllowed('storekeeper', '/invoices')).toBe(false);
});

test('Финансовые формулы сохраняют копейки и различают количество и нормо-часы', () => {
  expect(addMoney('0.10', '0.20')).toBe('0.30');
  expect(salePriceFromRrc('2048', '1.15')).toBe('2355.20');
  expect(goodsSaleSum('3', '2.51')).toBe('7.53');
  expect(serviceSaleSum('1.25', '1500')).toBe('1875.00');
  expect(markupPercent('1.15')).toBe('15.00');
  expect(isCoefficientMultiplier('0')).toBe(false);
  expect(goodsSaleSum(null, '1')).toBeNull();
});
