import {checkLineOrderAuthor} from './domain/document-rights.ts';
import {actorOf} from './auth.ts';
import { oneOrder } from './order-scope.ts';
import { paymentStage } from './payment-stage.ts';
import { runSalesJob } from './sales-job.ts';
import { Hono } from 'hono';
import { roleOf, userIdOf } from './auth.ts';
import { actorOfId } from './selection.ts';
import { pool } from './db.ts';
import { linesPanel, filtersOfBody } from './lines-ui.ts';
import { sessionHeaders } from './internal-call.ts';

// Действия цепочки на экране АРМ: загрузка листа, задание, размещение, канбан.
//
// Каждое возвращает ПАНЕЛЬ целиком, а не отдельный фрагмент: после действия
// меняются и строки, и доступные кнопки, и счётчик отметок. Подменять их по
// отдельности — значит держать логику пересчёта на клиенте, а её там быть не должно.

export const linesUiActions = new Hono();

const opOf = (v: unknown): string => (v === 'purchases' ? 'purchase' : 'sale');

linesUiActions.post('/ui/lines/job', async (c) => {
  const form = await c.req.parseBody();
  const op = opOf(form.view);
  const actorId = actorOfId(userIdOf(c));
  const result = await runSalesJob({ kind: 'personal', actorId });
  const note = !result ? 'Выберите строки для задания.' : result.skipped.length
    ? `Обработано: ${result.processed}. Пропущено по статусу: ${result.skipped.length}.` : '';
  return c.html(await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorId, note));
});

// --- M7, P2: канбан снабжения ---------------------------------------------------------

/** Статус канбана → (целевой статус строки, допустимые исходные). */
const SUPPLY: Record<string, { to: string; from: string[] }> = {
  paid: { to: 'paid', from: ['ordered'] },
  in_transit: { to: 'in_transit', from: ['paid'] },
  acceptance: { to: 'acceptance', from: ['in_transit'] },
  to_stock: { to: 'to_stock', from: ['acceptance'] },
  assembly: { to: 'assembly', from: ['to_stock', 'reserve'] },
  assembled: { to: 'ready_to_ship', from: ['assembly'] },
};

linesUiActions.post('/ui/lines/supply', async (c) => {
  const form = await c.req.parseBody();
  const op = opOf(form.view);
  const status = String(form.status ?? '');
  const rule = SUPPLY[status];

  if (!rule) {
    return c.html(
      (await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorOfId(userIdOf(c)))).replace(
        '<div id="actions"',
        `<p class="hint-partial" data-testid="supply-error">Неизвестный статус снабжения</p><div id="actions"`,
      ),
    );
  }

  const db=await pool.connect();
  try {
  await db.query('begin');
  const {rows}=await db.query(`select l.id,l.status from line l join line_selection s on s.line_id=l.id
    where s.actor_id=$1 and not l.deleted order by l.id for update of l`,[userIdOf(c)]);
  for(const l of rows){
    if(roleOf(c)==='storekeeper' && ['acceptance','to_stock','assembly','assembled'].includes(status)) continue;
    const deny=await checkLineOrderAuthor(db,actorOf(c),l.id);
    if(deny) throw deny;
  }
  if(rows.length) await oneOrder(db,rows.map(l=>l.id));
  for (const l of rows) {
    if (!rule.from.includes(l.status)) continue;
    const changed = await db.query(
      `update line l set status = $2, version = version + 1, updated_at = now() where id = $1
         and not exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
         and l.process_id is distinct from 'virtual_buy'
         and (supplier_order_id is null or (${paymentStage}) is null or $2 not in ('paid','in_transit'))`,
      [l.id, rule.to],
    );
    if (!changed.rowCount) continue;
    await db.query('delete from line_selection where line_id=$1 and actor_id=$2',[l.id,userIdOf(c)]);
  }
  await db.query('commit');
  }catch(e){await db.query('rollback');throw e;}finally{db.release();}

  return c.html(await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorOfId(userIdOf(c))));
});

