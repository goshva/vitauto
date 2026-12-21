import { parseQuantity, parseUrgent } from './import-numbers.ts';
// Шаблон заявки и разбор вставки из буфера (ФТ v2 п. 8).
//
// «Заявка вставляется из буфера обмена (Ctrl+V) построчно, БЕЗ ПОРЧИ ЧИСЕЛ».
//
// Про «порчу чисел» стоит сказать отдельно, потому что это и есть суть требования.
// Excel в русской локали печатает дробную часть через запятую, а разряды разделяет
// ПРОБЕЛОМ (иногда неразрывным): «1 234,56». Если такой текст разобрать наивно,
// получится 1 (число) и «234,56» (мусор) — или 123456. Ошибка тихая: строка
// создастся, количество будет неверным, и заметят это на складе.
//
// Поэтому единица измерения отделена от количества, а количество разбирается
// отдельной функцией с явными правилами.

export interface ParsedRow {
  /** Номер строки во вставленном тексте — для сообщения об ошибке. */
  line: number;
  name: string;
  article: string | null;
  quantity: string;
  unit: string | null;
  clientNumber: string | null;
  orderDate: string | null;
  orderInternalNumber: string | null;
  plate: string | null;
  urgent: boolean;
  urgencyText: string | null;
  base: string | null;
  comment: string | null;
}

interface ParseResult {
  rows: ParsedRow[];
  errors: string[];
}

/** Колонки шаблона. Порядок — он же порядок в шапке файла. */
export const COLUMNS = [
  'Дата заказа', '№ заказ внутренний наш', '№ заказ клиент',
  'Срочность (ФАКТ) она же комментарий со стороны заказчика', 'Машина ГРЗ (ФАКТ)',
  'Территория (ФАКТ)', 'Наименование (ФАКТ)', 'Артикул (ФАКТ)', 'кол-во (ФАКТ)', 'ед. изм. (ФАКТ)',
  'Комментарий',
] as const;

/** Образцы строк. Нужны: по пустому шаблону неясно, что писать в колонки. */
const TEMPLATE_ROWS: string[][] = [
  ['12.12.2026', 'DEMO-N1-02', 'DEMO-N1-02', 'Обычная заявка', 'А123ВС77', 'Москва', 'Фильтр масляный', 'FLT-OIL-001', '2', 'шт', ''],
  ['', '', 'З-1001', 'Срочно, просьба к сроку от клиента', 'А123ВС77', 'Москва', 'Деталь по описанию клиента', 'ART-CLIENT-002', '1', 'шт', 'Комментарий к строке'],
];

/**
 * Синонимы заголовков колонок.
 *
 * Разбор идёт ПО ИМЕНАМ, а не по позициям, и это не украшательство: в Excel колонки
 * переставляют и переименовывают, а реестр заказчика живёт своей жизнью. Первая
 * версия читала `cells[2]` жёстко — и на файле с другим порядком колонок количество
 * молча становилось пустым, а строки не создавались.
 */
const ALIASES: Record<string, string[]> = {
  name: ['наименование', 'номенклатура', 'позиция', 'товар', 'деталь', 'как написал клиент', 'наименование клиента', 'наименование заказчика', 'наименование детали'],
  article: ['артикул', 'код', 'артикул поставщика', 'артикул клиента', 'артикул заказчика', 'артикул детали'],
  quantity: ['кол-во', 'количество', 'колво', 'qty'],
  unit: ['ед.', 'ед', 'единица', 'единица измерения', 'ед. изм.', 'ед. изм', 'ед изм'],
  plate: ['гос. номер', 'гос номер', 'госномер', 'номер авто', 'номер тс', 'машина грз', 'грз'],
  urgent: ['срочно', 'срочность', 'срочность факт', 'срочность она же комментарий со стороны заказчика', 'срочность факт она же комментарий со стороны заказчика', 'комментарий со стороны заказчика', 'комментарий заказчика'],
  base: ['база', 'склад', 'территория'],
  clientNumber: ['№ заказа', 'номер заказа', 'заказ клиента', '№ заказа клиента', '№ заказ клиент', '№ заказ клиент наш'],
  orderDate: ['дата заказа', 'дата'],
  orderInternalNumber: ['№ заказ внутренний наш', 'заказ внутренний наш', 'внутренний номер заказа', '№ заказа внутренний', 'заказ внутренний', 'внутренний заказ'],
  comment: ['комментарий', 'комментарий к строке', 'примечание'],
};

/** Позиция колонки по её названию в шапке. */
const fieldOf = (header: string): string | null => {
  const h = header.trim().toLowerCase().replace(/\s+/g,' ').replace(/\s*\(\s*факт\s*\)/g, '').trim();
  for (const [field, names] of Object.entries(ALIASES)) {
    if (names.includes(h)) return field;
  }
  return null;
};

