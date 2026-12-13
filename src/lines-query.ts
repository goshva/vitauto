import { taskExpression } from './line-tasks.ts';
import { pool } from './db.ts';
import { buildFilter, type LineFilters } from './lines-filters.ts';
import type { Row } from './views/lines.ts';
import type { FilterValues } from './views/filters.ts';

// Запрос строк для ЭКРАНА списка.
//
// Отдельно от `lines-filters.ts`, потому что задачи разные: там — ЧТО отбирать
// (контракт, общий с API), здесь — КАКИЕ колонки рисовать (дело экрана). Вынесено
// ещё и по размеру: `lines-ui.ts` перешёл предел 200 строк из §12 задания.

const listSql = (task = 'null::text') => `
  select v.*,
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
             join counterparty cp on cp.id = o.supplier_id and cp.deleted_at is null
            where o.deleted_at is null
              and o.nomenclature_id = (select nomenclature_id from line where id = v."id" and not deleted)) as offers,
          (select o.id from line l join supplier_offer o on o.id = l.supplier_offer_id
            where l.id = v."id" and not l.deleted) as "chosenOffer"
     from (select base.*, l.version, l.author_id as "authorId", l.process_id as "processId",
                  l.process_step as "processStep", ${task} as "taskLabel", demo.examples as "demoExamples", part.analog_code as "analogCode"
             from line_view base join line l on l.id=base.id
             left join nomenclature part on part.id=l.nomenclature_id
             left join demo_line_examples demo on demo.line_id=base.id) v
    %WHERE%
    -- Порядок задаётся номером строки, а НЕ срочностью: срочность — только метка
    -- (ФТ v2 п. 9). Иначе «срочные» обгоняли бы уже оплаченные.
    order by ${task==='null::text' ? '' : `(v."taskLabel" like 'Перемещение · %') desc,`} v."order"
    limit %LIMIT%`;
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
export function composeListQuery(operation: string, filters: FilterValues = {}, limit = 100, actorId?: string | null, taskRole?: string): { sql: string; params: unknown[] } {
  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;
  const { where, params } = buildFilter(all);
  // D02: единый порядок «SQL ↔ параметры»: слоты в SQL идут в порядке
  // условия фильтра ($1..$n) → LIMIT ($n+1) → actorId ($n+2, если задан),
  // и массив параметров строится в ТОМ ЖЕ порядке (без лишнего null и без
  // «нумеровать в конце, класть в начало»).
  const task = taskRole ? taskExpression(taskRole,params) : undefined;
  const limitSlot = params.length + 1;
  const dollar = '$';
  const actorSql = actorId != null ? `${dollar}${limitSlot + 1}` : 'null';
  const sql = listSql(task)
    .replace('%WHERE%', task ? where + ' and v."taskLabel" is not null' : where)
    .replace('%LIMIT%', `$${limitSlot}`)
    .replace('$ACTOR', actorSql);
  params.push(limit);
  if (actorId != null) params.push(actorId);
  return { sql, params };
}

export async function canonLoadRows(operation: string, filters: FilterValues = {}, limit = 100, actorId?: string | null, taskRole?: string): Promise<Record<string, unknown>[]> {
  const { sql, params } = composeListQuery(operation, filters, limit, actorId, taskRole);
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
