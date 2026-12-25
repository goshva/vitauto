import { matchCandidates, searchParts } from './catalog-search.ts';
import { findParts } from './part-analogs.ts';
import { uuid } from './domain/uuid.ts';
import { Hono } from 'hono';
import { pool } from './db.ts';
import { roleOf } from './auth.ts';
import { layout } from './views/html.ts';
import { lineWarningDialog, unidentifiedSummary, unidentifiedTable, type Option, type UnidentifiedRow } from './views/unidentified.ts';
import { esc } from './views/html.ts';
import { sessionHeaders } from './internal-call.ts';

// Экран неопознанных: список и привязка номенклатуры (2 маршрута).
//
// `GET /unidentified` живёт здесь как ФУНКЦИЯ, а HTML отдаёт middleware в
// `server.ts`: адрес занят API-маршрутом, и второй адрес для того же ресурса
// разошёлся бы с первым (та же причина, что у `/fleet` и `/invoices`).
//
// Правка состава заявки (количество и поля «факт») — тот же контракт, что у
// реестра строк (`PATCH /lines/{id}` + `order-grid.js`): логика правки в одном
// месте, экран лишь даёт кнопки и обновляет список. Редактирование осмысленно
// ДО связи с номенклатурой — а это ровно строки этого экрана.

export const unidentifiedUi = new Hono();

/** Позиции, ждущие опознания: строки без номенклатуры. */
export async function loadUnidentified(): Promise<UnidentifiedRow[]> {
  const r = await pool.query<{
    id: string; version: string; status: string; quantity: string | null;
    fact_name: string | null; fact_article: string | null; fact_qty: string | null;
    plate: string | null; cell: string | null; comment: string | null;
  }>(
    `select l.id, l.version::text, l.status, l.quantity::text,
            f.fact_name, f.fact_article, f.fact_qty, f.vehicle_plate as plate,
            (select code from storage_cell c where c.id = l.cell_id) as cell,
            l.comment
       from line l
       left join line_fact f on f.id = l.id
      where not l.deleted and l.nomenclature_id is null
        and (l.operation='sale' and l.process_id='happy' and l.process_step=3) is not true
      order by l.order_date, l.id`,
  );

  return r.rows.map((x) => ({
    id: x.id, version: Number(x.version), status: x.status, quantity: x.quantity,
    factName: x.fact_name, factArticle: x.fact_article, factQty: x.fact_qty,
    plate: x.plate, cell: x.cell, comment: x.comment,
  }));
}

unidentifiedUi.get('/ui/unidentified/parts', async c => {
  const anchor = uuid.safeParse(c.req.query('part'));
  if (anchor.success) return c.json(await findParts('',anchor.data));
  const query = (c.req.query('q') ?? '').trim();
  if (!query || query.length > 200) return c.json([]);
  if (query.length < 3 && c.req.query('catalog')!=='1') return c.json([]);
  const matches = await findParts(query);
  if (matches.length || query.length<3) return c.json(matches);
  const direct = await searchParts(query);
  const parts = direct.length ? direct : await matchCandidates(query, null, []);
  return c.json(parts.length ? await findParts('',undefined,parts.map(p=>p.id)) : []);
});

/** Зоны, куда можно положить опознанную позицию. */
async function loadZones(): Promise<Option[]> {
  const r = await pool.query<{ id: string; title: string }>(
    // Предопределённые зоны идут первыми (sort 1–6) — их и выбирают в обычной
    // работе. Фильтровать по `purpose` нельзя: там теперь название из схемы
    // («Мелкие детали»), а не машинный код.
    `select id, name as title from warehouse_zone
      where deleted_at is null
      order by sort, name`,
  );
  return r.rows;
}

export async function unidentifiedPanel(message?: string, messageId = 'unidentified-message', admin = false): Promise<string> {
  const [rows, zones] = await Promise.all([loadUnidentified(), loadZones()]);
  const matches = rows.length ? `<div id="matches-panel" data-testid="matches-panel"
      hx-get="/ui/unidentified/matches" hx-trigger="load, retry" hx-swap="outerHTML" hx-sync="this:drop">
    <p class="hint" role="status">Ищем совпадения в каталоге. Можно выбрать деталь вручную.</p>
    <button type="button" hidden>Повторить поиск совпадений</button>
  </div>` : '';

  return `<div id="unidentified-panel" data-testid="unidentified-panel">
    ${message ? `<p class="hint-partial" data-testid="${esc(messageId)}">${esc(message)}</p>` : ''}
    ${unidentifiedSummary(rows)}
    ${unidentifiedTable(rows, zones, admin)}
    ${matches}
  </div>`;
}

/** Страница целиком. Роль и действующее лицо приходят из маршрута (как у реестра строк). */
export async function unidentifiedPage(admin: boolean, actorId: string): Promise<string> {
  return layout({
    title: 'Неопознанные позиции',
    testId: 'page-unidentified',
    active: 'unidentified',
    body: `<p class="hint">Сюда попадают строки БЕЗ номенклатуры: пришло не то,
      что заказывали, или артикул не читается. Пока позиция не опознана, её нельзя
      ни зарезервировать, ни отгрузить. До связи с номенклатурой состав заявки
      (количество и поля «факт») правит администратор.</p>
      ${await unidentifiedPanel(undefined, 'unidentified-message', admin)}
      ${admin ? lineWarningDialog(actorId) + '<button type="button" id="restore-line-warnings" hidden>Вернуть предупреждения</button>' : ''}`,
  });
}

// --- GET /ui/unidentified/panel — фрагмент (обновление списка после правки) -----------
// Тот же адрес, что у POST bind: панель перерисовывается целиком (outerHTML), а
// правка состава заявки идёт через `PATCH /lines/{id}` (контракт реестра строк).

unidentifiedUi.get('/ui/unidentified/panel', async (c) => {
  const admin = roleOf(c) === 'admin';
  return c.html(await unidentifiedPanel(undefined, 'unidentified-message', admin));
});

// --- POST /ui/unidentified/bind — опознать позицию (K8) ------------------------------

unidentifiedUi.post('/ui/unidentified/bind', async (c) => {
  const form = await c.req.parseBody();
  const lineId = String(form.lineId ?? '');
  const nomenclatureId = String(form.nomenclatureId ?? '');
  const zoneId = String(form.zoneId ?? '');
  const admin = roleOf(c) === 'admin';

  // Делегируем ТОМУ ЖЕ адресу API, что и внешний клиент: логика сопоставления
  // остаётся в одном месте. Экран лишь передаёт запрос и перерисовывает список.
  const { app } = await import('./server.ts');
  const res = await app.request(`/lines/${lineId}/bind`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...sessionHeaders(c) },
    body: JSON.stringify({ nomenclatureId, ...(zoneId ? { zoneId } : {}) }),
  });

  if (!res.ok) {
    const problem = (await res.json()) as { message?: string };
    return c.html(await unidentifiedPanel(problem.message ?? 'Опознать не удалось', 'unidentified-message', admin), res.status as 400);
  }

  const body = (await res.json()) as { nomenclature: string };
  return c.html(await unidentifiedPanel(`Позиция опознана: ${body.nomenclature}.`, 'unidentified-message', admin));
});
