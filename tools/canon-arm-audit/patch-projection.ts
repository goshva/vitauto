import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const p = resolve(process.cwd(), 'src', 'domain', 'canon-projection.ts');
let c = readFileSync(p, 'utf8');
let added = 0;
if (!c.includes('export interface CanonCell')) {
  c = c.replace('export type CellState', 'export interface CanonCell {\n  id: string; order: number; title: string; group: string;\n  state: CellState; value: unknown; sourceStatus: string; writeOperation: string; editor: string; policyHint: string;\n}\n\nexport type CellState');
  added++;
}
if (!c.includes('stripRestrictedRow')) {
  const tail = '\n// OD-ARM-01 / C.1: серверная граница чтения стоимости — закрытые значения удаляются ДО сериализации (не CSS), не отдаются вовсе.\nconst COST_FIELDS = ["cost_price", "cost_sum", "price", "total", "costPrice", "costSum"];\nexport const stripRestrictedRow = (row: Record<string, unknown>, role: string): Record<string, unknown> => {\n  if (["storekeeper", "mechanic"].includes(role)) { const out = { ...row }; for (const f of COST_FIELDS) delete out[f]; return out; }\n  return { ...row };\n};\n';
  c = c.trimEnd() + '\n' + tail;
  added++;
}
writeFileSync(p, c, 'utf8');
console.log('canon-projection patched additions=' + added);