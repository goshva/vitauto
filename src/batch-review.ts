import { purchaseOrganizations, physicalSupplier } from './supplier-draft.ts';
import { dispatchStep,readyForDraft } from './shipment-dispatch.ts';
import { canConfirmCustomerReceipt, canConfirmPicking, customerReceiptStep,managerRecords } from './domain/step-move.ts';
import { pool } from './db.ts';
import {sharedStepDocument} from './domain/step-documents.ts';
import { batchFacts } from './step-evidence.ts';
import { reviewProcess } from './process-review.ts';
import { processById } from './domain/process-map.ts';
import type { MarkedLine } from './views/chain.ts';

export async function checkSelected(lines:MarkedLine[],role:string, individual=false) {
  if (!lines.length) return;
  const facts = new Map((await batchFacts(pool,lines.map(l=>l.id))).map(f=>[f.id,f]));
  const candidates=role==='manager' ? lines.filter(l=>dispatchStep(l.processId??null,l.processStep??null)==='M12'
    && !facts.get(l.id)?.shipment).map(l=>l.id) : [];
  const ready=candidates.length ? await readyForDraft(pool,candidates) : new Set<string>();
  const intake = (line:MarkedLine)=>!!line.intake && ['manager','admin'].includes(role);
  for (const line of lines) {
    const reasons:string[]=[];
    line.checks=reasons;
    const info=facts.get(line.id);
    line.intake=info?.intake==='true';
    if (info?.pending==='true' && role==='storekeeper') {
      reasons.push(line.unseenTask ? 'Просмотрите задание на перемещение.' : 'Откройте задание на перемещение.');
      continue;
    }
    if (info?.pending==='true') reasons.push('Завершите складское перемещение.');
    if (['closed','cancelled','refused'].includes(line.status)) {
      reasons.push('Работа по строке завершена.');
      continue;
    }
    const step = processById(line.processId??'')?.steps.find(s=>s.n===line.processStep);
    if (!step) { reasons.push('Назначьте процесс в карточке.'); continue; }
    if (customerReceiptStep(line.processId,line.processStep)) {
      if (!canConfirmCustomerReceipt(role)) reasons.push('Получение отмечает менеджер или администратор.');
      if (info?.operation!=='sale' || !info.shipment) reasons.push('Нужна продажа с ведомостью.');
      else {
        line.receiptShipment=info.shipment;
        line.receiptNumber=info.shipment_number??undefined;
      }
    }
    const f=facts.get(line.id);
    if (!f) { reasons.push('Обновите список. Строка недоступна.'); continue; }
    if(line.processId==='cancel_supplier' && step.nodes.includes('M16') && !f.return && f.order_id){
      line.purchaseId=f.order_id;
      line.purchaseNumber=f.order_number??undefined;
    }
    if (!individual && line.processId==='virtual_buy' && step.nodes.includes('M13')){
      if(role==='admin'){
        if(f.virtual_review!=='submit') reasons.push('Ожидается передача менеджером.');
      }else if(role==='manager'){
        if(f.virtual_review==='submit') reasons.push('Заявка уже передана администратору.');
      }else reasons.push('Нужен менеджер или администратор.');
      if(!f.vendor || !f.item || line.status!=='ordered') reasons.push('Уточните закупку в карточке.');
      line.result='virtual/'+role;
      continue;
    }
    if (role==='manager' && step.nodes.includes('M4') && f.operation==='sale') {
      if (!f.order_id) {
        if (line.status!=='ordered' || !f.item || !(Number(f.qty)>0))
          reasons.push('Проверьте подбор детали, количество и статус заказа.');
        line.purchaseReady=!reasons.length;
        line.vendorId=f.vendor;
        if (line.purchaseReady) line.result='purchase';
        continue;
      }
      if (f.supplier && f.supplier_state!=='cancelled') {
        line.purchaseId=f.order_id;
        line.purchaseNumber=f.order_number??undefined;
      }
    }
    if (role==='storekeeper' && step.nodes.includes('K5') && line.status==='ready_to_ship' &&
        f.shipment && f.shipment_state==='new' && f.pending!=='true') {
      line.issueId=f.shipment;
      line.issueNumber=f.shipment_number??undefined;
      line.result='issue/'+f.shipment;
      continue;
    }
    if (role==='manager' && dispatchStep(line.processId??null,step.n)==='M12') {
      if (!f.shipment) {
        line.draftReady=ready.has(line.id);
        if (line.draftReady) line.result='draft';
        else if (!reasons.length) reasons.push('Проверьте подтверждение перемещения и резерв в зоне отгрузки.');
        continue;
      }
      line.draftId=f.shipment;
      line.draftNumber=f.shipment_number??undefined;
    }
    const r=reviewProcess(line.processId!,step.n,line.status,f);
    if (!r.next) { reasons.push('Последний шаг маршрута.'); continue; }
    line.nextStep=r.next.n;
    if (r.mixed || (r.next.n!==step.n+1 && !(step.nodes.includes('M3') && r.next.nodes.includes('M9')))) reasons.push('Подтвердите маршрут в карточке строки смешанного заказа.');
    if (step.nodes.includes('M12') && r.next.nodes.includes('K5') && role==='admin')
      reasons.push('Ведомость передаёт менеджер.');
    if (step.nodes.includes('K3') ? !canConfirmPicking(role) :
        !intake(line) && !(role==='manager' && managerRecords(step.nodes)) && role!=='admin' && !step.roles.includes(role==='mechanic'?'chief_mechanic':role))
      reasons.push('Ответственный за шаг — '+(step.nodes.includes('K3')?'Кладовщик':r.current?.roles)+'.');
    reasons.push(...r.blocks);
    if (r.reserve && !r.blocks.length) {
      if (f.operation!=='sale' || !r.next.nodes.includes('M3')) reasons.push('Подтвердите резерв в карточке строки.');
      else line.reserveNeeded=true;
    }
    if (r.blocks.length) continue;
    for (const d of r.docs) if (!d.linked && !step.nodes.some(n=>n==='M9'||n==='K3')) {
      if (!reasons.length && ((!individual && lines.length===1) || sharedStepDocument(line.processId!,step.nodes)))
        line.attachmentNeeded=true;
      else reasons.push('Нужен документ «'+d.title+'». Свяжите документ или приложите файл отдельно.');
    }
    line.result=r.result;
  }
  if (!individual && lines.every(l=>l.purchaseReady)) {
    const vendors=[...new Set(lines.map(l=>l.vendorId).filter(Boolean))];
    if (vendors.length>1) {
      for (const l of lines) l.checks!.push('Выберите строки одного поставщика.');
    } else {
      lines[0]!.organizations=await purchaseOrganizations(lines[0]!.id);
      lines[0]!.vendors=(await pool.query(`select id,name from counterparty cp where ${physicalSupplier} and ($1::uuid is null or id=$1) order by name,id`,[vendors[0]??null])).rows;
    }
  }
  if (!individual && new Set(lines.map(l=>l.processId+'/'+l.processStep)).size===1) {
    const mixed = new Set(lines.filter(l=>!l.checks?.length).map(intake)).size>1;
    const different = new Set(lines.filter(l=>!l.checks?.length).map(l=>l.result)).size>1;
    const shipments=new Set(lines.map(l=>l.receiptShipment));
    const routes=new Set(lines.flatMap(l=>l.nextStep?[l.nextStep]:[]));
    const demand=new Map<string,number>();
    for(const l of lines){
      const f=facts.get(l.id);
      if(l.reserveNeeded && f?.part && !l.checks?.length)
        demand.set(f.part,(demand.get(f.part)??0)+Math.round(Number(f.qty)*1000));
    }
    for (const l of lines) {
      if (shipments.size>1) l.checks!.push('Подтверждайте получение по одной ведомости.');
      const f=facts.get(l.id);
      if(l.reserveNeeded && f?.part && f.free!=null && (demand.get(f.part)??0)>Math.round(Number(f.free)*1000))
        l.checks!.push('Суммарно требуется '+demand.get(f.part)!/1000+', доступно '+Number(f.free)+'. Уменьшите выбор или оформите дозаказ.');
      if (routes.size>1 && l.nextStep) l.checks!.push('Выберите строки с одинаковым следующим шагом.');
      if (mixed) l.checks!.push('Заявки с действующим заказом нужно принять отдельно.');
      if (different) l.checks!.push('Документы требуют разных итоговых статусов. Разделите выбор.');
    }
  }
}
