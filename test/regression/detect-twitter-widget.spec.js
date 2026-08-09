// Regression: twitter-interactive-widget-safe-leaves
//
// Fixture: test/regression/fixtures/twitter-widget.html
// 結構: <div>...內含 <button>Follow</button>...</div>,innerText 短於 300 字
//
// 結構通則 (不綁站名):block 內含 button 或 role="button" 且文字 < 300 字 →
// 容器本身不整塊替換，但繼續下鑽收集安全文字葉與按鈕標籤。
import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'twitter-widget';

test('twitter-interactive-widget: 容器不整塊替換但安全葉與按鈕必須被收集', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('li#widget', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);

  const result = await evaluate(`
    JSON.stringify(window.__shinkansen.collectParagraphsWithStats())
  `);
  const { units, skipStats } = JSON.parse(result);

  // 斷言 1: skipStats.interactiveWidget 命中
  expect(
    skipStats.interactiveWidget || 0,
    `interactiveWidget skip 應 >= 1,實際 ${skipStats.interactiveWidget || 0}\nskipStats: ${JSON.stringify(skipStats)}`,
  ).toBeGreaterThanOrEqual(1);

  // 斷言 2: widget 容器本身不被整塊替換，但安全葉與 CTA 被收集。
  const widgetUnits = units.filter((u) => /#widget/.test(u.selectorPath || ''));
  expect(widgetUnits.some((u) => u.tag === 'LI')).toBe(false);
  expect(widgetUnits.some((u) => u.textPreview === 'Jane Doe')).toBe(true);
  expect(widgetUnits.some((u) => u.textPreview === 'Software engineer.')).toBe(true);
  expect(widgetUnits.some((u) => u.textPreview === 'Follow')).toBe(true);

  // 斷言 3: 同頁正常 article p 仍被收 (證明只跳 widget,不跳全頁)
  const controlUnit = units.find((u) => /#control/.test(u.selectorPath || ''));
  expect(controlUnit, '正常 #control 段落應該被收').toBeDefined();
  expect(controlUnit.kind).toBe('element');
  expect(controlUnit.textPreview).toContain('normal article paragraph');

  await page.close();
});
