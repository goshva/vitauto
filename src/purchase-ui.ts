import {purchaseFacts,availableAnalogs,purchaseCount} from './purchase-facts.ts';
import { purchaseOrganizations, physicalSupplier } from './supplier-draft.ts';
import { actorOfId } from './selection.ts';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { guard, userIdOf } from './auth.ts';
import { problemResponse } from './problem.ts';
import { purchasePanel } from './views/purchase.ts';
import { sessionHeaders } from './internal-call.ts';

// «Новая закупка» из рабочего места снабжения (ФТ v2 п. 16).
//
// Решение заказчика (14.11.2026): «кнопка должна быть в рабочем месте снабжения и
// администратора; право вшито в роль менеджера и администратора».
//
// ПОЧЕМУ ОТДЕЛЬНАЯ ФОРМА, А НЕ КНОПКА «СОЗДАТЬ ЗАКАЗ». Заказ поставщику можно было
// создать и раньше — по отмеченным строкам, с поставщиком из строки. Но у одной
// позиции бывает ТРИ поставщика и разные цены, и выбрать «на глаз» не выйдет: цены
// менялись, а помнит их только база. Форма собирает в одном месте то, что иначе
// сверяли бы вручную: у кого брали, по какой цене, что есть на складе и чем можно
// заменить.

export const purchaseUi = new Hono();

/** Строка, для которой снабженец собирается закупать. */
async function markedLine(actorId: string): Promise<{
  id: string; nomenclature_id: string | null;
  fact_name: string | null; nomenclature: string | null; article: string | null;
} | null> {
  const r = await pool.query<{
    id: string; nomenclature_id: string | null;
    fact_name: string | null; nomenclature: string | null; article: string | null;
  }>(
    `select l.id, l.nomenclature_id, f.fact_name, n.name as nomenclature, n.article
       from line l
       join line_selection m on m.line_id = l.id and m.actor_id = $1
       left join line_fact f on f.id = l.id
       left join nomenclature n on n.id = l.nomenclature_id and n.deleted_at is null
      where not l.deleted
      order by l.order_date, l.id
      limit 1`, [actorId],
  );
  return r.rows[0] ?? null;
}

/** Панель закупки для отмеченной строки. */
export async function purchaseForm(actorId: string): Promise<string> {
  const line = await markedLine(actorId);
  if (!line) {
    return '<div id="purchase-panel" data-testid="purchase-panel">' +
      '<p class="hint-partial" data-testid="purchase-note">Отметьте строку — покажу, у кого её брали.</p></div>';
  }

  const suppliers = await pool.query<{ id: string; name: string; purchases: string }>(
    `select cp.id, cp.name,
            ${purchaseCount} as purchases
       from counterparty cp
      where ${physicalSupplier}
      order by cp.name`,
  );

  const history=line.nomenclature_id ? await purchaseFacts(line.nomenclature_id,5) : [];
  const analogs=line.nomenclature_id ? await availableAnalogs(line.nomenclature_id,5) : [];

  return purchasePanel({
    lineId: line.id,
    organizations:await purchaseOrganizations(line.id),
    title: line.nomenclature ?? line.fact_name ?? 'Позиция без номенклатуры',
    article: line.article,
    // Без номенклатуры закупать нечего: сначала опознание (K8, A1).
    identified: line.nomenclature_id !== null,
    suppliers: suppliers.rows.map((s) => ({
      id: s.id, name: s.name, purchases: Number(s.purchases),
    })),
    history: history.map(h=>({...h,number:h.receiptNumber})),
    analogs,
  });
}

// --- GET /ui/supply/new-purchase — открыть форму -------------------------------------
purchaseUi.get('/ui/supply/new-purchase', async (c) => {
  // Право вшито в роли (ФТ v2 п. 16): закупку делает менеджер и администратор.
  const noRight = guard(c, 'purchase.create');
  if (noRight) {
    return c.html(
      `<div id="purchase-panel" data-testid="purchase-panel">
        <p class="hint-partial" data-testid="purchase-denied">${noRight.message}</p>
      </div>`,
      noRight.status as 403,
    );
  }
  return c.html(await purchaseForm(actorOfId(userIdOf(c))));
});

// --- POST /ui/supply/purchase — создать закупку --------------------------------------
purchaseUi.post('/ui/supply/purchase', async (c) => {
  const noRight = guard(c, 'purchase.create');
  if (noRight) return problemResponse(c, noRight);

  const form = await c.req.parseBody();
  const supplierId = String(form.supplierId ?? '');
  const lineId = String(form.lineId ?? '');

  if (!supplierId) {
    return c.html(await purchaseForm(actorOfId(userIdOf(c))), 400);
  }

  const actorId = actorOfId(userIdOf(c));
  if (!lineId || (await markedLine(actorId))?.id !== lineId) {
    return c.html('<div id="purchase-panel">Выбор изменился. Откройте закупку заново.</div>', 409);
  }

  const { app } = await import('./server.ts');
  const res = await app.request('/supplier-orders', {
    method: 'POST',
    // Сессия, а не заголовок x-role: заголовок больше не даёт роль (см. uth.ts).
    headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
    body: JSON.stringify({ supplierId, lineId, organizationId:form.organizationId }),
  });

  if (!res.ok) {
    const problem = (await res.json()) as { message?: string };
    return c.html(
      `<div id="purchase-panel" data-testid="purchase-panel">
        <p class="hint-partial" data-testid="purchase-error">${problem.message ?? 'Закупка не создалась'}</p>
      </div>`,
      res.status as 400,
    );
  }

  const body = (await res.json()) as { number: string; lines: number };
  return c.html(
    `<div id="purchase-panel" data-testid="purchase-panel">
      <p class="hint" data-testid="purchase-done">
        Закупка <strong>${body.number}</strong> создана: строк ${body.lines}.
      </p>
    </div>`,
  );
});
