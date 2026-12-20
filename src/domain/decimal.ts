// J — копеечная арифметика строкой (OD-ARM-03/04). BigInt-мантисса, масштаб 2. Формулы одним местом (F.1).
// Недоказуемый операнд → null (не 0, не подстановка). Без any. Операнды без значения → null.

export type Numish = string | number | bigint | null | undefined;

const fmt2 = (scale2: bigint): string => {
  const neg = scale2 < 0n;
  const abs = neg ? -scale2 : scale2;
  const whole = abs / 100n;
  const frac = (abs % 100n).toString().padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}`;
};

const digits2 = (fracPart: string): bigint => {
  const f = (fracPart + '00').slice(0, 2);
  return BigInt(f.length === 0 ? '0' : f);
};

export const toCents = (v: Numish): bigint | null => {
  if (typeof v === 'bigint') return v * 100n;
  if (v === null || v === undefined) return null;
  const s = typeof v === 'number' ? String(v) : (v as string).trim();
  if (!/^-?\d+([.,]\d{1,6})?$/.test(s)) return null;
  const neg = s.startsWith('-');
  const clean = (neg ? s.slice(1) : s).replace(',', '.');
  const dot = clean.indexOf('.');
  const i = dot < 0 ? clean : clean.slice(0, dot);
  const frac = dot < 0 ? '' : clean.slice(dot + 1);
  const cents = BigInt(i.length === 0 ? '0' : i) * 100n + digits2(frac);
  return neg ? -cents : cents;
};

const fromCents = (c: bigint): string => fmt2(c);

export const addMoney = (a: Numish, b: Numish): string | null => {
  const ac = toCents(a), bc = toCents(b);
  if (ac === null || bc === null) return null;
  return fromCents(ac + bc);
};

export const mulMoney = (a: Numish, b: Numish): string | null => {
  const ac = toCents(a), bc = toCents(b);
  if (ac === null || bc === null) return null;
  const prod = ac * bc;
  const sign = prod < 0n ? -1n : 1n;
  const abs = prod < 0n ? -prod : prod;
  const rounded = (abs + 50n) / 100n;
  return fromCents(sign * rounded);
};

/** sale_price = rrc × coefficient (OD-ARM-03). Недоказуемый операнд → null (не 0, не подмена). */
export const salePriceFromRrc = (rrc: Numish, coefficient: Numish): string | null => mulMoney(rrc, coefficient);

/** У множителя три знака после запятой. Сохраняем их до перевода в проценты. */
export const markupPercent = (coefficient: Numish): string | null => {
  const m = /^(-?)(\d+)(?:[.,](\d{1,4})0*)?$/.exec(String(coefficient).trim());
  if (!m) return null;
  const units = BigInt(m[1]! + m[2]! + (m[3] ?? '').padEnd(4,'0'));
  return fmt2(units - 10000n);
};

/** sale_sum товара = quantity × sale_price (OD-ARM-04). */
export const goodsSaleSum = (quantity: Numish, salePrice: Numish): string | null => mulMoney(quantity, salePrice);

/** sale_sum услуги = norm_hours × sale_price (OD-ARM-04). */
export const serviceSaleSum = (normHours: Numish, salePrice: Numish): string | null => mulMoney(normHours, salePrice);

export const FIN_EXAMPLES = [
  { rrc: '2048.00', coefficient: '1.15', salePrice: '2355.20' },
  { rrc: '4800.00', coefficient: '1.15', salePrice: '5520.00' },
] as const;

export const isCoefficientMultiplier = (coefficient: Numish): boolean => {
  const c = toCents(coefficient);
  return c !== null && c > 0n;
};
