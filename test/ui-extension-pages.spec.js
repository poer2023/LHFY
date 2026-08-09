import { test, expect } from './fixtures/extension.js';

function collectRuntimeErrors(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  return errors;
}

test('Popup and Options load cleanly in a real extension context', async ({ context, extensionId }) => {
  const optionsPage = await context.newPage();
  const optionsErrors = collectRuntimeErrors(optionsPage);
  await optionsPage.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'load' });
  await optionsPage.waitForTimeout(300);

  await expect(optionsPage.getByRole('tab')).toHaveCount(8);
  await expect(optionsPage.getByRole('tab', { selected: true })).toHaveCount(1);
  expect(optionsErrors, 'Options should not emit runtime errors').toEqual([]);

  const popupPage = await context.newPage();
  const popupErrors = collectRuntimeErrors(popupPage);
  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: 'load' });
  await popupPage.waitForTimeout(300);

  await expect(popupPage.getByRole('button', { name: /翻译本页|显示原文/ })).toBeVisible();
  await expect(popupPage.getByRole('status')).toBeVisible();
  expect(popupErrors, 'Popup should not emit runtime errors').toEqual([]);

  await optionsPage.close();
  await popupPage.close();
});
