import { taskExpression } from './line-tasks.ts';
import { lineStock } from './line-reservation.ts';
import { pool } from './db.ts';
import { buildFilter, type LineFilters } from './lines-filters.ts';
import type { Row } from './views/lines.ts';
import type { FilterValues } from './views/filters.ts';

// Запрос строк для ЭКРАНА списка.
//
// Отдельно от `lines-filters.ts`, потому что задачи разные: там — ЧТО отбирать
// (контракт, общий с API), здесь — КАКИЕ колонки рисовать (дело экрана). Вынесено
// ещё и по размеру: `lines-ui.ts` перешёл предел 200 строк из §12 задания.

// Нумерацию и размер заказа считаем по узким строкам до фильтрации.
// Склад, услуги и предложения присоединяем только к видимой части списка.
const listSql = (task = 'null::text', extended = false) => `
  with grouped as materialized (
    select l.id, l.operation, l.status, l.internal_order_number as "internalOrderNumber",
           f.client_order_number as "clientOrderNumber", l.version, (select co.author_id from customer_order co where co.id=l.customer_order_id and co.deleted_at is null) as "authorId",
           l.process_id as "processId", l.process_step as "processStep",
           row_number() over(order by l.order_date,l.id) as "order",
           grp.order_key as "orderKey",
           grp.order_key as "orderGroup", count(*) over (partition by grp.order_key) as "orderSize",
           ${task} as "taskLabel"
    from line l left join line_fact f on f.id=l.id
    join line_order_scope grp on grp.id=l.id
    where not l.deleted
  ), page as materialized (
    select v.id,v."orderGroup",v."orderSize",v.version,v."authorId",v."processId",v."processStep",v."taskLabel",
           ${task==='null::text' ? 'false' : `bool_or(v."taskLabel" like 'Перемещение · %') over (partition by v."orderGroup")`} as priority,
           -- Список идёт от САМОГО БОЛЬШЕГО «№ п/п» (сначала новые): ключ группы — max,
           -- иначе группы заказов разошлись бы по возрастанию.
           max(v."order") over (partition by v."orderGroup") as first_row
    from ${extended ? `(select base.*,g."orderKey",g."orderGroup",g."orderSize",g.version,g."authorId",g."processId",g."processStep",g."taskLabel"
      from grouped g join line_view base on base.id=g.id)` : 'grouped'} v
    %WHERE%
    order by priority desc,first_row desc,v."order" desc
    limit %LIMIT%
  )
  select base.*, l.service_category_id as "categoryId", category.name as "categoryName", l.shipment_doc_id as "shipmentDocId", l.planned_shipment_date::text as "plannedShipmentDate",
       l.planned_shipment_number as "plannedShipmentNumber", a."customerPaid",a."supplierPaid", (select to_order from line where id=v.id) as "toOrder", v."orderGroup",v."orderSize",v.version,v."authorId",v."processId",v."processStep",v."taskLabel",
         ${lineStock('base')},
         demo.examples as "demoExamples", part.analog_code as "analogCode",
         (l.operation='sale' and l.status in ('new','in_work','ordered') and l.supplier_order_id is null
           and part.kind='good' and not part.inactive and part.deleted_at is null) as "canAddOffer",
         -- E2: отметка ВЫБРАНА ДЕЙСТВУЮЩИМ ЛИЦОМ (line_selection), а не глобальная
         -- бизнес-отметка (line_mark.marked — семантику не трогаем). Два сеанса не смешиваются.
         -- EXISTS (а не coalesce(line_id, false)): подзапрос возвращает uuid, и COALESCE
         -- uuid/boolean PostgreSQL не согласует (SQLSTATE 42804). EXISTS даёт boolean
         -- наличия записи выбора для лица.
         exists (select 1 from line_selection ls
                  where ls.line_id = v."id" and ls.actor_id = $ACTOR) as "actorMarked",
         -- Варианты поставки (ФТ v2 п. 12): поле выбора — В САМОЙ СТРОКЕ, как и
         -- требует ФТ, а не за кнопкой «показать варианты».
         --
         -- Связь идёт через таблицу line: в представлении нет nomenclature_id, а
         -- пересобирать его ради одного поля — дороже, чем один подзапрос.
         (select json_agg(json_build_object(
                    'id', o.id, 'supplier', cp.name, 'price', o.price::text,
                    'days', o.delivery_days)
                  order by o.delivery_days nulls last, o.price)
             from supplier_offer o
             join counterparty cp on cp.id = o.supplier_id and cp.is_supplier and not cp.inactive and cp.deleted_at is null
            where o.deleted_at is null
              and o.nomenclature_id = (select nomenclature_id from line where id = v."id" and not deleted)) as offers,
          (select o.id from line l join supplier_offer o on o.id = l.supplier_offer_id
            where l.id = v."id" and not l.deleted) as "chosenOffer"
     from page v join line_view base on base.id=v.id left join line_allocations a on a.line_id=v.id
     join line l on l.id=v.id
     left join service_kind category on category.id=l.service_category_id
     left join nomenclature part on part.id=l.nomenclature_id
     left join demo_line_examples demo on demo.line_id=v.id
     order by v.priority desc,v.first_row desc,base."order" desc`;
