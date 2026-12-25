import {applyPreview} from './import-preview.ts';
import {lineTypes} from './line-service-type.ts';
import type { PoolClient } from 'pg';
import type { ParsedRow } from './import-template.ts';
import { z } from 'zod';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { guard, userIdOf } from './auth.ts';
import { problemResponse } from './problem.ts';
import { excelTemplate, readOrder } from './import-excel.ts';
import { matchImportedParts } from './import-matching.ts';
import { COLUMNS, parseCells, templateText, todayOrderDate } from './import-template.ts';
import { customerForm } from './customer-details';
import { orderCustomers, selectedContract } from './import-customers.ts';
import { importPanel, issues } from './views/import-paste.ts';
import { layout } from './views/html.ts';
import { clientSheetPage } from './lines-import-panel.ts';

export const importPaste = new Hono();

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

// --- GET /ui/lines/paste-form — открыть форму загрузки --------------------------------
importPaste.get('/ui/lines/paste-form', async (c) => {
  const paste = importPanel(templateText(), await orderCustomers(), [], undefined, await customerForm());
  if (c.req.header('HX-Request')) return c.html(paste);
  return c.html(layout({ active: 'client-import', title: 'Новый заказ',
    testId: 'page-client-import', body: clientSheetPage(paste) }));
});

importPaste.post('/ui/lines/inspect-order',async c=>{
  const noRight=guard(c,'request.create');
  if (noRight) return problemResponse(c,noRight);
  const file=(await c.req.parseBody()).workbook;
  const {format,date,heading,rows,errors}=await readOrder(file);
  return c.json({categories:await lineTypes(),format:format || 'Табличная заявка',date,heading,count:rows.length,rows:errors.length ? [] : rows,
    number:rows.find(r=>r.clientNumber)?.clientNumber,errors});
});

