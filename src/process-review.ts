import { PROCESSES, processById, ROLE_TITLES, type Process } from './domain/process-map.ts';
import { customerReceiptStep, managerRecords, stepAt } from './domain/step-move.ts';
import { stepDocuments } from './domain/step-documents.ts';
import { statusTitle } from './domain/status.ts';
import {supplyError} from './mixed-receipt.ts';

type Facts = Record<string, string | null>;
function point(p: Process, n: number) {
  const step = p.steps.find(s => s.n === n);
  if (!step) return null;
  const status = stepAt(p.id,n)!.status;
  return { n, nodes:step.nodes, title:step.titles.join(' / '), note:step.note,
    roles:managerRecords(step.nodes) ? 'Менеджер' : step.roles.map(r => ROLE_TITLES[r] ?? r).join(', '), status, statusTitle:statusTitle(status) };
}

export function processTimeline(id: string | null) {
  const p = id && processById(id);
  if (!p) return null;
  return { title:p.title, steps:p.steps.map(s => ({
    n:s.n, code:s.nodes.join(' + '), title:id==='virtual_buy' && s.nodes.includes('M13') ? 'Передача закупки администратору' :
      id==='virtual_buy' && s.nodes.includes('A3') ? 'Подтверждение закупки администратором' : s.titles.join(' / '),
    roles:managerRecords(s.nodes) ? 'Менеджер' : s.roles.map(role => ROLE_TITLES[role] ?? role).join(', '),
  })) };
}

export function returnRoute(kind:string | null | undefined) {
  return kind === 'supplier' ? 'return_mgr' : kind === 'internal' ? 'return_internal' : 'return';
}

