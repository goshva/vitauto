import type { Context } from 'hono';
import { roleOf } from './auth';
import { pool } from './db';
import { uuid } from './domain/uuid';
import { findParts } from './part-analogs';
import { esc, layout } from './views/html';

export async function productCard(c:Context) {
  const role = roleOf(c);
  if (!['admin','manager'].includes(role)) return c.text('Нет доступа',403);
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const {rows:[p]} = await pool.query(`select n.*,b.name brand,u.name unit,pu.name package_unit,
    pt.name package_type,concat_ws(' · ',sc.code,w.name) location from nomenclature n
    left join brand b on b.id=n.brand_id and b.deleted_at is null
    left join unit u on u.id=n.unit_id left join unit pu on pu.id=n.package_unit_id
    left join package_type pt on pt.id=n.package_type_id
    left join storage_cell sc on sc.id=n.storage_cell_id left join warehouse w on w.id=sc.warehouse_id
    where n.id=$1 and n.deleted_at is null and not n.inactive and n.kind='good'`,[id.data]);
  if (!p) return c.notFound();
  const q = (c.req.query('q') ?? '').trim().slice(0,200);
  const items = (await findParts(q,q ? undefined : id.data)).filter(x=>x.id!==p.id);
  const fields = [['Артикул',p.article],['Бренд',p.brand],['Код',p.code],['Код поставщика',p.ext_code],
    ['Артикул производителя',p.manufacturer_article],['Доп. артикул',p.additional_article],
    ['Код аналога',p.analog_code],['Кросс-артикул',p.cross_article]];
  const base = '/directories/part/'+id.data;
  const section=(title:string,rows:unknown[][])=>`<section class="product-panel"><h2>${title}</h2>
    <dl>${rows.map(([key,value])=>`<div><dt>${key}</dt><dd>${key==='На развес' ? '<input type="checkbox" disabled aria-label="На развес" '+(p.divisible?'checked':'')+'>' : esc(value || '—')}</dd></div>`).join('')}</dl></section>`;
  return c.html(layout({active:'directories',title:p.name,testId:'product-card',body:`
    <section class="dir product-card">
      <div class="product-links"><a href="/directories?kind=nomenclature&amp;focus=${p.id}">← Номенклатура</a>
        ${role==='admin'?`<a href="/directories?kind=nomenclature&amp;edit=${p.id}">Редактировать</a>`:''}</div>
      ${section('Данные товара',[['Основное наименование',p.name],['Доп. наименование',p.additional_name],
        ['Полное наименование',p.full_name],['Страна происхождения',p.origin_country],['Тип','Товар'],...fields])}
      ${section('Склад и упаковка',[['Единица измерения',p.unit],['Используется на складе',p.stock_enabled?'Да':'Нет'],
        ...(p.stock_enabled?[['На развес',p.divisible?'Да':'Нет']]:[]),['Место хранения',p.location],...p.stock_enabled && p.divisible?[
        ['Тип упаковки',p.package_type],
        ['Объём упаковки',p.package_quantity && Number(p.package_quantity).toLocaleString('ru-RU')],
        ['Ед. изм. упаковки',p.package_unit],['Единица учёта',p.package_unit || p.unit]]:[]])}
      ${section('Применяемость',[['Принадлежность',p.affiliation],['Применяемость ФАКТ',p.applicability_fact]])}
      <section class="product-panel">
      <div class="dir-tools"><h2>${q?'Результаты поиска':'Аналоги'}</h2>
        <form method="get" action="${base}"><input type="search" name="q" value="${esc(q)}"
          aria-label="Артикул или код" placeholder="Артикул или код" maxlength="200" required>
          <button>Найти</button>${q?`<a href="${base}">К аналогам товара</a>`:''}</form></div>
      <p class="hint">${items.length?'Проверьте применяемость перед заменой.':q?'Других позиций по запросу не найдено.':'Связанных аналогов нет. Для ручного поиска введите артикул или код.'}</p>
      ${items.length?`<div class="dir-scroll"><table><thead><tr><th>Артикул</th><th>Товар</th>
        <th>Бренд</th><th>Остаток / доступно</th><th>Основание</th></tr></thead><tbody>
        ${items.map(x=>`<tr><td>${esc(x.article)}</td><td><a href="/directories/part/${x.id}">${esc(x.fullName || x.name)}</a></td>
          <td>${esc(x.brand)}</td><td>${x.stockEnabled ? esc(Number(x.onHand)+' / '+Number(x.available)+' '+(x.unit || '')) : 'Без складского учёта'}</td><td>${esc(x.reason)}</td></tr>`).join('')}
        </tbody></table></div>`:''}
      </section>
    </section>`}));
}
