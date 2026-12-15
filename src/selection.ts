// Разделение «глобальная бизнес-отметка» (line_mark.marked — утверждённые семантика и
// читатели не меняются) и «временный выбор действия на экране» (line_selection).
// Выбор принадлежит действующему лицу/сеансу: два пользователя (или два сеанса) не
// видят и не задевают отметки друг друга (задача E2/E3). Одна строка — один выбор:
// отметка = наличие строки; снятие = удаление строки. Операции читают тот же набор,
// что показывает панель — без второй копии правила перехода состояний.
import { incomingRequest } from './line-tasks.ts';
import { pool } from './db.ts';

// Служебный актор для пути без сессии (демо X-Role): пустые сеансы не смешиваются с вошедшими.
const PROTO_ACTOR = '00000000-0000-0000-0000-000000000001';

export interface MarkedLine { id: string; status: string; processId: string | null; processStep: number | null; }

/** Кто действует: идентификатор пользователя; без сессии — служебный актор. */
export const actorOfId = (userId: string | null): string => userId ?? PROTO_ACTOR;

/** Отметка переключателем: наличие строки выбора для лица. Возвращает новое состояние (выбрано/нет). */
export async function toggleSelection(actorId: string, lineId: string): Promise<boolean> {
  const r = await pool.query(
    `insert into line_selection (line_id, actor_id) values ($1, $2) on conflict (line_id, actor_id) do nothing`,
    [lineId, actorId],
  );
  if (r.rowCount && r.rowCount > 0) return true;
  await pool.query(`delete from line_selection where line_id = $1 and actor_id = $2`, [lineId, actorId]);
  return false;
}

/** Полный состав выбора действующего лица (панель действий, счётчик, проверка состава операции). */
export async function selectedLinesOf(actorId: string): Promise<MarkedLine[]> {
  const params:unknown[] = [actorId];
  const r = await pool.query<MarkedLine>(
    `select l.id, l.status, l.version, o.order_key as "orderKey",o.part_no as part,
       concat_ws(' · ',coalesce(f.fact_article,n.article),coalesce(f.fact_name,n.name)) as label,
       exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null) as pending,
       o."activeCount", ${incomingRequest(params)} as intake, l.process_id as "processId", l.process_step as "processStep"
       from line_selection s
       join line l on l.id = s.line_id and not l.deleted
       left join line_fact f on f.id=l.id
       left join nomenclature n on n.id=l.nomenclature_id
       join (select id,order_key,part_no,(count(*) filter(where active) over(partition by order_key,part_no))::int as "activeCount"
         from line_order_scope) o on o.id=l.id
      where s.actor_id = $1 order by l.order_date,l.id`,
    params,
  );
  return r.rows;
}

/** Снять весь выбор действующего лица (НЕ трогает глобальную бизнес-отметку других сеансов). */
export async function clearSelection(actorId: string): Promise<void> {
  await pool.query(`delete from line_selection where actor_id = $1`, [actorId]);
}