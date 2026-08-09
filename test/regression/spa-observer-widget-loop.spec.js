// Regression: SPA observer widget loop（v1.2.1）
//
// 驗證 content-spa.js 的 node-identity + source signature 去重邏輯：
// 當頁面有一個 setInterval 每秒重設 widget DOM 時，SPA observer 的
// spaObserverRescan() 應翻譯每個新 DOM generation，但同一 generation 不重複請求。
//
// 觸發條件（結構通則）：
//   - 頁面有正文 + 一個 setInterval 每秒重設 innerHTML 的 widget
//   - widget 的文字節點不變（相同 textContent），只是 DOM 重建
//   - MutationObserver 持續偵測到 childList 變動，觸發 debounce rescan
//
// 全局按文本去重会让第二代起重新出现的外文永远漏译；节点级去重则允许
// 新节点再次翻译，同时用 pending/seen signature 阻止注入自身形成回环。
//
//   注意：測試在 evaluate 裡把 SPA_OBSERVER_DEBOUNCE_MS 縮短為 200ms，
//   讓 debounce 在兩次 setInterval（1000ms）之間就觸發。若不縮短，
//   兩者同為 1000ms 會讓 debounce 永遠被重設，rescan 永不執行，sanity check 就看不出差異。

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'spa-widget-loop';

test('spa-observer-widget-loop: 每個新 DOM generation 被翻譯且單代不重複', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#main-content', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);

  // ── 步驟 0: 縮短 debounce 為 200ms
  // 原始值是 1000ms，與 fixture setInterval（也是 1000ms）同步，
  // 會導致 debounce 永遠被 setInterval 重設、rescan 永不觸發。
  // 縮短為 200ms 後，debounce 在兩次 setInterval 之間就能觸發（1000ms > 200ms）。
  await evaluate(`window.__SK.SPA_OBSERVER_DEBOUNCE_MS = 200`);

  // ── 步驟 1: 在 isolated world 安裝 dynamic translation spy
  await evaluate(`
    (() => {
      window.__dynamicUnitsCallCount = 0;
      window.__SK.translateDynamicUnits = async function(units, opts) {
        window.__dynamicUnitsCallCount++;
        for (const unit of units) {
          try {
            window.__SK.injectTranslation(
              unit,
              '（已翻譯）',
              [],
              window.__SK.getUnitText(unit),
            );
          } catch (_) {}
        }
        // 呼叫進度 callback 讓 toast 正常更新
        if (opts?.onProgress) opts.onProgress(units.length, units.length);
        return { done: units.length, total: units.length, failures: [], pageUsage: {}, rpdWarning: false };
      };
    })()
  `);

  // ── 步驟 2: 模擬初始翻譯完成
  // 設 STATE.translated = true 並啟動 SPA observer
  await evaluate(`
    (() => {
      window.__SK.STATE.translated = true;
      window.__SK.startSpaObserver();
    })()
  `);

  // ── 步驟 3: 等待 4.5 秒
  // widget setInterval 每秒觸發一次，在這段時間會觸發約 4 次 MutationObserver
  // 若 seenTexts 失效，translateUnits 會被呼叫 4+ 次
  await page.waitForTimeout(4500);

  // 每秒重建产生新节点，应各翻一次；但单次 mutation generation 不应回环。
  const callCount = await evaluate('window.__dynamicUnitsCallCount');
  expect(
    callCount,
    `4.5s 内动态翻译调用 ${callCount} 次，应覆盖约 4 个 generation 且无回环`,
  ).toBeGreaterThanOrEqual(3);
  expect(callCount).toBeLessThanOrEqual(6);

  await expect.poll(
    () => evaluate(`document.querySelector('#widget-title')?.textContent || ''`),
    { timeout: 900, intervals: [50, 100] },
  ).toContain('已翻譯');

  await page.close();
});
