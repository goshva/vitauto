import { readFileSync, writeFileSync } from 'node:fs';
import { INVOICE_STATES } from '../src/domain/invoice-state.ts';
import { RETURN_STATES } from '../src/domain/return-state.ts';
import { SUPPLIER_ORDER_STATES } from '../src/domain/supplier-order-state.ts';
import { WORK_ORDER_STATES } from '../src/domain/work-order-state.ts';
import { SHIPMENT_STATES } from '../src/domain/shipment-state.ts';
import { PROCESSES, TOTAL_STEPS } from '../src/domain/process-map.ts';

const machines = {
  'Заказ поставщику': SUPPLIER_ORDER_STATES,
  'Счёт': INVOICE_STATES,
  'Отгрузка': SHIPMENT_STATES,
  'Возврат': RETURN_STATES,
  'Заказ-наряд': WORK_ORDER_STATES,
};
const out = [
  '# Состояния документов и шаги процессов', '',
  'Сформировано командой bun run docs:ddd. Для проверки выполните bun run verify:ddd.',
  'Справочник отражает таблицы переходов src/domain и карту db/process-map.json. Обработчики дополнительно проверяют права и условия операции.',
  '', '## Документы', '',
  'Прочерк в последнем столбце означает, что в таблице переходов нет следующего состояния.', '',
  '| Документ | Код | Состояние | Допустимые переходы |', '|---|---|---|---|',
];
function cell(text: string) {
  return text.replaceAll('|', '&#124;').replace(/\r?\n/g, ' ');
}
for (const [name, states] of Object.entries(machines)) {
  for (const [id, state] of Object.entries(states)) {
    for (const target of state.next) {
      if (!Object.hasOwn(states, target)) throw Error(`${name} — неизвестное состояние ${target}`);
    }
    out.push(`| ${name} | ${id} | ${cell(state.title)} | ${state.next.join(', ') || '—'} |`);
  }
}
out.push('', '## Процессы', '',
  `Сценариев — ${PROCESSES.length}, шагов — ${TOTAL_STEPS}. Прочерк в статусе означает, что шаг не меняет статус строки.`);
for (const process of PROCESSES) {
  out.push('', `### ${process.title} (${process.id})`, '',
    '| Шаг | Узлы | Действия | Роли | Статус строки |', '|---:|---|---|---|---|');
  for (const step of process.steps) {
    out.push('| ' + [String(step.n), step.nodes.join(', '), step.titles.join(' / '),
      step.roles.join(', '), step.status ?? '—'].map(cell).join(' | ') + ' |');
  }
}
const file = new URL('../docs/ddd-processes.md', import.meta.url);
const expected = out.join('\n') + '\n';
if (process.argv.includes('--write')) writeFileSync(file, expected);
else if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== expected) {
  throw Error('Справочник устарел. Выполните bun run docs:ddd и проверьте изменения.');
}
console.log(`DDD — автоматов ${Object.keys(machines).length}, процессов ${PROCESSES.length}, шагов ${TOTAL_STEPS}`);