/**
 * Разбирает вставленный текст.
 *
 * Разделитель определяется по первой непустой строке: табуляция (вставка из Excel),
 * точка с запятой (русский CSV) или запятая.
 *
 * Если первая строка — ШАПКА (в ней узнаются названия колонок), столбцы берутся по
 * именам, и порядок может быть любым. Без шапки работает порядок шаблона.
 */
export function parsePasted(text: string): ParseResult {
  const rows: ParsedRow[] = [];

  const raw = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim() !== '');
  if (lines.length === 0) return { rows, errors: ['Пусто: вставьте заполненный шаблон.'] };

  const sample = lines[0]!.includes('\t') ? '\t'
    : lines[0]!.includes(';') ? ';'
      : lines[0]!.includes(',') ? ',' : null;
  if (!sample) {
    return { rows, errors: ['Не вижу колонок: разделитель — табуляция, «;» или «,».'] };
  }

  const cut = (l: string): string[] => l.split(sample).map((c) => c.trim().replace(/^"|"$/g, ''));

  return parseCells(lines.map(cut));
}

export function parseCells(lines: string[][], numeric?: (row: number, col: number) => number | undefined): ParseResult {
  const errors: string[] = [];
  const rows: ParsedRow[] = [];
  if (!lines.length) return {rows, errors:['Лист пуст.']};
  // Шапка или данные в первой строке? Узнаём по названиям колонок.
  const first = lines[0]!;
  const positions = first.map(fieldOf);
  const hasHeader = positions.includes('quantity') || (positions.includes('name') && !parseQuantity(first[2] ?? ''));
  const start = hasHeader ? 1 : 0;

  // Карта «поле → индекс». Без шапки — порядок шаблона.
  const DEFAULT_ORDER = ['name', 'article', 'quantity', 'unit', 'plate', 'urgent', 'base', 'clientNumber', 'orderDate', 'orderInternalNumber', 'comment'];
  const at: Record<string, number> = {};
  if (hasHeader) {
    positions.forEach((f, i) => { if (f !== null && (at[f] === undefined || /\(\s*факт\s*\)| (клиента|заказчика)$/i.test(first[i]!))) at[f] = i; });
  } else {
    DEFAULT_ORDER.forEach((f, i) => { at[f] = i; });
  }

  if (hasHeader && at.quantity === undefined) {
    errors.push('В шапке нет колонки с количеством («Кол-во») — проверьте, что взят шаблон АРМ.');
  }

  const cell = (cells: string[], field: string): string =>
    at[field] === undefined ? '' : (cells[at[field]!] ?? '');

  for (let i = start; i < lines.length; i++) {
    // Номер строки — как в исходном тексте, чтобы человек нашёл её в Excel.
    const lineNo = i + 1;
    const cells = lines[i]!;
    if (!cells.some(Boolean)) continue;

    const name = cell(cells, 'name');
    if (name === '') {
      errors.push(`Строка ${lineNo}: заполните наименование.`);
      continue;
    }

    const rawNumber = at.quantity === undefined ? undefined : numeric?.(i, at.quantity);
    const quantity = rawNumber === undefined ? parseQuantity(cell(cells, 'quantity')) : String(rawNumber);
    if (!quantity || !/^\d{1,8}(\.\d{1,2})?$/.test(quantity) || Number(quantity) <= 0) {
      errors.push(`Строка ${lineNo}: количество «${cell(cells, 'quantity')}» не разобрано. Укажите положительное число до 8 цифр и до 2 знаков после запятой.`);
      continue;
    }

    // Поля шапки берём из КАЖДОЙ строки, а не из первой: в реестре их пишут в каждой,
    // и разное «База» у соседних строк — обычное дело.
    rows.push({
      line: lineNo,
      name,
      article: cell(cells, 'article') || null,
      quantity,
      unit: cell(cells, 'unit') || null,
      plate: cell(cells, 'plate') || null,
      urgent: parseUrgent(cell(cells, 'urgent')),
      urgencyText: cell(cells,'urgent') || null,
      base: cell(cells, 'base') || null,
      clientNumber: cell(cells, 'clientNumber') || null,
      orderDate: cell(cells, 'orderDate') || null,
      orderInternalNumber: cell(cells, 'orderInternalNumber') || null,
      comment: cell(cells, 'comment') || null,
    });
  }

  if (rows.length === 0 && errors.length === 0) {
    errors.push('Ни одной строки с наименованием и количеством.');
  }
  return { rows, errors };
}

/** Дата заказа «ДД.ММ.ГГГГ» (или ISO) → ISO для базы. Пусто — null: возьмётся дата документа. */
export function parseOrderDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const s = String(value).trim();
  const iso = s.replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, '$3-$2-$1');
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const d = new Date(iso);
    if (Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso) return iso;
  }
  return null;
}

/** Текст шаблона. Точка с запятой и BOM — чтобы Excel открыл его колонками. */
export function templateText(): string {
  const escape = (v: string): string => (/[";\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const head: string[] = [...COLUMNS];
  return '\uFEFF' + [head, ...TEMPLATE_ROWS]
    .map((row) => row.map(escape).join(';'))
    .join('\r\n') + '\r\n';
}
