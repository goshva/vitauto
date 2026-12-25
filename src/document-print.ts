import { partIdentity } from './domain/part-identity.ts';
import { pickingDocs } from './picking.ts';
import { checkAccess } from './domain/access.ts';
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

async function pickingPrintPage(id:string, back:string) {
  const [task] = await pickingDocs(id);
  if (!task) return null;
  const p = task.part;
  const title = (task.standalone ? 'Подтверждение комплектации К3-' : 'Задание на комплектацию ЗК-') + id.slice(0,8);
  const value = (v:unknown) => esc(String(v ?? '—'));
  const amount = p.quantity == null ? '—' : qty(p.quantity);
  return printShell(title,'print-picking',`<h1>${esc(title)}</h1>
    <p>${task.standalone ? 'Зарегистрировано' : 'Выдал'} · ${value(task.author)} · ${value(task.issued)} МСК</p>
    <h2>Заказ № ${value(p.internalOrderNumber)}</h2>
    <p>Заказчик: ${value(p.customer)}</p><p>Заказ клиента: ${value(p.clientOrderNumber)}</p>
    <table class="pick-plan"><thead><tr><th>Ячейка</th><th>Партия</th><th>Артикул</th><th>Наименование</th>
      <th>Ед.</th><th>Задано</th><th>Собрано</th></tr></thead>
      <tbody><tr><td><strong>${value(p.stockCell)}</strong></td><td>${value(p.batch)}</td>
      <td>${value(p.nomenclatureArticle || p.factArticle)}</td><td>${value(p.nomenclature || p.factName)}</td>
      <td>${value(p.nomenclatureUnit)}</td><td class="n">${amount}</td>
      <td class="n">${task.completed ? amount : '________'}</td></tr></tbody></table>
    ${task.completed
      ? `<p class="total">Комплектация подтверждена электронно · ${value(task.keeper)} · ${value(task.completed)} МСК</p>`
      : '<p class="pick-sign">Кладовщик ______________________ Подпись ____________ Дата ____________</p>'}
    <p class="pick-sign">Примечание __________________________________________________________________</p>`,back);
}

export async function documentPrintPage(kind: string, id: string, role:string) {
  const editable = role === "admin";
  const back = '/documents/' + kind;
  if (kind === 'picking') return pickingPrintPage(id,back);
  if (kind === 'work-orders') {
    const doc = await loadRepairDoc(id);
    return doc ? workOrderPage(doc, back, editable) : null;
  }
  if (!Object.hasOwn(forms, kind)) return null;
  const form = forms[kind as keyof typeof forms];
  const { rows: [doc] } = await pool.query(
    `select d.number, to_char(d.date, 'DD.MM.YYYY') as date, d.total, d.operation, ${kind==='returns'?'d.kind':'null'} as return_kind,
            c.name as counterparty, o.name as organization
       from ${form.table} d left join counterparty c on c.id=d.counterparty_id
       left join organization o on o.id=d.organization_id
      where d.id=$1 and d.deleted_at is null`, [id]);
  if (!doc) return null;
  const { rows } = await pool.query(
    `select n.name as nomenclature,n.article as "nomenclatureArticle",f.fact_name as "factName",f.fact_article as "factArticle",
            coalesce(u.name,f.fact_unit) as unit, ${kind==='returns'?'coalesce(ri.quantity,l.quantity)':'l.quantity'} as quantity, l.sale_price, l.cost_price
       from line l left join nomenclature n on n.id=l.nomenclature_id
       left join unit u on u.id=coalesce(n.package_unit_id,n.unit_id) left join line_fact f on f.id=l.id
      ${kind==='returns'?'left join return_item ri on ri.line_id=l.id and ri.return_id=$1':''}
      where (l.${form.link}=$1 ${kind==='returns'?'or ri.line_id is not null':''}) and not l.deleted
      ${kind === 'supplier-orders' ? `and not exists (select 1 from line child
        where child.parent_line_id=l.id and child.supplier_order_id=$1 and child.operation='purchase' and not child.deleted)` : ''}
      order by l.order_date,l.id`, [id]);
  const title = form.title + ' № ' + (doc.number ?? '—');
  const purchase = kind === 'supplier-orders' || doc.operation === 'purchase' || doc.return_kind==='supplier';
  const client = !purchase && (kind==='shipments' || doc.return_kind==='client');
  const prices = !purchase || !checkAccess(role,'purchase.create');
  if(kind==='returns' && prices && doc.total==null && rows.length &&
      rows.every(r=>r.quantity!=null && (purchase?r.cost_price:r.sale_price)!=null)){
    doc.total=rows.reduce((sum,r)=>sum+Math.round(Number(r.quantity)*Number(purchase?r.cost_price:r.sale_price)*100),0)/100;
  }
  const cells = rows.map(r => {
    const part=partIdentity(r,client);
    const price = purchase ? r.cost_price : r.sale_price;
    return `<tr><td>${esc(part.article ?? '—')}</td><td>${esc(part.name ?? '—')}</td><td>${esc(r.unit ?? '—')}</td>
      <td class="n">${r.quantity == null ? '—' : qty(r.quantity)}</td>${prices ? `<td class="n">${price == null ? '—' : money(Number(price))}</td>
      <td class="n">${price == null || r.quantity == null ? '—' : money(Number(price)*Number(r.quantity))}</td>` : ''}</tr>`;
  });
  return printShell(title, 'document-print', `<h1>${esc(title)} от ${esc(doc.date)}</h1>
    <p>Организация: ${esc(doc.organization ?? '—')}</p><p>Контрагент: ${esc(doc.counterparty ?? '—')}</p>
    <table><thead><tr><th>Артикул</th><th>Наименование</th><th>Ед.</th><th>Количество</th>${prices ? '<th>Цена, ₽</th><th>Сумма, ₽</th>' : ''}</tr></thead>
    <tbody>${cells.join('') || `<tr><td colspan="${prices ? 6 : 4}">Позиции отсутствуют</td></tr>`}</tbody></table>
    ${prices ? `<p class="grand">Итого, ₽: ${doc.total == null ? '—' : money(Number(doc.total))}</p>` : ''}
    <p>Примечание: —</p><p class="sign">Подпись ____________________</p>`, back, editable);
}
