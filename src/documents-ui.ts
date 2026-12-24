import { canOpenDocument, firstDocument } from './domain/sections.ts';
import { canConfirmPicking, customerReceiptStep, stepAt } from './domain/step-move.ts';
import { isAllowed } from './domain/access.ts';
import { pickingDocs } from './picking.ts';
import { supplierDetail } from './supplier-order-detail.ts';
import { supplierPage } from './views/supplier-detail.ts';
import { partIdentity } from './domain/part-identity.ts';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { layout, esc } from './views/html.ts';
import { documentPrintLink, documentsTable, type DocumentRow } from './views/documents.ts';
import { app } from './server.ts';
import { RETURN_STATES } from './domain/return-state.ts';
import { SHIPMENT_STATES } from './domain/shipment-state.ts';
import { SUPPLIER_ORDER_STATES } from './domain/supplier-order-state.ts';
import { WORK_ORDER_STATES } from './domain/work-order-state.ts';
import { sessionHeaders } from './internal-call.ts';
import { roleOf } from './auth.ts';
import { uuid } from './domain/uuid.ts';
import { documentPrintPage } from './document-print.ts';

// Экраны документов: возвраты, отгрузки, заказы поставщику, заказ-наряды.
//
// ОДИН экран на четыре вида, а не четыре похожих. Они отличаются только таблицей
// и таблицей состояний — обе уже есть в домене. Четыре копии разошлись бы при
// первой же правке одной из них, как это было в legacy с таблицей переходов.
//
// Действия ДЕЛЕГИРУЮТ В API через app.request(): логика перехода остаётся в одном
// месте. Если бы экран выполнял переход сам, появилась бы вторая реализация,
// и однажды кнопка и API разошлись бы.

interface StateSpec {
  title: string;
  next: string[];
}

interface DocKind {
  key: string;
  title: string;
  table: string;
  /** Префикс API: оттуда берутся действия. */
  api: string;
  states: Record<string, StateSpec>;
  /** Целевой статус → путь действия и тело. */
  action: (id: string, to: string) => { path: string; body?: unknown };
}

const KINDS: DocKind[] = [
  {
    key: 'returns', title: 'Возвраты', table: 'return_order', api: '/returns',
    states: RETURN_STATES,
    action: (id, to) => ({
      path: `/returns/${id}/${to === 'accepted' ? 'accept' : to === 'to_supplier' ? 'supplier' : 'close'}`,
    }),
  },
  {
    key: 'shipments', title: 'Отгрузки', table: 'shipment', api: '/shipments',
    states: SHIPMENT_STATES,
    action: (id, to) => ({ path: `/shipments/${id}/${to === 'shipped' ? 'ship' : 'close'}` }),
  },
  {
    key: 'supplier-orders', title: 'Заказы поставщику', table: 'supplier_order', api: '/supplier-orders',
    states: SUPPLIER_ORDER_STATES,
    action: (id, to) => ({ path: `/supplier-orders/${id}/${to === 'confirmed' ? 'confirm' : to === 'cancelled' ? 'cancel' : to === 'received' ? 'receive' : to}` }),
  },
  {
    key: 'work-orders', title: 'Заказ-наряды', table: 'work_order', api: '/work-orders',
    states: WORK_ORDER_STATES,
    action: (id, to) => ({ path: `/work-orders/${id}/transition`, body: { to } }),
  },
];

export const documentsUi = new Hono();

const kindOf = (key: string): DocKind | undefined => KINDS.find((k) => k.key === key);

/** Список документов вида: строки таблицы с заголовком состояния. */
import { dispatchStep, needsHandoff } from './shipment-dispatch.ts';

