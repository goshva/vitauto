import { pool } from '../src/db.ts';

// Дополнительные связи без обязательного FK. Полиморфные ссылки не угадываем.
const targets: Record<string, string> = {
  customer_id: 'counterparty', supplier_id: 'counterparty', cell_id: 'storage_cell',
  zone_id: 'warehouse_zone', shipment_doc_id: 'shipment', return_id: 'return_order',
  service_type_id: 'service_kind', author_id: 'app_user', parent_line_id: 'line',
};
const direct = [
  'customer_order', 'supplier_order', 'receipt', 'shipment', 'work_order', 'car',
  'contract', 'nomenclature', 'counterparty', 'organization', 'warehouse', 'batch',
  'line', 'supplier_offer', 'department', 'brand', 'unit', 'invoice',
];
for (const name of direct) targets[name + '_id'] = name;

type Link = { child: string; col: string; parent: string; key: string; validated: boolean | null };
function quote(name: string) {
  return '"' + name.replaceAll('"', '""') + '"';
}

const db = await pool.connect();
try {
  await db.query('begin isolation level repeatable read read only');
  await db.query("set local statement_timeout = '10s'");
  const inventory = await db.query<{ name: string; kind: string; fields: number }>(`
    select table_name as name, table_type as kind, count(*)::int as fields
    from information_schema.columns join information_schema.tables using(table_schema,table_name)
    where table_schema='public' group by 1,2 order by 1`);
  const links = (await db.query<Link>(`
    select c.relname as child, a.attname as col, p.relname as parent,
           b.attname as key, f.convalidated as validated
    from pg_constraint f join pg_class c on c.oid=f.conrelid
    join pg_class p on p.oid=f.confrelid
    join pg_attribute a on a.attrelid=c.oid and a.attnum=f.conkey[1]
    join pg_attribute b on b.attrelid=p.oid and b.attnum=f.confkey[1]
    where f.contype='f' and c.relnamespace='public'::regnamespace
      and p.relnamespace=c.relnamespace and cardinality(f.conkey)=1`)).rows;
  const columns = await db.query<{ child: string; col: string }>(`
    select table_name as child,column_name as col from information_schema.columns
    join information_schema.tables using(table_schema,table_name)
    where table_schema='public' and table_type='BASE TABLE' and data_type='uuid'
    and column_name <> 'id' order by 1,2`);
  const skipped: string[] = [];
  for (const { child, col } of columns.rows) {
    if (links.some(l => l.child === child && l.col === col)) continue;
    const parent = targets[col];
    if (!parent) skipped.push(child + '.' + col);
    else links.push({ child, col, parent, key: 'id', validated: null });
  }
  const lines = ['# Снимок схемы public', '',
    'Проверены одноколоночные внешние ключи внутри public и выбранные логические UUID-ссылки.',
    'Учитываются все строки, включая логически удалённые. NULL пропускается. Числа отражают ссылки, а не уникальные записи.',
    '', '## Связи', '', '| Источник | Цель | Ограничение | Заполнено | Нет цели |',
    '|---|---|---|---:|---:|'];
  let errors = 0;
  let populated = 0;
  for (const { child, col, parent, key, validated } of links.sort((a,b) =>
    (a.child + '.' + a.col).localeCompare(b.child + '.' + b.col, 'en'))) {
    const { rows } = await db.query<{ total: number; missing: number }>(`
      select count(*)::int as total, count(*) filter (where not exists (
        select 1 from public.${quote(parent)} p where p.${quote(key)}=c.${quote(col)}
      ))::int as missing from public.${quote(child)} c where c.${quote(col)} is not null`);
    const { total, missing } = rows[0]!;
    errors += missing;
    if (total) populated++;
    const fk = validated === null ? 'логическая' : validated ? 'FK' : 'FK NOT VALID';
    lines.push(`| ${child}.${col} | ${parent}.${key} | ${fk} | ${total} | ${missing} |`);
  }
  lines.splice(4, 0, '',
    `Связей проверено — ${links.length}, из них с FK — ${links.filter(l => l.validated !== null).length}, с данными — ${populated}. Ссылок без цели — ${errors}.`);
  lines.push('', '## UUID вне проверки', '', skipped.join(', ') || 'Нет', '',
    '## Объекты схемы', '', '| Объект | Тип | Полей |', '|---|---|---:|');
  for (const { name, kind, fields } of inventory.rows) lines.push(`| ${name} | ${kind} | ${fields} |`);
  if (process.argv.includes('--write')) await Bun.write(new URL('../docs/ddd-schema.md', import.meta.url), lines.join('\n') + '\n');
  console.log(lines[5]);
  for (const line of lines.filter(l => /\| [1-9]\d* \|$/.test(l) && l.includes('.'))) console.log(line);
  if (errors) process.exitCode = 1;
} finally {
  try { await db.query('rollback'); } finally { db.release(); await pool.end(); }
}
