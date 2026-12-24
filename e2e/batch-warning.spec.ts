import { expect, test } from '@playwright/test';

test('Повторный массовый переход можно подтвердить или отменить без перезагрузки', async ({page}) => {
  await page.goto('/lines?tasks=all');
  const dialog = page.locator('#line-warning');
  let submissions = 0;
  for (const choice of ['apply', 'apply', 'cancel', 'close']) {
    // Проверяем обработчик массового перехода без изменения заказов.
    await page.evaluate(() => {
      const button = document.createElement('button');
      Object.assign(button.dataset, {stepWarning:'test', actionLabel:'Далее', from:'N1', to:'M2'});
      button.setAttribute('hx-vals', JSON.stringify({ids:'one,two'}));
      document.body.append(button);
      document.dispatchEvent(new CustomEvent('htmx:confirm', {cancelable:true, detail:{
        elt:button, issueRequest:() => {
          if (JSON.parse(button.getAttribute('hx-vals')!).confirmed) button.dataset.submitted = 'yes';
        },
      }}));
    });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-choice]:disabled')).toHaveCount(0);
    await dialog.locator('[data-choice="' + choice + '"]').click();
    await expect(dialog).toBeHidden();
    if (choice === 'apply') submissions++;
    await expect(page.locator('[data-submitted=yes]')).toHaveCount(submissions);
  }
});
