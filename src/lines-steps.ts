import { canConfirmCustomerReceipt, canConfirmPicking, customerReceiptStep, managerRecords } from './domain/step-move.ts';
import {applyVirtualDecision} from './virtual-buy.ts';
import {sharedStepDocument} from './domain/step-documents.ts';
import { lockOrder } from './order-scope.ts';
import { checkDispatch } from './shipment-dispatch.ts';
import type { Context } from 'hono';
import { assertNoTransfer,scheduleTransfer } from './zone-tasks.ts';
import {syncPurchase} from './mixed-receipt.ts';
import { purchasePoint } from './card-purchase.ts';
import { incomingRequest } from './line-tasks.ts';
import { reviewProcess, warehouseCardStep } from './process-review.ts';
import { reserveManual } from './reserve.ts';
import {logReserve} from './line-reservation.ts';
import { buyShortage,mixedBuySchema } from './mixed-order.ts';
import { lockNomenclatures } from './stock-moves.ts';
import { createRoute, z } from '@hono/zod-openapi';
import { createApi } from './api.ts';
import { pool } from './db.ts';
import { Problem, problemResponse } from './problem.ts';
import { notifyStatus } from './notices.ts';
import { roleOf, userIdOf, actorOf } from './auth.ts';
import { actorOfId } from './selection.ts';
import { checkLineOrderAuthor } from './domain/document-rights.ts';
import { attachmentSchema, batchFacts, saveStepEvidence, stepFacts } from './step-evidence.ts';
import { processById } from './domain/process-map.ts';
import { uuid } from './domain/uuid.ts';
import { record } from './audit.ts';
import { canMove, neighbours, stepAt } from './domain/step-move.ts';

// Строка идёт на следующий применимый шаг своей ветки. Движение назад запрещено решением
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
    `select f.filename,f.contents from step_evidence e
       join step_evidence f on f.id=case when e.reference like 'evidence:%' then substr(e.reference,10)::uuid else e.id end
        and f.actor_id=e.actor_id and f.document_title=e.document_title
      where e.id=$1 and f.contents is not null
       and (e.actor_id=$2 or $3='admin' or (e.document_title in ('Фото комплектации','Поступление (УПД)') and $3 in ('manager','storekeeper')))`, [id.data, userIdOf(c), roleOf(c)]);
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
  customerReceipt: z.object({
    received:z.literal(true), method:z.enum(['Телефон','Электронная почта','Мессенджер','Лично','Подписанный документ']).optional(),
    comment:z.string().trim().max(500).optional(),
  }).optional(),
  reserve: z.boolean().optional(),
  virtualDecision:z.enum(['submit','approve']).optional(),
  mixedBuy:mixedBuySchema.optional(),
  attachment: attachmentSchema.optional(),
  selection: z.object({ versions:z.array(z.number().int().positive()).optional(), receiptShipment:uuid.optional(), orderScope:z.string().optional(), ids: z.array(uuid).min(1), process: z.string(), step: z.number().int() }).optional(),
  dir: z.enum(['next']).describe('next — на следующий шаг; движение назад запрещено (DEC-OWNER-16)'),
});

/** Отмеченная строка вместе с её местом в процессе. */
interface MarkedStep {
  id: string;
  status: string;
  process_id: string | null;
  process_step: number | null;
  version: number;
  nomenclature_id:string|null;
  shipment_doc_id:string|null;
  customer_id:string|null;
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
  if (role==='mechanic' && (!single || selection || versions)) return problemResponse(c,new Problem(403,'step_role','Откройте карточку работы.'));
  if (single && (selection || (role !== 'admin' && role !== 'manager' && role !== 'storekeeper' && role !== 'mechanic')))
    return problemResponse(c, new Problem(403,'single_scope','Нет права на это действие в карточке.'));
  const actorId = actorOfId(userIdOf(c));

