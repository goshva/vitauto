import { expect, test } from '@playwright/test';

test('Новый заказ открывает добавление договора для выбранного заказчика', async ({ page }) => {
  await page.goto('/ui/lines/paste-form');
  const customer = page.getByTestId('order-customer');
  const link = page.getByRole('link', { name: 'Добавить договор', exact: true });
  await expect(link).toBeHidden();
  const id = await customer.locator('option[data-contracts="[]"]').first().getAttribute('value');
  if (!id) throw new Error('В тестовой базе нужен заказчик без договора');
  await customer.selectOption({ index: 1 });
  await expect(link).toBeVisible();
  await page.getByTestId('customer-search').fill('нет-совпадений-123456');
  await expect(link).toBeHidden();
  await page.getByTestId('customer-search').clear();
  await customer.selectOption(id);
  await expect(page.getByTestId('order-contract')).toBeDisabled();
  await expect(page.locator('.order-parties [role=status]')).toContainText('нет действующего договора');
  const popup = page.waitForEvent('popup');
  await link.click();
  const directory = await popup;
  const dialog = directory.locator('#directory-add[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('select[name=counterparty_id]')).toHaveValue(id);
  const save = dialog.getByRole('button', { name: 'Сохранить' });
  await expect(dialog.locator('footer button')).toHaveCount(1);
  await expect(save).toBeDisabled();
  const name = dialog.locator('[name=name]');
  await name.fill('   ');
  await expect(save).toBeDisabled();
  await name.fill('Договор для проверки');
  await expect(save).toBeEnabled();
  await expect(save).toHaveCSS('background-color', /^rgb\((37, 99, 235|91, 140, 255)\)$/);
  await name.clear();
  await expect(save).toBeDisabled();
  await dialog.getByRole('button', { name: 'Закрыть' }).click();
  await expect(dialog).toHaveCount(0);
  await directory.getByTestId('directory-add').click();
  await expect(dialog).toBeVisible();
  await directory.mouse.click(2, 2);
  await expect(dialog).toHaveCount(0);
  await directory.close();
  await expect(customer).toHaveValue(id);
});

test('Без договора — плюс собирает позиции до отправки одного заказа',async({page})=>{
  await page.goto('/ui/lines/paste-form');
  const customer=page.getByTestId('order-customer');
  const id=await customer.locator('option[data-contracts="[]"]').first().getAttribute('value');
  if (!id) throw Error('В тестовой базе нужен заказчик без договора');
  await customer.selectOption(id);
  await page.getByTestId('order-date').fill('2026-03-12');
  await page.locator('[data-next]').click();
  await expect(page.locator('[data-selection]')).toContainText('Без договора');
  await page.locator('.sheet-manual summary').click();
  const posts:string[]=[];
  page.on('request',req=>{
    if (req.method()==='POST' && /\/ui\/lines\/(paste|import)$/.test(req.url())) posts.push(req.url());
  });
  const add=page.getByTestId('import-submit');
  for(const name of ['Фильтр','Масло','Лишняя позиция']){
    await page.getByTestId('import-name').fill(name);
    await page.getByTestId('import-qty').fill('1,5');
    await add.click();
  }
  const rows=page.locator('[data-manual-preview] tbody tr');
  await expect(rows).toHaveCount(3);
  await rows.last().getByRole('button',{name:'Удалить'}).click();
  await rows.first().getByRole('button',{name:'Изменить'}).click();
  await page.getByTestId('import-name').fill('Новый фильтр');
  await add.click();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Новый фильтр');
  expect(posts).toHaveLength(0);
  await page.getByTestId('manual-create').click();
  await page.waitForURL('**/lines?**');
  expect(posts).toHaveLength(1);
  await expect(page.locator('[data-testid^="row-"]')).toHaveCount(2);
});
