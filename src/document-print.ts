import { pool } from './db.ts';
import { loadRepairDoc } from './print-repair.ts';
import { workOrderPage } from './views/print-work-order.ts';
import { esc } from './views/html.ts';
import { printShell, money, qty } from './views/print-shell.ts';

const forms = {
  returns: { table: 'return_order', link: 'return_id', title: 'Возврат' },
  shipments: { table: 'shipment', link: 'shipment_doc_id', title: 'Отгрузка' },
  'supplier-orders': { table: 'supplier_order', link: 'supplier_order_id', title: 'Заказ поставщику' },
} as const;

export async function editablePrintPage(kind: string, id: string) {
  const back = '/documents/' + kind;
  if (kind === 'work-orders') {
    const doc = await loadRepairDoc(id);
    return doc ? workOrderPage(doc, back) : null;
  }
  if (!Object.hasOwn(forms, kind)) return null;
  const form = forms[kind as keyof typeof forms];
  const { rows: [doc] } = await pool.query(
    `select d.number, to_char(d.date, 'DD.MM.YYYY') as date, d.total, d.operation,
            c.name as counterparty, o.name as organization
       from ${form.table} d left join counterparty c on c.id=d.counterparty_id
       left join organization o on o.id=d.organization_id
      where d.id=$1 and d.deleted_at is null`, [id]);
  if (!doc) return null;
  const { rows } = await pool.query(
    `select coalesce(n.name,f.fact_name) as name, coalesce(n.article,f.fact_article) as article,
            coalesce(u.name,f.fact_unit) as unit, l.quantity, l.sale_price, l.cost_price
       from line l left join nomenclature n on n.id=l.nomenclature_id
       left join unit u on u.id=n.unit_id left join line_fact f on f.id=l.id
      where l.${form.link}=$1 and not l.deleted
      ${kind === 'supplier-orders' ? `and not exists (select 1 from line child
        where child.parent_line_id=l.id and child.supplier_order_id=$1 and child.operation='purchase' and not child.deleted)` : ''}
      order by l.order_date,l.id`, [id]);
  const title = form.title + ' № ' + (doc.number ?? '—');
  const cells = rows.map(r => {
    const price = kind === 'supplier-orders' || doc.operation === 'purchase' ? r.cost_price : r.sale_price;
    return `<tr><td>${esc(r.article ?? '—')}</td><td>${esc(r.name ?? '—')}</td><td>${esc(r.unit ?? '—')}</td>
      <td class="n">${r.quantity == null ? '—' : qty(r.quantity)}</td><td class="n">${price == null ? '—' : money(Number(price))}</td>
      <td class="n">${price == null || r.quantity == null ? '—' : money(Number(price)*Number(r.quantity))}</td></tr>`;
  });
  return printShell(title, 'document-print', `<h1>${esc(title)} от ${esc(doc.date)}</h1>
    <p>Организация: ${esc(doc.organization ?? '—')}</p><p>Контрагент: ${esc(doc.counterparty ?? '—')}</p>
    <table><thead><tr><th>Артикул</th><th>Наименование</th><th>Ед.</th><th>Количество</th><th>Цена, ₽</th><th>Сумма, ₽</th></tr></thead>
    <tbody>${cells.join('') || '<tr><td colspan="6">Позиции отсутствуют</td></tr>'}</tbody></table>
    <p class="grand">Итого, ₽: ${doc.total == null ? '—' : money(Number(doc.total))}</p>
    <p>Примечание: —</p><p class="sign">Подпись ____________________</p>`, back);
}
