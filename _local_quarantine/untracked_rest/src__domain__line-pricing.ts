import type { CanonCell } from './canon-projection.ts';
import { addMoney, markupPercent } from './decimal.ts';

// Масштаб numeric(15,3) соответствует шагу наценки 0,1%.
export function multiplierFromPercent(value: string): string | null {
  const m = /^([+-]?)(\d{1,14})(?:[.,](\d?)0*)?$/.exec(value.trim());
  if (!m) return null;
  const units = 1000n + (m[1] === '-' ? -1n : 1n) * BigInt(m[2] + (m[3] || '0'));
  if (units < 0n || units >= 10n ** 15n) return null;
  return String(units / 1000n) + '.' + String(units % 1000n).padStart(3,'0');
}

// line_view отдаёт произведения количества и цены без округления.
function money(product: unknown) {
  if (product == null) return null;
  const [whole, fraction=''] = String(product).split('.');
  const rounded = addMoney(String(product), Number(fraction[2] ?? 0) >= 5 ? (whole!.startsWith('-') ? '-0.01' : '0.01') : '0');
  return rounded;
}

export function pricingValues(row: Record<string,unknown>) {
  const manual = row.coefficientCalculated === true && row.salePrice != null;
  const retail = !manual && Number(row.rrc) > 0;
  const base = retail ? row.rrc : row.costPrice;
  const sale = row.quantity != null && row.salePrice != null ? money(row.saleSum) : null;
  const cost = row.quantity != null && row.costPrice != null ? money(row.costSum) : null;
  return {
    pricing_base: Number(base) > 0 ? (retail ? 'РРЦ' : 'Себестоимость') + ' · ' + base + ' ₽' : null,
    markup_percent: markupPercent(String(row.coefficient))?.replace(/\.00$|(?<=\.\d)0$/,'') ?? null,
    gross_profit: sale && cost ? addMoney(sale, cost.startsWith('-') ? cost.slice(1) : '-'+cost) : null,
    extra_field_2: sale,
    sum: cost,
  };
}

export const pricingTitles = {
  pricing_base:'База расчёта', markup_percent:'Наценка, %', gross_profit:'Валовая прибыль, ₽',
};
export const canPrice = (role:string) => role === 'manager' || role === 'admin';
export function pricingCells(cells: CanonCell[], role:string, row: Record<string,unknown>) {
  if (!canPrice(role)) return cells.map(c => c.id==='coefficient'
    ? {...c,title:'Коэффициент наценки',value:null,state:'RESTRICTED_VALUE' as const} : c);
  const values = pricingValues(row);
  const extra = (cell:CanonCell,id:keyof typeof pricingTitles):CanonCell => ({
    ...cell,id,title:pricingTitles[id],value:values[id],state:values[id]==null?'NULL_VALUE':'VALUE',
    sourceStatus:'DERIVED',editor:id==='markup_percent'?'number':'read-only',
    writeOperation:id==='markup_percent'?'DIRECT_FIELD_EDIT':'CALCULATED_ONLY',
    policyHint:id==='gross_profit'?'Сумма продажи минус себестоимость всей строки':'База для коэффициента наценки',
  });
  return cells.flatMap(c => {
    if (c.id==='coefficient') return [extra(c,'pricing_base'),extra(c,'markup_percent'),{...c,title:'Коэффициент наценки'}];
    if (c.id==='sum' || c.id==='extra_field_2') {
      const value = values[c.id];
      const total: CanonCell = {...c,value,state:value==null?'NULL_VALUE':c.state};
      return c.id==='sum' ? [total] : [total,extra(c,'gross_profit')];
    }
    return [c];
  });
}