export function reviewProcess(id: string | null, n: number | null, status: string, f: Facts) {
  const p = id ? processById(id) : undefined;
  const current = p && n ? point(p,n) : null;
  let next = p && current ? point(p,current.n+1) : null;
  // В смешанном заказе M3 и M4 относятся к разным строкам одного заказа.
  const mixedSale=id==='mixed_order' && f.operation==='sale';
  const split=mixedSale && f.item_kind!=='service' && current?.nodes.includes('M2') && status==='new' &&
    f.part && f.item && Number(f.qty)>0 && Number(f.held)===0 && f.free!=null;
  const stock=split && !f.order_id ? Math.min(Number(f.qty),Math.max(0,Math.floor(Number(f.free)*100+1e-7)/100)) : 0;
  const mixed=split && stock<Number(f.qty) && (!f.child_order || f.order_id) ?
    {stock,buy:Number((Number(f.qty)-stock).toFixed(2)),existing:f.order_id??null} : null;
  if (p && current && mixedSale) {
    const branch=mixed && !stock?'M4':current.nodes.includes('M3')?'M9':null;
    const destination=branch && p.steps.find(s=>s.n>current.n && s.nodes.includes(branch));
    if (destination) next=point(p,destination.n);
  }
  const choices = id ? [] : PROCESSES.filter(x => x.steps[0]?.status === status)
    .filter(x => !f.return_kind || status !== 'return' || x.id === returnRoute(f.return_kind))
    .map(x => ({ id:x.id, title:x.title, total:x.steps.length, first:point(x,1), timeline:processTimeline(x.id) }));
  const cancellation=id==='cancel_supplier' && !f.return;
  const docs = stepDocuments(current?.nodes ?? [],cancellation).map(d => ({
    title:d.title, linked:!!(d.link && f[d.link]),
  }));
  const blocks: string[] = [], warnings: string[] = [];
  let result = next?.status ?? status;
  let reserve = false;
  let shortage = false;
  if (id && !current) blocks.push('Шаг отсутствует в карте. Проверьте данные процесса.');
  if (current && next) {
    const from = (node:string) => current.nodes.includes(node);
    const to = (node:string) => next.nodes.includes(node);
    if (from('M9')) warnings.push('Vitauto сформирует задание по строке и передаст его кладовщику.');
    if (from('K3')) warnings.push('Подтвердите фактическую комплектацию. В журнале сохранятся ваша учётная запись и время подтверждения.');
    const awaitingPayment = from('M7') && status==='ordered';
    if (from('P1') && to('M7') && f.supplier && f.supplier_state !== 'cancelled') {
      result = f.paid ? 'paid' : 'ordered';
      if (f.supplier_state !== 'confirmed' && f.supplier_state !== 'received')
        blocks.push('Подтвердите заказ в карточке поставщика.');
      else if (!f.sent && !f.paid)
        blocks.push('В карточке заказа поставщику добавьте входящий счёт и нажмите «Передать на оплату».');
      if (!f.paid) warnings.push('На M7 нужно отдельно подтвердить фактическую оплату. Статус останется «Заказан».');
    }
    const receiving = status === 'to_stock' && current.status === 'acceptance' && f.posted === 'true';
    const returned = status === 'to_stock' && current.status === 'return' && f.return_state === 'accepted';
    // Проведение документа уже изменило состояние. При сверке шагов не откатываем склад.
    if ((receiving || returned) && next.status === current.status) result = status;
    const awaitingDispatch = from('K5') && status==='ready_to_ship';
    if (status !== current.status && status !== next.status && !receiving && !returned && !awaitingPayment && !awaitingDispatch) {
      blocks.push('Статус строки расходится с картой. Сверьте документы и текущий узел.');
    }
    if (f.return_kind && id?.startsWith('return') && id !== returnRoute(f.return_kind))
      blocks.push('Вид связанного возврата не соответствует маршруту.');
    if (mixed && from('M2')) {
      current.note='Требуется '+Number(f.qty)+' ед. · В резерв '+mixed.stock+' · В закупку '+mixed.buy+'.';
      if (mixed.existing && (!f.supplier || f.supplier_state==='cancelled'))
        blocks.push('Проверьте связанный заказ поставщику. Повторная закупка недоступна.');
      else if (mixed.existing) warnings.push('Закупка уже оформлена. На M4 будет использован заказ '+f.order_number+'.');
      else if (mixed.stock) reserve=true;
    } else if (to('M3')) {
      current.note='Свободно на складе · '+(f.free==null?'—':Number(f.free))+' ед. Требуется · '+Number(f.qty||0)+' ед.';
      if (f.item_kind==='service') {
        result = status;
        blocks.push('Это услуга. На складе резервируют только детали. Нормо-часы учитываются в заказ-наряде.');
      } else if (!f.part || !(Number(f.qty)>0)) blocks.push('Сопоставьте номенклатуру и укажите количество для резерва.');
      else if (Number(f.held) === 0 && status === 'new') {
        reserve = true;
        shortage=f.free!=null && Number(f.free)<Number(f.qty);
        if (shortage && mixedSale && f.child_order) blocks.push('Закупка уже оформлена · '+f.child_order+'. Дождитесь поступления товара.');
        else if (shortage) blocks.push('Не хватает '+Number((Number(f.qty)-Math.max(0,Number(f.free))).toFixed(3))+' ед. для резерва. Проверьте снабжение и обновите остаток после поступления.');
        else warnings.push('Будет создан складской резерв на ' + f.qty + ' ед. Свободный остаток уменьшится.');
      } else if (Number(f.held) !== Number(f.qty)) blocks.push('Сверьте количество с фактическим резервом.');
    }
    if (from('M3') && (!(Number(f.qty)>0) || Number(f.held)!==Number(f.qty)))
      blocks.push('Сначала сверьте резерв по строке с количеством товара.');
    if (f.paired_sale) blocks.push('Приёмка и размещение проводятся в карточке связанной продажи.');
    if (mixedSale && (from('P2') || from('K1') || from('K2') || from('M8'))) {
      const error=supplyError(f);
      if (error) blocks.push(error);
      if ((from('K2') || from('M8')) && f.posted!=='true') blocks.push('Проверьте проведение УПД.');
    }
    if (mixedSale && (to('M9') || from('M9')) && (!(Number(f.qty)>0) || Number(f.held)!==Number(f.qty)))
      blocks.push('Для комплектации нужен полный резерв. В резерве '+Number(f.held)+' из '+Number(f.qty)+'.');
    if (mixedSale && (to('M9') || from('M9')) && f.waiting_line)
      blocks.push('Ожидается поступление закупочной части заказа. После размещения товара можно перейти к общей комплектации.');
    if (from('M2') && to('M4')) {
      if (!f.item) blocks.push('Выберите деталь из справочника и привяжите её к строке.');
      if (!(Number(f.qty)>0)) blocks.push('Укажите количество больше нуля в поле «Кол-во».');
    }
    if (to('M4') && !f.supplier && !mixed) warnings.push('На M4 оформите заказ отдельно кнопкой «Создать закупку».');
    if (id==='virtual_buy' && from('M13'))
      blocks.push('Откройте карточку виртуальной закупки для передачи или подтверждения закупки.');
    if (id==='virtual_buy' && from('M2') && (!f.item || !(Number(f.qty)>0)))
      blocks.push('Выберите деталь и укажите количество.');
    if ((from('M4') || from('P1') || (from('M13') && id!=='virtual_buy')) && (!f.supplier || f.supplier_state === 'cancelled'))
      blocks.push('Нужен действующий заказ поставщику. Используйте «Новая закупка».');
    if (from('M7') && !f.paid)
      blocks.push('В карточке заказа поставщику подтвердите оплату всех входящих счетов на M7.');
    if (from('K1') && f.posted !== 'true') blocks.push('Привяжите и проведите поступление по УПД.');
    const dispatch = from('M12') && to('K5');
    if (dispatch) {
      result = 'ready_to_ship';
      if (status!=='ready_to_ship' || f.pending==='true')
        blocks.push('Сначала завершите подготовку и перемещение товара.');
      if (!f.shipment || f.shipment_state!=='new' || !f.shipment_number?.trim())
        blocks.push('Сформируйте отгрузочную ведомость в карточке строки.');
      if (!f.item || !(Number(f.qty)>0)) blocks.push('Проверьте номенклатуру и количество.');
      warnings.push('Ведомость будет передана кладовщику. Товар останется в резерве до подтверждения отгрузки.');
    } else if (awaitingDispatch) {
      blocks.push('Кладовщик должен подтвердить фактическую выдачу в карточке строки.');
    } else if ((next.status === 'shipped' || from('K5')) && id !== 'delivery_split' &&
        (!['shipped','closed'].includes(f.shipment_state ?? '') || f.expense !== 'true'))
      blocks.push('Сначала проведите связанную отгрузку со списанием товара.');
    if (to('N4') && status !== 'shipped') blocks.push('Сначала оформите самовывоз у поставщика.');
    if (to('N3') && !f.return) blocks.push('Оформите документ возврата по отгрузке.');
    if (current.status === 'return' || next.status === 'return') {
      warnings.push('Переход по маршруту сам по себе не проводит возврат и не меняет остатки.');
      if (from('N3') && (!f.return || f.expense !== 'true'))
        warnings.push('До завершения K6 нужны документ возврата и фактическое списание по отгрузке.');
      if (from('K6') && !to('P3') && (f.return_state !== 'accepted' || f.expense !== 'true'))
        blocks.push('Проверьте расход по отгрузке и выполните «Принять на склад» в документе возврата.');
      if (from('M16') && cancellation) {
        if(!f.supplier || f.supplier_state!=='cancelled' || f.receipt)
          blocks.push('До поступления отмените заказ поставщику в его карточке.');
        if(!f.paid) blocks.push('Проверьте оплату заказа поставщику.');
        else warnings.push('Отмена закупки не возвращает оплату. Проверьте расчёты с поставщиком.');
      } else if (from('M16') && !f.return) blocks.push('Оформите и привяжите заявку на возврат.');
      if (to('P3') && !cancellation && f.return_state !== 'to_supplier') blocks.push('В документе возврата оформите передачу поставщику.');
    }
    if ((from('G1') || to('G3') || from('G3')) && !f.work) blocks.push('Свяжите строку с заказом-нарядом.');
    if (customerReceiptStep(id,n)) {
      // N2a фиксирует только получение. Статус меняет документ отгрузки.
      result = status;
      if (status!=='shipped' || !f.shipment || f.shipment_state!=='shipped' || f.expense!=='true')
        blocks.push('Проверьте ведомость и фактическую выдачу товара на K5.');
      if (f.return) blocks.push('По строке оформлен возврат. Проверьте документ возврата.');
      warnings.push('Получение будет отмечено по этой строке. Контроль документов выполняется отдельно.');
    } else if (next.status === 'closed') {
      if (to('G9')) {
        if (f.work_state !== 'closed') blocks.push('Сначала закройте заказ-наряд.');
      } else if (id === 'return_mgr') {
        if (f.return_state !== 'closed') blocks.push('Сначала закройте документ возврата.');
      } else if (!f.signed || f.shipment_state !== 'closed') {
        blocks.push('Подтвердите подписанный оригинал и закройте отгрузку.');
      }
    }
    if (!blocks.length && !from('P1') && status === result && next.status !== current.status && !warnings.length)
      warnings.push('Документ уже изменил статус. Будет обновлён только шаг процесса.');
    if (status !== result && !shortage) warnings.unshift('Статус изменится с «'+statusTitle(status)+'» на «'+statusTitle(result)+'».');
    if (docs.some(d => !d.linked) && !blocks.length) warnings.push('Подтверждающий файл сохранится в истории шага.');
  }
  return { title:p?.title, total:p?.steps.length, current, next, choices, docs, blocks, warnings,
    mixed, waitingLine:mixedSale ? f.waiting_line : null,
    reserve, shortage, result, level:blocks.length ? 'blocked' : warnings.length ? 'warning' : 'safe' };
}

export function warehouseCardStep(process:string,step:{n:number,nodes:string[],roles:string[]},role:string) {
  if (managerRecords(step.nodes)) return role==='manager';
  if (step.roles.includes(role==='mechanic'?'chief_mechanic':role) &&
      step.nodes.some(n=>['G1','G3','G4','M2','M3','M10','M16','M17','M19','K6','K1','K2','M8','M11','M15'].includes(n))) return true;
  if (step.nodes.includes('M12') && role==='manager' && step.roles.includes(role)) return true;
  if (process==='stock') return role==='manager' && step.roles.includes(role) && step.nodes.includes('M11');
  return process==='happy' && step.roles.includes(role) &&
    step.nodes.some(node=>['K1','K2','M8','M11','M12','K5','M15','K7'].includes(node));
}
