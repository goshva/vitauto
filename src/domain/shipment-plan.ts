import { finalLine } from './final-line.ts';
import { dispatchStep } from './shipment-state.ts';

export const isShipmentPlanField = (field: string) =>
  field === 'planned_shipment_date' || field === 'planned_shipment_number';

export function canPlanShipment(operation: string, linked: boolean, status: string,
  process: string | null, step: number | null) {
  return operation === 'sale' && !linked && !finalLine(status, process, step)
    && status !== 'shipped' && status !== 'return' && dispatchStep(process, step) !== 'K5';
}

export type ShipmentPlan = { plannedShipmentDate?: string | null; plannedShipmentNumber?: string | null };

export function commonPlan(lines: ShipmentPlan[]) {
  const dates = new Set(lines.map(l => l.plannedShipmentDate).filter(Boolean));
  const numbers = new Set(lines.map(l => l.plannedShipmentNumber).filter(Boolean));
  return {
    conflict: dates.size > 1 || numbers.size > 1,
    date: [...dates][0] ?? null,
    number: [...numbers][0] ?? null,
  };
}
