// Иконки боковой панели: маленькие линейные SVG.
//
// В legacy иконки приходили компонентом `AppIcon` (набор путей в отдельном файле).
// Здесь — тот же приём, но без сборщика: функция возвращает готовый `<svg>`.
//
// Инлайновый SVG, а не шрифт или эмодзи: эмодзи выглядят по-разному в Windows,
// Linux и на печати, а шрифт иконок требует отдельного файла и мигает при загрузке.

const PATHS: Record<string, string> = {
  columns: '<rect x="1.5" y="2" width="13" height="12" rx="1.5"/><path d="M6 2v12M10 2v12"/>',
  download: '<path d="M8 1.5v9m-3.5-3.5L8 10.5 11.5 7M2 10.5V14h12v-3.5"/>',
  sheetEdit: '<path d="M7 14H1.5V2h10v2M2 5.5h7M2 9h4M5 6v8M8 14l.5-2.5 5-5 1.5 1.5-5 5z"/>',
  upload: '<path d="M8 10.5v-9M4.5 5 8 1.5 11.5 5M2 10.5V14h12v-3.5"/>',
  reserve: '<rect x="3" y="7" width="10" height="7.5" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2m-3 3v1.5"/>',
  reorder: '<path d="M2 7h8v7H2zM3.5 7V5a2.5 2.5 0 0 1 5 0v2M6 10v1M12.5 1.5v5M10 4h5"/>',
  save: '<path d="M2 2h9l3 3v9H2zM5 2v4h5V2M5 14V9h6v5"/>',
  check: '<path d="M3 8.7l3.4 3.3 6.1-8"/>',
  next: '<path d="M3 8h10m-5-5 5 5-5 5"/>',
  money: '<path d="M2 3.5h12v9H2zM2 6.5h12M5 10h2.5M10 10l1.5 1.5 2-2.5"/>',
  send: '<path d="M1.5 7 15 1.5l-5.5 13-2-6zM7.5 9 15 1.5"/>',
  receive: '<path d="M2 9v5h12v-5M8 2.5v8M5 7l3.5 3.5 3.5-3.5"/>',
  stop: '<path d="M13 8a5 5 0 1 1-10 0 5 5 0 1 1 10 0M4.5 4.5l7 7"/>',
  edit: '<path d="M3.5 13.5 13.5 2.5l2.5 2.5-9 9zM14 5.5l3.5 3.5"/>',
  add: '<path d="M8 2.5v11M2.5 8h11"/>',
  close: '<path d="M4.5 4.5l7 7M4.5 11.5l7-7"/>',
  eye: '<path d="M2 8Q9 1 16 8 9 15 2 8ZM9 8a3 3 0 1 1-6 0 3 3 0 1 1 6 0"/>',
  search: '<path d="M12 6.5a5.5 5.5 0 1 0-11 0 5.5 5.5 0 1 0 11 0M15 15l3.5 3.5"/>',
  print: '<path d="M4 5V2h8v3M4 12h8v5H4zM4 9h8v3H4zM13 7h1"/>',
  audit: '<path d="M2 6a6.2 6.2 0 1 1 .4 5M2 2v4h4M8 4.5V8l2.5 1.5"/>',
  filter: '<path d="M1.5 2.5h13L9.5 8v4.5l-3 1V8z"/>',
  actions: '<circle cx="3" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="13" cy="8" r="1"/>',
  tasks: '<path d="m1.5 4 1.5 1.5L6 2.3M8 4h6.5M1.5 11 3 12.5 6 9.3M8 11h6.5"/>',
  // Сводка: четыре квадрата.
  summary: '<rect x="1.5" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="9" y="1.5" width="5.5" height="5.5" rx="1"/><rect x="1.5" y="9" width="5.5" height="5.5" rx="1"/><rect x="9" y="9" width="5.5" height="5.5" rx="1"/>',
  // Строки: список с отметками.
  lines: '<path d="M2 4h2M2 8h2M2 12h2"/><path d="M7 4h7M7 8h7M7 12h7"/>',
  orders: '<rect x="2.5" y="1.5" width="11" height="13" rx="1.5"/><path d="M5 5h6M5 8h6M5 11h4"/>',
  // Снабжение: грузовик.
  supply: '<path d="M1.5 4h8v7h-8z"/><path d="M9.5 7h3l2 2v2h-5z"/><circle cx="4" cy="13" r="1.5"/><circle cx="12" cy="13" r="1.5"/>',
  // Документы: лист с загнутым углом.
  documents: '<path d="M4 1.5h5l3.5 3.5v9.5H4z"/><path d="M9 1.5V5h3.5"/>',
  directories: '<path d="M2 2h10a2 2 0 0 1 2 2v10H4a2 2 0 0 1-2-2zM2 12a2 2 0 0 1 2-2h10M5 5h6M5 7.5h4"/>',
  // Автопарк: машина.
  fleet: '<path d="M2 10l1.5-4.5h9L14 10"/><path d="M1.5 10h13v3h-13z"/><circle cx="4.5" cy="13" r="1.2"/><circle cx="11.5" cy="13" r="1.2"/>',
  // Склад: короб.
  stock: '<path d="M2 5.5l6-3 6 3v6l-6 3-6-3z"/><path d="M2 5.5l6 3 6-3M8 8.5v6"/>',
  // Счета: документ с чертой итога.
  invoices: '<path d="M3.5 1.5h9v13l-2-1.5-2 1.5-2-1.5-2 1.5z"/><path d="M6 5.5h4M6 8.5h4"/>',
  // Карта процессов: слои.
  processes: '<path d="M8 1.5l6 3-6 3-6-3z"/><path d="M2 8l6 3 6-3M2 11.5l6 3 6-3"/>',
  // Заказ-наряды и ремонт: гаечный ключ.
  repair: '<path d="M11 2.5a3.5 3.5 0 0 0-3 5.2L3 12.7l1.3 1.3 5-5A3.5 3.5 0 1 0 11 2.5z"/>',
  // Профиль.
  user: '<circle cx="8" cy="5.5" r="2.8"/><path d="M2.5 14.5c0-3 2.5-4.8 5.5-4.8s5.5 1.8 5.5 4.8"/>',
  // Свернуть панель: две вертикальные линии и стрелка влево.
  back: '<path d="M14 8H2m5-5L2 8l5 5"/>',
  collapse: '<path d="M2 3v10"/><path d="M13 8H6"/><path d="M9 5l-3 3 3 3"/>',
  // Сменить тему: половина залита — «день и ночь».
  theme: '<circle cx="8" cy="8" r="6"/><path d="M8 2a6 6 0 0 0 0 12z" fill="currentColor"/>',
  // Неопознанные: лупа — «розыск позиции».
  unidentified: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5L14 14"/>',
};

/**
 * Иконка по имени. Неизвестное имя даёт пустой контур, а не падение:
 * в панели от неё зависит только вид, и ронять страницу из-за картинки нельзя.
 */
export function icon(name: string): string {
  const d = PATHS[name] ?? '';
  return `<svg viewBox="0 0 16 16" width="18" height="18" fill="none" stroke="currentColor"
    stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}