async function loadDocs(kind: DocKind, documentId?: string, role?:string): Promise<DocumentRow[]> {
  const r = await pool.query<{ id: string; number: string | null; display_date: string; status: string; supplier:boolean }>(
    `select id, number, to_char(date,'DD.MM.YYYY') as display_date, status,
      ${kind.key==='returns'?"kind='supplier'":"false"} as supplier from ${kind.table} where deleted_at is null
      and ($1::uuid is null or id=$1) order by date desc, number limit 200`,[documentId ?? null],
  );
  const blocked=new Set<string>();
  const awaitingReceipt=new Set<string>();
  if (kind.key==='shipments' && r.rows.length) {
    const lines=await pool.query(`select shipment_doc_id,process_id,process_step,
      exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null) as pending
      from line l where not deleted and shipment_doc_id=any($1::uuid[])`,[r.rows.map(x=>x.id)]);
    if (role==='admin') {
      const linked=new Set(lines.rows.map(l=>l.shipment_doc_id));
      for (const doc of r.rows) if (!linked.has(doc.id)) blocked.add(doc.id);
    }
    for (const l of lines.rows) {
      if (role==='admin' && dispatchStep(l.process_id,l.process_step)!=='K5') blocked.add(l.shipment_doc_id);
      if (l.pending || needsHandoff(l.process_id,l.process_step)) blocked.add(l.shipment_doc_id);
      if (customerReceiptStep(l.process_id,l.process_step)) awaitingReceipt.add(l.shipment_doc_id);
    }
  }
  return r.rows.map((x) => ({
    id: x.id,
    number: x.number,
    date: x.display_date,
    status: x.status,
    statusTitle: x.supplier && x.status==='accepted' ? 'К передаче поставщику' : kind.states[x.status]?.title ?? x.status,
    next: (kind.states[x.status]?.next ?? []).filter(to=>
      !(to==='shipped' && blocked.has(x.id)) && !(to==='closed' && (awaitingReceipt.has(x.id) || (x.supplier && x.status==='accepted')))).map((to) => ({
      to,
      title: kind.states[to]?.title ?? to,
    })),
  }));
}

function page(kind: Pick<DocKind,"key"|"title">, rows: DocumentRow[], role: string): string {
  if (kind.key==='shipments') rows=rows.map(row=>({...row,next:row.next
    .filter(n=>n.to!=='shipped' || role==='storekeeper' || role==='admin')
    .map(n=>n.to==='shipped'?{...n,title:'Подтвердить отгрузку и списать товар'}:n)}));
  const tabs = [...KINDS,pickingKind].filter(k => canOpenDocument(role,k.key)).map(
    (k) => `<a href="/documents/${k.key}" data-testid="tab-${k.key}"
      class="${k.key === kind.key ? 'tab-active' : ''}">${k.title}</a>`,
  ).join('\n      ');

  return layout({
    active: 'documents',
    role, title: kind.title,
    testId: `page-documents-${kind.key}`,
    body: `<nav class="tabs" data-testid="doc-tabs">
      ${tabs}
    </nav>
    ${kind.key === 'returns'
      // Ссылка на подбор стоит ЗДЕСЬ, а не только в адресной строке: кладовщик
      // приходит с деталью в руках и не знает номера возврата. Не покажи мы вход,
      // он пошёл бы искать строку в общем списке — то есть делать работу дважды.
      ? `<p class="hint" data-testid="find-link-hint">
           Клиент принёс деталь без документов?
           <a href="/returns/find" data-testid="find-link">Найти проданное для возврата</a>
         </p>`
      : ''}
    ${rows.length === 0
      ? `<p data-testid="documents-empty">Документов «${kind.title}» пока нет</p>`
      : documentsTable(kind.key, kind.key === 'work-orders' && !isAllowed(role,'work.execute')
        ? rows.map(row => ({ ...row, next: [] })) : rows)}`,
  });
}

