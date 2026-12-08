// Разовый проводочный патч (Gate H/E/C/I). Все 4 файла — точечные замены строк, без правки бизнес-логики вне утверждённых решений.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = resolve(process.cwd(), 'src');
const rep = (p: string) => resolve(ROOT, p);

function patch(file: string, pairs: [string, string][], mustMatch = true) {
  let c = readFileSync(rep(file), 'utf8');
  for (const [old, neu] of pairs) {
    if (!c.includes(old)) { console.error('NOMATCH in ' + file + ' :: ' + old.slice(0, 90)); continue; }
    c = c.split(old).join(neu);
  }
  writeFileSync(rep(file), c, 'utf8');
  console.log('patched ' + file);
}

// 1) lines-query.ts: экспорт полнострочной загрузки (LIST_SQL/buildFilter уже есть в модуле)
patch('lines-query.ts', [
  ['export async function loadRows(', "// GATE E/H: каноническая загрузка всей строки view (50 колонок + offers-подзапросы), без N+1 (E.4).\nexport async function canonLoadRows(operation: string, filters: Record<string, unknown> = {}, limit = 100): Promise<Record<string, unknown>[]> {\n  const all = { ...filters, view: operation === 'purchase' ? 'purchases' : 'sales', limit, cursor: 0 } as LineFilters;\n  const { where, params } = buildFilter(all);\n  params.push(limit);\n  const sql = LIST_SQL.replace('%WHERE%', where).replace('%LIMIT%', `$${params.length}`);\n  const r = await pool.query<Record<string, unknown>>(sql, params);\n  return r.rows;\n}\n\nexport async function loadRows("],
], true);

// 2) lines-ui.ts: строки → канонический рендерер (заголовки/порядок/группы из реестра; «Поставка» внутри delivery_term; 58 колонок)
patch('lines-ui.ts', [
  ["import { linesTable } from './views/lines.ts';", "import { linesTable } from './views/lines.ts';\nimport { canonTableHtml } from './views/canon-lines.ts';"],
  ['import { loadRows } from \'./lines-query.ts\';', "import { loadRows, canonLoadRows } from './lines-query.ts';"],
  ['${linesTable(rows, operation, role)}', '${canonTableHtml(rows.map((r) => r as unknown as Record<string, unknown>), { view: operation === \'purchase\' ? \'purchases\' : \'sales\', role, statuses: STATUSES.map((s) => s.id), signedOriginal: false })}'],
], true);

// 3) lines.ts: серверная граница чтения стоимости перед сериализацией JSON (OD-ARM-01/C.1) — strip через проекцию
patch('lines.ts', [
  ["import { hideColumns } from './domain/columns.ts';", "import { hideColumns } from './domain/columns.ts';\nimport { stripRestrictedRow, type CanonCell } from './domain/canon-projection.ts';"],
  ['return c.json({ items: hideColumns(roleOf(c), rows.rows) as never[],', 'const role = roleOf(c);\n  const stripped = (rows.rows as Record<string, unknown>[]).map((r) => stripRestrictedRow(r, role));\n  return c.json({ items: hideColumns(role, stripped) as never[],'],
], true);

// 4) supply-options.ts: серверная граница цены предложения для ролей без финансовых прав (C.1, не ослабляем admin/manager)
patch('supply-options.ts', [
  ['import { roleOf } from \'./auth.ts\';', "import { roleOf } from './auth.ts';\nimport { costVisible } from './domain/od-arm-contract.ts';"],
  ['    price: o.price::text,', '    price: costVisible(roleOf(c)) ? o.price::text : null,'],
  ['      price: r.price, onHand: r.on_hand,', '      price: costVisible(roleOf(c)) ? r.price : null, onHand: r.on_hand,'],
], false);

// 5) lines-fields.ts: OD-ARM-03 (база РРЦ, не себестоимость) + C.2 (закрытая строка/зарегистрированный документ неизменяемы) + I.5 запрет прямых расчётных/складских полей
patch('lines-fields.ts', [
  ['  const current = await loadLine(id);', "  const current = await loadLine(id);\n  // GATE C.2/I.4: закрытые строки и зарегистрированные документы неизменяемы (OD-ARM-02 не ослабляет); подписание не открывает\n  if (current.status === 'closed' || current.status === 'shipped' || current.status === 'return') {\n    return problemResponse(c, new Problem(409, 'line_closed', `Строка ${id} в статусе ${current.status} неизменяема (OD-ARM-02)`), 'status');\n  }\n  if (DIRECT_FORBIDDEN_FIELDS.has(field)) {\n    return problemResponse(c, new Problem(400, 'field_protected', `Поле «${field}» не редактируется напрямую: требуется операция (OD-ARM-04/07, I.5)`), field);\n  }"],
  ['      set coefficient = $2::numeric,\n              sale_price = case when cost_price is null or cost_price = 0 then sale_price\n                                else round(cost_price * $2::numeric, 2) end,', '      set coefficient = $2::numeric,\n              sale_price = case when rrc is null or rrc = 0 then sale_price else round(rrc * $2::numeric, 2) end,'],
], true);

console.log('WIRING PATCH DONE');