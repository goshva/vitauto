import type { PoolClient } from 'pg';
import type { ParsedRow } from './import-tpl.ts';
import { parseOrderDate } from './import-tpl.ts';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { guard, userIdOf } from './auth.ts';
import { problemResponse } from './problem.ts';
import { excelTemplate, readOrder } from './import-book.ts';
import { matchImportedParts } from './import-matching.ts';
import { templateText } from './import-tpl.ts';
import { orderCustomers, selectedContract } from './import-customers.ts';
import { importPanel, pastePreview, issues } from './views/import-paste-ui.ts';
import { layout } from './views/html.ts';
import { clientSheetPage } from './lines-import-panel.ts';

// Заявка из буфера обмена и шаблон для неё (ФТ v2 п. 8).
//
// «Заявка вставляется из буфера обмена (Ctrl+V) построчно, без порчи чисел. В шапке
// документа — поля „Гос. номер“, флажок „Срочно“, поле „База“».
//
// Порядок работы задуман такой: оператор скачивает ШАБЛОН, заполняет его в Excel —
// или прямо в буфере, — и вставляет ЦЕЛИКОМ, вместе с шапкой. Разбор шапку распознаёт
// и пропускает, поэтому «вырезать заголовки» не нужно.

export const importPaste = new Hono();

// --- GET /ui/lines/template — отдать шаблон файлом -----------------------------------
//
// Файлом, а не текстом на экране: заполняют его в Excel, а оттуда копируют.
// Копирование с экрана сохранило бы разметку и разделило колонки пробелами.
importPaste.get('/ui/lines/template', (c) => {
  if (c.req.query('format') === 'xlsx') return c.body(excelTemplate(), 200, {
    'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'content-disposition': 'attachment; filename="vitauto-order.xlsx"',
  });
  // BOM и `;` — см. `templateText()`: без них Excel в русской локали складывает
  // весь файл в одну колонку и ломает кириллицу.
  return c.body(templateText(), 200, {
    'content-type': 'text/csv; charset=utf-8',
    'content-disposition': 'attachment; filename="zayavka-template.csv"',
  });
});

// --- GET /ui/lines/paste-form — открыть форму вставки --------------------------------
importPaste.get('/ui/lines/paste-form', async (c) => {
  const paste = importPanel(templateText(), await orderCustomers());
  if (c.req.header('HX-Request')) return c.html(paste);
  return c.html(layout({ active: 'client-import', title: 'Новый заказ',
    testId: 'page-client-import', body: clientSheetPage(paste) }));
});

// --- POST /ui/lines/paste — разобрать и создать заказ --------------------------------
importPaste.post('/ui/lines/paste-preview', async c => {
  const form = await c.req.parseBody();
  const parsed=await readOrder(form.workbook, String(form.pasted ?? ''));
  return c.html(pastePreview(parsed,await matchImportedParts(pool,parsed.rows)));
});

importPaste.post('/ui/lines/paste', async (c) => {
  const noRight = guard(c, 'request.create');
  if (noRight) return problemResponse(c, noRight);

  const form = await c.req.parseBody();
  const text = String(form.pasted ?? '');
  const customerId = String(form.customerId ?? '');
  const contractId = String(form.contractId ?? '');
  function invalid(messages: string[]) {
    // При ошибке меняем только блок сообщений, сохраняя файл и выбор в форме.
    c.header('HX-Retarget', '#paste-preview');
    c.header('HX-Reswap', 'innerHTML');
    return c.html(issues(messages), 400);
  }

  const routed = form.matching === 'manual' || form.matching === 'exact' || (form.workbook instanceof File && !!form.workbook.name);
  const { rows, errors } = await readOrder(form.workbook, text);
  if (!rows.length || (routed && errors.length)) {
    return invalid(errors.length ? errors : ['Ни одной строки с наименованием и количеством.']);
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    // Старые текстовые запросы без формы не передают договор.
    const contract = routed || contractId ? await selectedContract(client, customerId, contractId) : null;
    if ((routed || contractId) && !contract) {
      await client.query('rollback');
      return invalid(['Выберите заказчика и его действующий договор. Если справочник изменился, обновите страницу.']);
    }

    // Заказ один на всю вставку: «Заказ клиента» — документ, а не набор строк.
    await client.query("select pg_advisory_xact_lock(hashtext('customer_order:ЗК'))");
    const seq = await client.query<{ n: string }>(
      `select (coalesce(max(nullif(regexp_replace(number, '[^0-9]', '', 'g'), '')::numeric), 0) + 1)::text as n
         from customer_order where number ~ '^ЗК-[0-9]+$'`,
    );
    const number = `ЗК-${String(seq.rows[0]!.n).padStart(4, '0')}`;

    const order = await client.query<{ id: string }>(
      `insert into customer_order (number, operation, client_order_number, counterparty_id,
                                   organization_id, total, author_id, contract_id)
       values ($1, 'sale', $2, $3, coalesce($6::uuid,'55555555-5555-5555-5555-555555555501'), 0, $4, $5)
       returning id`,
      [number, rows.find(r => r.clientNumber)?.clientNumber ?? null, customerId || null, userIdOf(c), contractId || null, contract?.organization_id ?? null],
    );
    const orderId = order.rows[0]!.id;

    await insertImportedRows(client,rows,orderId,`ВИТ-${number}`,customerId,contractId,userIdOf(c),routed);
    await client.query('commit');
    if (routed && c.req.header('HX-Request')) {
      c.header('HX-Redirect', '/lines?view=sales&tasks=all&number=' + encodeURIComponent('ВИТ-' + number));
      return c.body(null, 200);
    }
    return c.html(importPanel(templateText(), await orderCustomers(client), errors, {
      number, lines: rows.length,
    }));
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});

export async function insertImportedRows(client:PoolClient,rows:ParsedRow[],orderId:string,internalNumber:string,
  customerId:string,contractId:string,actor:string|null,routed:boolean,start:1|3=3) {
  const matches=await matchImportedParts(client,rows);
  for (const [index,row] of rows.entries()) {
    const id = await client.query<{ id: string }>(
      `insert into line (customer_order_id, operation, status, quantity, order_date,
                         nomenclature_id, comment, urgency, territory, internal_order_number,
                         customer_id, author_id, process_id, process_step, contract_id)
       values ($1, 'sale', 'new', $2, coalesce($3::date, current_date),
               $4, $5, $6, $7, $8, $9, $10, case when $11 then 'happy' end, case when $11 then $13::int end, $12)
       returning id`,
      [orderId, row.quantity, parseOrderDate(row.orderDate) ?? undefined, matches[index],
        row.comment ?? null, /^(нет|0|false|no|-)$/i.test(row.urgencyText ?? '') ? null : row.urgencyText, row.base,
        row.orderInternalNumber ?? internalNumber, customerId || null, actor, routed, contractId || null, start],
    );
    const lineId = id.rows[0]!.id;

    // Факт заявки: как написал клиент, гос. номер и единица. Это то, что видит
    // оператор, когда позиция ещё не сопоставлена с номенклатурой.
    await client.query(
      `insert into line_fact (id, fact_name, fact_qty, fact_unit, vehicle_plate,
                              client_order_number, fact_article)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [lineId, row.name, row.quantity, row.unit, row.plate, row.clientNumber, row.article],
    );
    await client.query(`insert into line_mark (id, marked) values ($1, false)`, [lineId]);
  }

}
