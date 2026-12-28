import {reserveZones} from './line-reservation.ts';
import {purchaseFacts,availableAnalogs} from './purchase-facts.ts';
import {historyBlock,analogsBlock} from './views/purchase.ts';
import {organizationField} from './views/purchase.ts';
import {purchaseOrganizations} from './supplier-draft.ts';
import { physicalSupplier } from './supplier-draft.ts';
import { Hono, type Context } from 'hono';
import { pool } from './db.ts';
import { layout, esc } from './views/html.ts';
import { actorOfId } from './selection.ts';
import { userIdOf, roleOf, guard } from './auth.ts';
import { uuid } from './domain/uuid.ts';
import { optionsFor } from './supply-options.ts';
import { costVisible } from './domain/od-arm-contract.ts';
import { supplyData } from './supply-queue.ts';
import { queuePanel } from './views/supply-queue.ts';

export const supplyUi = new Hono();
const actor = (c: Context) => actorOfId(userIdOf(c));
async function panel(c: Context) {
  const { rows,bills } = await supplyData(actor(c));
  return queuePanel(rows,bills,c.req.query('filter'),!guard(c,'purchase.create'),!guard(c,'line.transition'),costVisible(roleOf(c)));
}
supplyUi.get('/supply', async c => c.html(layout({ active:'supply', title:'Снабжение',
  testId:'page-supply', body:await panel(c) })));
supplyUi.get('/ui/supply/panel', async c => c.html(await panel(c)));

supplyUi.post('/ui/supply/:id/select', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  const { selected } = await c.req.parseBody();
  if (!id.success || !['true','false'].includes(String(selected))) return c.text('Некорректный выбор',400);
  if (selected === 'true') await pool.query(`insert into line_selection(line_id,actor_id)
    select id,$2 from line where id=$1 and not deleted on conflict do nothing`,[id.data,actor(c)]);
  else await pool.query('delete from line_selection where line_id=$1 and actor_id=$2',[id.data,actor(c)]);
  return c.body(null,204);
});

supplyUi.get('/ui/supply/:id/:detail', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const { rows,bills } = await supplyData(actor(c),id.data);
  const r = rows.find(row=>row.id===id.data);
  if (!r) return c.notFound();
  const list = (items:string[], empty:string) => items.length ? '<ul>'+items.map(x=>'<li>'+x+'</li>').join('')+'</ul>' : '<p>'+empty+'</p>';
  const docs = r.deliveries.map(d=>`<a href="/documents/supplier-orders/${d.id}">${esc(d.number)}</a> · ${esc(d.supplier)}
    · к получению ${d.remaining} · ${esc(d.due || 'Срок не указан')}${d.receipt?' · Поступление '+esc(d.receipt):''}`);
  if (c.req.param('detail') === 'docs') {
    const related = bills.filter(b=>r.deliveries.some(d=>d.id===b.order_id));
    return c.html(`<a href="/lines?number=${encodeURIComponent(r.number)}">Строки заказа</a> · <a href="/order-actions?line=${r.id}">Операции по заказу</a>`+
      list([...docs,...related.map(b=>`<a href="/invoices#invoice-${b.id}">${esc(b.number)}</a>${costVisible(roleOf(c))?' · '+esc(b.amount)+' ₽':''}`)],'Документы поставки не привязаны.'));
  }
  if (c.req.param('detail') === 'stock') {
    const stock = await pool.query(`select w.name,sum(s.on_hand-s.reserved)::float8 as free
      from stock_balance s left join warehouse w on w.id=s.warehouse_id where s.nomenclature_id=$1 group by w.name`,[r.part]);
    const zones=r.status==='new' && r.part && r.mayReserve && !r.reserved && !r.deliveries.length && !guard(c,'line.transition') ? await reserveZones(r.part) : [];
    const actions=zones.map(z=>`<button type="button" class="supply-action" data-action="reserve" data-id="${r.id}" data-version="${r.version}" data-zone="${z.id}">Резерв · ${esc(z.name)} · доступно ${esc(z.free)}</button>`).join(' ');
    return c.html(actions+`<p>Резерв этой строки · ${r.reserved}</p><p>Свободно всего · ${r.free}</p>`+
      list(stock.rows.map(x=>esc(x.name || 'Склад не указан')+' · '+esc(x.free)),'Нет остатков.')+list(docs,'Ожидаемых партий не привязано.'));
  }
  if (c.req.param('detail') !== 'offers') return c.notFound();
  const offers = r.part ? await optionsFor(r.part,null,roleOf(c)) : [];
  let hints='';
  if (r.part && !guard(c,'purchase.create')) {
    const [history,analogs]=await Promise.all([purchaseFacts(r.part,5),availableAnalogs(r.part,5)]);
    hints=historyBlock(history.map(h=>({...h,number:h.receiptNumber})))+analogsBlock(analogs);
  }
  const canOrder = !guard(c,'purchase.create') && !!r.part && !r.deliveries.length &&
    ['new','in_work','ordered'].includes(r.status) && r.buy>0 && r.buy===r.quantity;
  const organization=canOrder ? organizationField(await purchaseOrganizations(r.id)) : '';
  const choices = offers.map(o=>`${esc(o.supplier)} · ${o.price==null?'Цена не указана':esc(o.price)+' ₽'} ·
    ${o.deliveryDays==null?'Срок не указан':o.deliveryDays+' дн.'}
    ${canOrder?`<details><summary>Новая закупка</summary>${organization}
      <p>${esc(r.name)} · ${r.buy} · ${esc(o.supplier)}</p>
      <button type="button" class="supply-action" data-action="buy" data-id="${r.id}" data-supplier="${o.supplierId}" data-offer="${o.id}" data-price="${esc(o.price)}" data-days="${o.deliveryDays??''}">Создать закупку</button>
    </details>`:''}`);
  if (canOrder && !offers.length) {
    const suppliers = await pool.query(`select id,name from counterparty cp where ${physicalSupplier} order by name`);
    return c.html(hints+`<details><summary>Новая закупка</summary>${organization}<p>${esc(r.name)} · ${r.buy}</p>
      <label>Поставщик <select class="supply-vendor"><option value="">Выберите</option>${suppliers.rows.map(s=>`<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select></label>
      <button type="button" class="supply-action" data-action="buy" data-id="${r.id}">Создать закупку</button></details>`);
  }
  return c.html(hints+list(choices,'Предложений поставщиков пока нет.'));
});
