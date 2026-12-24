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

test('Дата и номер отгрузки сохраняются отдельно без создания ведомости', async ({page}) => {
  expect((await page.request.post('/__test__/seed', {data:{process:'happy',reset:true}})).ok()).toBe(true);
  let documents = 0;
  page.on('request', r => {
    if (r.method()==='POST' && /\/(shipment|shipments)$/.test(r.url())) documents++;
  });
  await page.goto('/lines?view=sales&tasks=all');
  const row = page.locator('tr.line-row').first();
  const date = row.locator('[data-field=planned_shipment_date]');
  const number = row.locator('[data-field=planned_shipment_number]');
  const editor = row.locator('.inline-line-editor');
  const warning = page.locator('#line-warning');
  await number.click();
  await expect(editor.locator('input')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
  for (const [trigger, type, value, display] of [
    [date, 'date', '2026-06-18', '18.06.2026'],
    [number, 'text', 'ОТ-177', 'ОТ-177'],
  ] as const) {
    await trigger.click();
    await expect(row.locator('.inline-line-editor input')).toHaveCount(1);
    await expect(page.locator('#line-card')).not.toBeVisible();
    const input = editor.locator('input');
    await expect(input).toHaveJSProperty('type',type);
    await input.fill(value);
    const save = editor.locator('button').first();
    await save.click();
    await expect(warning.locator('[data-after]')).toHaveText(value);
    await warning.getByRole('checkbox').check();
    await page.keyboard.press('Escape');
    await expect(warning).toBeHidden();
    await save.click();
    await expect(warning.getByRole('checkbox')).not.toBeChecked();
    await warning.getByRole('checkbox').check();
    await warning.locator('[data-choice=apply]').click();
    await expect(trigger).toHaveText(display);
  }
  await page.reload();
  await expect(date).toHaveText('18.06.2026');
  await expect(number).toHaveText('ОТ-177');
  expect(documents).toBe(0);
});