  // ВСЁ В ОДНОЙ ТРАНЗАКЦИИ — как и у переходов по состояниям: блокировка строк держится
  // до коммита, а журнал и уведомления пишутся в неё же (находка B3 аудита).
  const client = await pool.connect();
  try {
    await client.query('begin');
    if (input.mixedBuy) {
      if (!single || !confirmed || attachment || !['manager','admin'].includes(role))
        throw new Problem(409,'mixed_confirmation','Подтвердите закупку в карточке строки.');
      await client.query("select pg_advisory_xact_lock(hashtext('supplier-order-number'))");
    }

    const args:unknown[] = versions ? [[...versions.keys()]] : single ? [single.id] : selection ? [actorId] : [];
    const intake = role === 'manager' || role === 'admin' ? incomingRequest(args) : 'false';
    const marked = await client.query<MarkedStep>(
      `select l.id, l.version, l.operation, l.nomenclature_id, l.shipment_doc_id, l.customer_id, ${intake} as intake, l.status, l.process_id, l.process_step,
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
      const shown=selection.versions;
      const snapshot=versions ?? (shown && new Map(selection.ids.map((id,i)=>[id,shown[i]])));
      if ((shown && shown.length!==selection.ids.length) || (snapshot && rows.some(r=>snapshot.get(r.id)!==r.version))
        || expected.size!==selection.ids.length || expected.size !== rows.length || rows.some(r => !expected.has(r.id)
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

    let target = canMove(first.process_id, first.process_step);
    if (!target) {
      await client.query('rollback');
      const nb = neighbours(first.process_id, first.process_step);
      // Отказ только один — «процесс завершён»: обратного перехода в модели нет (DEC-OWNER-16).
      const why = `Процесс завершён: шаг ${nb.at} из ${nb.total} — последний. Дальше движения нет.`;
      return problemResponse(c, new Problem(409, 'at_boundary', why, 'dir'));
    }

    const process = first.process_id!;
    const step = processById(process)!.steps.find(s => s.n === first.process_step)!;
    const receivingByClient=customerReceiptStep(process,step.n);
    const group=!!selection && !single;
    if (group && (reserve || receivingByClient) && !versions && !selection.versions)
      throw new Problem(409,'selection_changed','Обновите список и подтвердите актуальный состав.');
    if (group && reserve) {
      if (!confirmed || !step.nodes.includes('M2') || !target.nodes.includes('M3') ||
          !['manager','admin'].includes(role) || rows.some(l=>l.operation!=='sale'))
        throw new Problem(409,'reserve_required','Подтвердите резерв выбранных позиций на M2.');
    }
    if (receivingByClient) {
      if (!canConfirmCustomerReceipt(role) || !userIdOf(c))
        throw new Problem(403,'step_role','Получение клиентом отмечает менеджер или администратор.');
      if ((!single && !group) || !confirmed || !input.customerReceipt || attachment || reserve || first.operation!=='sale')
        throw new Problem(409,'review_required','Подтвердите получение клиентом.');
      if (group && (!selection.receiptShipment || rows.some(l=>l.operation!=='sale' ||
          l.shipment_doc_id!==selection.receiptShipment || l.customer_id!==first.customer_id)))
        throw new Problem(409,'shipment_changed','Выберите строки одного клиента и одной ведомости.');
    } else if (input.customerReceipt) throw new Problem(409,'wrong_step','Строка уже не на этапе получения.');
    if (step.nodes.includes('M12') && target.nodes.includes('K5')) {
      if (!['manager','admin'].includes(role) || !userIdOf(c))
        throw new Problem(403,'step_role','Передать ведомость кладовщику может менеджер или администратор.');
      if (!confirmed || attachment || reserve)
        throw new Problem(409,'review_required','Подтвердите передачу сформированной ведомости.');
      await checkDispatch(client,rows.map(l=>l.id),'M12');
    }
    const accepting = rows.every(r=>r.intake);
    // Регистрация и передача на подбор фиксируются отдельными шагами одной транзакции.
    const handoff = accepting && target.nodes.includes('M1') ? canMove(process,target.n) : null;
    if (rows.some(r=>r.intake) && !accepting)
      throw new Problem(409,'mixed_intake','Выберите заявки с действующим заказом отдельно.');
    const picking = step.nodes.includes('M9'), assembly = step.nodes.includes('K3');
    if (assembly && (!canConfirmPicking(role) || !userIdOf(c)))
      throw new Problem(403,'step_role','Комплектацию подтверждает кладовщик или администратор под своей учётной записью.');
    if ((assembly || picking) && (!confirmed || reserve || (picking && attachment)))
      throw new Problem(409,'review_required',assembly ? 'Подтвердите комплектацию.' : 'Подтвердите создание задания без вложения.');
    const owner = warehouseCardStep(process,step,role);
    if (single && owner && !confirmed)
      throw new Problem(409,'review_required','Подтвердите переход по маршруту.');
    if (single && !owner && role !== 'admin' && !accepting && !picking && !assembly) {
      if (role !== 'manager' || !purchasePoint(first.operation,process,step.n))
        throw new Problem(403,'single_scope','Этот переход недоступен менеджеру из карточки.');
      if (!confirmed || attachment || reserve)
        throw new Problem(409,'review_required','Подтвердите переход по закупке.');
    }
    if (accepting && (((single || role === 'manager') && !confirmed) || attachment || reserve))
      throw new Problem(409,'intake_required','Подтвердите приём заявки по связанному заказу клиента.');
    if (!(role==='manager' && managerRecords(step.nodes)) && !receivingByClient && !accepting && role !== 'admin' && !step.roles.includes(role === 'mechanic' ? 'chief_mechanic' : role)) {
      throw new Problem(403, 'step_role', 'Этот шаг выполняет другая роль. Обратитесь к администратору.');
    }
    const shared=!!attachment && rows.length>1;
    if (shared && (!selection || !selection.versions || !confirmed || !sharedStepDocument(process,step.nodes) ||
        rows.some(l=>l.customer_id!==first.customer_id || l.shipment_doc_id!==first.shipment_doc_id)))
      throw new Problem(409,'attachment_scope','Общий документ допустим только для подтверждённого выбора одного клиента и одной ведомости на M19 возврата или M15 отмены закупки.');
    await assertNoTransfer(client,rows.map(r=>r.id));
    const orderKey = await lockOrder(client,rows.map(r=>r.id),selection?.orderScope);
    // Право ПО АВТОРУ ЗАКАЗА (W1-02): шаг двигает коммерческое состояние строки.
    // До первого изменения; отказ по любой строке срывает весь пакет (ФТ §2).
    if(actorOf(c).role==='manager') for (const r of rows) {
      const denial = await checkLineOrderAuthor(client, actorOf(c), r.id);
      if (denial) {
        await client.query('rollback');
        return problemResponse(c, denial);
      }
    }
    if(input.virtualDecision){
      if(!group || !selection.versions || !confirmed || process!=='virtual_buy' || !step.nodes.includes('M13') ||
          attachment || reserve || input.customerReceipt || input.mixedBuy)
        throw new Problem(409,'virtual_scope','Подтвердите выбранные строки виртуальной закупки на M13.');
      for(const row of rows) await applyVirtualDecision(c,client,row.id,{
        decision:input.virtualDecision,version:row.version,confirmed:true,comment:''
      },true);
      await client.query('commit');
      const sent=input.virtualDecision==='submit';
      return c.json({orderKey,processed:rows.length,total:rows.length,completed:sent?0:rows.length,
        step:sent?step.n:target.n,status:sent?first.status:target.status,files:[]},200);
    }
    if(group && (reserve || process==='mixed_order'))
      await lockNomenclatures(client,rows.flatMap(l=>l.nomenclature_id?[l.nomenclature_id]:[]));
    const files: string[] = [];
    let status = target.status;
    let mixedOrder;
    // На первых шагах happy строки уже заблокированы и не меняют остатки друг друга.
    // Для складских шагов важны изменения предыдущих строк в этой же транзакции.
    const initialFacts = process === 'happy' && step.n <= 3 && rows.length > 1
      ? new Map((await batchFacts(client, rows.map(line => line.id))).map(f => [f.id, f]))
      : undefined;
    for (const line of rows) {
      if (!group && process==='mixed_order' && line.operation==='sale' && line.nomenclature_id &&
          step.nodes.some(n=>['M2','P2','K2','M3','M8','M9'].includes(n)))
        await lockNomenclatures(client,[line.nomenclature_id]);
      const facts = initialFacts?.get(line.id) ?? await stepFacts(client,line.id);
      if(process==='stock' && step.nodes.includes('M3') && Number(facts.held)!==Number(facts.qty))
        throw new Problem(409,'reserve_changed','Перед комплектацией проверьте резерв строки.');
      if (accepting && !facts.customer) throw new Problem(409,'missing_order','Заказ клиента больше не доступен.');
      const review = reviewProcess(process,step.n,line.status,facts);
      if (group && review.mixed)
        throw new Problem(409,'mixed_route','При нехватке товара оформите закупку в карточке строки.');
      if (review.next && review.next.n!==target.n) {
        const toPicking=group && line===first && step.nodes.includes('M3') && review.next.nodes.includes('M9');
        if (process!=='mixed_order' || (!single && !toPicking) || !confirmed)
          throw new Problem(409,'mixed_route','Подтвердите переход в карточке строки смешанного заказа.');
        const destination=stepAt(process,review.next.n);
        if (!destination || destination.n<=step.n) throw new Problem(409,'mixed_route','Проверьте маршрут.');
        target=destination;
      }
      if (line !== rows[0] && status !== review.result)
        throw new Problem(409,'different_results','Связанные документы требуют разных статусов. Переведите строки отдельно.');
      status = review.result;
      if (review.blocks.length) throw new Problem(409,'linked_action',line.name + ' — ' + review.blocks.join(' '));
      if (review.reserve && ((!single && !group) || !reserve)) throw new Problem(409,'reserve_required','Подтвердите резерв перед переходом.');
      if (role === 'admin' && !confirmed && (single || review.warnings.length > 0))
        throw new Problem(409,'review_required','Подтвердите переход. ' + review.warnings.join(' '));
      if (input.mixedBuy) {
        const m=review.mixed;
        if (!m || m.existing || m.stock!==input.mixedBuy.stock || m.buy!==input.mixedBuy.buy ||
            !!reserve!==review.reserve || !facts.part || !facts.qty)
          throw new Problem(409,'stock_changed','Изменились остаток или закупка. Обновите карточку.');
        mixedOrder=await buyShortage(client,c,actorId,line.id,facts.part,facts.qty,input.mixedBuy);
      } else if (review.mixed && !review.mixed.existing) {
        throw new Problem(409,'mixed_required','Выберите поставщика для недостающего количества в карточке строки.');
      } else if (review.reserve) {
        const held = await reserveManual(client,{id:line.id,name:line.name,
          nomenclature_id:facts.part ?? null,quantity:facts.qty ?? null},actorId);
        if (!held.ok) throw new Problem(409,'reserve_failed',held.reason ?? 'Не удалось создать резерв.');
        await logReserve(c,client,line.id,0,held.reservedQty,'Поставлен резерв на M3');
      }
      const evidence = await saveStepEvidence(client, line.id, process, step.n, step.nodes, actorId, facts, attachment,
        shared ? files[0] : undefined);
      if (attachment && (!shared || !files.length)) files.push(...(assembly ? evidence.slice(0,1) : evidence));
      await client.query(
        `update line set status = $2, process_step = $3, version = version + $4,
                updated_at = now()
          where id = $1`,
        [line.id, review.result, target.n, review.reserve ? 0 : 1],
      );
      if (process==='mixed_order' && Number(facts.parts)===1 && target.nodes.some(n=>['K1','K2','M8'].includes(n)))
        await syncPurchase(client,c,line.id,step.n,target.n);
      await scheduleTransfer(c,client,line.id,process,target.n);
      // Журнал: смена шага — не правка поля, поэтому отдельный вид действия. По нему потом
      // и видно, кто и когда двигал строку по процессу.
      await record(c, {
        entity: 'line', entityId: line.id, action: 'step',
        field: 'process_step', oldValue: String(line.process_step), newValue: String(target.n),
        comment:role!=='admin' ? undefined
          : receivingByClient ? 'Администратор отметил получение товара клиентом на N2a.'
          : assembly ? 'Администратор подтвердил комплектацию K3.' : undefined,
        details: { process, orderKey, accepting, nodes: step.nodes, stepRoles: step.roles, evidence, confirmed, reserve:review.reserve,
          customerReceipt:receivingByClient ? {...input.customerReceipt,shipment:facts.shipment,quantity:facts.qty} : undefined,
          fromStatus:line.status, toStatus:review.result, warnings:review.warnings,mixedOrder },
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

    if (selection && !versions) {
      await client.query('delete from line_selection where actor_id=$1 and line_id=any($2::uuid[])',
        [actorId, rows.map(r => r.id)]);
    }
    await client.query('commit');
    return c.json({
      orderKey, completed: ['closed','cancelled','refused'].includes(status) ? rows.length : 0, processed: rows.length,
      total: marked.rowCount!,
      step: handoff?.n ?? target.n,
      mixedOrder,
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
