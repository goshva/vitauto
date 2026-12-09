const fs = require('node:fs');
const ap = fs.readFileSync('db/seed-arm/apply.ts', 'utf8');
let ap2 = ap;
const idx = ap.indexOf('toInsert.map((s) => s.sql_text)');
if (idx >= 0) {
  const start = ap.lastIndexOf('if (toInsert.length', idx);
  const endTry = ap.indexOf('catch', idx);
  const end = ap.indexOf('\n    }\n', endTry) + 6;
  const repl = 'if (toInsert.length > 0) {\n      try {\n        for (const st of toInsert) await client.query(st.sql_text, st.params);\n      } catch (e) {\n        await client.query(\'rollback\').catch(() => {});\n        return { exitCode: 4, applied: false, problems: [...problems, `ошибка применения: ${String(e)}`] };\n      }\n    }';
  ap2 = ap.slice(0, start) + repl + ap.slice(end);
  fs.writeFileSync('db/seed-arm/apply.ts', ap2, 'utf8');
  console.log('apply per-step patch applied start=' + start + ' substr=' + ap2.includes('for (const st of toInsert)'));
} else console.log('apply per-step: marker not found');

const hp = fs.readFileSync('db/seed-arm/happy.ts', 'utf8');
let hp2 = hp.replace('const esc = (_v: string): string => \'\';\n', '').replace('const EMPTY_LEDGER: HappyLedger = { steps: 0, source_rows: 0, additional_rows: 0, demo_nomenclature: 0, customer_orders: 0, lines: 0, line_facts: 0, supplier_offers: 0, supplier_orders: 0, receipts: 0, shipments: 0, stock_moves: 0, documents: 0, finance: { rrc: \'0\', coefficient: \'0\', qty: \'0\', sale_price: \'0\', sale_sum: \'0\', cost_price: \'0\' } };\n', 'const EMPTY_LEDGER: HappyLedger = { steps: 0, source_rows: 0, additional_rows: 0, demo_nomenclature: 0, customer_orders: 0, lines: 0, line_facts: 0, supplier_offers: 0, supplier_orders: 0, receipts: 0, shipments: 0, stock_moves: 0, documents: 0, finance: { rrc: \'0\', coefficient: \'0\', qty: \'0\', sale_price: \'0\', sale_sum: \'0\', cost_price: \'0\' } };');
// удалить EMPTY if используется — tsc скажет; просто оставляем export для внешних тестов (неиспользуемый экспорт не флаг)
hp2 = hp2.replace('const EMPTY_LEDGER: HappyLedger', 'export const EMPTY_LEDGER: HappyLedger');
if (hp2.includes('const esc = ')) hp2 = hp2.replace(/const esc = \(_v: string\): string => '\.ref\('''\);\n/, '');
fs.writeFileSync('db/seed-arm/happy.ts', hp2, 'utf8');
console.log('happy cleaned esc=' + !hp2.includes('const esc = '));

// tests: patch imports apply PresenceScan from types + type ApplyStep import
const tt = fs.readFileSync('tests/seed/happy-arm.test.ts', 'utf8');
let tt2 = tt;
tt2 = tt2.replace("import { classifyLineStep } from '../../db/seed-arm/apply.ts';", "import { classifyLineStep } from '../../db/seed-arm/apply.ts';\nimport type { ApplyStep, PresenceScan } from '../../db/seed-arm/types.ts';");
// аннотации callback
tt2 = tt2.replace(/\.filter\(\(s\) => s\.kind === 'line'\)/g, '.filter((s: ApplyStep) => s.kind === "line")');
fs.writeFileSync('tests/seed/happy-arm.test.ts', tt2, 'utf8');
console.log('tests patched');