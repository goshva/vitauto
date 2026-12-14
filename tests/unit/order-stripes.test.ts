import { expect, test } from 'bun:test';
import { canonTableHtml } from '../../src/views/canon-lines.ts';

test('Один цвет для всех деталей заказа, включая отбор до одной строки', () => {
  const rows = ['A', 'A', 'B', 'C'].map((orderGroup, i) => ({
    id: String(i), status: 'new', orderGroup, orderSize: i === 3 ? '1' : '2', actorMarked: i === 1,
  }));
  const colors = (items: typeof rows) => {
    const html = canonTableHtml(items, { view: 'sales', role: 'manager', statuses: [] });
    return Array.from(html.matchAll(/data-order-color="([^"]+)"/g), match => match[1]);
  };
  const full = colors(rows);
  expect(full).toHaveLength(3);
  expect(full[0]).toBe(full[1]);
  expect(full[0]).not.toBe(full[2]);
  expect(colors(rows.slice(2, 3))).toEqual([full[2]]);
  expect(colors(rows.slice(3))).toEqual([]);
});
