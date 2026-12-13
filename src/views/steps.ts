import { esc } from './html.ts';
import { stepDocuments } from '../domain/step-documents.ts';
import { processById } from '../domain/process-map.ts';
import { neighbours, type StepInfo } from '../domain/step-move.ts';
import { statusTitle } from '../domain/status.ts';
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
  return `шаг ${s.n}, узел ${nodes} — ${statusTitle(s.status)}`;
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
  const required = stepDocuments(step?.nodes ?? []);
  const destination = nb.forward?.nodes.includes('M1')
    ? 'M1 · Регистрация в Vitauto → M2 · Подбор по заказу клиента'
    : nb.forward ? stepLabel(nb.forward) : '';
  const photo = step?.nodes.includes('K3');
  if (photo && role && role !== 'storekeeper')
    return '<div class="steps-panel">K3 · Ожидается электронное подтверждение кладовщика.</div>';
  if (step?.nodes.includes('M9') && role && role !== 'admin' && !step.roles.includes(role))
    return '<div class="steps-panel">M9 · Ожидается задание на комплектацию от менеджера.</div>';
  const action = photo ? 'Подтвердить комплектацию' : step?.nodes.includes('M9') ? 'Сформировать задание → K3' : 'Вперёд →';
  const prompt = photo ? 'Подтвердить сборку всех выбранных строк от вашего имени?' : step?.nodes.includes('M9') ? 'Сформировать задание по каждой строке?' : '';
  const upload = nb.forward && photo && lines.length === 1
    ? '<label class="step-evidence">Фото до 5 МБ (необязательно)<input type="file" accept="image/jpeg,image/png,image/webp" id="step-evidence" name="evidence"></label>'
    : nb.forward && required.length
    ? `<label class="step-evidence">Документ: ${esc(required.map(r => r.title).join(', '))}
       <small>Связанный документ или файл до 5 МБ${lines.length > 1 ? ' (для файла выберите одну строку)' : ''}</small>
       <input type="file" name="evidence" id="step-evidence"${lines.length !== 1 ? ' disabled' : ''}></label>` : '';
  const forward = nb.forward
    ? `<button type="button" data-testid="step-next" data-step-warning="${esc(point.processId+'.'+point.step)}" data-warning-key="batch.${esc(point.processId)}.${point.step}" data-action-label="${action}" data-prompt="${prompt}" data-from="${esc(step?.titles.join(' / ') ?? '')}" data-to="${esc(destination)}"
        hx-post="/ui/lines/step" hx-encoding="multipart/form-data" hx-include="[id='lines-filter'],[id='step-evidence']"${hidden ? ' disabled' : ''}
        hx-vals="${esc(JSON.stringify({ dir: 'next', ids: lines.map(l => l.id).join(','), process: point.processId, step: point.step }))}"
        hx-target="#lines-panel" hx-swap="outerHTML"
        title="${esc(destination)}">${action}</button>`
    : '<span class="hint" data-testid="step-end">процесс завершён</span>';

  return `<div class="steps-panel" data-testid="steps-panel" data-process="${esc(point.processId)}"
   data-step="${point.step}">
 <span class="hint" data-testid="steps-where">Процесс ${esc(point.processId)}, шаг
   <strong>${point.step}</strong> из ${nb.total}</span>
 ${upload}<span class="buttons">${back} ${forward}</span>
</div>`;
}
