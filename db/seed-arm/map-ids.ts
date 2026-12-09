// Преобразование идентификаторов (GATE 3/4): отдельное целевое пространство детерминированных UUID
// (RFC-4122 v5, SHA-1 namespace+kind:name) — совместимо с типом uuid PostgreSQL. Строка DEMO|
// НИКОГДА не используется как значение UUID — только в допустимых текстовых полях (например name).
// Справочники не изменяются автоматически: совпадающая по содержимому запись переиспользуется
// (тот же id), отличающаяся — конфликт. Для складских сценариев — отдельная номенклатура
// (целевой id детерминирован из исходного номенклатурного UUID), чтобы движения не влияли на существующие товары.

import { createHash } from 'node:crypto';
import { mapSourceId } from './registry.ts';

export { mapSourceId } from './registry.ts';

export function demoNomenclatureFor(sourceNomenclatureId: string, displayName: string): { target_id: string; name: string } {
  return {
    target_id: mapSourceId('nomenclature', sourceNomenclatureId),
    name: `DEMO|${displayName} (изолированная номенклатура канонического АРМ)`,
  };
}

export function catalogContentHash(table: string, columns: string[], values: string[]): string {
  const pairs = columns.map((c, i) => `${c}=${values[i] ?? ''}`).sort();
  return createHash('md5').update(`${table}|${pairs.join('&')}`).digest('hex'); // md5 соответствует сравнению md5(row_to_json(t)::text) в checkCatalogReuse
}

export function buildCatalogExpectedMap(refsSqlText: string): Map<string, string> {
  const expected = new Map<string, string>();
  for (const line of refsSqlText.split(/\r?\n/)) {
    const m = line.match(/^\s*insert\s+into\s+(\w+)\s*\(([^)]*)\)\s*values\s*\(([\s\S]*)\)/i);
    if (!m) continue;
    const mm = m as unknown as { 1: string; 2: string; 3: string };
    const table = mm[1].toLowerCase();
    const cols = mm[2].split(',').map((s) => s.trim());
    const raw: string = mm[3];
    const vals: string[] = [];
    let cur = '', inq = false;
    for (const ch of raw) { if (ch === "'") { inq = !inq; cur += ch; continue; } if (ch === ',' && !inq) { vals.push(cur.trim()); cur = ''; continue; } cur += ch; }
    if (cur.trim()) vals.push(cur.trim());
    const idIdx = cols.indexOf('id');
    if (idIdx < 0 || idIdx >= vals.length) continue;
    const id = String(vals[idIdx] ?? '').replace(/'/g, '');
    if (!id) continue;
    expected.set(`${table}:${id}`, catalogContentHash(table, cols, vals));
  }
  return expected;
}