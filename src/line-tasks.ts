import { customerReceiptStep,managerRecords } from './domain/step-move.ts';
import { paymentStage } from './payment-stage.ts';
import {linkedPurchase} from './mixed-receipt.ts';
import { PROCESSES } from './domain/process-map.ts';
import { pool } from './db.ts';
import { finalSql } from './domain/final-line.ts';

// Ответственный определяется текущим узлом, даже если соседние шаги имеют тот же статус.
export function roleSteps(role: string) {
  const owner = role === 'mechanic' ? 'chief_mechanic' : role;
  const labels: Record<string,string> = {};
  for (const p of PROCESSES) for (const step of p.steps) {
    if (owner==='admin' && step.nodes.includes('M15') && customerReceiptStep(p.id,step.n-1)) {
      labels[p.id+'/'+step.n]='M15 · Контроль подписанных документов';
      continue;
    }
    if (customerReceiptStep(p.id,step.n)) {
      if (owner==='manager') labels[p.id+'/'+step.n]='N2a · Подтвердить получение клиентом';
      continue;
    }
    if (owner==='manager' && managerRecords(step.nodes)) {
      labels[p.id+'/'+step.n]=step.nodes.join(' + ')+' · '+step.titles.join(' / ');
      continue;
    }
    const index = step.roles.indexOf(owner);
    if (index < 0) continue;
    const shared = step.nodes.length === step.roles.length;
    const code = shared ? step.nodes[index] : step.nodes.join(' + ');
    const title = shared ? step.titles[index] : step.titles.join(' / ');
    labels[p.id+'/'+step.n] = code+' · '+title;
  }
  return labels;
}

// Клиент передал заявку. Для автоматической регистрации на M1 нужен действующий заказ клиента.
const intakeRoutes = PROCESSES.filter(p => p.steps[0]?.nodes.includes('N1')
  && p.steps[1]?.nodes.includes('M1') && p.steps[1].roles.includes('manager')
  && p.steps[2]?.nodes.includes('M2') && p.steps[2].status === 'new').map(p=>p.id);

export function incomingRequest(params:unknown[]) {
  const slot = params.push(intakeRoutes);
  return `(l.operation='sale' and l.status='new' and l.process_step in (1,2)
    and l.process_id=any($${slot}::text[]) and exists (
      select 1 from customer_order co where co.id=l.customer_order_id and co.deleted_at is null))`;
}

// Возврат меняет исполнителя на M13 без движения назад по маршруту.
export const latestReview = `select a.new_value as decision,a.comment
  from audit_log a where a.entity='line' and a.entity_id=l.id
    and a.field='virtual_review' and a.at>=l.created_at
  order by a.at desc,a.id desc limit 1`;

// Роль передаёт сервер из сессии. Права на действия проверяются отдельно.
export function taskExpression(role:string, params:unknown[]) {
  const slot = params.push(JSON.stringify(roleSteps(role)));
  const admin = role === 'admin';
  const identify = admin || role === 'storekeeper';
  const decision = `(select decision from (${latestReview}) review)`;
  const review = admin ? `case when ${decision}='return' then null else 'M13 → A3 · Подтвердить закупку' end`
    : role==='manager' ? `case ${decision} when 'submit' then null
      when 'return' then 'M13 · Исправить и передать повторно'
      else 'M13 · Передать администратору' end` : 'null';
  return `case
    when l.deleted or ${finalSql()} then null
    when ${linkedPurchase} then null
    when l.process_id='mixed_order' and l.operation='sale' and l.process_step=9 and l.receipt_id is null
      then ${role==='manager'?"'Ожидание поставки'":identify?"'K1 · Принять закупочную часть по УПД'":'null'}
    ${role==='mechanic' ? "when exists(select 1 from mechanic_task mt where mt.line_id=l.id) then 'Запланировать работы'" : ''}
    when exists(select 1 from zone_task t where t.line_id=l.id and t.done_at is null)
      then ${role==='storekeeper' ? `(select case when t.seen_at is null then 'Перемещение · Просмотреть' else 'Перемещение · Выполнить' end
        from zone_task t where t.line_id=l.id and t.done_at is null)` : 'null'}
    ${admin ? "when l.process_id is null or l.process_step is null then 'Назначить процесс'" : ''}
    ${identify ? `when l.zone_id='99999999-9999-9999-9999-999999999904' and l.nomenclature_id is null
      then '${admin ? 'A1 · Опознать позицию' : 'K8 · Розыск позиции'}'` : ''}
    when l.process_id='virtual_buy' and l.process_step=4 and l.status='ordered' then ${review}
    when exists (select 1 from step_evidence e where e.line_id=l.id
      and e.process_id=l.process_id and e.process_step=l.process_step) then null
    ${admin || role === 'manager' ? "when " + incomingRequest(params) + " then case when l.process_step=1 then 'N1 → M2 · Принять заявку' else 'M1 → M2 · Завершить регистрацию' end" : ''}
    ${role==='manager' ? `when (${paymentStage})='P1' and exists (
      select 1 from supplier_order so where so.id=l.supplier_order_id and so.deleted_at is null
      and so.status in ('new','confirmed')) then 'P1 · Проверить заказ и счёт поставщика'` : ''}
    else $${slot}::jsonb ->> (l.process_id || '/' || l.process_step::text) end`;
}

export async function taskCounts(role:string) {
  const params: unknown[] = [];
  const expr = taskExpression(role,params);
  const {rows} = await pool.query<{sale:number;purchase:number}>(`
    select count(*) filter(where operation='sale')::int sale,
           count(*) filter(where operation='purchase')::int purchase
      from line l where not l.deleted and (${expr}) is not null`,params);
  return rows[0]!;
}
