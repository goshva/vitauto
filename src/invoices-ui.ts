import { managedInvoice, paymentHint } from './payment-stage.ts';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { layout } from './views/html.ts';
import { invoicesPanel } from './views/invoices.ts';
import { checkInvoiceTransition } from './domain/invoice-state.ts';
import { invoiceParams,loadInvoices } from './invoice-list.ts';

// Экран счетов (2 маршрута): список и переход состояния.
//
// Кнопки строятся из таблицы состояний домена, а действие ДЕЛЕГИРУЕТ тому же
// домену, что и API. Экран не выполняет переход сам: иначе появилась бы вторая
// реализация, и однажды кнопка и API разошлись бы — как в legacy разошлись
// четыре копии таблицы переходов.

export const invoicesUi = new Hono();

export async function invoicesPage(input:Record<string,string>,role:string): Promise<string> {
  const q=invoiceParams(input);
  return layout({
    active: 'invoices',role,
    title: 'Счета',
    testId: 'page-invoices',
    body: `<p class="hint">Статус оплаты: черновик → отправлен → оплачен.
      Бухгалтерии здесь нет — только то, без чего нельзя закрыть заказ.</p>
      ${invoicesPanel(q,await loadInvoices(q))}`,
  });
}

// --- POST /ui/invoices/transition ----------------------------------------------------

invoicesUi.post('/ui/invoices/transition', async (c) => {
  const form = await c.req.parseBody();
  const id = String(form.id ?? '');
  const to = String(form.to ?? '');

  const current = await pool.query<{ status: string; managed:boolean }>(
    `select status,(${managedInvoice}) managed from invoice i where id = $1 and deleted_at is null`, [id],
  );

  let message: string | undefined;
  if (current.rowCount === 0) {
    message = 'Счёт не найден.';
  } else {
    const denial = current.rows[0]!.managed ? paymentHint : checkInvoiceTransition(current.rows[0]!.status, to);
    if (denial) {
      // Причина показывается на странице, а не глотается: оператор должен видеть,
      // почему кнопка не сработала.
      message = denial;
    } else {
      await pool.query(
        `update invoice set status = $2,
                            paid_at = case when $2 = 'paid' then now() else paid_at end,
                            version = version + 1, updated_at = now()
          where id = $1`,
        [id, to],
      );
    }
  }

  const q=invoiceParams(c.req.query());
  return c.html(invoicesPanel(q,await loadInvoices(q),message));
});
