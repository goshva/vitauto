import { folded } from './sql-search.ts';
import { Hono } from 'hono';
import { roleOf } from './auth.ts';
import { pool } from './db.ts';
import { layout,esc } from './views/html.ts';
import { stockBody, stockParams, type StockParams, type StockResult } from './views/stock.ts';

export const stockUi = new Hono();

const columns = { onHand: 'm.on_hand', reserved: 'm.reserved', free: 'm.free', zone: 'm.zone_sort' };

async function loadStock(q: StockParams): Promise<StockResult> {
  // Только разрешённые столбцы. Сортируем числа до преобразования в текст.
  const order = columns[q.sort] + (q.asc ? ' asc' : ' desc') + ' nulls last';
  // Одна выборка для справочников, итогов и страницы, включая пустой результат.
  const result = await pool.query<StockResult>(
    `with base as (
       select sb.*, n.name as nomenclature, n.article, w.name as warehouse, c.code as cell,
              n.package_quantity,(select name from unit where id=coalesce(n.package_unit_id,n.unit_id)) unit,
              z.name as zone, z.sort as zone_sort, coalesce(z.id::text, 'none') as zid,
              coalesce(sb.warehouse_id::text, 'none') as wid,
              coalesce(sb.cell_id::text, 'none') as cid, sb.on_hand - sb.reserved as free
         from stock_balance sb
         join nomenclature n on n.id = sb.nomenclature_id and n.deleted_at is null
         left join warehouse w on w.id = sb.warehouse_id
         left join storage_cell c on c.id = sb.cell_id
         left join warehouse_zone z on z.id = c.zone_id
        where sb.on_hand <> 0 or sb.reserved <> 0
     ), matched as (
       select * from base
        where strpos(${folded('nomenclature')}, $1) > 0
          and strpos(coalesce(${folded('article')}, ''), $2) > 0
          and ($3 = '' or wid = $3) and ($4 = '' or cid = $4) and ($7 = '' or zid = $7)
     ), totals as (
       select count(*)::int as total, coalesce(sum(reserved),0)::text as reserved,
              count(*) filter (where free < 0)::int as shortage from matched
     ), page as (
       select nomenclature_id as "nomenclatureId", nomenclature, article, warehouse, zone, cell,
              on_hand::text as "onHand", reserved::text,unit,package_quantity
         from matched m
        order by ${order}, ${q.sort === 'zone' ? 'zid, cell, m.on_hand desc,' : ''} nomenclature, article, warehouse, cell, nomenclature_id, wid, cid, batch_id
        limit $5::int offset (select least($6::int - 1, (total - 1) / $5::int) * $5::int from totals)
     )
     select totals.*, (select json_agg(page) from page) as items,
       (select json_agg(o order by label, id) from (
          select distinct wid as id, coalesce(warehouse,'Без склада') as label from base
       ) o) as warehouses,
       (select json_agg(o order by zone_sort, id) from (
          select id::text as id, name as label, sort as zone_sort from warehouse_zone where deleted_at is null
          union
          select zid, coalesce(zone,'Без зоны'), zone_sort from base
       ) o) as zones,
       (select json_agg(o order by label, id) from (
          select distinct cid as id, case when cell is null then 'Без ячейки'
            else concat_ws(' · ', cell, warehouse) end as label from base
       ) o) as cells
     from totals`,
    [q.name.toLowerCase(), q.article.toLowerCase(), q.warehouse, q.cell, q.size, q.page, q.zone],
  );
  return result.rows[0]!;
}

async function packageForm(){
  const {rows}=await pool.query(`select n.id,n.name,n.article,n.code,n.package_quantity factor,
    n.storage_cell_id,u.name unit from nomenclature n join unit u on u.id=n.package_unit_id
    where n.deleted_at is null and not n.inactive and n.divisible and n.stock_enabled and n.kind='good'
    order by n.name,n.article`);
  if(!rows.length) return '';
  const {rows:cells}=await pool.query(`select c.id,c.code,w.name,c.warehouse_id from storage_cell c
    join warehouse w on w.id=c.warehouse_id where not c.blocked and not c.inactive and c.deleted_at is null
    and not w.inactive and w.deleted_at is null order by w.name,c.code`);
  return `<details><summary>Движение товара на развес</summary>
    <form class="stock-filters" id="package-move">
      <label>Товар<select name="product" required><option value="">Выберите товар</option>
        ${rows.map(p=>`<option value="${p.id}" data-factor="${p.factor}" data-unit="${esc(p.unit)}" data-cell="${esc(p.storage_cell_id)}">${esc([p.article,p.name,p.code].join(' · '))}</option>`).join('')}</select></label>
      <label>Операция<select name="kind"><option value="receipt">Приход</option><option value="expense">Выдача</option><option value="write_off">Списание</option></select></label>
      <label>Склад и ячейка<select name="cell" required><option value="">Выберите ячейку</option>
        ${cells.map(x=>`<option value="${x.id}" data-warehouse="${x.warehouse_id}">${esc(x.name)} · ${esc(x.code)}</option>`).join('')}</select></label>
      <label>Единица<select name="mode"><option value="base">Базовая</option><option value="pack">Упаковка</option></select></label>
      <label>Количество<input type="number" name="quantity" required min="0.001" step="0.001"></label>
      <output role="status"></output><button type="submit" class="primary">Провести</button>
    </form></details><script src="/static/package-move.js" defer></script>`;
}

stockUi.get('/stock', async (c) => {
  const params = stockParams(c.req.query());
  const result = await loadStock(params);
  return c.html(layout({
    active: 'stock',
    role: roleOf(c),
    title: 'Склад',
    testId: 'page-stock',
    body: `${['admin','storekeeper'].includes(roleOf(c))?await packageForm():''}${stockBody(params, result)}
    <p class="hint">Приход, выдача и списание — движениями.
      Списание по заказ-наряду делается автоматически при его закрытии.
      <a href="/documents/returns">Возвраты</a> · <a href="/fleet">Автопарк</a></p>`,
  }));
});
