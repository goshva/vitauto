import { PROCESSES } from './domain/process-map.ts';

// SQL для запросов с псевдонимом l. Номера шагов зависят от маршрута.
export const paymentStage = "case when l.status='closed' then null "+PROCESSES.flatMap(p=>p.steps.flatMap(s=>{
  const node = s.nodes.find(n=>n==='P1'||n==='M7');
  return node ? [`when l.process_id='${p.id}' and l.process_step=${s.n} then '${node}'`] : [];
})).join(' ')+' end';

export const managedInvoice = `i.kind='incoming' and exists (
  select 1 from line l where not l.deleted and l.supplier_order_id=i.supplier_order_id
    and (${paymentStage}) is not null)`;

export const paymentHint = 'Выполните действие в карточке заказа поставщику в разделе «Счета и оплата».';
