// Таблица процессов сида (B2/B3/B4/C1): начальное состояние выведено из СМЫСЛА процесса,
// а не выдумано. Правится ЗДЕСЬ — генератор (gen-process-seeds.ts) только пишет SQL.
//
// B3: поставщик — признак СТРОКИ (идёт через закупку M4), а не процесса: mixed_order первой
// строкой закрывается со склада (M3, поставщика нет), второй — закупка (M4, есть).
// B4: service_kind_id — только явный признак строки-работы (car_repair_in). Привязка процесса
// к автомобилю (заказ-наряд G1 у repair_stock) НЕ делает строку работой; запчасть остаётся
// запчастью. Наличие norm_hours само по себе признаком услуги тоже не служит.
// C1: sale_price/cost_price/rrc — демо-значения (не «подогнанные»); итог заказа = Σ(sale_price × qty).

export interface ProcessSeed {
  id: string; index: number; title: string; status: string; lines: number; stock: number;
  factName: string; article: string; nomenclatureId?: string; car?: boolean; shipped?: boolean;
  note: string; salePrice?: number; costPrice?: number; rrc?: number; normHours?: number;
  coefficient?: number; urgency?: string; territory?: string; comment?: string;
  supplierId?: string; serviceKindId?: string;
}

// Один экспорт (лимит экспóртов модуля 5): вся конфигурация сида в объекте P.
export const P = {
  PRICE: {
    happy: 500, stock: 1050, mixed_order: 2250, delivery_split: 1650, virtual_buy: 1200,
    defect: 1350, cancel_supplier: 1200, return: 500, return_mgr: 1050, return_internal: 2250,
    car_repair_in: 1500, repair_stock: 1050,
  } as Record<string, number>,
  COST: {
    happy: 320, stock: 700, mixed_order: 1500, delivery_split: 1100, virtual_buy: 850,
    defect: 900, cancel_supplier: 820, return: 340, return_mgr: 700, return_internal: 1500,
    car_repair_in: 1000, repair_stock: 700,
  } as Record<string, number>,
  PURCHASE: new Set(['happy', 'delivery_split', 'virtual_buy', 'cancel_supplier', 'mixed_order', 'car_repair_in']),
  URGENT: new Set(['happy', 'car_repair_in']),
  URGENCY_DEFAULT: 'обычная',
  NORM_HOURS: { car_repair_in: 1.5 } as Record<string, number>,
  COEFFICIENT: 1.25,
  TERRITORY: 'Москва',
  SUPPLIER: '66666666-6666-6666-6666-666666666604',
  PROCESSES: [
    { id: 'happy', index: 1, title: 'Основной: закупка → отгрузка', status: 'new', lines: 1, stock: 0,
      factName: 'Фильтр масляный', article: 'FLT-OIL-001', nomenclatureId: '77777777-7777-7777-7777-777777777702',
      note: 'остатка нет намеренно — путь идёт через закупку у поставщика (M4)' },
    { id: 'stock', index: 2, title: 'Со склада (резерв)', status: 'new', lines: 1, stock: 10,
      factName: 'Фильтр салонный', article: 'FLT-CAB-001', nomenclatureId: '77777777-7777-7777-7777-777777777707',
      note: 'товар уже есть, поэтому путь идёт через резерв (M3), а не через закупку' },
    { id: 'mixed_order', index: 3, title: 'Смешанный заказ (склад + закупка)', status: 'new', lines: 2, stock: 10,
      factName: 'Колодки тормозные передние', article: 'BRK-FR-001', nomenclatureId: '77777777-7777-7777-7777-777777777703',
      note: 'две строки: первая закрывается со склада (M3), вторая — закупка (M4)' },
    { id: 'delivery_split', index: 4, title: 'Самовывоз у внешнего поставщика клиентом', status: 'new', lines: 1, stock: 0,
      factName: 'Антифриз G12+ (5л)', article: 'ANT-G12-5L', nomenclatureId: '77777777-7777-7777-7777-777777777704',
      note: 'остатка нет; товар забирает клиент у внешнего поставщика, поэтому ячейка склада не участвует' },
    { id: 'virtual_buy', index: 5, title: 'Виртуальный закуп (менеджер → админ)', status: 'new', lines: 1, stock: 0,
      factName: 'Свеча зажигания', article: 'SPK-IR-001', nomenclatureId: '77777777-7777-7777-7777-777777777705',
      note: 'короткий процесс: заявка сразу уходит в закупку без комплектации' },
    { id: 'defect', index: 6, title: 'Контроль комплектации → снова задание', status: 'assembly', lines: 1, stock: 5,
      factName: 'Фильтр воздушный', article: 'FLT-AIR-001', nomenclatureId: '77777777-7777-7777-7777-777777777706',
      note: 'строка уже комплектуется (K3): процесс начинается с контроля, а не с заявки' },
    { id: 'cancel_supplier', index: 7, title: 'Отмена заказа у поставщика', status: 'ordered', lines: 1, stock: 0,
      factName: 'Масло моторное 5W-30 (5л)', article: 'MOT5W30-5L', nomenclatureId: '77777777-7777-7777-7777-777777777701',
      note: 'заказ поставщику размещён — его и отменяют' },
    { id: 'return', index: 8, title: 'Возврат от клиента', status: 'shipped', lines: 1, stock: 0,
      factName: 'Фильтр масляный', article: 'FLT-OIL-001', nomenclatureId: '77777777-7777-7777-7777-777777777702', shipped: true,
      note: 'вернуть можно только отгруженное (N3): строка shipped + реальная отгрузка (expense) + shipment_doc_id' },
    { id: 'return_mgr', index: 9, title: 'Возврат поставщику (от менеджера)', status: 'return', lines: 1, stock: 3,
      factName: 'Фильтр салонный', article: 'FLT-CAB-001', nomenclatureId: '77777777-7777-7777-7777-777777777707',
      note: 'возврат уже оформлен (M16): оформляют заявку поставщику' },
    { id: 'return_internal', index: 10, title: 'Отказ клиента при получении товара', status: 'ready_to_ship', lines: 1, stock: 3,
      factName: 'Колодки тормозные передние', article: 'BRK-FR-001', nomenclatureId: '77777777-7777-7777-7777-777777777703',
      note: 'товар собран и ждёт клиента (N2a), клиент отказывается при получении' },
    { id: 'car_repair_in', index: 11, title: 'Поступление машины в ремонт', status: 'new', lines: 1, stock: 0,
      factName: 'Замена масла (работа)', article: 'SRV-OIL-001',
      nomenclatureId: '77777777-7777-7777-7777-777777777708', car: true, serviceKindId: '22222222-2222-2222-2222-222222222201',
      note: 'вход в ремонт (G1): к заказу привязан автомобиль, заказ-наряд открывается первым шагом' },
    { id: 'repair_stock', index: 12, title: 'Ремонт со склада (без закупки)', status: 'new', lines: 1, stock: 5,
      factName: 'Фильтр салонный', article: 'FLT-CAB-001', nomenclatureId: '77777777-7777-7777-7777-777777777707', car: true,
      note: 'запчасть есть на складе: путь идёт через резерв (M3), закупка не нужна' },
  ] as ProcessSeed[],
};