documentsUi.get('/documents', c => c.redirect(firstDocument(roleOf(c))));
documentsUi.get('/documents/supplier-orders/:id', async c => {
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const data = await supplierDetail(id.data);
  if (!data) return c.notFound();
  const fromLine = uuid.safeParse(c.req.query('fromLine'));
  return c.html(supplierPage(data,roleOf(c),c.req.query('addInvoice')==='1',fromLine.success ? fromLine.data : undefined));
});
const canPick = (role:string) => canOpenDocument(role, 'picking');
const pickingKind = {key:'picking',title:'Задания на комплектацию'};
documentsUi.get('/documents/', c => c.redirect(firstDocument(roleOf(c))));
documentsUi.get('/documents/picking',async c=>{
  const role = roleOf(c);
  if (!canPick(role)) return c.notFound();
  const rows = (await pickingDocs()).map(t=>({
    id:t.id,number:(t.standalone?'К3-':'ЗК-')+t.id.slice(0,8)+' · '+(t.part.internalOrderNumber || t.part.clientOrderNumber || 'Без номера'),
    date:t.issued,status:t.completed?'assembled':'assembly',statusTitle:t.completed?'Собрано':'На комплектации',next:[]
  }));
  return c.html(page(pickingKind,rows,role));
});

function partsTable(parts:Record<string,string>[],client=false) {
  if (!parts.length) return '<p>Нет связанных строк.</p>';
  return `<div class="po-scroll"><table class="docs"><thead><tr>
    <th>Заказ</th><th>Заказ клиента</th><th>Заказчик</th><th>Артикул</th><th>Наименование</th>
    <th>Количество</th><th>Ед.</th><th>Ячейка</th><th>Партия</th></tr></thead><tbody>
    ${parts.map(p=>{
      const part=partIdentity(p,client);
      return '<tr>'+[p.internalOrderNumber,p.clientOrderNumber,p.customer,part.article,
      part.name,p.quantity,p.nomenclatureUnit,p.stockCell,p.batch]
      .map(value=>'<td>'+esc(String(value ?? '—'))+'</td>').join('')+'</tr>';
    }).join('')}
    </tbody></table></div>`;
}

documentsUi.get('/documents/picking/:id',async c=>{
  const id = uuid.safeParse(c.req.param('id')), role = roleOf(c);
  if (!id.success || !canPick(role)) return c.notFound();
  const [t] = await pickingDocs(id.data);
  if (!t) return c.notFound();
  const fromCard = c.req.query('fromLine')===t.line_id;
  const confirm = !t.completed && !t.standalone && canConfirmPicking(role) && t.version
    && stepAt(t.process_id,t.process_step)?.nodes.includes('K3');
  const signer = t.confirmed_role==='admin' ? ' администратор' : t.confirmed_role==='storekeeper' ? ' кладовщик' : '';
  const title = (t.standalone?'Подтверждение комплектации К3-':'Задание на комплектацию ЗК-')+id.data.slice(0,8);
  return c.html(layout({role,title,active:'documents',testId:'picking-detail',body:`
    ${fromCard ? `<a href="/line?card=${encodeURIComponent(t.line_id)}">← Вернуться в карточку строки</a>`
      : '<a href="/documents/picking">← Задания на комплектацию</a>'} ${documentPrintLink('picking',id.data,title)}
    <p>${t.standalone?'Подтверждение':'Задание сформировано'} · ${esc(t.issued)} МСК · ${esc(t.author ?? 'Vitauto')}</p>
    ${partsTable([t.part])}
    <p>${t.completed?'Комплектацию подтвердил'+signer+' · '+esc(t.keeper ?? '—')+' · '+esc(t.completed)+' МСК':'Ожидает подтверждения кладовщика или администратора'}</p>
    ${confirm ? `<form id="picking-confirm" data-line="${esc(t.line_id)}" data-version="${t.version}"
        data-process="${esc(t.process_id)}" data-step="${t.process_step}">
      <label><input type="checkbox" required> Товар и количество сверены с заданием</label>
      <button type="submit" class="primary" data-goal disabled>Подтвердить комплектацию</button>
      <p role="status">Подтверждение и ваше имя будут записаны в журнал.</p>
    </form><script src="/static/picking-confirm.js" defer></script>` : ''}
    ${t.photo?'<a href="/lines/step/evidence/'+esc(t.photo)+'">Скачать фото комплектации</a>':''}`}));
});

