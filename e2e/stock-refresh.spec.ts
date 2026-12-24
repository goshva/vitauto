import { expect, test } from '@playwright/test';

test('Остатки — блокировка повторного запроса, ноль, ошибка и повторная попытка', async ({page}) => {
  await page.goto('/lines?tasks=all&view=sales');
  const link = page.locator('.line-quick').first();
  const id = await link.getAttribute('data-line');
  let calls = 0;
  let resume!: () => void;
  const pending = new Promise<void>(resolve => { resume = resolve; });
  await page.route('/ui/lines/' + id + '/card', async route => {
    calls++;
    if (calls === 2) await pending;
    if (calls === 3) return route.fulfill({status:500, json:{message:'Ошибка склада'}});
    await route.fulfill({json:{
      id, version:1, itemCount:1, position:1, nodes:[], cells:[], statusTitle:'Новый',
      item:{name:'Фильтр', quantity:2, unit:'шт'},
      reservation:{quantity:2, free:calls === 2 ? 0 : 4, held:0, canEdit:true, canReserve:calls !== 2, zones:[]},
    }});
  });
  await link.click();
  const box = page.locator('.reservation-controls');
  const button = box.locator('.stock-refresh button');
  const status = box.getByRole('status');
  await expect(box).toContainText('Свободно 4');
  await button.click();
  try {
    await expect(button).toBeDisabled();
    await expect(button).toHaveText('Обновление…');
    await button.evaluate(el => (el as HTMLButtonElement).click());
  } finally { resume(); }
  await expect(box).toContainText('Свободно 0');
  expect(calls).toBe(2);
  const time = await status.getAttribute('data-updated');
  expect(time).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  await button.click();
  await expect(status).toContainText('Не удалось обновить данные');
  await expect(status).toContainText(time!);
  await expect(box).toContainText('Свободно 0');
  await button.click();
  await expect(box).toContainText('Свободно 4');
  await expect(status).toContainText('Обновлено в');
  expect(calls).toBe(4);
});
