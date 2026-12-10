import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// Генератор сидов процессов. Пишет `db/seed/processes/<id>.sql` — по файлу на процесс,
// как требует задание §2.3. Генератор, а не девять рукописных файлов: у них общий
// каркас, и расхождение в нём (забыл снять отметку, забыл создать заказ) давало бы
// разные начальные условия у похожих процессов.
//
// Начальное состояние выведено из СМЫСЛА процесса, а не выдумано:
//   N1 «Заявка»         → new
//   K3 «Комплектация»   → assembly   (сборочный лист уже печатают)
//   M10 после отгрузки  → ordered    (заказ у поставщика размещён)
//   N3 «Возврат товара» → shipped    (вернуть можно только отгруженное)
//   M16 «Возврат поставщику» → return
//   N2a «Получение товара» → ready_to_ship (клиент отказался при получении)

interface ProcessSeed {
  id: string;
  index: number;
  title: string;
  status: string;
  lines: number;
  stock: number;
  factName: string;
  article: string;
  nomenclatureId?: string;
  car?: boolean;
  shipped?: boolean;
  note: string;
  /** Розничная цена строки (sale_price). Демо-значения — чтобы колонки цены не были пустыми. */
  salePrice?: number;
  /** Закупочная цена строки (cost_price) — то, что снабженец выбрал у поставщика. */
  costPrice?: number;
  /** Рекомендованная розничная цена (rrc). */
  rrc?: number;
  /** Нормо-часы — только у работ (car_repair_in). */
  normHours?: number;
  /** Коэффициент-множитель (ФТ v2 п. 1) — менеджер задаёт вручную; в сиде демо-значение. */
  coefficient?: number;
  /** Срочность (ФТ v2 п. 9) — метка «срочно», не меняет порядок закупки. */
  urgency?: string;
  /** Территория поставки. */
  territory?: string;
  /** Комментарий менеджера — берём из note процесса (он описывает путь по шагам). */
  comment?: string;
  /** Выбранный поставщик (строки, идущие через закупку M4). supplier_offer_id остаётся пустым — выбор делает снабженец. */
  supplierId?: string;
  /** Вид услуги (service_type_id) — у строк-работ. */
  serviceKindId?: string;
}

