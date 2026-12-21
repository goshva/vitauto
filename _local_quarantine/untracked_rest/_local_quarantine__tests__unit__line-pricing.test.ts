import { expect, test } from 'bun:test';
import { multiplierFromPercent, pricingValues, pricingCells } from '../../src/domain/line-pricing.ts';
import { markupPercent } from '../../src/domain/decimal.ts';
import { projectCanonLine } from '../../src/domain/canon-projection.ts';

const row = {costPrice:'100.00', quantity:'2.00', costSum:'200.0000', coefficient:'1.200',
  salePrice:'120.00',saleSum:'240.0000',rrc:null,coefficientCalculated:false};

test('проценты и коэффициент сохраняют точность numeric(15,3)', () => {
  expect(multiplierFromPercent('20')).toBe('1.200');
  expect(multiplierFromPercent('34,5')).toBe('1.345');
  expect(markupPercent('1.345')).toBe('34.50');
  expect(multiplierFromPercent('-100')).toBe('0.000');
  for (const bad of ['20.05','-100.1','', '2e3','1%']) expect(multiplierFromPercent(bad)).toBeNull();
});
test('WAVE-18, расчёт без РРЦ и с РРЦ', () => {
  expect(pricingValues(row)).toEqual({pricing_base:'Себестоимость · 100.00 ₽',markup_percent:'20',
    sum:'200.00',extra_field_2:'240.00',gross_profit:'40.00'});
  const retail = pricingValues({...row,rrc:'200.00',salePrice:'240.00',saleSum:'480.0000'});
  expect(retail.pricing_base).toBe('РРЦ · 200.00 ₽');
  expect(retail.gross_profit).toBe('280.00');
});
test('ручная цена при РРЦ, убыток и неизвестная себестоимость', () => {
  const manual = pricingValues({...row,coefficientCalculated:true,rrc:200,salePrice:90,saleSum:180,coefficient:'0.900'});
  expect(manual.pricing_base).toContain('Себестоимость');
  expect(manual.markup_percent).toBe('-10');
  expect(manual.gross_profit).toBe('-20.00');
  expect(pricingValues({...row,costPrice:null,costSum:'0'}).gross_profit).toBeNull();
  expect(pricingValues({...row,salePrice:null,saleSum:'0'}).extra_field_2).toBeNull();
});
test('округление сумм до копейки перед расчётом прибыли', () => {
  const result = pricingValues({...row,quantity:'0.50',salePrice:'1.01',saleSum:'0.5050',costPrice:1,costSum:'0.5000'});
  expect(result.extra_field_2).toBe('0.51');
  expect(result.gross_profit).toBe('0.01');
});
test('кладовщику не передаются база, коэффициент, процент и прибыль', () => {
  const cells=pricingCells(projectCanonLine(row,'storekeeper').cells,'storekeeper',row);
  expect(cells.find(c=>c.id==='coefficient')?.value).toBeNull();
  expect(cells.some(c=>['pricing_base','markup_percent','gross_profit'].includes(c.id))).toBe(false);
});
