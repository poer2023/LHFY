// Regression: manual page translation is one-shot across tabs.
//
// v1.4.x 的 sticky cross-tab 行為會把一次手動 preset 翻譯透過 openerTabId
// 傳給後續 window.open / target=_blank tab，造成「點一次插件後，後續窗口都自動翻譯」。
// 現行語意：手動翻譯只作用於當前頁；後續 tab 只有在 autoTranslate + 白名單命中時才自動翻譯。
//
// 這組測試直接打舊版 STICKY_* message，保護兼容 no-op：
//   - STICKY_SET 仍回 ok，避免舊 content script 報錯，但不記錄可繼承狀態。
//   - STICKY_QUERY 一律回 shouldTranslate=false。
//   - opener tab 開出的新 tab 不會繼承手動翻譯。
import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const SLOT = 2;

const _evalCache = new WeakMap();
async function sendMessageFrom(page, msg) {
  let evaluate = _evalCache.get(page);
  if (!evaluate) {
    evaluate = (await getShinkansenEvaluator(page)).evaluate;
    _evalCache.set(page, evaluate);
  }
  return JSON.parse(
    await evaluate(`(async () => JSON.stringify(await chrome.runtime.sendMessage(${JSON.stringify(msg)})))()`)
  );
}

async function openFixturePage(context, localServer) {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/br-paragraph.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#target', { timeout: 10_000 });
  return page;
}

test('sticky-cross-tab: legacy STICKY_SET does not make current tab sticky', async ({
  context,
  localServer,
}) => {
  const pageA = await openFixturePage(context, localServer);

  const setResp = await sendMessageFrom(pageA, { type: 'STICKY_SET', payload: { slot: SLOT } });
  expect(setResp?.ok, 'STICKY_SET remains a compatibility no-op').toBe(true);

  const queryA = await sendMessageFrom(pageA, { type: 'STICKY_QUERY' });
  expect(queryA?.shouldTranslate, `current tab should not become sticky: ${JSON.stringify(queryA)}`).toBe(false);
  expect(queryA?.slot).toBeNull();

  await pageA.close();
});

test('sticky-cross-tab: window.open child tab does not inherit manual translation', async ({
  context,
  localServer,
}) => {
  const pageA = await openFixturePage(context, localServer);
  await sendMessageFrom(pageA, { type: 'STICKY_SET', payload: { slot: SLOT } });

  const pageBPromise = context.waitForEvent('page');
  await pageA.evaluate((url) => { window.open(url, '_blank'); },
    `${localServer.baseUrl}/br-paragraph.html`);
  const pageB = await pageBPromise;
  await pageB.waitForLoadState('domcontentloaded');
  await pageB.waitForSelector('#target', { timeout: 10_000 });

  const queryB = await sendMessageFrom(pageB, { type: 'STICKY_QUERY' });
  expect(queryB?.shouldTranslate, `child tab should not inherit sticky: ${JSON.stringify(queryB)}`).toBe(false);
  expect(queryB?.slot).toBeNull();

  await pageB.close();
  await pageA.close();
});
