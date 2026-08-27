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

test('Zhipu setup only asks for a key and saves a locked GLM-5.3-Flash route', async ({ context, extensionId }) => {
  const page = await context.newPage();
  const runtimeErrors = collectRuntimeErrors(page);
  await page.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'load' });

  await page.getByRole('tab', { name: '模型' }).click();
  await expect(page.locator('[data-provider="zhipu"]')).toBeVisible();
  await expect(page.locator('#zhipuApiKey')).toBeVisible();
  await expect(page.locator('#zhipuBaseUrl')).toHaveCount(0);
  await expect(page.locator('#zhipu-model-list')).toContainText('glm-5.3-flash');
  await expect(page.locator('#zhipu-model-list')).toContainText('Base URL 已内置，只需填写 Key');
  await page.locator('#zhipuApiKey').fill('temporary-test-key');

  await page.getByRole('tab', { name: '常规设置' }).click();
  await page.locator('#model-route-engine-primary + .custom-select .custom-select-trigger').click();
  await page.locator('#model-route-engine-primary + .custom-select .custom-select-option[data-value="zhipu"]').click();
  await expect(page.locator('#model-route-model-primary')).toHaveValue('glm-5.3-flash');

  await page.getByRole('tab', { name: '模型' }).click();
  await page.locator('#save-gemini').click();
  await expect(page.locator('#save-bar')).toContainText('设置已保存');

  const stored = await page.evaluate(async () => ({
    sync: await chrome.storage.sync.get(null),
    local: await chrome.storage.local.get(null),
  }));
  expect(stored.local.zhipuApiKey).toBe('temporary-test-key');
  expect(stored.sync.zhipuApiKey).toBeUndefined();
  expect(stored.sync.modelRouting.primary).toEqual({ engine: 'zhipu', model: 'glm-5.3-flash' });
  expect(stored.sync.zhipuConfig).toMatchObject({
    model: 'glm-5.3-flash',
    thinking: 'enabled',
    reasoningEffort: 'max',
    temperature: 1,
    topP: 0.95,
  });
  expect(stored.sync.zhipuConfig.baseUrl).toBeUndefined();
  expect(runtimeErrors, 'Zhipu options flow should not emit runtime errors').toEqual([]);

  await page.evaluate(() => chrome.storage.local.remove('zhipuApiKey'));
  const popupPage = await context.newPage();
  await popupPage.goto(`chrome-extension://${extensionId}/popup/popup.html`, { waitUntil: 'load' });
  await expect(popupPage.getByRole('status')).toHaveText('状态：尚未设置 智谱 API Key');

  await popupPage.close();
  await page.close();
});
