import { expect, test } from '@playwright/test';

test('Отмена не отправляет правку, настройка действует для одного поля до сброса', async ({page}) => {
  const writes: unknown[] = [];
  await page.route('**/lines/*', async route => {
    const req = route.request();
    if (req.method() !== 'PATCH') return route.continue();
    writes.push(req.postDataJSON());
    await route.fulfill({status:200,json:{version:2}});
  });
  await page.goto('/lines');
  const row = page.locator('tr.line-row').first();
  const warning = page.locator('#line-warning');
  const editor = page.locator('.inline-line-editor');
  await row.locator('[data-field=quantity]').click();
  await editor.locator('input').fill('73');
  await editor.getByText('Сохранить').click();
  await expect(warning.locator('[data-after]')).toHaveText('73');
  await warning.getByLabel('Больше не предупреждать').check();
  await warning.getByText('Отмена').click();
  await expect(warning).toBeHidden();
  await expect(editor.locator('button').first()).toHaveText('Подтвердить');
  expect(writes).toHaveLength(0);

  await page.reload();
  await row.locator('.open-line-card:not(.fill-shipment)').click();
  const card = page.locator('#line-card');
  const qty = card.locator('form[data-field=quantity]');
  await qty.locator('input').fill('74');
  await qty.locator('button').click();
  await expect(card.locator('.card-message')).toHaveText('Поле сохранено.');
  expect(writes).toEqual([{field:'quantity',value:'74',confirmed:true}]);
  await card.locator('form[data-field=comment] button').click();
  await expect(warning).toBeVisible();
  await expect(warning.getByRole('checkbox')).not.toBeChecked();
  await page.keyboard.press('Escape');
  await expect(warning).toBeHidden();
  await expect(card).toBeVisible();
  await card.locator('[data-card-close]').click();
  await page.getByTestId('user-menu').click();
  await page.getByRole('button',{name:'Вернуть предупреждения'}).click();
  await page.reload();
  await row.locator('[data-field=quantity]').click();
  await editor.getByText('Сохранить').click();
  await expect(warning).toBeVisible();
  await warning.locator('[data-choice=apply]').click();
  await expect.poll(()=>writes.length).toBe(2);
});

test('Отгрузка запоминает выбор только при явном ответе, выход по Escape не запоминает', async ({page}) => {
  let requests = 0;
  await page.route('**/ui/lines/*/shipment', async route => {
    requests++;
    await route.fulfill({status:200,json:{}});
  });
  await page.goto('/lines');
  await page.locator('[data-shipment=shipment_number]').first().click();
  const form = page.locator('.shipment-editor');
  const warning = page.locator('#line-warning');
  await form.locator('[name=shipment_date]').fill('2026-06-18');
  await form.locator('[name=shipment_number]').fill('ОТ-177');
  await form.locator('button').click();
  await expect(warning.locator('[data-after]')).toHaveText('ОТ-177 от 18.06.2026');
  await warning.getByRole('checkbox').check();
  await page.keyboard.press('Escape');
  await expect(warning).toBeHidden();
  await form.locator('button').click();
  await expect(warning.getByRole('checkbox')).not.toBeChecked();
  await warning.getByRole('checkbox').check();
  await warning.locator('[data-choice=apply]').click();
  await expect(page.locator('#line-card .card-message')).toHaveText('Отгрузка сохранена.');
  expect(requests).toBe(1);
  await expect(form.locator('button')).toHaveText('Подтвердить · Создать черновик');
});