// --- N1 → M1: загрузка листа ----------------------------------------------------------

linesUiActions.post('/ui/lines/import', async (c) => {
  const form = await c.req.parseBody();
  const op = opOf(form.view);

  const name = String(form.name ?? '').trim();
  if (!name) {
    return c.html(
      (await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorOfId(userIdOf(c)))).replace(
        '<div id="actions"',
        `<p class="hint-partial" data-testid="import-error">Укажите наименование</p><div id="actions"`,
      ),
    );
  }

  const customer = await pool.query<{ id: string }>(
    `select id from counterparty where is_customer and not inactive and deleted_at is null order by code limit 1`,
  );
  const contract = await pool.query<{ id: string }>(
    `select id from contract where not inactive and deleted_at is null order by code limit 1`,
  );

  const order = await pool.query<{ id: string }>(
    `insert into customer_order (number, operation, client_order_number, counterparty_id, contract_id, total, author_id)
     values ('ЗК-' || to_char(now(), 'MMDD-HH24MISS'), 'sale', $1, $2, $3, 0, $4) returning id`,
    [String(form.clientNumber ?? ''), customer.rows[0]!.id, contract.rows[0]!.id, userIdOf(c)],
  );

  const line = await pool.query<{ id: string }>(
    `insert into line (customer_order_id, operation, status, customer_id, contract_id, order_date, urgency, territory, author_id, quantity)
     values ($1, 'sale', 'new', $2, $3, current_date, nullif($4,''), nullif($5,''), $6, $7) returning id`,
    [order.rows[0]!.id, customer.rows[0]!.id, contract.rows[0]!.id,String(form.urgency??''),String(form.territory??''),userIdOf(c),/^\d+(?:[.,]\d{1,2})?$/.test(String(form.qty))?String(form.qty).replace(',','.'):null],
  );

  await pool.query(
    `insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
     values ($1, $2, $3, $4, $5, $6, nullif($7,''))`,
    [line.rows[0]!.id, String(form.clientNumber ?? ''), name,
      String(form.qty ?? ''), String(form.article ?? ''), String(form.unit ?? ''),String(form.vehiclePlate??'')],
  );
  await pool.query(`insert into line_mark (id, marked) values ($1, false)`, [line.rows[0]!.id]);

  return c.html(await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorOfId(userIdOf(c))));
});

// --- POST /ui/lines/{id}/offer — выбрать вариант поставки (ФТ v2 п. 12) ---------------
//
// Делегирует в API: цена выбранного варианта переносится в строку, и это правило
// должно жить в одном месте. Копия здесь разошлась бы — и экран показывал бы одну
// цену, а заказ поставщику уходил бы с другой. Ровно этот класс дефектов и был
// поводом убрать вторую копию перехода из `lines-ui.ts`.
linesUiActions.post('/ui/lines/:id/offer', async (c) => {
  const id = c.req.param('id');
  const form = await c.req.parseBody();
  const offerId = String(form.offerId ?? '');
  const op = opOf(form.view);

  // Пустой выбор — это «снять вариант»: оператор вернул список в исходное. Ошибкой
  // не считаем, иначе случайное движение мышью давало бы красное сообщение.
  if (offerId !== '') {
    const { app } = await import('./server.ts');
    const res = await app.request(`/lines/${id}/supply-option`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
      body: JSON.stringify({ offerId }),
    });
    if (!res.ok) {
      const problem = (await res.json()) as { message?: string };
      return c.html(
        `<div id="lines-panel" data-testid="lines-panel">
          <p class="hint-partial" data-testid="offer-error">${
          problem.message ?? 'Вариант не выбран'}</p>
        </div>`,
        res.status as 400,
      );
    }
  }

  return c.html(await linesPanel(op, filtersOfBody(form as Record<string, unknown>), roleOf(c), actorOfId(userIdOf(c))));
});
