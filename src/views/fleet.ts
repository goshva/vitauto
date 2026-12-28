import { esc } from './html.ts';

export interface FleetRow {
  id: string;
  code: string | null;
  name: string;
  department: string | null;
  plate: string | null;
  mileage: number | null;
  status: string;
  statusTitle: string;
  employee: string | null;
  employee_id: string | null;
  version: number;
  vin: string | null;
  year: number | null;
}

function fleetRow(c: FleetRow): string {
  return `<tr data-testid="fleet-${esc(c.code ?? c.id)}" data-status="${esc(c.status)}">
  <td class="c-code"><a href="/fleet/${esc(c.id)}">${esc(c.code ?? '—')}</a></td>
  <td>${esc(c.name)}</td>
  <td>${esc(c.plate ?? '—')}</td>
  <td>${esc(c.department ?? '—')}</td>
  <td class="c-num">${c.mileage === null ? '—' : c.mileage.toLocaleString('ru-RU')}</td>
  <td class="c-status"><span class="s-${esc(c.status)}">${esc(c.statusTitle)}</span></td>
  <td>${esc(c.employee ?? 'Не закреплён')}</td>
</tr>`;
}

export function fleetTable(rows: FleetRow[]): string {
  if (rows.length === 0) {
    return '<p data-testid="fleet-empty">Машин нет. Заведите их в справочнике автопарка.</p>';
  }
  return `<table class="fleet" data-testid="fleet-table">
  <thead><tr>
    <th>Код</th><th>Машина</th><th>Госномер</th><th>Подразделение</th>
    <th class="c-num">Пробег, км</th><th>Состояние</th><th>Сотрудник</th>
  </tr></thead>
  <tbody>
${rows.map(fleetRow).join('\n')}
  </tbody>
</table>`;
}

/** Карточка ТС: пробег, сотрудник, история нарядов. */
export function fleetCard(
  car: FleetRow,
  workOrders: { id: string; number: string | null; date: string; status: string; total: string | null }[],
): string {
  const history = workOrders.length === 0
    ? '<p data-testid="card-work-orders">Нарядов по этой машине ещё не было.</p>'
    : `<table data-testid="card-work-orders">
    <thead><tr><th>Номер</th><th>Дата</th><th>Состояние</th><th class="c-num">Сумма</th><th>Печать</th></tr></thead>
    <tbody>${workOrders.map((w) => `<tr>
      <td>${esc(w.number ?? '—')}</td><td>${esc(w.date)}</td>
      <td>${esc(w.status)}</td><td class="c-num">${esc(w.total ?? '—')}</td>
      <td><a href="/print/work_order?workOrderId=${esc(w.id)}" data-testid="print-wo-${esc(w.id)}">Заказ-наряд</a>
        · <a href="/print/work_act?workOrderId=${esc(w.id)}" data-testid="print-act-${esc(w.id)}">Акт</a></td>
    </tr>`).join('\n')}</tbody></table>`;

  return `<div class="card" data-testid="fleet-card">
  <dl class="props">
    <dt>Код</dt><dd>${esc(car.code ?? '—')}</dd>
    <dt>Машина</dt><dd>${esc(car.name)}</dd>
    <dt>Госномер</dt><dd>${esc(car.plate ?? '—')}</dd>
    <dt>VIN</dt><dd>${esc(car.vin ?? '—')}</dd>
    <dt>Год</dt><dd>${car.year ?? '—'}</dd>
    <dt>Подразделение</dt><dd>${esc(car.department ?? '—')}</dd>
    <dt>Состояние</dt><dd class="c-status"><span class="s-${esc(car.status)}">${esc(car.statusTitle)}</span></dd>
    <dt>Пробег</dt><dd>${car.mileage === null ? '—' : `${car.mileage.toLocaleString('ru-RU')} км`}</dd>
    <dt>Сотрудник</dt><dd>${esc(car.employee ?? 'Не закреплён')}</dd>
  </dl>
  <h2>История обслуживания</h2>
  ${history}
</div>`;
}
