import { Hono } from 'hono';
import { pool } from './db.ts';
import { guard } from './auth.ts';
import { problemResponse } from './problem.ts';
import { layout, esc } from './views/html.ts';
import { auditTable,entityTitle,fieldTitle,type AuditView } from './views/audit.ts';
import { roleTitle } from './domain/roles.ts';
import { z } from 'zod';
import { uuid } from './domain/uuid.ts';
import { wantsHtml } from './lines-ui.ts';

// Экран журнала действий.
//
// Право отдельное (`audit.read`), и это не формальность: журнал показывает
// себестоимость и историю цен, то есть ровно те данные, которые кладовщику и механику
// закрыты (ФТ v2 п. 5). Открой мы его всем, кто может смотреть строки, — закрытие
// колонок обошлось бы через журнал.

export const auditUi = new Hono();

/** Отбор журнала. Значения приходят из строки запроса. */
interface AuditQuery {
  entity?: string;
  entityId?: string;
  login?: string;
  role?: string;
  field?: string;
  action?: string;
  dateFrom?: string;
  dateTo?: string;
}

async function search(q: AuditQuery, limit = 200,offset=0): Promise<AuditView[]> {
  const params: unknown[] = [];
  const parts: string[] = [];

  for (const [column, value] of [
    ['entity', q.entity], ['entity_id', q.entityId], ['login', q.login],
    ['field', q.field], ['action', q.action], ['role',q.role],
  ] as const) {
    if (value) { params.push(value); parts.push(`${column} = $${params.length}`); }
  }
  if (q.dateFrom) { params.push(q.dateFrom); parts.push(`at >= ($${params.length}::date::timestamp at time zone 'Europe/Moscow')`); }
  if (q.dateTo) { params.push(q.dateTo); parts.push(`at < (($${params.length}::date + 1)::timestamp at time zone 'Europe/Moscow')`); }

  const where = parts.length > 0 ? `where ${parts.join(' and ')}` : '';
  params.push(limit,offset);

  const r = await pool.query<{
    id: string; at: Date; login: string | null; role: string | null; action: string;
    field: string | null; oldValue: string | null; newValue: string | null;
    comment: string | null; entity: string; entityId: string;
  }>(
    `with entries as (select id, at, login, role, action, field,
            old_value as "oldValue", new_value as "newValue", comment, entity,
            entity_id as "entityId"
       from audit_log ${where}
      order by at desc, id desc
      limit $${params.length-1} offset $${params.length})
      select e.*,case e.entity
        when 'line' then (select concat_ws(' · ','№ '||v."order",v."internalOrderNumber") from line_view v where v.id=e."entityId")
        when 'supplier_order' then (select number from supplier_order where id=e."entityId" and deleted_at is null)
        when 'invoice' then (select number from invoice where id=e."entityId" and deleted_at is null)
        when 'work_order' then (select number from work_order where id=e."entityId")
        when 'shipment' then (select number from shipment where id=e."entityId")
        when 'receipt' then (select number from receipt where id=e."entityId")
        when 'return_order' then (select number from return_order where id=e."entityId")
        when 'employee' then (select concat_ws(' · ',staff.full_name,u.login) from employee staff left join app_user u on u.employee_id=staff.id where staff.id=e."entityId")
        when 'app_user' then (select login from app_user where id=e."entityId")
        when 'counterparty' then (select name from counterparty where id=e."entityId")
      end as reference from entries e order by e.at desc,e.id desc`,
    params,
  );

  return r.rows.map((x) => ({ ...x, at: x.at.toISOString() }));
}

/** Что предлагается в отборе: значения из самого журнала, а не выдуманный список. */
async function choices() {
  const {rows:[options]}=await pool.query(`select
    array_agg(distinct entity order by entity) entities,
    array_agg(distinct field order by field) filter(where field is not null) fields,
    array_agg(distinct login order by login) filter(where login is not null) logins,
    array_agg(distinct role order by role) filter(where role is not null) roles from audit_log`);
  return options;
}

// Панель истории ОДНОЙ строки — там, где вопрос и задают.
auditUi.get('/ui/lines/:id/history', async (c) => {
  const noRight = guard(c, 'audit.read');
  if (noRight) return problemResponse(c, noRight);

  const id = c.req.param('id');
  if (!uuid.safeParse(id).success) return c.notFound();
  const items = await search({ entity: 'line', entityId: id }, 50);

  return c.html(`<div id="history-panel" data-testid="history-panel">
    <h3>История строки</h3>
    ${auditTable(items)}
    <p class="hint">Всего записей: ${items.length}. Общий журнал —
      <a href="/audit" data-testid="history-all">все действия</a>.</p>
  </div>`);
});

