import { expect, test } from 'bun:test';
import { demoZone } from '../db/seed-zones.ts';

test('Ячейка демопартии зависит от размещения, маршрута и шага', () => {
  expect(demoZone('happy',9,'Антифриз')).toBe('REC');
  expect(demoZone('happy',9,'Антифриз',true)).toBe('BG');
  expect(demoZone('happy',9,'Прокладка',true)).toBe('SM');
  expect(demoZone('stock',6,'Фильтр')).toBe('ASM');
  expect(demoZone('stock',7,'Фильтр')).toBe('PACK');
  expect(demoZone('stock',8,'Фильтр')).toBe('SHP');
  expect(demoZone('repair_stock',7,'Фильтр')).toBe('REP');
  expect(demoZone('repair_stock',8,'Фильтр')).toBe('WO');
  expect(demoZone('return',2,'Фильтр')).toBe('UNK');
  expect(demoZone('return',5,'Фильтр')).toBe('SUP');
});
