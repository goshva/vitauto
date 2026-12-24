import { expect, test } from 'bun:test';
import { guardExplicit, guardLinePatch } from '../../src/domain/canon-auth.ts';
import { payroll, round2, summarize } from '../../src/domain/econ.ts';
import { planMonth } from '../../src/domain/econ-plan.ts';
import { attributeByRole } from '../../src/domain/econ-roles.ts';

test('Подпись не снимает запреты на изменение документа, статуса и остатка', () => {
  const ctx = { role: 'admin', actorId: 'a', authorId: 'a', status: 'new', columnId: 'qty',
    lineClosed: false, documentRegistered: false, signedOriginal: true, writable: true };
  expect(guardLinePatch(ctx).allowed).toBe(true);
  for (const status of ['closed', 'shipped', 'return'])
    expect(guardLinePatch({ ...ctx, status }).allowed).toBe(false);
  for (const change of [{ lineClosed: true }, { documentRegistered: true }, { writable: false },
    { writable: null }, { columnId: 'stock_qty' }])
    expect(guardLinePatch({ ...ctx, ...change }).allowed).toBe(false);
  expect(guardExplicit('qty').allowed).toBe(true);
  for (const key of ['stock_qty', 'sum', 'line_status']) expect(guardExplicit(key).allowed).toBe(false);
});

const params = { happyLines: 2, stockLines: 1, workOrders: 2, partsPerOrder: 2, laborPerOrder: 1, seed: 42 };

test('План месяца воспроизводим, начисления и доли сходятся до копейки', () => {
  const plan = planMonth(params);
  expect(planMonth(params)).toEqual(plan);
  expect(plan.byProcess).toEqual({ happy: 2, stock: 1, car_repair_in: 4 });
  const totals = summarize(plan);
  expect(totals.lines).toBe(9);
  const gross = plan.parts.reduce((sum, p) => sum + p.qty * (p.salePrice - p.costPrice), 0)
    + plan.works.reduce((sum, w) => sum + w.normHours * 1500, 0);
  expect(totals.grossProfit).toBe(round2(gross));
  const pay = payroll(totals);
  expect(pay.salaryBase).toBe(500000);
  expect(pay.piece).toBe(round2(totals.servicesRevenue / 4));
  expect(pay.net).toBe(round2(gross - pay.total));
  const shares = attributeByRole(plan, { happy: [['manager'], ['manager', 'admin']],
    stock: [['storekeeper']], car_repair_in: [['mechanic', 'manager']] });
  expect(round2(shares.reduce((sum, r) => sum + r.marginShare + r.servicesShare, 0))).toBe(totals.grossProfit);
  expect(shares.find(r => r.role === 'mechanic')?.piece).toBe(pay.piece);
  expect(shares.find(r => r.role === 'manager')?.actions).toBe(6);
});

test('Пустой месяц без окладов не даёт деления на ноль', () => {
  const plan = planMonth({ ...params, happyLines: 0, stockLines: 0, workOrders: 0 });
  expect(payroll(summarize(plan), 0)).toEqual({ salaryBase: 0, piece: 0, net: 0, total: 0, coveragePct: 0 });
  expect(attributeByRole(plan, {})[0]?.total).toBe(0);
});