// Демо-цены по процессам: соответствуют цене номенклатуры из refs.sql (там price: 500/1050/2250…)
// плюс закупочная ниже розницы и РРЦ чуть выше. Не «подогнанные» — это то, что увидят в UI.
const PRICE: Record<string, number> = {
  happy: 500, stock: 1050, mixed_order: 2250, delivery_split: 1650, virtual_buy: 1200,
  defect: 1350, cancel_supplier: 1200, return: 500, return_mgr: 1050, return_internal: 2250,
  car_repair_in: 1500, repair_stock: 1050,
};
const COST: Record<string, number> = {
  happy: 320, stock: 700, mixed_order: 1500, delivery_split: 1100, virtual_buy: 850,
  defect: 900, cancel_supplier: 820, return: 340, return_mgr: 700, return_internal: 1500,
  car_repair_in: 1000, repair_stock: 700,
};
// Процессы, чей путь идёт через закупку у поставщика (M4): у строки есть поставщик.
const PURCHASE = new Set(['happy', 'delivery_split', 'virtual_buy', 'cancel_supplier', 'mixed_order', 'car_repair_in']);
const URGENT = new Set(['happy', 'car_repair_in']); // «срочно» — метка; порядок закупки (order) не трогаем
const URGENCY_DEFAULT = 'обычная'; // не-пусто: колонка срочности видна в UI, пустая не показываем
const NORM_HOURS: Record<string, number> = { car_repair_in: 1.5 }; // работа: нормо-часы есть, у запчастей нет
const COEFFICIENT = 1.25; // множитель демо: цена × 1.25, показательно виден колонкой и в coefficientCalculated
const TERRITORY = 'Москва';
const SUPPLIER = '66666666-6666-6666-6666-666666666604'; // АвтооптТорг (есть предложения в refs.sql)
const escSql = (s: string) => s.replace(/'/g, "''");

const PROCESSES: ProcessSeed[] = [
  { id: 'happy', index: 1, title: 'Основной: закупка → отгрузка', status: 'new', lines: 1, stock: 0,
    factName: 'Фильтр масляный', article: 'FLT-OIL-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777702',
    note: 'остатка нет намеренно — путь идёт через закупку у поставщика (M4)' },
  { id: 'stock', index: 2, title: 'Со склада (резерв)', status: 'new', lines: 1, stock: 10,
    factName: 'Фильтр салонный', article: 'FLT-CAB-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777707',
    note: 'товар уже есть, поэтому путь идёт через резерв (M3), а не через закупку' },
  { id: 'mixed_order', index: 3, title: 'Смешанный заказ (склад + закупка)', status: 'new', lines: 2, stock: 10,
    factName: 'Колодки тормозные передние', article: 'BRK-FR-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777703',
    note: 'две строки: первая закрывается со склада (M3), вторая — закупка (M4)' },
  { id: 'delivery_split', index: 4, title: 'Самовывоз у внешнего поставщика клиентом', status: 'new', lines: 1, stock: 0,
    factName: 'Антифриз G12+ (5л)', article: 'ANT-G12-5L',
    nomenclatureId: '77777777-7777-7777-7777-777777777704',
    note: 'остатка нет; товар забирает клиент у внешнего поставщика, поэтому ячейка склада не участвует' },
  { id: 'virtual_buy', index: 5, title: 'Виртуальный закуп (менеджер → админ)', status: 'new', lines: 1, stock: 0,
    factName: 'Свеча зажигания', article: 'SPK-IR-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777705',
    note: 'короткий процесс: заявка сразу уходит в закупку без комплектации' },
  { id: 'defect', index: 6, title: 'Контроль комплектации → снова задание', status: 'assembly', lines: 1, stock: 5,
    factName: 'Фильтр воздушный', article: 'FLT-AIR-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777706',
    note: 'строка уже комплектуется (K3): процесс начинается с контроля, а не с заявки' },
  { id: 'cancel_supplier', index: 7, title: 'Отмена заказа у поставщика', status: 'ordered', lines: 1, stock: 0,
    factName: 'Масло моторное 5W-30 (5л)', article: 'MOT5W30-5L',
    nomenclatureId: '77777777-7777-7777-7777-777777777701',
    note: 'заказ поставщику размещён — его и отменяют' },
  { id: 'return', index: 8, title: 'Возврат от клиента', status: 'shipped', lines: 1, stock: 0,
    factName: 'Фильтр масляный', article: 'FLT-OIL-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777702', shipped: true,
    note: 'вернуть можно только отгруженное (N3): строка shipped + реальная отгрузка (expense) + shipment_doc_id' },
  { id: 'return_mgr', index: 9, title: 'Возврат поставщику (от менеджера)', status: 'return', lines: 1, stock: 3,
    factName: 'Фильтр салонный', article: 'FLT-CAB-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777707',
    note: 'возврат уже оформлен (M16): оформляют заявку поставщику' },
  { id: 'return_internal', index: 10, title: 'Отказ клиента при получении товара', status: 'ready_to_ship', lines: 1, stock: 3,
    factName: 'Колодки тормозные передние', article: 'BRK-FR-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777703',
    note: 'товар собран и ждёт клиента (N2a), клиент отказывается при получении' },
  { id: 'car_repair_in', index: 11, title: 'Поступление машины в ремонт', status: 'new', lines: 1, stock: 0,
    factName: 'Замена масла (работа)', article: 'SRV-OIL-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777708', car: true, serviceKindId: '22222222-2222-2222-2222-222222222201',
    note: 'вход в ремонт (G1): к заказу привязан автомобиль, заказ-наряд открывается первым шагом' },
  { id: 'repair_stock', index: 12, title: 'Ремонт со склада (без закупки)', status: 'new', lines: 1, stock: 5,
    factName: 'Фильтр салонный', article: 'FLT-CAB-001',
    nomenclatureId: '77777777-7777-7777-7777-777777777707', car: true,
    note: 'запчасть есть на складе: путь идёт через резерв (M3), закупка не нужна' },
];

const hex = (n: number): string => n.toString(16).padStart(2, '0');
const orderId = (i: number) => `a0000000-0000-0000-0000-00000000f0${hex(i)}`;

function lineIds(p: ProcessSeed): string[] {
  const idx = hex(p.index);
  if (p.lines === 1) return [`b0000000-0000-0000-0000-0000000000${idx}`];
  return [`b0000000-0000-0000-0000-00000000${idx}01`, `b0000000-0000-0000-0000-00000000${idx}02`];
}

function moveIds(p: ProcessSeed): string[] {
  const idx = hex(p.index);
  if (p.lines === 1) return [`c0000000-0000-0000-0000-0000000000${idx}`];
  return [`c0000000-0000-0000-0000-00000000${idx}01`, `c0000000-0000-0000-0000-00000000${idx}02`];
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
values ('${moveId}', ${nom}, '44444444-4444-4444-4444-444444444401', '88888888-8888-8888-8888-888888888802',
        'expense', ${Math.max(1, p.stock)}, '${id}',
        'Отгрузка сида ${p.id} — фактическое движение (N3, инвариант 4): возврат только по отгруженному')
on conflict (id) do update set kind = 'expense';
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
    const sale = p.salePrice ?? PRICE[p.id] ?? 1200;
    const cost = p.costPrice ?? COST[p.id] ?? Math.round(sale * 0.65);
    const rrc = p.rrc ?? Math.round(sale * 1.18);
    const norm = p.normHours ?? NORM_HOURS[p.id] ?? null;
    const coefficient = p.coefficient ?? COEFFICIENT;
    const urgency = p.urgency ?? (URGENT.has(p.id) ? 'срочно' : URGENCY_DEFAULT);
    const territory = p.territory ?? TERRITORY;
    const comment = p.comment ?? p.note ?? '';
    const supplier = p.supplierId ?? (PURCHASE.has(p.id) ? SUPPLIER : null);
    const serviceKind = p.serviceKindId ?? (p.car ? SERVICE_KIND : null);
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
        ${supplier ? `'${supplier}'` : 'null'}, ${serviceKind ? `'${serviceKind}'` : 'null'}${extraVal});
insert into line_fact (id, client_order_number, fact_name, fact_qty, fact_article, fact_unit, vehicle_plate)
values ('${id}', 'ЗК-${p.id.toUpperCase()}-${i + 1}', '${p.factName}', '${i + 1}', '${p.article}', 'шт', 'А123ВС777');
insert into line_mark (id, marked, marked_by_id) values ('${id}', false, null)
on conflict (id) do update set marked = false, marked_by_id = null;
${stock}${shipped}`;
  }).join('\n');

  const carNote = p.car
    ? `\n-- Автомобиль: процесс начинается с открытия заказ-наряда (G1).\ninsert into work_order (number, date, car_id, counterparty_id, organization_id, service_type_id, total)\nvalues ('ЗН-${p.id.toUpperCase()}', '2026-11-13',\n        '${CAR}', '${CUSTOMER}', '${ORG}', '${SERVICE_KIND}', 0)\non conflict do nothing;\n`
    : '';

  const sale0 = p.salePrice ?? PRICE[p.id] ?? 1200;
  const total = ids.reduce((s, _id, i) => s + sale0 * (i + 1), 0);
  return `-- Процесс ${p.id}: ${p.title}
-- Начальное состояние: статус «${p.status}», строк ${p.lines}, остаток ${p.stock}. ${p.note}
-- Фиксированные UUID: тест ссылается на конкретную строку, а не ищет «что-нибудь».
-- Файл сгенерирован scripts/gen-process-seeds.ts — правки вносятся в таблицу процессов.
-- Цена/срочность: sale_price=${sale0}, cost_price=${p.costPrice ?? COST[p.id] ?? Math.round(sale0 * 0.65)}, rrc=${p.rrc ?? Math.round(sale0 * 1.18)}, urgency=${p.urgency ?? (URGENT.has(p.id) ? 'срочно' : '—')}. Заполняет колонки, которые в UI были пустыми.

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
const dir = resolve(import.meta.dir, '../db/seed/processes');
for (const p of PROCESSES) writeFileSync(resolve(dir, `${p.id}.sql`), sql(p), 'utf8');
console.log(`сиды процессов записаны: ${PROCESSES.length} файлов`);