// --- POST /ui/lines/paste — разобрать и создать заказ --------------------------------
importPaste.post('/ui/lines/paste', async (c) => {
  const noRight = guard(c, 'request.create');
  if (noRight) return problemResponse(c, noRight);

  const form = await c.req.parseBody();
  const customerId = String(form.customerId ?? '');
  const contractId = String(form.contractId ?? '');
  function invalid(messages: string[]) {
    // При ошибке меняем только блок сообщений, сохраняя файл и выбор в форме.
    c.header('HX-Retarget', '#import-errors');
    c.header('HX-Reswap', 'innerHTML');
    return c.html(issues(messages, customerId), 400);
  }

  const orderDate = z.iso.date().safeParse(form.orderDate ?? todayOrderDate());
  if (!orderDate.success || orderDate.data.startsWith('0000-'))
    return invalid(['Укажите корректную дату заказа.']);

  const clientOrderNumber = z.string().trim().safeParse(form.clientOrderNumber ?? '');
  if (!clientOrderNumber.success) return invalid(['Проверьте номер заказа клиента.']);

  const manual = form.manualRows;
  if (manual !== undefined && form.workbook) return invalid(['Выберите один способ ввода позиций.']);
  let parsed;
  if (manual !== undefined) {
    if (typeof manual!=='string' || Buffer.byteLength(manual)>5*1024*1024) return invalid(['Размер заявки превышает 5 МБ.']);
    let data:unknown;
    try { data=JSON.parse(manual); } catch { return invalid(['Не удалось прочитать позиции.']); }
    const cells=z.array(z.array(z.string().trim()).length(COLUMNS.length)).min(1).safeParse(data);
    if (!cells.success || cells.data.some(row=>!row[3] || !/^\d{1,8}([.,]\d{1,2})?$/.test(row[5]!)))
      return invalid(['Проверьте наименование и количество каждой позиции.']);
    parsed=parseCells([[...COLUMNS], ...cells.data]);
  } else parsed=await readOrder(form.workbook);
  const {rows,errors}=parsed;
  if (!rows.length || errors.length) {
    return invalid(errors.length ? errors : ['Ни одной строки с наименованием и количеством.']);
  }

  if (form.previewEdits!==undefined && (manual!==undefined || !applyPreview(rows,form.previewEdits)))
    return invalid(['Проверьте вид услуги, наименование и количество в предпросмотре.']);

  if (clientOrderNumber.data) {
    for (const row of rows) row.clientNumber=clientOrderNumber.data;
  }

  const client = await pool.connect();
  try {
    await client.query('begin');
    if (manual===undefined) {
      const types=await client.query<{id:string;code:string}>(`select id,code from service_kind
        where kind='line-type' and active and deleted_at is null order by code,name,id for share`);
      const fallback=types.rows.find(t=>t.code==='2')?.id;
      const active=new Set(types.rows.map(t=>t.id));
      for (const row of rows) {
        row.categoryId ??= fallback;
        if (!row.categoryId || !active.has(row.categoryId)) {
          await client.query('rollback');
          return invalid(['Вид услуги недоступен. Проверьте справочник и загрузите файл заново.']);
        }
      }
    }
    const contract = await selectedContract(client, customerId, contractId);
    if (!contract) {
      await client.query('rollback');
      return invalid([contractId ? 'Проверьте заказчика и договор или выберите «Без договора».' : 'Выберите действующего заказчика.']);
    }

    // Заказ один на весь файл: «Заказ клиента» — документ, а не набор строк.
    await client.query("select pg_advisory_xact_lock(hashtext('customer_order:ЗК'))");
    const seq = await client.query<{ n: string }>(
      `select (coalesce(max(nullif(regexp_replace(number, '[^0-9]', '', 'g'), '')::numeric), 0) + 1)::text as n
         from customer_order where number ~ '^ЗК-[0-9]+$'`,
    );
    const number = `ЗК-${String(seq.rows[0]!.n).padStart(4, '0')}`;

    const order = await client.query<{ id: string }>(
      `insert into customer_order (number, operation, client_order_number, counterparty_id,
                                   organization_id, total, author_id, contract_id, date)
       values ($1, 'sale', $2, $3, coalesce($6::uuid,'55555555-5555-5555-5555-555555555501'), 0, $4, $5, $7::date)
       returning id`,
      [number, rows.find(r => r.clientNumber)?.clientNumber ?? null, customerId || null, userIdOf(c), contractId || null, contract?.organization_id ?? null, form.orderDate || parsed.date || orderDate.data],
    );
    const orderId = order.rows[0]!.id;

    await insertImportedRows(client,rows,orderId,`ВИТ-${number}`,customerId,contractId || null,userIdOf(c));
    await client.query('commit');
    // TODO(АРМ): После импорта показать номер заказа, число загруженных и сопоставленных строк и переход к сверке остальных.
    if (c.req.header('HX-Request')) {
      c.header('HX-Redirect', '/lines?view=sales&tasks=all&number=' + encodeURIComponent('ВИТ-' + number));
      return c.body(null, 200);
    }
    return c.html(importPanel(templateText(), await orderCustomers(client), errors, {
      number, lines: rows.length,
    },await customerForm(undefined,client)));
  } catch (e) {
    await client.query('rollback');
    throw e;
  } finally {
    client.release();
  }
});

export async function insertImportedRows(client:PoolClient,rows:ParsedRow[],orderId:string,internalNumber:string,
  customerId:string,contractId:string|null,actor:string|null) {
  const matches=await matchImportedParts(client,rows);
  for (const [index,row] of rows.entries()) {
    const id = await client.query<{ id: string }>(
      `insert into line (customer_order_id, operation, status, quantity, order_date,
                         nomenclature_id, comment, urgency, territory, internal_order_number,
                         customer_id, author_id, process_id, process_step, contract_id, service_category_id)
       values ($1, 'sale', 'new', $2, (select date from customer_order where id=$1),
               $3, $10, $4, $5, $6, $7, $8, 'happy', 3, $9, $11)
       returning id`,
      [orderId, row.quantity, matches[index],
        /^(нет|0|false|no|-)$/i.test(row.urgencyText ?? '') ? null : row.urgencyText, row.base, internalNumber, customerId, actor, contractId,row.comment ?? null,row.categoryId ?? null],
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
