import { expect, test } from 'bun:test';
import { canonTableHtml } from '../../src/views/canon-lines.ts';
import { displayValue } from '../../src/views/cell-value.ts';

test('Карточка ИП-1003 и таблица показывают московскую дату без времени', () => {
  const iso = '2026-06-17T21:00:00.000Z';
  for (const id of ['order_date', 'shipment_date']) {
    expect(displayValue(id, iso)).toBe('18.06.2026');
    expect(displayValue(id, new Date(iso))).toBe('18.06.2026');
    expect(displayValue(id, null)).toBeNull();
  }
  expect(displayValue('comment', iso)).toBe(iso);
});

test('Даты заказа и отгрузки отображаются без времени по Москве', () => {
  const html = canonTableHtml([{
    id: '1', status: 'new', orderDate: new Date('2026-06-15T21:00:00Z'),
    shipmentDate: 'Tue Jun 16 2026 00:00:00 GMT+0300 (Москва, стандартное время)',
  }], { view: 'sales', role: 'admin', statuses: [] });
  for (const id of ['order_date', 'shipment_date']) {
    const cell = html.match(new RegExp('<td [^>]*data-column-id="' + id + '"[^>]*>([\\s\\S]*?)</td>'))?.[1];
    expect(cell?.replace(/<[^>]+>/g, '')).toBe('16.06.2026');
    if (id === 'order_date') expect(cell).toContain('data-value="16.06.2026"');
  }
  expect(html).not.toContain('GMT+0300');
});
