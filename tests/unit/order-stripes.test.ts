import { expect, test } from 'bun:test';
import { canonTableHtml } from '../../src/views/canon-lines.ts';

test('Высота прогресса строки зависит от её шага, без маршрута полосы нет',()=>{
  const rows=[1,9,17,null].map((processStep,i)=>({
    id:String(i),orderGroup:'A',orderSize:4,processId:'happy',processStep,status:'new',
  }));
  const html=canonTableHtml(rows,{view:'sales',role:'manager',statuses:[]});
  expect([...html.matchAll(/--step-height:(\d+)%/g)].map(m=>m[1])).toEqual(['0','50','100']);
});

test('Один цвет для всех деталей заказа, включая отбор до одной строки', () => {
  const rows = ['A', 'A', 'B', 'C'].map((orderGroup, i) => ({
    id: String(i), status: 'new', orderGroup, orderSize: i === 3 ? '1' : '2', actorMarked: i === 1,
  }));
  const colors = (items: typeof rows) => {
    const html = canonTableHtml(items, { view: 'sales', role: 'manager', statuses: [] });
    return Array.from(html.matchAll(/<tr\b[^>]*\bdata-order-color="([^"]+)"/g), match => match[1]);
  };
  const full = colors(rows);
  expect(full).toHaveLength(3);
  const html = canonTableHtml(rows, { view:'sales', role:'manager', statuses:[] });
  const header = /<th\b[^>]*\bdata-order-color="([^"]+)"/.exec(html);
  expect(header?.[1]).toBe(full[0]);
  expect(full[0]).toBe(full[1]);
  expect(full[0]).not.toBe(full[2]);
  expect(colors(rows.slice(2, 3))).toEqual([full[2]]);
  expect(colors(rows.slice(3))).toEqual([]);
});
