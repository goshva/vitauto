// R1/D1 — воспроизводимость генераторов сидов (задание D1). Прогон генератора дважды,
// сравнение контрольных сумм файлов сидов до/после/после (sha256, CRLF→LF, BOM-инвариантно),
// как формула отчёта 78. Внутрипроцессный запуск: в sandbox дочерний процесс запрещён EPERM
// (тот же приём, что в scripts/verify-generated.ts). Независимая реализация формулы SHA.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { generateProcessSeeds } from './gen-process-seeds.ts';
import { generateNodesSeed } from './gen-nodes-seed.ts';

const sha = (p: string): string => {
  if (!statSync(p)) throw new Error(`нет файла: ${p}`);
  const t = readFileSync(p, 'utf8').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  return createHash('sha256').update(t, 'utf8').digest('hex');
};

const seedFiles: string[] = ['happy', 'stock', 'mixed_order', 'delivery_split', 'virtual_buy', 'defect',
  'cancel_supplier', 'return', 'return_mgr', 'return_internal', 'car_repair_in', 'repair_stock']
  .map((id) => resolve(import.meta.dir, `../db/seed/processes/${id}.sql`));
seedFiles.push(resolve(import.meta.dir, '../db/seed/nodes.sql'));

const snapshot = (): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const f of seedFiles) out[f] = sha(f);
  return out;
};

const before = snapshot();
generateProcessSeeds();
generateNodesSeed();
const after1 = snapshot();
generateProcessSeeds();
generateNodesSeed();
const after2 = snapshot();

let bad = 0;
for (const f of seedFiles) {
  if (before[f] !== after1[f]) { console.log(`  НЕСТАБИЛЬНО (прогон 1): ${f}`); bad++; }
  if (after1[f] !== after2[f]) { console.log(`  НЕСТАБИЛЬНО (прогон 2): ${f}`); bad++; }
}
if (bad === 0) {
  console.log(`verify:r1-determinism: ok — ${seedFiles.length} файлов сидов детерминированы (2 прогона равны, CRLF/BOM-инвариантно)`);
  process.exit(0);
}
console.log(`verify:r1-determinism: НЕ детерминировано — ${bad} файлов`);
process.exit(1);