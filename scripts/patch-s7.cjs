const fs = require('node:fs');
// 1) удалить вложенный дубль, если создан по ошибке (корневой entry — db/seed-arm.ts)
try { fs.unlinkSync('db/seed-arm/seed-arm.ts'); console.log('removed nested db/seed-arm/seed-arm.ts'); } catch { console.log('no nested file'); }
const sa = fs.readFileSync('db/seed-arm.ts', 'utf8');
fs.writeFileSync('db/seed-arm.ts', sa
  .replace(/stock_moves: counts\['stock-move'\] \?\? 0, documents: 4,/g, "stock_movements: counts['stock-move'] ?? 0, documents: 4,")
  .replace(/stock_moves: number;/g, 'stock_movements: number;')
  .replace(/ledger\.stock_moves/g, 'ledger.stock_movements')
, 'utf8');
const hp = fs.readFileSync('db/seed-arm/happy.ts', 'utf8');
fs.writeFileSync('db/seed-arm/happy.ts', hp.replace(/stock_moves: (counts\['stock-move'\] \?\? 0|ledgerLiteral)/g, 'stock_movements: $1'), 'utf8');

// 2) типы ClientLike: query(sql, values?)
const ty = fs.readFileSync('db/seed-arm/types.ts', 'utf8');
if (!ty.includes('values?: any[]')) fs.writeFileSync('db/seed-arm/types.ts', ty.replace("query: (sql: string) => Promise<{ rows?: Array<Record<string, unknown>> }>;", "query: (sql: string, values?: any[]) => Promise<{ rows?: Array<Record<string, unknown>> }>;"), 'utf8');

// 3) seed-arm.ts неявные any в filter/map
let s2 = fs.readFileSync('db/seed-arm.ts', 'utf8');
s2 = s2.replace(/\.filter\(\(r\) => r\.step_id/g, '.filter((r: { step_id: string }) => r.step_id');
s2 = s2.replace(/\.map\(\(r\) => r\.step_id/g, '.map((r: { step_id: string }) => r.step_id');
s2 = s2.replace(/\.filter\(\(s\) => s\.kind/g, '.filter((s: { kind: string }) => s.kind');
s2 = s2.replace(/\.map\(s => s\.kind/g, '.map((s: { kind: string }) => s.kind');
fs.writeFileSync('db/seed-arm.ts', s2, 'utf8');

// 4) test fake literals add orderSame/factSame (tail replace both literals)
const t1 = fs.readFileSync('tests/seed/seed-arm.test.ts', 'utf8');
if (!t1.includes('orderSame')) fs.writeFileSync('tests/seed/seed-arm.test.ts', t1.replace(/nomenclatureSame: new Set\(\), skipIdentical:/g, 'nomenclatureSame: new Set(), orderSame: new Set(), factSame: new Set(), skipIdentical:'), 'utf8');
console.log('P7 done: ledger=' + s2.includes('stock_movements') + ' types query2=' + fs.readFileSync('db/seed-arm/types.ts','utf8').includes('values?: any[]') + ' fakeSame=' + fs.readFileSync('tests/seed/seed-arm.test.ts','utf8').includes('orderSame'));