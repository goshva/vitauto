import { prepareShipment,preparePurchase } from './prepare-shipment.ts';
// Обработчики действий экрана АРМ (POST /ui/lines/*): отметка, снятие, шаги процесса,
// переход по отмеченным. Выделены из lines-ui.ts по лимиту размера (200 строк, архитектурное
// правило): сама панель + GET-маршрут остались в lines-ui.ts.
//
// Делегирование: действия передают запрос ВО ВНУТРЕННИЙ API (app.request) — правило
// перехода живёт в одном месте. Экран лишь передаёт запрос, ПРОВЕРЯЕТ ответ (E4) и
// перерисовывает панель, сохраняя действующий отбор (E5). Никакой второй копии переходов.
import { sendOrderGroups } from './order-send.ts';
import { selectInOrder } from './order-scope.ts';
import { processLoad } from './process-load.ts';
import { queueFilter } from './process-filter.ts';
import { canonLoadRows } from './lines-query.ts';
import type { FilterValues } from './views/filters.ts';
import { cloneSelection } from './line-clone.ts';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { pool } from './db.ts';
import {operationOf as operation} from './lines-view.ts';
import { roleOf, userIdOf } from './auth.ts';
import { clearSelection, selectedLinesOf } from './selection.ts';
import { linesPanel, filtersOfBody } from './lines-ui.ts';
import { sessionHeaders } from './internal-call.ts';
import { Problem, problemResponse } from './problem.ts';
import { MAX_FILE_BYTES } from './step-evidence.ts';

async function selectRows(actor:string,ids:string[],op:string,filters:FilterValues,role:string,orderScope?:string) {
  let visible:Set<string>|undefined;
  if (filters.queue) {
    const queueIds=(await processLoad()).filter(queueFilter(filters.queue).matches).map(l=>l.id);
    const taskRole=filters.tasks==='all'?undefined:filters.tasks&&filters.tasks!=='mine'?filters.tasks:role;
    const rows=await canonLoadRows(op,filters,queueIds.length,actor,taskRole,queueIds);
    visible=new Set(rows.map(r=>String(r.id)));
  }
  await selectInOrder(actor,ids,op,orderScope ?? filters.orderKey,visible);
}

