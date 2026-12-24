import { expect, test } from 'bun:test';
import { canonTableHtml } from '../../src/views/canon-lines.ts';

const render = (role: string, canAddOffer: boolean, offers: unknown[] = []) =>
  canonTableHtml([{ id: 'line-1', status: 'new', operation: 'sale', canAddOffer, offers }],
    { view: 'sales', role, statuses: [] });

test('Срок поставки без предложений поясняется независимо от права добавления', () => {
  for (const role of ['manager', 'admin', 'storekeeper']) {
    for (const allowed of [true, false]) {
      const html = render(role, allowed);
      expect(html).toContain('Предложения поставщиков отсутствуют');
      expect(html).toContain('Срок поставки определится после выбора предложения.');
      expect(html.includes('class="offer-add"')).toBe(allowed && role !== 'storekeeper');
    }
  }
});

test('При наличии предложения показывается срок вместо подсказки', () => {
  const offer = { id: 'a', supplier: 'Поставщик', days: 3, price: '150' };
  const single = render('manager', true, [offer]);
  expect(single).toContain('offer-single-line-1');
  expect(single).not.toContain('offer-empty');
  const multiple = render('manager', true, [offer, { ...offer, id: 'b' }]);
  expect(multiple).toContain('name="offerId"');
  expect(multiple).not.toContain('offer-empty');
});