export const LIST_SQL = listSql();

/**
 * Строки списка с отбором по каждому полю (ФТ v2 п. 14).
 *
 * Условия собирает `buildFilter` — тот же, что и в API. Две копии правил отбора
 * разошлись бы, и экран показывал бы не то, что отдаёт API на том же адресе.
 *
 * `where` из `buildFilter` НИКОГДА не пуст: условие по операции там обязательное.
 * Поэтому подстановка простая — без ветки «а если отбора нет».
 */
// GATE E/H: каноническая загрузка полной строки view (58 колонок проекции; один
// пакетный запрос, без N+1 (E.4)). Композиция SQL+параметры — один источник правды
// (composeListQuery ниже): дублированная копия loadRows в 10.19-04 потеряла «$» в
// LIMIT-заполнителе (%LIMIT% → «limit N» литералом при values N+1) и уронила
// GET /lines после входа HTTP 500 «bind message supplies N+1 parameters, but
// prepared statement requires N». Возвращаемое значение помощника проверяется
// тестом tests/lines/query-param-consistency (матрица ветвей + падающая реплика
// исходной версии).
export function composeListQuery(operation: string, filters: FilterValues = {}, limit = 100, actorId?: string | null, taskRole?: string, queueIds?:string[]): { sql: string; params: unknown[] } {
  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;
  const filter = buildFilter(all);
  const params = filter.params;
  if (filters.queue) filter.where+=' and v.id=any($'+params.push(queueIds ?? [])+'::uuid[])';
  let where = actorId && filters.marked !== undefined
    ? filter.where.replace(/marked = (true|false)/, 'exists (select 1 from line_selection chosen where chosen.line_id=v.id and chosen.actor_id=$ACTOR) = $1')
    : filter.where;
  // D02: единый порядок «SQL ↔ параметры»: слоты в SQL идут в порядке
  // условия фильтра ($1..$n) → LIMIT ($n+1) → actorId ($n+2, если задан),
  // и массив параметров строится в ТОМ ЖЕ порядке (без лишнего null и без
  // «нумеровать в конце, класть в начало»).
  if (filters.orderKey) {
    where += ' and v."orderKey"=$'+params.push(filters.orderKey);
  }
  const task = taskRole ? taskExpression(taskRole,params) : undefined;
  const limitSlot = params.length + 1;
  const dollar = '$';
  const actorSql = actorId != null ? `${dollar}${limitSlot + 1}` : 'null';
  const extended = Object.keys(filters).some(key => !['view','tasks','queue','orderKey','number','clientNumber','status'].includes(key));
  const sql = listSql(task, extended)
    .replace('%WHERE%', task ? where + ' and v."taskLabel" is not null' : where)
    .replace('%LIMIT%', `$${limitSlot}`)
    .replaceAll('$ACTOR', actorSql);
  params.push(filters.orderKey || filters.marked==='true' ? null : limit);
  if (actorId != null) params.push(actorId);
  return { sql, params };
}

export async function canonLoadRows(operation: string, filters: FilterValues = {}, limit = 100, actorId?: string | null, taskRole?: string, queueIds?:string[]): Promise<Record<string, unknown>[]> {
  const { sql, params } = composeListQuery(operation, filters, limit, actorId, taskRole,queueIds);
  const r = await pool.query<Record<string, unknown>>(sql, params);
  return r.rows;
}

export async function loadRows(
  operation: string,
  filters: FilterValues = {},
  limit = 100,
  actorId?: string | null,
  taskRole?: string,
): Promise<Row[]> {
  const { sql, params } = composeListQuery(operation, filters, limit, actorId, taskRole);
  const r = await pool.query<Row>(sql, params);
  return r.rows;
}
