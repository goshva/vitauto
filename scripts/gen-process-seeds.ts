import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { P, type ProcessSeed } from './gen-process-seeds-data.ts';

// Генератор сидов процессов: пишет db/seed/processes/<id>.sql — по файлу на процесс (задание §2.3).
// Один генератор вместо рукописных файлов: общий каркас, иначе расхождение (снятая отметка,
// созданный заказ) давало бы разные начальные условия у похожих процессов.
//
// Начальное состояние из СМЫСЛА процесса (manual §4), не выдумано:
//   N1 «Заявка» → new; K3 «Комплектация» → assembly; M10 после отгрузки → ordered;
//   N3 «Возврат товара» → shipped; M16 «Возврат поставщику» → return; N2a «Получение товара» → ready_to_ship.
//
// B3: поставщик — СТРОКЕ закупки (mixed_order: строка 1 — склад M3 без поставщика, строка 2 — M4 с ним), не процессу.
// B4: вид услуги — только явный service_kind_id строки-работы (car_repair_in); repair_stock — запчасть.
// C1: итог заказа = Σ(sale_price строки × quantity строки) — согласован со строками.
// D3: on conflict (id) do update по всем колонкам строки — повторный запуск сида сходится.

const hex = (n: number): string => n.toString(16).padStart(2, '0');
const orderId = (i: number) => `a0000000-0000-0000-0000-00000000f0${hex(i)}`;
const escSql = (s: string): string => s.replace(/'/g, "''");

function lineIds(p: ProcessSeed): string[] {
  const idx = hex(p.index);
  return p.lines === 1 ? [`b0000000-0000-0000-0000-0000000000${idx}`] : [`b0000000-0000-0000-0000-00000000${idx}01`, `b0000000-0000-0000-0000-00000000${idx}02`];
}
function moveIds(p: ProcessSeed): string[] {
  const idx = hex(p.index);
  return p.lines === 1 ? [`c0000000-0000-0000-0000-0000000000${idx}`] : [`c0000000-0000-0000-0000-00000000${idx}01`, `c0000000-0000-0000-0000-00000000${idx}02`];
}

function shippedSql(p: ProcessSeed, id: string): string {
  if (!p.shipped) return '';
  const moveId = moveIds(p)[0]!;
  const shipId = 'eeeeeeee-1111-1111-1111-111111111108';
  const nom = p.nomenclatureId ? `'${p.nomenclatureId}'` : 'null';
  return `
insert into shipment (id, number, status, operation, date, counterparty_id, warehouse_id)
values ('${shipId}', 'ОТ-RETURN-001', 'shipped', 'sale', current_date, '${CUSTOMER}', '44444444-4444-4444-4444-444444444401')
on conflict (id) do update set status = 'shipped';
update line set shipment_doc_id = '${shipId}' where id = '${id}';
insert into stock_move (id, nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment)
values ('${moveId.replace(/^c0/, 'c1')}', ${nom}, '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'receipt', ${Math.max(1, p.stock)}, '${id}', 'Приход до отгрузки сида ${p.id}'),
       ('${moveId}', ${nom}, '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'expense', ${Math.max(1, p.stock)}, '${id}',
        'Отгрузка сида ${p.id} — фактическое движение (N3, инвариант 4): возврат только по отгруженному')
on conflict (id) do update set kind = excluded.kind;
`;
}

function sql(p: ProcessSeed): string {
  const ids = lineIds(p);
  const moves = moveIds(p);
  const oid = orderId(p.index);
  const del = ids.map((id) => `delete from line_mark where id = '${id}';\ndelete from line_fact where id = '${id}';\ndelete from stock_move where line_id = '${id}';\ndelete from line where id = '${id}';`).join('\n');

  const inserts = ids.map((id, i) => {
    const stockQty = i === 0 ? p.stock : 0;
    const pair = stockQty > 0;
    const sale = p.salePrice ?? P.PRICE[p.id] ?? 1200;
    const cost = p.costPrice ?? P.COST[p.id] ?? Math.round(sale * 0.65);
    const rrc = p.rrc ?? Math.round(sale * 1.18);
    const norm = p.normHours ?? P.NORM_HOURS[p.id] ?? null;
    const coefficient = p.coefficient ?? P.COEFFICIENT;
    const urgency = p.urgency ?? (P.URGENT.has(p.id) ? 'срочно' : P.URGENCY_DEFAULT);
    const territory = p.territory ?? P.TERRITORY;
    const comment = p.comment ?? p.note ?? '';
    // B3: поставщик — строке закупки (stockQty===0), а не процессу целиком (mixed_order: строка 1 — склад).
    const supplier = p.supplierId ?? ((P.PURCHASE.has(p.id) && stockQty === 0) ? P.SUPPLIER : null);
    // B4: вид услуги — только явный признак строки-работы; car у процесса запчасть работой не делает.
    const serviceKind = p.serviceKindId ?? null;
    const extra = pair ? `,\n        warehouse_id, cell_id` : '';
    const extraVal = pair ? `,\n        '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802'` : '';
    const stock = stockQty > 0
      ? `\ninsert into stock_move (id, nomenclature_id, warehouse_id, cell_id, kind, quantity, line_id, comment)\nvalues ('${moves[i]}',\n        '${p.nomenclatureId}', '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',\n        'receipt', ${stockQty}, '${id}', 'Начальный остаток сида ${p.id}');\n`
      : '';
    const shipped = shippedSql(p, id);
    // Процессный сид моделирует НАЧАЛЬНОЕ состояние процесса (manual §4): процесс назначается,
    // строка стоит на шаге 1. Без process_id строка «вне процесса» и по шагам не двигается.
    const startStep = 1;
    return `insert into line (id, customer_order_id, operation, status, quantity,
        nomenclature_id, customer_id, contract_id, order_date,
        internal_order_number, process_id, process_step,
        sale_price, cost_price, rrc, norm_hours, coefficient,
        urgency, territory, comment, supplier_id, service_type_id${extra})
values ('${id}', '${oid}', 'sale', '${p.status}', ${i + 1},
        ${p.nomenclatureId ? `'${p.nomenclatureId}'` : 'null'}, '${CUSTOMER}', '${CONTRACT}',
        '2026-11-13', 'ВТ-${p.id.toUpperCase()}-${i + 1}', '${p.id}', ${startStep}, ${sale}, ${cost}, ${rrc},
        ${norm === null ? 'null' : norm}, ${coefficient},
        ${urgency ? `'${escSql(urgency)}'` : 'null'}, '${escSql(territory)}', '${escSql(comment)}',
        ${supplier ? `'${supplier}'` : 'null'}, ${serviceKind ? `'${serviceKind}'` : 'null'}${extraVal})
on conflict (id) do update set status = excluded.status, quantity = excluded.quantity,
        nomenclature_id = excluded.nomenclature_id, customer_id = excluded.customer_id,
        contract_id = excluded.contract_id, order_date = excluded.order_date,
        internal_order_number = excluded.internal_order_number, process_id = excluded.process_id,
        process_step = excluded.process_step, sale_price = excluded.sale_price,
        cost_price = excluded.cost_price, rrc = excluded.rrc, norm_hours = excluded.norm_hours,
        coefficient = excluded.coefficient, urgency = excluded.urgency, territory = excluded.territory,
        comment = excluded.comment, supplier_id = excluded.supplier_id,
        service_type_id = excluded.service_type_id${extra ? ', warehouse_id = excluded.warehouse_id, cell_id = excluded.cell_id' : ''};
insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
values ('${id}', 'ЗК-${p.id.toUpperCase()}-${i + 1}', '${p.factName}', '${i + 1}', '${p.article}', 'шт', 'А123ВС777');
insert into line_mark (id, marked, marked_by_id) values ('${id}', false, null)
on conflict (id) do update set marked = excluded.marked, marked_by_id = excluded.marked_by_id;
${stock}${shipped}`;
  }).join('\n');

  const carNote = p.car
    ? `\n-- Автомобиль: процесс начинается с открытия заказ-наряда (G1).\ninsert into work_order (number, date, car_id, counterparty_id, organization_id, service_type_id, total)\nvalues ('ЗН-${p.id.toUpperCase()}', '2026-11-13',\n        '${CAR}', '${CUSTOMER}', '${ORG}', '${SERVICE_KIND}', 0)\non conflict do nothing;\nupdate line set work_order_id=(select id from work_order where number='ЗН-${p.id.toUpperCase()}' and deleted_at is null order by id limit 1)\nwhere customer_order_id='${oid}' and work_order_id is null;\n`
    : '';

  const sale0 = p.salePrice ?? P.PRICE[p.id] ?? 1200;
  // C1: итог заказа = Σ (sale_price строки × quantity строки) — явно по строкам, не «строки × цена».
  const lineTotals = ids.map((_id, i) => sale0 * (i + 1));
  const total = lineTotals.reduce((a, b) => a + b, 0);
  return `-- Процесс ${p.id}: ${p.title}
-- Начальное состояние: статус «${p.status}», строк ${p.lines}, остаток ${p.stock}. ${p.note}
-- Фиксированные UUID: тест ссылается на конкретную строку, а не ищет «что-нибудь».
-- Файл сгенерирован scripts/gen-process-seeds.ts — правки вносятся в таблицу процессов.
-- Цена/срочность: sale_price=${sale0}, cost_price=${p.costPrice ?? P.COST[p.id] ?? Math.round(sale0 * 0.65)}, rrc=${p.rrc ?? Math.round(sale0 * 1.18)}, urgency=${p.urgency ?? (P.URGENT.has(p.id) ? 'срочно' : '—')}. Заполняет колонки, которые в UI были пустыми.

${del}
delete from customer_order where id = '${oid}';

insert into customer_order (id, number, date, operation, client_order_number,
                            counterparty_id, contract_id, organization_id, ship_date, total)
values ('${oid}', 'TEST-${p.id.toUpperCase()}-001', '2026-11-13', 'sale', 'ЗК-${p.id.toUpperCase()}-1',
        '${CUSTOMER}', '${CONTRACT}', '${ORG}', '2026-11-20', ${total});

${inserts}${carNote}`;
}

const CUSTOMER = '66666666-6666-6666-6666-666666666601';
const CONTRACT = 'ee000000-0000-0000-0000-000000000003';
const ORG = '55555555-5555-5555-5555-555555555501';
const CAR = 'cccccccc-cccc-cccc-cccc-cccccccccc01';
const SERVICE_KIND = '22222222-2222-2222-2222-222222222201';

// Генератор лежит в scripts/, а сиды — в db/seed/processes/.
export const PROCESS_SEED_DIR = resolve(import.meta.dir, '../db/seed/processes');

/** Записать сиды процессов (идемпотентно: детерминированные UUID, удаление по id перед вставкой). */
export function generateProcessSeeds(): void {
  for (const p of P.PROCESSES) writeFileSync(resolve(PROCESS_SEED_DIR, `${p.id}.sql`), sql(p), 'utf8');
  console.log(`сиды процессов записаны: ${P.PROCESSES.length} файлов`);
}

generateProcessSeeds();
