import { commonPlan } from '../domain/shipment-plan.ts';
import { canConfirmPicking, customerReceiptStep,managerRecords } from '../domain/step-move.ts';
import { icon } from './icons.ts';
import { esc } from './html.ts';
import { sharedStepDocument, stepDocuments } from '../domain/step-documents.ts';
import { processById, ROLE_TITLES } from '../domain/process-map.ts';
import {organizationField} from './purchase.ts';
import { stepAt, neighbours, type StepInfo } from '../domain/step-move.ts';

import type { MarkedLine } from './chain.ts';

// ПАНЕЛЬ ДВИЖЕНИЯ ПО ШАГАМ ПРОЦЕССА — ТОЛЬКО ВПЕРЁД (DEC-OWNER-16).
//
// ГЛАВНОЕ ПРАВИЛО: строка идёт ТОЛЬКО на следующий шаг, до последнего. Кнопки «Назад» в
// интерфейсе нет: движение назад запрещено решением владельца, и запрет действует на
// сервере (`lines-steps.ts`), а не только здесь. Скрытая кнопка защитой не является.
//
// ПОЧЕМУ НЕ ГРАФ СОСТОЯНИЙ. У одного состояния бывает НЕСКОЛЬКО шагов: «Новый» стоит на
// шагах 1, 2 и 3 почти каждого процесса. По графу строка могла бы «перейти из нового в
// новый», перескочив шаг, — и учёт показал бы, что работа идёт, хотя её не делали.
//
// НА ГРАНИЦАХ КНОПОК НЕТ, И ЭТО СКАЗАНО СЛОВАМИ. На последнем шаге прямо написано
// «процесс завершён», на первом — «начало процесса»: отсутствие кнопки не должно выглядеть
// поломкой. Слова о начале процесса сохранены намеренно — они объясняют, почему назад не
// двигают.
//
// ЧТОБЫ ДВИГАТЬ ВМЕСТЕ, СТРОКИ ДОЛЖНЫ СТОЯТЬ НА ОДНОМ ШАГЕ. Иначе одна ушла бы на шаг
// вперёд, а другая на два — и «вперёд» для них значило бы разное.

/** Общая точка отмеченных строк: процесс и шаг. `null` — общей нет. */
function commonPoint(lines: MarkedLine[]): { processId: string; step: number } | null {
  if (lines.length === 0) return null;
  const first = lines[0]!;

  if (!first.processId || first.processStep === null || first.processStep === undefined) return null;
  const same = lines.every((l) => l.processId === first.processId && l.processStep === first.processStep);
  return same ? { processId: first.processId, step: first.processStep } : null;
}

/** Подпись шага: номер, состояние и узлы. По узлам и видно, куда строка пойдёт. */
function stepLabel(s: StepInfo): string {
  const nodes = s.nodes.join(' · ');
  return `${nodes} · ${s.titles.join(' / ')}`;
}

/**
 * Панель движения по шагам.
 *
 * Возвращает пустую строку, если строки ВНЕ ПРОЦЕССА: тогда работает прежняя панель
 * переходов по состояниям, и подменять её нельзя — для строки без процесса «следующий шаг»
 * не определён.
 */
