import { esc } from './html.ts';
import { roleTitle } from '../domain/roles.ts';

// Показ журнала действий.
//
// Читает его администратор при разборе: «кто изменил цену», «кто перевёл строку».
// Поэтому таблица отвечает не «что произошло вообще», а «было → стало»: без пары
// значений запись не объясняет ничего.

export interface AuditView {
  id: string;
  at: string;
  login: string | null;
  role: string | null;
  action: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  comment: string | null;
  entity?: string;
  entityId?: string;
  reference?: string|null;
}

const ACTION_TITLES: Record<string, string> = {
  create: 'создал',
  update: 'изменил',
  delete: 'удалил',
  transition: 'перевёл',
  // Сдвиг по шагам процесса — отдельное действие: «перевёл» не говорит, на каком шаге
  // строка была и на какой встала, а по журналу спрашивают именно это.
  step: 'изменил этап',
};

const FIELD_TITLES: Record<string, string> = {
  last_login_at:'Успешный вход',password_changed:'Смена пароля',account_login:'Логин',directory:'Карточка',active:'Активность',
  status: 'состояние',
  process_step: 'шаг процесса',
  sale_price: 'цена продажи',
  cost_price: 'себестоимость',
  coefficient: 'коэффициент',
  reserve_qty: 'Резерв, шт.',
  quantity: 'количество',
  nomenclature_id: 'номенклатура',
  supplier_id: 'поставщик',
  comment: 'комментарий',
  urgency: 'срочность',
  territory: 'база',
  zone_task:'перемещение',part:'деталь',labor:'работа',process_id:'процесс',
  billing:'счета и оплата',shipment_doc_id:'отгрузочная ведомость',number:'номер',
  line_service:'услуга',supplier_order_id:'заказ поставщику',mechanic_plan:'план работ',
  supplier_offer_id:'предложение поставщика',virtual_review:'согласование закупки',
  shipment_number:'номер отгрузки',line_id:'строка заказа',
};

export const fieldTitle = (f: string): string => FIELD_TITLES[f] ?? f;
const entities:Record<string,string>={line:'Строка',work_order:'Заказ-наряд',supplier_order:'Заказ поставщику',
  shipment:'Отгрузка',return_order:'Возврат',receipt:'Приёмка',invoice:'Счёт',service_kind:'Услуга',
  supplier_offer:'Предложение поставщика',counterparty:'Контрагент',app_user:'Учётная запись',employee:'Сотрудник'};
export const entityTitle=(key:string)=>entities[key] ?? key;

function reference(x:AuditView) {
  const id=x.entityId;
  const title=esc(entityTitle(x.entity??''));
  if (!id) return title;
  const label=esc(x.reference || id.slice(0,8));
  const href=x.entity==='line' && x.reference?'/line?card='+id:
    x.entity==='supplier_order' && x.reference?'/documents/supplier-orders/'+id:
    x.entity==='invoice' && x.reference?'/invoices?number='+encodeURIComponent(x.reference)+'#invoice-'+id:'';
  return title+'<br>'+(href?`<a href="${esc(href)}">${label}</a>`:`<span title="${esc(id)}">${label}</span>`);
}

/** Время в виде «15.11.2026 16:04» — так его читают, а не ISO. */
function when(iso: string): string {
  return moscowTime.format(new Date(iso));
}
const moscowTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'medium'});

/** «Было → стало»: пустое значение показываем прочерком, а не пустотой. */
function change(x: AuditView): string {
  if (x.action === 'create') return `<span class="audit-new">${esc(x.newValue ?? '—')}</span>`;
  if (x.action === 'delete') return `<span class="audit-old">${esc(x.oldValue ?? '—')}</span>`;
  if (x.oldValue === x.newValue) return '<span class="hint">без изменений</span>';
  return `<span class="audit-old">${esc(x.oldValue ?? '—')}</span>`
    + ' <span class="audit-arrow">→</span> '
    + `<span class="audit-new">${esc(x.newValue ?? '—')}</span>`;
}

export function auditTable(items: AuditView[], options: { showEntity?: boolean } = {}): string {
  if (items.length === 0) {
    return `<p class="hint" data-testid="audit-empty">
      Записей нет. Журнал ведётся с момента его включения: правки, сделанные раньше,
      в нём не отражены.
    </p>`;
  }

  const head = options.showEntity ? '<th>Запись</th>' : '';

  return `<table class="audit" data-testid="audit-table">
  <thead><tr>
    <th>Когда, МСК</th><th>Кто</th>${head}<th>Что сделал</th><th>Поле</th><th>Было → стало</th>
  </tr></thead>
  <tbody>
${items.map((x) => `  <tr data-testid="audit-${esc(x.id)}">
    <td class="c-nowrap">${esc(when(x.at))}</td>
    <td>${esc(x.login ?? 'без входа')}${
  x.role ? `<br><span class="hint">${esc(roleTitle(x.role))}</span>` : ''}</td>
    ${options.showEntity ? `<td>${reference(x)}</td>` : ''}
    <td>${esc(ACTION_TITLES[x.action] ?? x.action)}${
  x.comment ? `<br><span class="hint">${esc(x.comment)}</span>` : ''}</td>
    <td>${x.field ? esc(fieldTitle(x.field)) : '—'}</td>
    <td>${change(x)}</td>
  </tr>`).join('\n')}
  </tbody>
</table>`;
}
