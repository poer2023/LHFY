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
    reasoningEffort: 'low',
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

test('legacy YouTube default follows the selected primary route without touching the saved key', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await chrome.storage.local.set({ zhipuApiKey: 'keep-this-local-key' });
    await chrome.storage.sync.set({
      modelRouting: {
        primary: { engine: 'zhipu', model: 'glm-5.3-flash' },
        backup: { engine: 'deepseek', model: 'deepseek-v4-flash' },
        routes: [
          { role: 'primary', engine: 'zhipu', model: 'glm-5.3-flash' },
          { role: 'backup1', engine: 'deepseek', model: 'deepseek-v4-flash' },
        ],
      },
      ytSubtitle: {
        engine: 'deepseek',
        model: '',
        pricing: null,
        autoTranslate: true,
      },
    });
  });
  await page.reload({ waitUntil: 'load' });

  await page.getByRole('tab', { name: 'YouTube 字幕' }).click();
  await expect(page.locator('#ytEngine')).toHaveValue('primary');
  await expect(page.locator('#ytEngine + .custom-select .custom-select-trigger')).toContainText('跟随主模型');
  await expect(page.locator('#ytModel')).toBeDisabled();
  await expect(page.locator('#yt-engine-help')).toContainText('更换主模型无需在这里重复配置');

  const stored = await page.evaluate(async () => ({
    sync: await chrome.storage.sync.get(['ytSubtitle', 'modelRouting']),
    local: await chrome.storage.local.get(['zhipuApiKey']),
  }));
  expect(stored.sync.ytSubtitle).toMatchObject({
    engine: 'primary',
    model: '',
    pricing: null,
    routeModeVersion: 2,
  });
  expect(stored.sync.modelRouting.primary).toEqual({ engine: 'zhipu', model: 'glm-5.3-flash' });
  expect(stored.local.zhipuApiKey).toBe('keep-this-local-key');
  expect(stored.sync.zhipuApiKey).toBeUndefined();

  await page.evaluate(() => chrome.storage.local.remove('zhipuApiKey'));
  await page.close();
});

test('model provider headings show the live primary and backup routes', async ({ context, extensionId }) => {
  const page = await context.newPage();
  const runtimeErrors = collectRuntimeErrors(page);
  await page.goto(`chrome-extension://${extensionId}/options/options.html`, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await chrome.storage.sync.set({
      modelRouting: {
        primary: { engine: 'zhipu', model: 'glm-5.3-flash' },
        backup: { engine: 'deepseek', model: 'deepseek-v4-flash' },
        routes: [
          { role: 'primary', engine: 'zhipu', model: 'glm-5.3-flash' },
          { role: 'backup1', engine: 'deepseek', model: 'deepseek-v4-flash' },
        ],
      },
    });
  });
  await page.reload({ waitUntil: 'load' });

  await page.getByRole('tab', { name: '模型' }).click();
  const zhipu = page.locator('.model-provider-block[data-provider="zhipu"]');
  const deepseek = page.locator('.model-provider-block[data-provider="deepseek"]');
  const gemini = page.locator('.model-provider-block[data-provider="gemini"]');
  await expect(zhipu).toHaveAttribute('data-route-status', 'primary');
  await expect(zhipu.locator('[data-provider-route-role]')).toHaveText('当前主模型');
  await expect(zhipu.locator('[data-provider-route-model]')).toHaveText('glm-5.3-flash');
  await expect(deepseek).toHaveAttribute('data-route-status', 'backup');
  await expect(deepseek.locator('[data-provider-route-role]')).toHaveText('备用 1');
  await expect(deepseek.locator('[data-provider-route-model]')).toHaveText('deepseek-v4-flash');
  await expect(gemini).toHaveAttribute('data-route-status', 'unconfigured');
  await expect(gemini.locator('[data-provider-route-role]')).toHaveText('未配置');
  await expect(deepseek.locator('.model-provider-heading')).not.toContainText('主翻译引擎');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth))
    .toBe(true);

  await page.getByRole('tab', { name: '常规设置' }).click();
  await page.locator('.model-route-row[data-role="backup1"] .model-route-primary').click();
  await page.locator('#save').click();
  await expect(page.locator('#save-bar')).toContainText('设置已保存');
  await page.reload({ waitUntil: 'load' });
  await page.getByRole('tab', { name: '模型' }).click();
  await expect(deepseek.locator('[data-provider-route-role]')).toHaveText('当前主模型');
  await expect(zhipu.locator('[data-provider-route-role]')).toHaveText('备用 1');
  expect(runtimeErrors, 'Dynamic provider headings should not emit runtime errors').toEqual([]);

  await page.close();
});
