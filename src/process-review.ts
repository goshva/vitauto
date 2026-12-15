import { PROCESSES, processById, ROLE_TITLES, type Process } from './domain/process-map.ts';
import { stepAt } from './domain/step-move.ts';
import { stepDocuments } from './domain/step-documents.ts';
import { statusTitle } from './domain/status.ts';

type Facts = Record<string, string | null>;
function point(p: Process, n: number) {
  const step = p.steps.find(s => s.n === n);
  if (!step) return null;
  const status = stepAt(p.id,n)!.status;
  return { n, nodes:step.nodes, title:step.titles.join(' / '), note:step.note,
    roles:step.roles.map(r => ROLE_TITLES[r] ?? r).join(', '), status, statusTitle:statusTitle(status) };
}

export function processTimeline(id: string | null) {
  const p = id && processById(id);
  if (!p) return null;
  return { title:p.title, steps:p.steps.map(s => ({
    n:s.n, code:s.nodes.join(' + '), title:s.titles.join(' / '),
    roles:s.roles.map(role => ROLE_TITLES[role] ?? role).join(', '),
  })) };
}

export function returnRoute(kind:string | null | undefined) {
  return kind === 'supplier' ? 'return_mgr' : kind === 'internal' ? 'return_internal' : 'return';
}

export function reviewProcess(id: string | null, n: number | null, status: string, f: Facts) {
  const p = id ? processById(id) : undefined;
  const current = p && n ? point(p,n) : null;
  const next = p && current ? point(p,current.n+1) : null;
  const choices = id ? [] : PROCESSES.filter(x => x.steps[0]?.status === status)
    .filter(x => !f.return_kind || status !== 'return' || x.id === returnRoute(f.return_kind))
    .map(x => ({ id:x.id, title:x.title, total:x.steps.length, first:point(x,1), timeline:processTimeline(x.id) }));
  const docs = stepDocuments(current?.nodes ?? []).map(d => ({
    title:d.title, linked:!!(d.link && f[d.link]),
  }));
  const blocks: string[] = [], warnings: string[] = [];
  let result = next?.status ?? status;
  let reserve = false;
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
    if (status !== current.status && status !== next.status && !receiving && !returned && !awaitingPayment) {
      blocks.push('Статус строки расходится с картой. Сверьте документы и текущий узел.');
    }
    if (f.return_kind && id?.startsWith('return') && id !== returnRoute(f.return_kind))
      blocks.push('Вид связанного возврата не соответствует маршруту.');
    if (to('M3')) {
      if (f.item_kind==='service') {
        result = status;
        blocks.push('Это услуга. На складе резервируют только детали. Нормо-часы учитываются в заказ-наряде.');
      } else if (!f.part || !(Number(f.qty)>0)) blocks.push('Сопоставьте номенклатуру и укажите количество для резерва.');
      else if (Number(f.held) === 0 && status === 'new') {
        reserve = true;
        warnings.push('Будет создан складской резерв на ' + f.qty + ' ед. Свободный остаток уменьшится.');
      } else if (Number(f.held) !== Number(f.qty)) blocks.push('Сверьте количество с фактическим резервом.');
    }
    if (from('M3') && (!(Number(f.qty)>0) || Number(f.held)!==Number(f.qty)))
      blocks.push('Сначала сверьте резерв по строке с количеством товара.');
    if (from('M2') && to('M4')) {
      if (!f.item) blocks.push('Выберите деталь из справочника и привяжите её к строке.');
      if (!(Number(f.qty)>0)) blocks.push('Укажите количество больше нуля в поле «Кол-во».');
    }
    if (to('M4') && !f.supplier) warnings.push('На M4 оформите заказ отдельно кнопкой «Создать закупку».');
    if ((from('M4') || from('P1') || from('M13')) && (!f.supplier || f.supplier_state === 'cancelled'))
      blocks.push('Нужен действующий заказ поставщику. Используйте «Новая закупка».');
    if (from('M7') && !f.paid)
      blocks.push('В карточке заказа поставщику подтвердите оплату всех входящих счетов на M7.');
    if (from('K1') && f.posted !== 'true') blocks.push('Привяжите и проведите поступление по УПД.');
    if ((next.status === 'shipped' || from('K5')) && id !== 'delivery_split' &&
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
      if (from('M16') && !f.return) blocks.push('Оформите и привяжите заявку на возврат.');
      if (to('P3') && f.return_state !== 'to_supplier') blocks.push('В документе возврата оформите передачу поставщику.');
    }
    if ((from('G1') || to('G3') || from('G3')) && !f.work) blocks.push('Свяжите строку с заказом-нарядом.');
    if (next.status === 'closed') {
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
    if (status !== result) warnings.unshift('Статус изменится с «'+statusTitle(status)+'» на «'+statusTitle(result)+'».');
    if (docs.some(d => !d.linked) && !blocks.length) warnings.push('Подтверждающий файл сохранится в истории шага.');
  }
  return { title:p?.title, total:p?.steps.length, current, next, choices, docs, blocks, warnings,
    reserve, result, level:blocks.length ? 'blocked' : warnings.length ? 'warning' : 'safe' };
}

export function warehouseCardStep(process:string,step:{nodes:string[],roles:string[]},role:string) {
  return process==='happy' && step.roles.includes(role) &&
    step.nodes.some(node=>['K1','K2','M8','M11','M12','K5','M15','K7'].includes(node));
}