auditUi.get('/audit', async (c, next) => {
  // ОДИН АДРЕС, ДВА ПРЕДСТАВЛЕНИЯ — как у `/lines`. Браузер просит HTML и получает
  // страницу, агент просит JSON и получает данные от `auditApi`, зарегистрированного
  // следом. Без этой проверки браузер видел бы JSON, а отдельный адрес для экрана
  // разошёлся бы с API.
  if (!wantsHtml(c)) return next();

  const noRight = guard(c, 'audit.read');
  if (noRight) return problemResponse(c, noRight);

  const q = c.req.query();
  c.header('Cache-Control','private, no-store');
  if ([q.dateFrom,q.dateTo].some(d=>d && !z.iso.date().safeParse(d).success) ||
      (q.entityId && !uuid.safeParse(q.entityId).success)) return c.text('Проверьте параметры журнала.',400);
  const page=/^[1-9]\d{0,6}$/.test(q.page??'') ? Number(q.page) : 1;
  const size=100;
  const [items, opts] = await Promise.all([search(q,size+1,(page-1)*size), choices()]);
  const more=items.length>size;
  if (more) items.pop();
  const url=(n:number)=>'/audit?'+esc(new URLSearchParams({...q,page:String(n)}).toString());
  const paging=`<div class="filters-actions">${page>1?`<a href="${url(page-1)}">← Новее</a>`:''}
    <span>Страница ${page}</span>${more?`<a href="${url(page+1)}">Ранее →</a>`:''}</div>`;

  const options = (values: string[], current: string | undefined, empty: string,title=(s:string)=>s): string =>
    [`<option value="">${empty}</option>`].concat(
      (values??[]).map((v) => `<option value="${esc(v)}"${v === current ? ' selected' : ''}>${esc(title(v))}</option>`),
    ).join('');

  return c.html(layout({
    title: 'Журнал действий',
    testId: 'page-audit',
    active: 'audit',
    body: `<p class="hint" data-testid="audit-hint">
      Выберите сотрудника, роль или период. Время указано по Москве. Журнал содержит события с момента включения записи.
    </p>

    <form class="filters" data-testid="audit-filters" method="get" action="/audit">
      <div class="filters-row">
        <label class="f"><span>Запись</span>
          <select name="entity" data-testid="audit-entity">${
        options(opts.entities, q.entity, 'все',entityTitle)}</select></label>
        <label class="f"><span>Поле</span>
          <select name="field" data-testid="audit-field">${
        options(opts.fields, q.field, 'все',fieldTitle)}</select></label>
        <label class="f"><span>Действие</span>
          <select name="action" data-testid="audit-action">
            <option value="">все</option>
            ${Object.entries({create:'Создание',update:'Изменение',delete:'Удаление',transition:'Смена статуса',step:'Смена этапа'}).map(([a,label]) =>
        `<option value="${a}"${a === q.action ? ' selected' : ''}>${label}</option>`).join('\n            ')}
          </select></label>
        <label class="f"><span>Логин</span>
          <input name="login" list="audit-logins" data-testid="audit-login" value="${esc(q.login ?? '')}"></label>
        <datalist id="audit-logins">${(opts.logins??[]).map((s:string)=>`<option value="${esc(s)}"></option>`).join('')}</datalist>
        <label class="f"><span>Роль</span><select name="role" data-testid="audit-role">${options(opts.roles,q.role,'все',roleTitle)}</select></label>
        <label class="f"><span>С даты</span>
          <input type="date" name="dateFrom" data-testid="audit-date-from"
                 value="${esc(q.dateFrom ?? '')}"></label>
        <label class="f"><span>По</span>
          <input type="date" name="dateTo" data-testid="audit-date-to"
                 value="${esc(q.dateTo ?? '')}"></label>
      </div>
      <div class="filters-actions">
        <button type="submit" data-testid="audit-apply">Показать</button>
        <a href="/audit" data-testid="audit-reset">Сбросить</a>
        <span class="hint" data-testid="audit-count">Записей на странице · ${items.length}</span>
        ${paging}
      </div>
    </form>

    <div class="table-wrap">${auditTable(items, { showEntity: true })}</div>${items.length>15?paging:''}`,
  }));
});
