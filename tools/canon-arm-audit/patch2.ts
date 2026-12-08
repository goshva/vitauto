// Проводочные финальные правки: lines.ts (strip), supply-options.ts (граница цены), lines-query.ts (дубль canonLoadRows).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const ROOT = resolve(process.cwd(), 'src');
const rep = (p: string) => resolve(ROOT, p);

function lineReplace(file: string, marker: (line: string) => boolean, repl: (line: string, idx: number, lines: string[]) => string | null, once = true) {
  const p = rep(file); const lines = readFileSync(p, 'utf8').split('\n');
  let done = 0;
  const out = lines.map((l, i) => marker(lines[i]) && (done === 0 || !once) && !l.includes('PATCH-ARM-ALREADY') ? repl(l, i, lines) ?? l : l);
  writeFileSync(p, out.join('\n'), 'utf8'); console.log(file + ' line-replaced ok (markers=' + done + ')');
}

// 1) lines.ts: const role = ...; stripped = ... перед вызовом hideColumns; сам вызов на stripped
let linesTs = readFileSync(rep('lines.ts'), 'utf8');
if (!linesTs.includes('stripRestrictedRow(r, role)')) {
  linesTs = linesTs.replace('const { where, params } = buildFilter(filters);\n  params.push(limit, cursor);', 'const role = roleOf(c);\n  const strippedRows = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));\n  const { where, params } = buildFilter(filters);\n  params.push(limit, cursor);');
  linesTs = linesTs.replace('items: hideColumns(roleOf(c), rows.rows) as never[],', 'items: hideColumns(role, strippedRows) as never[],');
  writeFileSync(rep('lines.ts'), linesTs, 'utf8'); console.log('lines.ts strip applied');
} else console.log('lines.ts strip already present');

// 2) supply-options.ts: добавить импорт costVisible + guards по строкам (line-based, устойчиво к кавычкам)
function ensureImport(file: string, imp: string, after: string) {
  let s = readFileSync(rep(file), 'utf8');
  if (s.includes('costVisible')) { console.log(file + ' guard import already present'); return s; }
  s = s.replace(after, after + '\n' + imp);
  writeFileSync(rep(file), s, 'utf8'); console.log(file + ' guard import added');
  return s;
}
ensureImport('supply-options.ts', "import { costVisible } from './domain/od-arm-contract.ts';", "import { roleOf } from './auth.ts';");

function guardPrice(file: string) {
  let s = readFileSync(rep(file), 'utf8');
  if (s.includes('costVisible(roleOf(c)) ? o.price::text : null')) { console.log(file + ' endpoint1 guard present'); }
  else { s = s.replace('price: o.price::text,', 'price: costVisible(roleOf(c)) ? o.price::text : null,'); writeFileSync(rep(file), s, 'utf8'); console.log(file + ' endpoint1 guard applied'); }
  if (s.includes('costVisible(roleOf(c)) ? r.price : null')) { console.log(file + ' endpoint2 guard present'); }
  else if (s.includes('price: r.price,')) { s = s.replace('price: r.price,', 'price: costVisible(roleOf(c)) ? r.price : null,'); writeFileSync(rep(file), s, 'utf8'); console.log(file + ' endpoint2 guard applied'); }
  else { console.log(file + ' endpoint2 marker not found'); }
}
guardPrice('supply-options.ts');

// 3) lines-query.ts: удалить второй (дублирующий) экспорт canonLoadRows, оставив первый
let lq = readFileSync(rep('lines-query.ts'), 'utf8');
const firstIdx = lq.indexOf('export async function canonLoadRows');
const secondIdx = lq.indexOf('export async function canonLoadRows', firstIdx + 10);
if (secondIdx > 0) {
  // дупликат — удалить блок от второго вхождения до строки 'export' следующей или конца; безопаснее: удалить ровно добавленный при append блок
  const marker = '// GATE E — полнострочная каноническая загрузка (58 колонок; один пакетный запрос view, без N+1 (E.4)).';
  const start = lq.indexOf(marker);
  if (start >= 0) { lq = lq.slice(0, start).replace(/\n+$/, '\n') + '\n'; writeFileSync(rep('lines-query.ts'), lq, 'utf8'); console.log('lines-query.ts duplicate block removed'); }
  else console.log('append marker not found — manual check needed');
} else console.log('lines-query.ts single canonLoadRows ok');

console.log('PATCH2 DONE');