documentsUi.get('/documents/:kind/:id',async c=>{
  const id = uuid.safeParse(c.req.param('id')), kind = kindOf(c.req.param('kind'));
  if (!kind || !id.success) return c.notFound();
  const fk = new Map([['returns','return_id'],['shipments','shipment_doc_id'],['work-orders','work_order_id']]).get(kind.key);
  if (!fk) return c.notFound();
  const [doc] = await loadDocs(kind,id.data);
  if (!doc) return c.notFound();
  const client=kind.key==='shipments' || (kind.key==='returns' && !!(await pool.query(
    "select 1 from return_order where id=$1 and kind='client' and operation is distinct from 'purchase'",[id.data])).rowCount);
  const {rows} = await pool.query(`select l.id,v."internalOrderNumber",v."clientOrderNumber",v.customer,
    v."stockCell",v.batch,v."nomenclatureArticle",v.nomenclature,v."factName",v."factArticle",v."nomenclatureUnit",${kind.key==='returns'?'coalesce(ri.quantity,v.quantity)':'v.quantity'} as quantity
    from line l join line_view v on v.id=l.id
    ${kind.key==='returns'?'left join return_item ri on ri.line_id=l.id and ri.return_id=$1':''}
    where (l.${fk}=$1 ${kind.key==='returns'?'or ri.line_id is not null':''}) and not l.deleted order by v."order"`,[id.data]);
  const fromLine = c.req.query('fromLine');
  const back = kind.key==='shipments' && fromLine && rows.some(row=>row.id===fromLine)
    ? `<a href="/line?card=${encodeURIComponent(fromLine)}">← Вернуться в карточку строки</a>`
    : `<a href="/documents/${kind.key}">← ${kind.title}</a>`;
  return c.html(layout({role:roleOf(c),active:'documents',testId:'document-detail',title:kind.title+' · '+(doc.number ?? 'Без номера'),
    body:`${back} ${documentPrintLink(kind.key,id.data,doc.number)}
      <p>${esc(doc.date)} · <strong>${esc(doc.statusTitle)}</strong></p>${partsTable(rows,client)}`}));
});
documentsUi.get('/documents/:kind/:id/print', async c => {
  const role = roleOf(c);
  if (c.req.param('kind') === 'picking' && !canPick(role)) return c.notFound();
  const id = uuid.safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const html = await documentPrintPage(c.req.param('kind'), id.data, role);
  c.header('Cache-Control','private, no-store');
  return html ? c.html(html) : c.notFound();
});
documentsUi.get('/documents/:kind', async (c) => {
  const kind = kindOf(c.req.param('kind'));
  if (!kind) {
    return c.html(
      layout({
        active: 'documents',
        title: 'Документы',
        testId: 'page-documents',
        body: '<p>Выберите вид документа из списка выше</p>',
      }),
      404,
    );
  }
  const documentId = c.req.query('document');
  if (documentId && !uuid.safeParse(documentId).success) return c.notFound();
  return c.html(page(kind, await loadDocs(kind,documentId,roleOf(c)), roleOf(c)));
});

/**
 * Действие над документом. Делегирует в API, чтобы переход выполнялся ОДНОЙ
 * реализацией: экран лишь передаёт запрос дальше и перерисовывает список.
 */
documentsUi.post('/ui/documents/:kind/:id/:to', async (c) => {
  const kind = kindOf(c.req.param('kind'));
  if (!kind) return c.html('<p data-testid="documents-error">Неизвестный вид документа</p>', 404);

  const id = c.req.param('id');
  const to = c.req.param('to');
  const { path, body } = kind.action(id, to);

  const res = await app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  const rows = await loadDocs(kind,undefined,roleOf(c));
  const html = page(kind, rows, roleOf(c));

  // Причина отказа показывается над таблицей, а не проглатывается: оператор
  // должен видеть, почему кнопка не сработала.
  if (!res.ok) {
    const problem = (await res.json()) as { message?: string };
    return c.html(
      html.replace(
        '<nav class="tabs"',
        `<p class="hint-partial" data-testid="document-error">${problem.message ?? 'Действие не выполнено'}</p><nav class="tabs"`,
      ),
    );
  }

  return c.html(html);
});
