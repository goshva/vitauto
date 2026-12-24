// R1/E1. Канон-таблица 58: отметка строки — рабочий флажок в СУЩЕСТВУЮЩЕЙ колонке
// cell_select (а не текст «true»/«false»), визуальное выделение отмеченной строки,
// сохранение действующего отбора (hx-include), без дополнительной канон-колонки (58, не 59).
// Проверка рендера — без БД.
import { describe, expect, test } from 'bun:test';
import { canonTableHtml } from '../../src/views/canon-lines.ts';

const row = (id: string, marked: boolean) =>
  ({ id, order: '1', status: 'new', marked, actorMarked: marked, nomenclature: 'Фильтр', factName: 'Фильтр', quantity: '1', salePrice: '500' });

describe('R1/E1 канон-отметка', () => {
  test('отмеченная строка рендерит флажок (input checkbox), а не текст true/false', () => {
    const html = canonTableHtml([row('a1000000-0000-0000-0000-000000005001', true)], { view: 'sales', role: 'admin', statuses: [] });
    expect(html, 'нет элемента выбора строки').toContain('type="checkbox"');
    expect(html, 'нет data-testid флажка строки').toContain('data-testid="mark-canon-a1000000-0000-0000-0000-000000005001"');
    expect(html, 'отметка потеряла сохранение отбора (hx-include)').toContain('hx-include="#lines-filter"');
    const tdCells = (html.match(/<td[^>]*data-column-id="cell_select"[\s\S]*?<\/td>/g) ?? []).filter(
      (c) => !c.includes('<th'),
    );
    expect(tdCells.length, 'нет ячейки cell_select (td)').toBe(1);
    expect(tdCells[0], 'в ячейке отметки остался текст «true»').not.toContain('>true<');
    expect(tdCells[0], 'в ячейке отметки остался текст «false»').not.toContain('>false<');
  });

  test('снятие отметки: флажок без checked; класс row-marked только у отмеченной строки', () => {
    const html = canonTableHtml(
      [row('a1000000-0000-0000-0000-000000005001', false), row('a1000000-0000-0000-0000-000000005002', true)],
      { view: 'sales', role: 'admin', actorId: 'u1', statuses: [] },
    );
    expect(html, 'отмеченная строка не подсвечена row-marked').toContain('row-marked');
    const markedPos = html.indexOf('data-testid="row-a1000000-0000-0000-0000-000000005002"');
    const unmarkedPos = html.indexOf('data-testid="row-a1000000-0000-0000-0000-000000005001"');
    expect(markedPos).toBeGreaterThan(-1);
    expect(unmarkedPos).toBeGreaterThan(-1);
    expect(html.slice(markedPos - 300, markedPos + 120), 'marked-строка без row-marked').toContain('row-marked');
    expect(html.slice(unmarkedPos - 300, unmarkedPos + 120), 'unmarked-строка подсвечена (не должно)').not.toContain('row-marked');
    const body = html.slice(html.indexOf('<tbody'), html.indexOf('</tbody>'));
    const checkedCount = (body.match(/ checked/g) ?? []).length;
    expect(checkedCount, `ожидался ровно один « checked» (у отмеченной), найдено ${checkedCount}`).toBe(1);
  });

  test('58 исходных колонок, 3 расчётных и одна отметка на строку', () => {
    const html = canonTableHtml([row('a1000000-0000-0000-0000-000000005001', false)], { view: 'sales', role: 'admin', statuses: [] });
    const thCount = (html.match(/<th class="c-col /g) ?? []).length;
    const pricing = html.match(/<th class="c-col c-(pricing_base|markup_percent|gross_profit)"/g) ?? [];
    expect(new Set(pricing).size).toBe(3);
    expect(thCount).toBe(58+3);
    const tdCellSelect = (html.match(/<td[^>]*data-column-id="cell_select"/g) ?? []).length;
    expect(tdCellSelect, 'колонка отметки задвоена').toBe(1);
  });
});

test('M2 показывает сравнение номенклатуры только в подсказке задачи', () => {
  const line = { ...row('a1000000-0000-0000-0000-000000005001', false), operation:'sale',
    processId:'happy', processStep:3, taskLabel:'M2 · Поиск + подбор номенклатуры',
    factArticle:'F1', nomenclatureArticle:'A1' };
  const html = canonTableHtml([line], { view:'sales', role:'manager', tasks:true, statuses:[] });
  expect(html).toContain('title="M2 · Поиск + подбор номенклатуры\nФАКТ · F1 · Фильтр → A1 · Фильтр">Поиск + подбор номенклатуры</span></td>');
});

test('При выборе роли задача идёт перед карточкой, переход виден в подсказке', () => {
  const line = { ...row('a1000000-0000-0000-0000-000000005001', false), taskLabel: 'N1 → M2 · Принять заявку' };
  const options = { view: 'sales' as const, role: 'manager', statuses: [] };
  const html = canonTableHtml([line], { ...options, tasks: true });
  expect(html).toContain('>Задача</th><th scope="col">Карточка</th>');
  expect(html).toContain('title="N1 → M2 · Принять заявку">Принять заявку</span>');
  expect(html.indexOf('mark-canon-' + line.id)).toBeLessThan(html.indexOf('class="task-label"'));
  expect(html.indexOf('class="task-label"')).toBeLessThan(html.indexOf('open-line-card line-quick'));
  const all = canonTableHtml([line], options);
  expect(all).toContain('open-line-card line-quick');
  expect(all).toContain('title="Открыть карточку строки · Фильтр');
  expect(all).toContain('aria-controls="line-card" aria-expanded="false"');
  expect(all).not.toContain('class="task-label"');
});