export function stepsPanel(lines: MarkedLine[], hidden = false, role?:string): string {
  const point = commonPoint(lines);
  if (!point) return '';

  const nb = neighbours(point.processId, point.step);
  if (nb.total === 0) return '';

  // КНОПКИ «НАЗАД» НЕТ: движение назад запрещено (DEC-OWNER-16). На первом шаге вместо неё —
  // слова, чтобы оператор видел начало процесса, а не искал пропавшую кнопку.
  const back = nb.at === 1
    ? '<span class="hint" data-testid="step-start">начало процесса</span>'
    : '';

  const step = processById(point.processId)?.steps.find(s => s.n === point.step);
  if (!step) return '';
  const virtual=point.processId==='virtual_buy' && step.nodes.includes('M13');
  const receipt=customerReceiptStep(point.processId,point.step);
  if(receipt && role!=='manager' && role!=='admin') return '<span>N2a · Получение отмечает менеджер или администратор</span>';
  const reserve=lines.some(l=>l.reserveNeeded);
  const next=stepAt(point.processId,lines[0]!.nextStep??point.step+1);
  const intake = lines.every(l=>l.intake) && (role==='manager' || role==='admin');
  const owned = !role || (role==='manager' && managerRecords(step.nodes)) || role==='admin' || step.roles.includes(role==='mechanic'?'chief_mechanic':role);
  const first = lines[0]!;
  if (step.nodes.includes('K5') && role==='storekeeper' && lines.some(l=>l.issueId)) {
    if (!first.issueId || !lines.every(l=>l.issueId===first.issueId))
      return '<span>Выберите строки одной отгрузочной ведомости.</span>';
    const label=esc(first.issueNumber??'');
    if (hidden || lines.length!==first.shipmentSize)
      return `<span>Ведомость № ${label} · выбрано ${lines.length} из ${first.shipmentSize}. Для выдачи выберите всю ведомость.</span>`;
    return `<a class="primary" data-testid="open-dispatch" href="/documents/shipments?document=${esc(first.issueId)}">Открыть ведомость № ${label} для выдачи (${lines.length})</a>`;
  }
  const orderScope = first.orderKey ? [first.orderKey,first.activeCount].join('/') : undefined;
  const previous = stepAt(point.processId,point.step-1);
  if (role==='manager' && step.nodes.includes('M4') && lines.some(l=>l.purchaseReady!==undefined)) {
    if (!orderScope || hidden || lines.some(l=>!l.purchaseReady || l.checks?.length || !l.version))
      return '<span>Для закупки выберите готовые строки одного поставщика без привязанного заказа.</span>';
    if (!first.vendors?.length) return '<span>Нет доступных поставщиков. Проверьте выбор в карточке строки.</span>';
    const items=JSON.stringify(lines.map(l=>({id:l.id,version:l.version})));
    const chosen=lines.find(l=>l.vendorId)?.vendorId;
    return `<div class="steps-panel" data-testid="steps-panel">
      ${organizationField(first.organizations??[],'purchase-organization')}
      <label>Поставщик <select id="purchase-supplier" name="purchaseSupplier" required>
        <option value="">Выберите поставщика</option>
        ${first.vendors.map(v=>`<option value="${esc(v.id)}"${chosen===v.id?' selected':''}>${esc(v.name)}</option>`).join('')}
      </select></label>
      <button type="button" class="primary" data-testid="prepare-purchase"
        hx-post="/ui/lines/prepare-purchase" hx-include="#lines-filter,#purchase-supplier,#purchase-organization" hx-validate="true"
        hx-vals="${esc(JSON.stringify({items,orderScope,confirmed:'true'}))}"
        hx-confirm="Создать один заказ выбранному поставщику по строкам № ${esc(lines.map(l=>l.position).join(', '))}? Заказ останется на M4 для проверки."
        hx-disabled-elt="this, .row-mark, .page-mark" hx-target="#lines-panel" hx-swap="outerHTML">
        Создать закупку (${lines.length})</button></div>`;
  }
  const dispatch = step.nodes.includes('M12') && nb.forward?.nodes.includes('K5');
  if (dispatch && role==='manager' && lines.some(l=>l.draftReady!==undefined)) {
    if (!orderScope || hidden || lines.some(l=>!l.draftReady || l.checks?.length || !l.version))
      return '<span>Для ведомости выберите готовые строки без привязанной отгрузки.</span>';
    const plan = commonPlan(lines);
    if (plan.conflict) return '<span>Даты или номера отгрузки различаются. Согласуйте реквизиты или выберите строки одной ведомости.</span>';
    const date=plan.date ?? new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'});
    const items=JSON.stringify(lines.map(l=>({id:l.id,version:l.version})));
    return `<div class="steps-panel" data-testid="steps-panel">
      <label>Дата отгрузки <input type="date" name="dispatchDate" id="dispatch-date" required value="${esc(date)}"${plan.date ? ' readonly' : ''}></label>
      ${plan.number ? `<span>№ ${esc(plan.number)}</span>` : ''}
      <button type="button" class="primary" data-testid="prepare-shipment"
        hx-post="/ui/lines/prepare-shipment" hx-include="#lines-filter,#dispatch-date"
        hx-vals="${esc(JSON.stringify({items,orderScope,confirmed:'true'}))}"
        hx-confirm="Сформировать одну ведомость по строкам № ${esc(lines.map(l=>l.position).join(', '))}? Товар останется в резерве."
        hx-disabled-elt="this, .row-mark, .page-mark" hx-target="#lines-panel" hx-swap="outerHTML">
        Сформировать ведомость (${lines.length})</button></div>`;
  }
  const document=point.processId==='cancel_supplier' && step.nodes.includes('M16')
    ? [...new Map(lines.filter(l=>l.purchaseId).map(l=>[l.purchaseId,l.purchaseNumber])).entries()]
      .map(([id,number])=>`<a target="_blank" href="/documents/supplier-orders/${esc(id)}">Заказ поставщику № ${esc(number??'')}</a>`).join(' ')
    : first.purchaseId && lines.every(l=>l.purchaseId===first.purchaseId)
    ? `<a target="_blank" href="/documents/supplier-orders/${esc(first.purchaseId)}">Заказ поставщику № ${esc(first.purchaseNumber??'')}</a>`
    : dispatch && first.draftId && lines.every(l=>l.draftId===first.draftId)
    ? `<a target="_blank" href="/documents/shipments/${esc(first.draftId)}">Ведомость № ${esc(first.draftNumber??'')}</a>
       <a target="_blank" href="/documents/shipments/${esc(first.draftId)}/print">Печать ведомости</a>` : '';
  const required = intake || dispatch || step.nodes.includes('K5') || (point.processId==='cancel_supplier' && step.nodes.includes('M16')) ? [] : stepDocuments(step.nodes);
  const clone = previous && owned && !hidden && lines.every(l=>l.version) ? `
    <details class="order-commands clone-menu">
      <summary aria-label="Вернуться на шаг ${previous.n} в новых строках" title="Вернуться на шаг ${previous.n} · ${esc(stepLabel(previous))}">${icon('back')}</summary>
      <form class="command-list clone-form" hx-post="/ui/lines/clone" hx-include="#lines-filter"
        hx-target="#lines-panel" hx-swap="outerHTML" hx-disabled-elt="find button">
        <strong>Новый процесс с шага ${previous.n} · ${esc(stepLabel(previous))}</strong>
        <span>Для каждой выбранной строки появится новая. История и документы останутся у оригиналов. Резервы и движения товара не отменятся. Шаг потребуется подтвердить заново.${previous.nodes.includes('M2')?' Подберите номенклатуру повторно.':''}</span>
        ${orderScope?`<input type="hidden" name="orderScope" value="${esc(orderScope)}">`:''}
        <input type="hidden" name="ids" value="${esc(lines.map(l=>l.id).join(','))}">
        <input type="hidden" name="versions" value="${lines.map(l=>l.version).join(',')}">
        <input type="hidden" name="process" value="${esc(point.processId)}">
        <input type="hidden" name="step" value="${point.step}">
        <label>Причина завершения<input required name="reason" maxlength="500" placeholder="Например, неверный подбор"></label>
        <label>Новые данные для выбранных строк<textarea required name="instructions" maxlength="1000" rows="2" placeholder="Что нужно уточнить или изменить?"></textarea></label>
        <label><input required type="checkbox" name="confirmed" value="true"> Завершить исходные процессы (${lines.length})</label>
        <span role="alert"></span>
        <button type="submit" data-testid="create-clones">Начать заново с шага ${previous.n}</button>
      </form>
    </details>` : '';
  const destination = virtual && role==='manager' ? 'M13 · На согласование администратору' : intake && nb.forward?.nodes.includes('M1')
    ? 'M1 · Регистрация в Vitauto → M2 · Подбор по заказу клиента'
    : next ? stepLabel(next) : '';
  const photo = step?.nodes.includes('K3');
  const allowed = dispatch && role ? role==='manager' : photo && role ? canConfirmPicking(role) : owned || intake;
  const action = virtual ? (role==='manager'?'Передать администратору':'Подтвердить закупку')+' ('+lines.length+')' : receipt ? 'Подтвердить получение клиентом ('+lines.length+')' :
    reserve ? 'Зарезервировать → M3 ('+lines.length+')' : dispatch ? 'Передать кладовщику → K5' : photo ? 'Подтвердить комплектацию' : step?.nodes.includes('M9') ? 'Сформировать задание → K3' : 'Далее → '+destination;
  const shared=lines.length>1 && sharedStepDocument(point.processId,step.nodes) && lines.some(l=>l.attachmentNeeded);
  const prompt = virtual ? action+' по всем выбранным строкам?' : shared ? 'Приложить документ ко всем выбранным строкам и выполнить переход?' : receipt ? 'Клиент получил все выбранные позиции по ведомости № '+(first.receiptNumber??'')+'?' :
    reserve ? 'Зарезервировать товар по всем выбранным строкам?' : dispatch ? 'Передать выбранные строки кладовщику без списания товара?' : photo ? 'Подтвердить сборку всех выбранных строк от вашего имени?' : step?.nodes.includes('M9') ? 'Сформировать задание по каждой строке?' : '';
  const upload = !allowed ? '' : shared
    ? `<label class="step-evidence">Общий документ · ${esc(required[0]!.title)} · до 5 МБ
        <input type="file" name="evidence" id="step-evidence" required></label>`
    : nb.forward && photo && lines.length === 1
    ? '<label class="step-evidence">Фото до 5 МБ (необязательно)<input type="file" accept="image/jpeg,image/png,image/webp" id="step-evidence" name="evidence"></label>'
    : nb.forward && required.length && !photo
    ? lines.length > 1
      ? `<small class="evidence-note">Для каждой строки нужен документ «${esc(required.map(r=>r.title).join(', '))}». Файл можно добавить по одной строке.</small>`
      : `<details class="evidence-note"><summary>Приложить документ</summary>
          <label class="step-evidence">${esc(required.map(r=>r.title).join(', '))} · до 5 МБ
          <input type="file" name="evidence" id="step-evidence"></label></details>`
    : '';
  const performer = esc(photo?'Кладовщик':step.roles.map(r=>ROLE_TITLES[r] ?? r).join(', '));
  const forward = nb.forward && !allowed ? `<span class="step-owner" title="Выполняет — ${performer}"><span class="order-mini">${icon('user')}</span><span class="order-long">Выполняет — </span><span class="performer">${performer}</span></span>` : nb.forward
    ? `<button type="button" data-testid="step-next" data-step-warning="${esc(point.processId+'.'+point.step)}" data-warning-key="batch.${esc(point.processId)}.${point.step}" data-action-label="${esc(action)}" data-prompt="${esc(prompt)}" data-from="${esc(step?.titles.join(' / ') ?? '')}" data-to="${esc(destination)}"
        hx-post="/ui/lines/step" ${shared?'hx-validate="true"':''} hx-encoding="multipart/form-data" hx-include="[id='lines-filter'],[id='step-evidence']"${hidden || lines.some(l=>l.checks?.length) ? ' disabled' : ''}
        hx-vals="${esc(JSON.stringify({ dir:'next',orderScope,virtualDecision:virtual?(role==='manager'?'submit':'approve'):undefined,ids:lines.map(l=>l.id).join(','),process:point.processId,step:point.step,
          versions:lines.every(l=>l.version)?lines.map(l=>l.version).join(','):undefined,
          reserve:reserve||undefined,receiptShipment:first.receiptShipment }))}"
        hx-target="#lines-panel" hx-swap="outerHTML"
        title="${esc(destination)}">${esc(action)}</button>`
    : '<span class="hint" data-testid="step-end">процесс завершён</span>';

  return `${document}<div class="steps-panel" data-testid="steps-panel" data-process="${esc(point.processId)}"
   data-step="${point.step}">
 <span class="hint" data-testid="steps-where" title="${esc(step.titles.join(' / '))}">${esc(step.nodes.join(' / '))} · ${point.step}/${nb.total}</span>
 ${back} ${forward} ${clone} ${lines.length===1 || shared ? upload : ''}
</div>`;
}
