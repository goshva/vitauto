import { load, analyze } from './analyze-ca';
import { mkdirSync } from 'node:fs';

const { parts, sheet } = await load('docs/ca.xlsx');
const dir = 'docs/ca-analysis';
mkdirSync(dir, { recursive: true });
type Row = typeof parts[number];
const index = new Map(parts.map(p => [p.code, p]));
if (index.has('') || index.size !== parts.length) throw Error('Проверьте уникальность кодов');
function group(key: (p: Row) => string) {
  const result = new Map<string, Row[]>();
  for (const p of parts) {
    const k = key(p);
    if (!k) continue;
    if (!result.has(k)) result.set(k, []);
    result.get(k)!.push(p);
  }
  return result;
}
async function csv(file: string, rows: (string | number)[][]) {
  await Bun.write(dir + '/' + file + '.csv', '\uFEFF' + rows.map(row =>
    row.map(x => '"' + String(x).replaceAll('"','""') + '"').join(';')).join('\r\n'));
}
const groups = group(p => p.analog);
const pairs = (n: number) => n * (n - 1) / 2;
const counts: Record<string, number[]> = {};
const sizes: Record<string, number> = {};
const table: (string | number)[][] = [['Код группы','Статус','Строк с этим кодом аналога','Пар внутри','Производителей','Пример']];
const covered = new Set<string>();
const direct = new Set<string>();
const paths = [['Код','Код аналога','Цепочка','Конец','Наименование']];
const cycles = new Set<string>();
let overlap = 0, multiBrand = 0;
for (const [k, rows] of [...groups].sort((a,b) => b[1].length-a[1].length)) {
  const t = index.get(k);
  const state = !t ? 'Нет позиции' : t.analog === k ? 'Самоссылка' : !t.analog ? 'Пустая ссылка' : 'Другой код';
  const n = rows.length;
  const brands = new Set(rows.map(p=>p.brand).filter(Boolean)).size;
  if (brands > 1) multiBrand++;
  const bin = n === 1 ? '1' : n === 2 ? '2' : n <= 5 ? '3–5' : n <= 10 ? '6–10' : n <= 50 ? '11–50' : '51+';
  sizes[bin] = (sizes[bin] ?? 0) + 1;
  const [g=0,r=0,q=0] = counts[state] ?? [];
  counts[state] = [g+1,r+n,q+pairs(n)];
  table.push([k,state,n,pairs(n),brands,rows[0]!.name ?? '']);
  for (const p of rows) {
    if (n > 1) covered.add(p.code);
    if (!t || p.code === k) continue;
    covered.add(k); covered.add(p.code);
    direct.add([k,p.code].sort().join('|'));
    if (t.analog === k) { overlap++; continue; }
    const route = [p.code,k];
    let end = '';
    while (true) {
      const current = route.at(-1)!;
      const next = index.get(current)?.analog;
      if (!next) { end = index.has(current) ? 'Пустая ссылка' : 'Нет позиции'; break; }
      if (current === next) { end = 'Самоссылка'; break; }
      const j = route.indexOf(next);
      if (j >= 0) { cycles.add(route.slice(j).sort().join('|')); route.push(next); end = 'Цикл'; break; }
      route.push(next);
    }
    paths.push([p.code,k,route.join(' → '),end,p.name ?? '']);
  }
}
await csv('groups',table);
await csv('chains',paths);
const norm = (v='') => v.toUpperCase().replace(/[\s.-]/g,'');
const collisions = [['Поле','Ключ','Строк','Разных непустых групп','Коды','Группы']];
function profile(label: string, key: (p:Row)=>string) {
  const map = group(key);
  let repeats = 0, conflicts = 0, repeatedRows = 0;
  for (const [k,rows] of map) {
    if (rows.length < 2) continue;
    repeats++; repeatedRows += rows.length;
    const ids = new Set(rows.map(p=>p.analog).filter(Boolean));
    if (ids.size > 1) {
      conflicts++;
      collisions.push([label,k,String(rows.length),String(ids.size),rows.map(p=>p.code).join(' '),[...ids].join(' ')]);
    }
  }
  return {unique:map.size,repeats,repeatedRows,conflicts};
}
const articles = {
  exact: profile('Артикул',p=>p.article),
  normalized: profile('Артикул норм.',p=>norm(p.article)),
  factory: profile('Артикул производителя',p=>norm(p.manufacturerArticle)),
  branded: profile('Производитель и артикул',p=>p.brand && norm(p.manufacturerArticle) ? p.brand.toUpperCase()+' / '+norm(p.manufacturerArticle) : '')
};
await csv('conflicts',collisions);
const report = {sheet,...analyze(parts,parts.length),counts,sizes,multiBrand,
  covered:covered.size,directPairs:direct.size,overlap,cycles:[...cycles],
  uniquePairs:Object.values(counts).reduce((a,v)=>a+v[2]!,0)+direct.size-overlap,
  brands:group(p=>p.brand ?? '').size,missingBrand:parts.filter(p=>!p.brand).length,articles};
await Bun.write(dir+'/summary.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report),table.slice(1,4));
