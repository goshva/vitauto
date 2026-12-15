import { routePart } from './order-scope.ts';
import type { Context } from 'hono';
import { assertNoTransfer,scheduleTransfer } from './zone-tasks.ts';
import { purchasePoint } from './card-purchase.ts';
import { incomingRequest } from './line-tasks.ts';
import { reviewProcess, warehouseCardStep } from './process-review.ts';
import { reserveManual } from './reserve.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createApi } from './api.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { notifyStatus } from './notices.ts';
import { roleOf, userIdOf } from './auth.ts';
import { actorOfId } from './selection.ts';
import { attachmentSchema, saveStepEvidence, stepFacts } from './step-evidence.ts';
import { processById } from './domain/process-map.ts';
import { uuid } from './domain/uuid.ts';
import { record } from './audit.ts';
import { canMove, neighbours } from './domain/step-move.ts';

// ШАГ ПО ПРОЦЕССУ: строка идёт ТОЛЬКО НА СЛЕДУЮЩИЙ ШАГ. Движение назад запрещено решением
// владельца: «Движение по процессу разрешено только вперёд» (DEC-OWNER-16, реестр `29` §4).
//
// ЗАЧЕМ ОТДЕЛЬНО ОТ ПЕРЕХОДОВ ПО СОСТОЯНИЯМ. Граф переходов отвечает на вопрос «допустим ли
// переход между состояниями», но у одного состояния бывает НЕСКОЛЬКО шагов: «Новый» стоит
// на шагах 1, 2 и 3 почти каждого процесса. По графу строка могла бы «перейти из нового в
// новый», перескочив шаг, — и учёт показал бы, что работа идёт, хотя её не делали.
//
// ГРАНИЦА: НА ПОСЛЕДНЕМ ШАГЕ ВПЕРЁД НЕЛЬЗЯ. Процесс на этом останавливается. Это отказ, а не
// молчаливый пропуск: оператор должен понять, почему кнопки нет.
//
// ЗАПРЕТ НАПРАВЛЕНИЯ — В СХЕМЕ ЗАПРОСА, А НЕ В ИНТЕРФЕЙСЕ: `dir` принимает единственное
// значение `next`, поэтому `prev` отклоняется валидацией (400) независимо от того, что
// нарисовал клиент. Отдельные сценарии возврата, отмены и ремонта — самостоятельные процессы.
//
// ОТДЕЛЬНЫМ МОДУЛЕМ, А НЕ В `lines-transitions.ts`: тот держит переходы по состояниям, у
// них другой источник правил (граф) против этого (карта процессов).

export const lineSteps = createApi();

lineSteps.get('/lines/step/evidence/:id', async c => {
  const id = z.string().uuid().safeParse(c.req.param('id'));
  if (!id.success) return c.notFound();
  const { rows } = await pool.query(
    `select filename, contents from step_evidence where id=$1 and contents is not null
       and (actor_id=$2 or $3='admin' or (document_title in ('Фото комплектации','Поступление (УПД)') and $3 in ('manager','storekeeper')))`, [id.data, userIdOf(c), roleOf(c)]);
  if (!rows[0]) return c.notFound();
  return new Response(new Uint8Array(rows[0].contents), { headers: {
    'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(rows[0].filename).replace(/'/g, '%27'),
  } });
});

const StepBody = z.object({
  line: z.object({ id:uuid, version:z.number().int().positive(), process:z.string(), step:z.number().int() }).optional(),
  confirmed: z.boolean().optional(),
  reserve: z.boolean().optional(),
  attachment: attachmentSchema.optional(),
  selection: z.object({ orderScope:z.string().optional(), ids: z.array(uuid).min(1), process: z.string(), step: z.number().int() }).optional(),
  dir: z.enum(['next']).describe('next — на следующий шаг; движение назад запрещено (DEC-OWNER-16)'),
});

/** Отмеченная строка вместе с её местом в процессе. */
interface MarkedStep {
  id: string;
  status: string;
  process_id: string | null;
  process_step: number | null;
  version: number;
  intake: boolean;
  operation: string;
  name: string;
}

const stepRoute = createRoute({
  method: 'post',
  path: '/lines/step',
  tags: ['lines'],
  summary: 'Сдвинуть отмеченные строки на следующий шаг их процесса',
  request: { body: { content: { 'application/json': { schema: StepBody } } } },
  responses: {
    200: { description: 'Итог сдвига', content: { 'application/json': { schema: z.object({
      processed: z.number(), total: z.number(), step: z.number(), status: z.string(),
    }) } } },
    409: { description: 'Сдвинуть нельзя: нет отметок, разные шаги или граница процесса' },
  },
});

lineSteps.openapi(stepRoute, async c => moveLines(c,c.req.valid('json')));

