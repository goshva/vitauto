import { pool } from './db.ts';

const periods = {
  week: { label: 'Неделя', days: 7 }, month: { label: 'Месяц', days: 30 }, year: { label: 'Год', days: 365 },
};
export type Period = keyof typeof periods;
export function dashboardPeriod(raw?: string): Period {
  return raw === 'month' || raw === 'year' ? raw : 'week';
}

// Даты документов — местное московское время, даты событий — timestamptz.
// Все карточки используют одни границы и один снимок данных в PostgreSQL.
const metrics = [
  { title: 'Строки заказов', href: '/lines', table: 'line', date: 'created_at', live: 'not deleted', eventTime: true },
  { title: 'Заказы поставщикам', href: '/documents/supplier-orders', table: 'supplier_order', date: 'date' },
  { title: 'Отгрузочные документы', href: '/documents/shipments', table: 'shipment', date: 'date' },
  { title: 'Документы возврата', href: '/documents/returns', table: 'return_order', date: 'date' },
  { title: 'Складские движения', href: '/stock', table: 'stock_move', date: 'created_at', live: 'true', eventTime: true },
  { title: 'Выставлено по счетам', href: '/invoices', table: 'invoice', date: 'date', live: "deleted_at is null and status in ('sent','paid')", amount: true },
  { title: 'Заказ-наряды', href: '/documents/work-orders', table: 'work_order', date: 'date' },
  { title: 'Добавлено автомобилей', href: '/fleet', table: 'car', date: 'created_at', eventTime: true },
];

const sql = `with bounds as (
  select (now() at time zone 'Europe/Moscow')::date + 1 as finish, $1::integer as days
), windows as (
  select finish, finish-days as start, finish-2*days as previous from bounds
)
${metrics.map((m,i) => {
  const bound = (key: string) => m.eventTime ? `(w.${key}::timestamp at time zone 'Europe/Moscow')` : `w.${key}::timestamp`;
  const aggregate = m.amount ? 'sum(amount)' : 'count(*)';
  return `select ${i} as idx, to_char(w.previous,'DD.MM.YYYY') as prev_from,
    to_char(w.start-1,'DD.MM.YYYY') as prev_to, to_char(w.start,'DD.MM.YYYY') as date_from,
    to_char(w.finish-1,'DD.MM.YYYY') as date_to, totals.*
    from windows w cross join lateral (
      select coalesce(${aggregate} filter (where ${m.date} >= ${bound('start')}),0) as current,
             coalesce(${aggregate} filter (where ${m.date} < ${bound('start')}),0) as prior
      from ${m.table} where ${m.live ?? 'deleted_at is null'} and ${m.date} >= ${bound('previous')} and ${m.date} < ${bound('finish')}
    ) totals`;
}).join(' union all ')} order by idx`;

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export async function periodSummary(period: Period) {
  const { rows } = await pool.query(sql,[periods[period].days]);
  const first = rows[0]!;
  const cards = rows.map(r => {
    const metric = metrics[r.idx]!;
    const amount = (n: number) => number.format(n) + (metric.amount ? ' ₽' : '');
    const delta = Number(r.current) - Number(r.prior);
    const direction = delta > 0 ? 'Рост' : delta < 0 ? 'Снижение' : 'Без изменений';
    const change = delta === 0 ? '— Без изменений' : `${delta > 0 ? '↑' : '↓'} ${amount(Math.abs(delta))}`;
    return `<a class="dash-card period-metric" href="${metric.href}">
      <span class="dash-title">${metric.title}</span><strong>${amount(Number(r.current))}</strong>
      <span class="metric-change" data-trend="${delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat'}" aria-label="${direction}: ${amount(Math.abs(delta))}">${change}</span>
      <span class="dash-hint">Ранее · ${amount(Number(r.prior))}</span></a>`;
  }).join('');
  return `<section class="period-summary"><div class="period-heading"><h2>Показатели разделов</h2>
    <form method="get" action="/" class="period-picker" aria-label="Период сравнения" onchange="this.requestSubmit()">
      ${Object.entries(periods).map(([key,p]) => `<label><input type="radio" name="period" value="${key}" ${key === period ? 'checked' : ''}>${p.label}</label>`).join('')}
      <noscript><button>Показать</button></noscript></form></div>
    <p class="hint">Последние ${periods[period].days} дн. · ${first.date_from}–${first.date_to}. Сравнение с ${first.prev_from}–${first.prev_to}.</p>
    <div class="dash">${cards}</div></section>`;
}
