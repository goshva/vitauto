import { pool } from './db.ts';
import {supplyError} from './mixed-receipt.ts';
import { finalLine } from './domain/final-line.ts';
import { processById } from './domain/process-map.ts';
import { taskExpression } from './line-tasks.ts';
import { batchFacts } from './step-evidence.ts';
import { reviewProcess } from './process-review.ts';
import { stepAt, customerReceiptStep } from './domain/step-move.ts';

export const staff = ['admin','manager','storekeeper','mechanic'] as const;
type Role = typeof staff[number];
type Source = {
  id:string; process:string|null; step:number|null; status:string; operation:string;
  priced:boolean|null; key:string|null; number:string; delivery:string|null;
} & Record<Role,string|null>;
export type Work = Source & { roles:Role[]; kind:'ready'|'blocked'|'waiting'|'done'; reason:string; managerWait?:boolean;
  cause?:'delivery'|'error' };
type Facts = Record<string,string|null>;

// Одно перемещение требует действия кладовщика, а менеджер ждёт на своём шаге.
export function roleWork(line:Work,role:Role):Work {
  if (role!=='manager' || !line.managerWait) return line;
  return {...line,kind:'waiting',manager:'Ожидание кладовщика',reason:'Кладовщик должен завершить перемещение товара.'};
}

function classify(l:Source, f:Facts):Pick<Work,'kind'|'reason'|'cause'> {
  const step=l.process && l.step ? stepAt(l.process,l.step) : null;
  const has=(node:string)=>step?.nodes.includes(node);
  if (finalLine(l.status,l.process,l.step))
    return {kind:'done',reason:''};
  if (step && !staff.some(r=>l[r]) && !has('P1')) return {kind:'done',reason:''};
  if (!step) return {kind:'blocked',reason:'Назначить процесс и шаг'};
  if (l.process==='mixed_order' && l.operation==='sale' && (has('K1') || has('P2')) && f.posted!=='true') {
    const issue=f.pending==='true'?'Ошибочное перемещение до приёмки':
      !f.supplier || f.supplier_state==='cancelled'?'Проверьте заказ поставщику':supplyError(f);
    if(issue) return {kind:'blocked',cause:'error',reason:'Заблокировано из-за ошибки · '+issue};
    return {kind:'waiting',cause:'delivery',reason:'В ожидании поставки · '+Number(f.buy)+' ед. · В резерве '+Number(f.held)+' из '+Number(f.qty)};
  }
  if (f.pending==='true') return {kind:'ready',reason:l.storekeeper || 'Завершить перемещение'};
  const review=reviewProcess(l.process,l.step,l.status,f);
  if (review.waitingLine || (review.shortage && f.child_order))
    return {kind:'waiting',cause:'delivery',reason:'Ожидается поступление закупочной части заказа'};
  const check=review.blocks[0];
  const action=l.manager || l.storekeeper || l.mechanic || l.admin || step.titles.join(' / ');
  if (check && l.process==='mixed_order' && l.operation==='sale' && (has('K2') || has('M8') || has('M9')))
    return {kind:'blocked',cause:'error',reason:'Заблокировано из-за ошибки · '+check};
  if (l.operation==='sale' && l.delivery && Number(f.held)<Number(f.qty)
      && step.nodes.some(n=>['M3','M8','M9','K3','M11','M12','P2'].includes(n)))
    return {kind:'waiting',cause:'delivery',reason:'Ожидается поставка · '+l.delivery};
  if (has('P2') && f.posted!=='true' && f.supplier_state!=='received' && f.supplier_state!=='cancelled')
    return {kind:'waiting',cause:'delivery',reason:'Ожидается поставка'+(f.order_number?' · '+f.order_number:'')};
  if (customerReceiptStep(l.process,l.step) && !check)
    return {kind:'waiting',reason:'Ожидается подтверждение получения клиентом'};
  if (l.process==='virtual_buy' && has('M13')) {
    if (!f.item || !f.vendor || !(Number(f.qty)>0) || !l.priced)
      return {kind:'blocked',reason:'Проверить товар, поставщика, количество и себестоимость'};
    return {kind:'ready',reason:l.admin || action};
  }
  if (check && !(has('K5') && l.status==='ready_to_ship' && f.shipment_state==='new'))
    return {kind:'blocked',reason:check};
  return {kind:'ready',reason:action};
}

export async function processLoad():Promise<Work[]> {
  const params:unknown[]=[];
  const tasks=staff.map(r=>taskExpression(r,params)+' as '+r).join(', ');
  const {rows}=await pool.query<Source>(`select l.id,l.process_id as process,l.process_step as step,
    l.status,l.operation,o.order_key as key,l.cost_price>0 as priced,
    coalesce(case when l.operation='purchase' then so.number end,co.number,l.internal_order_number,'Без номера') as number,
    case when l.operation='sale' then (
      select string_agg(distinct s.number,', ' order by s.number)
      from line b join supplier_order s on s.id=b.supplier_order_id
      left join receipt r on r.id=b.receipt_id and r.deleted_at is null
      where (b.parent_line_id=l.id and b.operation='purchase' or b.id=l.id and not exists (
        select 1 from line x where x.parent_line_id=l.id and x.operation='purchase'
          and x.supplier_order_id=b.supplier_order_id and x.nomenclature_id=l.nomenclature_id and not x.deleted))
        and not b.deleted and b.nomenclature_id=l.nomenclature_id and b.status not in ('closed','cancelled','refused')
        and s.deleted_at is null and s.status not in ('received','cancelled') and r.posted is not true
        and b.quantity>coalesce((select sum(quantity) from stock_move where line_id=b.id and kind='receipt'),0)
    ) end as delivery, ${tasks}
    from line l left join line_order_scope o on o.id=l.id
    left join customer_order co on co.id=l.customer_order_id
    left join supplier_order so on so.id=l.supplier_order_id
    where not l.deleted order by l.process_id,l.process_step,number,l.id`,params);
  const facts=new Map((await batchFacts(pool,rows.filter(l=>!['closed','cancelled','refused'].includes(l.status)).map(l=>l.id))).map(f=>[f.id,f]));
  return rows.map(l=>{
    const f=facts.get(l.id) ?? {};
    const state=classify(l,f);
    const roles=staff.filter(r=>r==='admin' || !!l[r]);
    const managerWait=f.pending==='true' && state.kind!=='done' && !!l.process && !!l.step &&
      !!processById(l.process)?.steps.find(s=>s.n===l.step)?.roles.includes('manager');
    if (managerWait && !roles.includes('manager')) roles.push('manager');
    if (roles.length===1 && l.process && l.step && stepAt(l.process,l.step)?.nodes.includes('P1')) roles.push('manager');
    return {...l,...state,roles,managerWait};
  });
}