export async function moveLines(c:Context, input:z.infer<typeof StepBody>, versions?:Map<string,number>) {
  // Схема тела принимает единственное значение `dir = next`; запрос с `prev` отклоняется
  // валидацией (400, `validation_failed`) ДО этого кода. Направление здесь не читается
  // намеренно: читать нечего — обратного движения в контракте нет (DEC-OWNER-16).
  const { selection, attachment, line: single, confirmed, reserve } = input;
  const role = roleOf(c);
  if (single && (selection || (role !== 'admin' && role !== 'manager' && role !== 'storekeeper')))
    return problemResponse(c, new Problem(403,'single_scope','Нет права на это действие в карточке.'));
  const actorId = actorOfId(userIdOf(c));

  // ВСЁ В ОДНОЙ ТРАНЗАКЦИИ — как и у переходов по состояниям: блокировка строк держится
  // до коммита, а журнал и уведомления пишутся в неё же (находка B3 аудита).
  const client = await pool.connect();
  try {
    await client.query('begin');

    const args:unknown[] = versions ? [[...versions.keys()]] : single ? [single.id] : selection ? [actorId] : [];
    const intake = role === 'manager' || role === 'admin' ? incomingRequest(args) : 'false';
    const marked = await client.query<MarkedStep>(
      `select l.id, l.version, l.operation, ${intake} as intake, l.status, l.process_id, l.process_step,
              coalesce(f.fact_name, l.id::text) as name
         from line l
         ${versions || single ? '' : selection ? 'join line_selection s on s.line_id = l.id and s.actor_id = $1' : 'join line_mark m on m.id = l.id and m.marked'}
         left join line_fact f on f.id = l.id
        where not l.deleted ${versions ? 'and l.id=any($1::uuid[])' : single ? 'and l.id=$1' : ''}
        order by l.order_date, l.id
        for update of l${versions || single ? '' : selection ? ', s' : ', m'}`, args,
    );

    if (marked.rowCount === 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'nothing_marked',
        'Нет отмеченных строк. Отметьте строки в списке и повторите.'));
    }

    const rows = marked.rows;
    if ((await client.query("select 1 from audit_log where entity='line' and field='process_clone' and entity_id=any($1::uuid[]) limit 1",[rows.map(l=>l.id)])).rowCount)
      throw new Problem(409,'process_finished','Исходный процесс завершён. Откройте новую строку из карточки исходной.');
    if (single && (single.version !== rows[0]!.version || single.process !== rows[0]!.process_id
      || single.step !== rows[0]!.process_step)) throw new Problem(409,'version_conflict','Строка изменилась. Откройте карточку заново.');
    if (selection) {
      const expected = new Set(selection.ids);
      if (versions && rows.some(r=>versions.get(r.id)!==r.version) || expected.size !== rows.length || rows.some(r => !expected.has(r.id)
        || r.process_id !== selection.process || r.process_step !== selection.step)) {
        await client.query('rollback');
        return problemResponse(c, new Problem(409, 'selection_changed', 'Выбор или шаг изменился. Обновите список.'));
      }
    }

    // СТРОКИ ВНЕ ПРОЦЕССА СДВИГАТЬ НЕЛЬЗЯ: «следующий шаг» для них не определён, и выдумать
    // его значило бы поставить состояние, которого процесс не предусматривает.
    const outside = rows.filter((r) => !r.process_id || r.process_step === null);
    if (outside.length > 0) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'outside_process',
        `Строки вне процесса сдвигать по шагам нельзя: ${outside.map((r) => r.name).join(', ')}. `
        + 'Для них работают переходы по состояниям.'));
    }

    // ВМЕСТЕ ДВИГАЮТСЯ ТОЛЬКО СТРОКИ НА ОДНОМ ШАГЕ. Иначе «вперёд» для них значило бы разное:
    // одна ушла бы на шаг вперёд, другая на два.
    const first = rows[0]!;
    const samePoint = rows.every((r) => r.process_id === first.process_id
      && r.process_step === first.process_step);
    if (!samePoint) {
      await client.query('rollback');
      return problemResponse(c, new Problem(409, 'different_steps',
        'Отмеченные строки стоят на разных шагах или в разных процессах. '
        + 'Сдвинуть их вместе нельзя: «вперёд» для них означало бы разное.'));
    }

    const target = canMove(first.process_id, first.process_step);
    if (!target) {
      await client.query('rollback');
      const nb = neighbours(first.process_id, first.process_step);
      // Отказ только один — «процесс завершён»: обратного перехода в модели нет (DEC-OWNER-16).
      const why = `Процесс завершён: шаг ${nb.at} из ${nb.total} — последний. Дальше движения нет.`;
      return problemResponse(c, new Problem(409, 'at_boundary', why, 'dir'));
    }

    const process = first.process_id!;
    const step = processById(process)!.steps.find(s => s.n === first.process_step)!;
    const accepting = rows.every(r=>r.intake);
    // Регистрация и передача на подбор фиксируются отдельными шагами одной транзакции.
    const handoff = accepting && target.nodes.includes('M1') ? canMove(process,target.n) : null;
    if (rows.some(r=>r.intake) && !accepting)
      throw new Problem(409,'mixed_intake','Выберите заявки с действующим заказом отдельно.');
    const picking = step.nodes.includes('M9'), assembly = step.nodes.includes('K3');
    if (assembly && (role !== 'storekeeper' || !userIdOf(c)))
      throw new Problem(403,'step_role','Комплектацию подтверждает кладовщик под своей учётной записью.');
    if ((assembly || picking) && (!confirmed || reserve || (picking && attachment)))
      throw new Problem(409,'review_required',assembly ? 'Подтвердите комплектацию.' : 'Подтвердите создание задания без вложения.');
    const owner = warehouseCardStep(process,step,role);
    if (single && owner && !confirmed)
      throw new Problem(409,'review_required','Подтвердите переход по маршруту.');
    if (single && !owner && role !== 'admin' && !accepting && !picking && !assembly) {
      const point = purchasePoint(first.operation,process,step.n);
      if (role !== 'manager' || !point || point==='M13')
        throw new Problem(403,'single_scope','Этот переход недоступен менеджеру из карточки.');
      if (!confirmed || attachment || reserve)
        throw new Problem(409,'review_required','Подтвердите переход по закупке.');
    }
    if (accepting && (((single || role === 'manager') && !confirmed) || attachment || reserve))
      throw new Problem(409,'intake_required','Подтвердите приём заявки по связанному заказу клиента.');
    if (!accepting && role !== 'admin' && !step.roles.includes(role === 'mechanic' ? 'chief_mechanic' : role)) {
      throw new Problem(403, 'step_role', 'Этот шаг выполняет другая роль. Обратитесь к администратору.');
    }
    if (attachment && rows.length !== 1) throw new Problem(409, 'attachment_scope', 'Для приложения файла выберите одну строку.');
    await assertNoTransfer(client,rows.map(r=>r.id));
    const part = await routePart(client,rows.map(r=>r.id),false,selection?.orderScope);
    const files: string[] = [];
    let status = target.status;
    for (const line of rows) {
      const facts = await stepFacts(client,line.id);
      if (accepting && !facts.customer) throw new Problem(409,'missing_order','Заказ клиента больше не доступен.');
      const review = reviewProcess(process,step.n,line.status,facts);
      if (line !== rows[0] && status !== review.result)
        throw new Problem(409,'different_results','Связанные документы требуют разных статусов. Переведите строки отдельно.');
      status = review.result;
      if (review.blocks.length) throw new Problem(409,'linked_action',line.name + ' — ' + review.blocks.join(' '));
      if (review.reserve && (!single || !reserve)) throw new Problem(409,'reserve_required','Подтвердите резерв в карточке строки.');
      if (role === 'admin' && !confirmed && (single || review.warnings.length > 0))
        throw new Problem(409,'review_required','Подтвердите переход. ' + review.warnings.join(' '));
      if (review.reserve) {
        const held = await reserveManual(client,{id:line.id,name:line.name,
          nomenclature_id:facts.part ?? null,quantity:facts.qty ?? null},actorId);
        if (!held.ok) throw new Problem(409,'reserve_failed',held.reason ?? 'Не удалось создать резерв.');
      }
      const evidence = await saveStepEvidence(client, line.id, process, step.n, step.nodes, actorId, facts, attachment);
      if (attachment) files.push(...(assembly ? evidence.slice(0,1) : evidence));
      await client.query(
        `update line set status = $2, process_step = $3, version = version + $4,
                updated_at = now()
          where id = $1`,
        [line.id, review.result, target.n, review.reserve ? 0 : 1],
      );
      await scheduleTransfer(c,client,line.id,process,target.n);
      // Журнал: смена шага — не правка поля, поэтому отдельный вид действия. По нему потом
      // и видно, кто и когда двигал строку по процессу.
      await record(c, {
        entity: 'line', entityId: line.id, action: 'step',
        field: 'process_step', oldValue: String(line.process_step), newValue: String(target.n),
        details: { process, part, accepting, nodes: step.nodes, stepRoles: step.roles, evidence, confirmed, reserve:review.reserve,
          fromStatus:line.status, toStatus:review.result, warnings:review.warnings },
      }, client, {strict:true});
      if (handoff) {
        const references = await saveStepEvidence(client,line.id,process,target.n,target.nodes,actorId,facts);
        await client.query('update line set process_step=$2 where id=$1',[line.id,handoff.n]);
        await record(c, {
          entity:'line',entityId:line.id,action:'step',field:'process_step',
          oldValue:String(target.n),newValue:String(handoff.n),
          details:{process,nodes:target.nodes,automatic:true,customerOrderId:facts.customer,evidence:references},
        },client,{strict:true});
      }
      if (!selection && !single) await client.query(`update line_mark set marked = false where id = $1`, [line.id]);
      await notifyStatus(line.id, review.result, null, client, roleOf(c));
    }

    await client.query('commit');
    return c.json({
      part, processed: rows.length,
      total: marked.rowCount!,
      step: handoff?.n ?? target.n,
      files,
      status,
    }, 200);
  } catch (e) {
    await client.query('rollback');
    if (e instanceof Problem) return problemResponse(c, e);
    throw e;
  } finally {
    client.release();
  }
}
