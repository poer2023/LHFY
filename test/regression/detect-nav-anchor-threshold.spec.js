// Regression: primary-nav-short-links（v1.0.16 的全局短链接门槛继续保留，
// 但站点主导航是明确例外）
//
// Fixture: test/regression/fixtures/nav-anchor-threshold.html
// 結構: <nav id="main-nav"> 內的獨立短 <a> 走主导航补抓路径
//
// 結構通則 (不綁站名): 具 main/primary/site/header/top nav 语义的容器内，
// 2–19 字符链接都应翻译；导航/面包屑另带 navigation-label 上下文。
// <li> 內的 <a> 走 walker 偵測路徑（透過 <li> block 進入）,不受此門檻影響。
import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'nav-anchor-threshold';

test('short-links: 主导航、面包屑与普通可见短链接都被偵測', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('nav#main-nav', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);

  const result = await evaluate(`
    JSON.stringify(window.__shinkansen.collectParagraphs())
  `);
  const units = JSON.parse(result);
  const paths = units.map((u) => u.selectorPath || '');

  // 斷言 1: 正常 article 段落仍被偵測
  const controlUnit = units.find((u) => /#control-article/.test(u.selectorPath || ''));
  expect(controlUnit, '正常 #control-article 段落應該被收').toBeDefined();

  // 斷言 2: 主選單里的独立短 <a> 都应被偵測
  const navIds = ['nav-short', 'nav-medium', 'nav-long-13', 'nav-long-15'];
  for (const id of navIds) {
    const found = paths.some((p) => new RegExp(`#${id}`).test(p));
    expect(
      found,
      `主選單 #${id} 應被偵測為翻譯單位`,
    ).toBe(true);
  }

  // 斷言 3: 面包屑属于明确的导航文案，即使很短也应被偵測
  for (const id of ['breadcrumb-home', 'breadcrumb-section']) {
    const found = paths.some((p) => new RegExp(`#${id}`).test(p));
    expect(found, `#${id} 应被偵測为翻译单位`).toBe(true);
  }

  // 普通正文短链接同样是可见 UI 文案，不能再因长度被漏掉。
  expect(paths.some((p) => /#ordinary-short-link/.test(p))).toBe(true);

  // 斷言 4: <li> 內的 <a>（走 walker 路徑）仍被偵測
  const trendingUnit = units.find((u) => /#trending-item/.test(u.selectorPath || ''));
  expect(
    trendingUnit,
    `<li> 內的 #trending-item 應該被收（走 walker 路徑,不受 anchor 門檻影響）`,
  ).toBeDefined();

  await page.close();
});
