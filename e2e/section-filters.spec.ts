import { expect, test } from '@playwright/test';

test('Счета · один день заменяет период, статус сохраняет дату, обратные границы блокируются', async ({page})=>{
  await page.goto('/invoices?to=2026-12-23');
  const open=page.locator('.section-filter-toggle');
  const form=page.locator('#invoice-filters');
  await expect(page.locator('.filter-chip')).toContainText('23.12.2026');
  await open.click();
  await form.locator('[name=on]').fill('2026-12-19');
  await expect(form.locator('[name=to]')).toHaveValue('');
  await form.getByRole('button',{name:'Применить'}).click();
  await expect(page.locator('.filter-chip')).toContainText('19.12.2026');
  await page.locator('.invoice-summary [data-state=unpaid]').click();
  await expect(page).toHaveURL(/on=2026-12-19/);
  await expect(page.locator('.filter-chip')).toHaveCount(2);
  await open.click();
  await form.locator('[name=from]').fill('2026-12-20');
  await form.locator('[name=to]').fill('2026-12-19');
  await expect(form.locator('[name=on]')).toHaveValue('');
  await form.getByRole('button',{name:'Применить'}).click();
  await expect(form.locator('[name=to]:invalid')).toBeVisible();
});

test('Отбор заказов сохраняет остальные условия и вид при снятии метки',async ({page})=>{
  await page.goto('/lines?mode=orders&view=sales');
  const filters=page.locator('.order-controls .section-filters');
  const open=filters.getByTitle('Фильтры');
  await open.click();
  await filters.locator('[name=number]').fill('no-order-998837');
  await filters.locator('[name=dateFrom]').fill('2026-01-01');
  await filters.getByRole('button',{name:'Применить'}).click();
  await expect(filters.locator('.filter-chip')).toHaveCount(2);
  await expect(page.getByTestId('order-index')).toContainText('Нет заказов');
  await filters.getByRole('button',{name:/Снять фильтр Номер/}).click();
  await expect(filters.locator('.filter-chip')).toHaveCount(1);
  await expect(page).toHaveURL(/dateFrom=2026-01-01/);
  await open.click();
  await filters.locator('[name=customer]').fill('черновик');
  await page.keyboard.press('Escape');
  await open.click();
  await expect(filters.locator('[name=customer]')).toHaveValue('');
  await page.keyboard.press('Escape');
  await filters.locator('.section-clear').click();
  await expect(filters.locator('.filter-chip')).toHaveCount(0);
  await expect(page).toHaveURL(/mode=orders&view=sales/);
});

test('На узком экране фильтры склада помещаются по ширине и сбрасываются',async ({page})=>{
  await page.setViewportSize({width:375,height:720});
  await page.goto('/stock');
  const filters=page.locator('.section-filters');
  await filters.getByTitle('Фильтры').click();
  const form=page.locator('#stock-filters');
  await expect(form).toBeVisible();
  expect(await form.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBe(true);
  await form.locator('[name=article]').fill('ABC-123');
  await form.getByRole('button',{name:'Применить'}).click();
  await expect(filters.locator('.filter-chip')).toContainText('ABC-123');
  await filters.locator('.section-clear').click();
  await expect(filters.locator('.filter-chip')).toHaveCount(0);
});
