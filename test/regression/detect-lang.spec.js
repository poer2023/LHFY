// Regression: lang-detect (对应 v1.5.0 自动语言检测 — 简体中文跳过、繁体照翻)
//
// Fixture: test/regression/fixtures/lang-detect.html
// 结构: 多个 <p>，分别是繁体中文、简体中文、英文、中英混合、纯数字、日文、
//       含年份数字的繁体中文、含繁简共用字“准”的繁体中文
//
// 结构通则 (不绑定站名):
//   - CJK 字符占多数且含足够简体特征字 → 简体中文 → 跳过
//   - CJK 字符占多数但无简体特征字 → 繁体中文 → 收为候选（送 Gemini 转简体）
//   - CJK 占比 < 50% 且含字母 → 外文 → 收为候选
//   - 无任何字母或 CJK → 跳过（纯数字/符号）
//   - 数字/标点不参与比例计算，避免“清领时期 (1683-1895)”被误判
//   - 繁简共用字（准、几、干、里）不在特征字集中，避免繁体被误判为简体

// <!-- SANITY-PENDING: 若 isSimplifiedChinese 过度宽松，把无简体特征字的 CJK 文本也判为简体，
//      应导致繁体段落被跳过，断言 1、5、8、9 会 fail -->

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'lang-detect';

test('lang-detect: 简体中文段落被跳过、繁体中文与外文被收为候选', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('div#target', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);

  const result = await evaluate(`
    JSON.stringify(window.__shinkansen.collectParagraphs())
  `);
  const units = JSON.parse(result);

  // 收集所有被检测到的段落 id
  const collectedIds = units
    .filter((u) => u.id)
    .map((u) => u.id);

  // 断言 1: 繁体中文段落在候选中（需要转成简体）
  expect(
    collectedIds,
    '繁体中文段落 #trad-chinese 应被收为候选',
  ).toContain('trad-chinese');

  // 断言 2: 简体中文段落不在候选中
  expect(
    collectedIds,
    '简体中文段落 #simplified-chinese 应被跳过',
  ).not.toContain('simplified-chinese');

  // 断言 3: 英文段落在候选中
  expect(
    collectedIds,
    '英文段落 #english 应被收为候选',
  ).toContain('english');

  // 断言 4: 中英混合（英文为主）在候选中
  expect(
    collectedIds,
    '英文为主的混合段落 #mixed-en-dominant 应被收为候选',
  ).toContain('mixed-en-dominant');

  // 断言 5: 繁体中文为主（夹少量英文）应被收为候选
  expect(
    collectedIds,
    '繁体中文为主的混合段落 #mixed-zh-dominant 应被收为候选',
  ).toContain('mixed-zh-dominant');

  // 断言 6: 纯数字不在候选中
  expect(
    collectedIds,
    '纯数字段落 #pure-numbers 应被跳过',
  ).not.toContain('pure-numbers');

  // 断言 7: 日文段落在候选中（日文含平假名/片假名，CJK 占比可能 >50%
  // 但平假名不在 CJK Unified Ideographs 范围内，所以 CJK 汉字占比会 <50%，
  // 即使占比 >50%，日文汉字多与繁体相同但会夹杂假名，不会被误判为繁体中文）
  expect(
    collectedIds,
    '日文段落 #japanese 应被收为候选',
  ).toContain('japanese');

  // 断言 8: 繁体中文夹年份数字应被收为候选（数字不参与比例计算）
  expect(
    collectedIds,
    '含年份数字的繁体段落 #trad-with-dates 应被收为候选',
  ).toContain('trad-with-dates');

  // 断言 9: 含繁简共用字“准”的繁体段落应被收为候选（准不在简体特征字集中）
  expect(
    collectedIds,
    '含“核准/批准”的繁体段落 #trad-with-zhun 应被收为候选',
  ).toContain('trad-with-zhun');

  await page.close();
});