export function registerLinesUiActions(ui: Hono): void {

  const PROTO_ACTOR = '00000000-0000-0000-0000-000000000001';
const actorFor = (c: Context): string => userIdOf(c) ?? PROTO_ACTOR;

  // E4: сбой внутреннего запроса — НЕ перерисовка «как прошло»: причина в теле + HX-Trigger
  // arm-error; контекст (раздел/отбор) возвращается панелью с прежними фильтрами.
  const armErrorFragment = (status: number, message: string, op: string): Response => {
    const html = `<div id="lines-panel" data-testid="lines-panel" data-error="1">
      <p class="hint arm-error" data-testid="arm-error" role="alert">${esc(message)}</p>
      <form class="filter" data-testid="view-filter">
        <label><input type="radio" name="view" value="all" data-testid="view-all" ${op==='all'?'checked':''}
          hx-get="/ui/lines/panel" hx-vals='{"rememberView":"1","view":"all"}' hx-target="#lines-panel" hx-swap="outerHTML"> Все</label>
        <label><input type="radio" name="view" value="sales" data-testid="view-sales" ${op === 'sale' ? 'checked' : ''}
          hx-get="/ui/lines/panel" hx-vals='{"rememberView":"1","view":"sales"}' hx-target="#lines-panel" hx-swap="outerHTML"> Продажи</label>
        <label><input type="radio" name="view" value="purchases" data-testid="view-purchases" ${op === 'purchase' ? 'checked' : ''}
          hx-get="/ui/lines/panel" hx-vals='{"rememberView":"1","view":"purchases"}' hx-target="#lines-panel" hx-swap="outerHTML"> Закупки</label>
      </form>
      <p class="hint"><a href="/lines">Вернуть список</a></p>
    </div>`;
    return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'hx-trigger': 'arm-error' } });
  };
  const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  ui.post('/ui/lines/send-order',sendOrderGroups);
  ui.post('/ui/lines/prepare-purchase',preparePurchase);
  ui.post('/ui/lines/prepare-shipment',prepareShipment);

  ui.post('/ui/lines/select-page', async (c) => {
    const form = await c.req.parseBody();
    const ids = typeof form.ids === 'string' ? form.ids.split(',') : [];
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    if (!ids.length || !ids.every(id => uuid.test(id)) ||
        (form.selected !== 'true' && form.selected !== 'false')) {
      return problemResponse(c, new Problem(400, 'bad_request', 'Некорректный выбор строк.'));
    }
    const op = operation(typeof form.view === 'string' ? form.view : undefined);
    const actor = actorFor(c);
    if (form.selected === 'true') {
      const orderScope=typeof form.orderScope==='string'&&form.orderScope.length<=128?form.orderScope:undefined;
      await selectRows(actor,ids,op,filtersOfBody(form),roleOf(c),orderScope);
    } else {
      await pool.query('delete from line_selection where actor_id = $2 and line_id = any($1::uuid[])', [ids, actor]);
    }
    return c.html(await linesPanel(op, filtersOfBody(form), roleOf(c), actor));
  });

  // --- POST /ui/lines/:id/toggle — установка выбора строки ------------------------------
  //
  // Отметка = ВЫБОР ДЕЙСТВИЯ (line_selection по действующему лицу, E2/E3): она же
  // подсвечивает строку и наполняет счётчик/панель операций. Глобальная line_mark
  // ОСТАЁТСЯ бизнес-отметкой с прежней семантикой и ВРЕМЕННЫМ ВЫБОРОМ НЕ ТРОГАЕТСЯ (R2-04A).
  //
  // R2-04A: это НЕ flip, а установка конкретного состояния. Чекбокс присылает целевое
  // значение (selected=true/false из его checked-состояния); повтор одного и того же
  // запроса не меняет результат (идемпотентно): selected=true → выбор гарантированно
  // есть (одна запись), selected=false → гарантированно нет. Неоднозначный toggle
  // (flip) давал бы двойной клик = два разных состояния и гонку при повторе.
  ui.post('/ui/lines/:id/toggle', async (c) => {
    const id = c.req.param('id');
    const actorId = actorFor(c);
    const exists = await pool.query(`select 1 from line where id = $1 and not deleted`, [id]);
    if (exists.rowCount === 0) {
      return problemResponse(c, new Problem(404, 'not_found', `Строка ${id} не найдена`));
    }
    const form = await c.req.parseBody();
    const op = operation(typeof form.view === 'string' ? form.view : c.req.query('view'));
    const filters = filtersOfBody(form as Record<string, unknown>);
    // R2-04A: целевое состояние ТОЛЬКО явное selected=true|false из чекбокса. Отсутствующий
    // или некорректный selected — HTTP 400 без мутации. Никакого flip-fallback: повтор
    // запроса без явного состояния менял бы прежний результат и давал бы гонку.
    const raw = form.selected;
    const wantSelected = raw === 'true' ? true : raw === 'false' ? false : null;
    if (wantSelected === null) {
      return problemResponse(c, new Problem(400, 'bad_request', 'Отсутствует или некорректно selected: требуется true|false'));
    }
    if (wantSelected === true) {
      await selectRows(actorId,[id],op,filters,roleOf(c));
    } else {
      await pool.query(`delete from line_selection where line_id = $1 and actor_id = $2`, [id, actorId]);
    }
    return c.html(await linesPanel(op, filters, roleOf(c), actorId));
  });

  // --- POST /ui/lines/unmark — снять выделение со всех (ТОЛЬКО выбор этого лица) -------
  //
  // Раньше `update line_mark set marked=false where marked` снимал отметки ВСЕХ
  // пользователей разом. Теперь — только строки выбора действующего лица; глобальная
  // бизнес-отметка чужих сеансов не трогается (E2).
  ui.post('/ui/lines/unmark', async (c) => {
    const form = await c.req.parseBody();
    const op = operation(typeof form.view === 'string' ? form.view : undefined);
    const filters = filtersOfBody(form as Record<string, unknown>);
    const actorId = actorFor(c);
    await clearSelection(actorId);
    await pool.query(
      `update line_mark set marked = false, marked_by_id = null where marked and marked_by_id is not distinct from $1`,
      [actorId],
    );
    return c.html(await linesPanel(op, filters, roleOf(c), actorId));
  });

  ui.post('/ui/lines/clone', async c => {
    const form = await c.req.parseBody();
    const op = operation(String(form.view));
    try {
      const result = await cloneSelection(c,form,op);
      return c.html(await linesPanel(op,{tasks:'all',marked:'true',orderKey:result.orderKey},roleOf(c),actorFor(c),
        `Завершено процессов — ${result.count}. Выбраны новые строки — ${result.count}, шаг ${result.step}.`));
    } catch (e) {
      if (e instanceof Problem) return problemResponse(c,e);
      throw e;
    }
  });

  // --- POST /ui/lines/step — сдвиг по шагам процесса ----------------------------------
  //
  // ДЕЛЕГИРУЕТ в API, как и переход: там же проверки границ и запись в журнал.
  ui.post('/ui/lines/step', async (c) => {
    const form = await c.req.parseBody();
    const dir = String(form.dir ?? 'next');
    const file = form.evidence;
    if (file instanceof File && file.size > MAX_FILE_BYTES) return c.json({ message: 'Максимальный размер файла — 5 МБ.' }, 413);
    const attachment = file instanceof File && file.size
      ? { filename: file.name, content: Buffer.from(await file.arrayBuffer()).toString('base64') } : undefined;
    const op = operation(typeof form.view === 'string' ? form.view : undefined);
    const filters = filtersOfBody(form as Record<string, unknown>);
    const actorId = actorFor(c);

    const { app } = await import('./server.ts');
    const res = await app.request('/lines/step', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
      body: JSON.stringify({ dir, attachment, virtualDecision:form.virtualDecision, confirmed:form.confirmed === 'true',
        reserve:form.reserve==='true',
        customerReceipt:form.receiptShipment ? {received:true} : undefined,
        selection: { orderScope:form.orderScope, receiptShipment:form.receiptShipment,
          versions:typeof form.versions==='string'?form.versions.split(',').map(Number):undefined, ids: String(form.ids ?? '').split(','), process: String(form.process ?? ''), step: Number(form.step) } }),
    });
    if (!res.ok) {
      const problem = await res.json() as { message?: string };
      return c.json({ message: problem.message ?? 'Не удалось переместить строку.' }, res.status as 409);
    }
    const result = await res.json() as { step: number; files: string[]; };
    const panel = await linesPanel(op, filters, roleOf(c), actorId);
    const notify = JSON.stringify({ 'vitauto:notify': {
      message: form.virtualDecision==='submit'?'Закупка передана администратору.':`Выполнен переход на шаг ${result.step}.`,
      links: result.files.map(id => ({ href: `/lines/step/evidence/${encodeURIComponent(id)}`, label: 'Скачать приложенный документ' })),
    } }).replace(/[^\x00-\x7F]/g, char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
    c.header('HX-Trigger', notify);
    return c.html(panel);
  });

  // --- POST /ui/lines/transition — переход по отмеченным ------------------------------
  //
  // E3: состав операции — фактические строки ВЫБОРА действующего лица, а не всё, что
  // прислала кнопка. Кнопка несёт ids клиента; сервер сверяет с line_selection и при
  // расхождении (в т.ч. скрытые фильтром отмеченные, которых в форме нет) отказывает —
  // критическая операция над скрытым составом не выполняется без раскрытия/сверки.
  //
  // Подтверждение состава требуется всегда, когда у операции есть состав (скрытый или
  // видимый): сервер не доверяет одному клику вслепую.
  ui.post('/ui/lines/transition', async (c) => {
    const form = await c.req.parseBody();
    const to = String(form.to ?? '');
    const op = operation(typeof form.view === 'string' ? form.view : undefined);
    const filters = filtersOfBody(form as Record<string, unknown>);
    const actorId = actorFor(c);

    const selected = await selectedLinesOf(actorId);
    const selectedIds = new Set(selected.map((m) => m.id));
    const clientIds = typeof form.ids === 'string' && form.ids !== ''
      ? new Set(form.ids.split(',').map((s) => s.trim()).filter(Boolean))
      : null;
    const confirmed = String(form.confirmSelection ?? '') === '1';
    if (clientIds && (clientIds.size !== selectedIds.size || ![...clientIds].every((id) => selectedIds.has(id)))) {
      return armErrorFragment(
        409,
        `Состав операции не совпадает с выбором: выбрано ${selectedIds.size}, в форме ${clientIds.size}. ` +
          `Раскройте состав выбора (отметка «только отмеченные») и подтвердите.`,
        op,
      );
    }
    if (!confirmed && selectedIds.size > 0) {
      return armErrorFragment(409, `Операция затрагивает ${selectedIds.size} строк(и). Подтвердите состав выбора.`, op);
    }

    const { app } = await import('./server.ts');
    const res = await app.request('/lines/transition', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
      body: JSON.stringify({ to }),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => 'сбой операции');
      return armErrorFragment(res.status, text, op);
    }
    return c.html(await linesPanel(op, filters, roleOf(c), actorId));
  });
}
