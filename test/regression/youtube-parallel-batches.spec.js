// Regression: full-track pretranslation batches run concurrently.
//
// The whole track is split into 12-unit batches. Every batch may translate in
// parallel, but captionMap is published only after all batches have completed.

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'youtube-parallel-batches';

test('youtube full-track batches: batches run concurrently and publish once complete', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`window.__SK.isYouTubePage = () => true`);

  await evaluate(`
    window.__callTimes = [];
    window.__batchSizes = [];
    window.__startTime = 0;
    chrome.runtime.sendMessage = async function(msg) {
      if (msg && msg.type === 'TRANSLATE_SUBTITLE_BATCH') {
        const texts = (msg.payload && msg.payload.texts) || [];
        window.__callTimes.push(performance.now() - window.__startTime);
        window.__batchSizes.push(texts.length);
        await new Promise(r => setTimeout(r, 100));
        return {
          ok: true,
          result: texts.map(t => '[ZH] ' + t),
          usage: {
            inputTokens: 1, outputTokens: 1, cachedTokens: 0,
            billedInputTokens: 1, billedCostUSD: 0, cacheHits: 0,
          },
        };
      }
      return { ok: true };
    };
  `);

  // 25 unique segments become three full-track batches: [12, 12, 1].
  await evaluate(`
    window.__SK.YT.rawSegments = Array.from({ length: 25 }, (_, i) => ({
      startMs: i * 1000,
      endMs: (i * 1000) + 800,
      text: 'line ' + i,
      normText: 'line ' + i,
      groupId: null,
    }));
    window.__startTime = performance.now();
  `);

  await evaluate(`window.__SK.translateYouTubeSubtitles()`);
  await page.waitForTimeout(400);

  const result = await evaluate(`({
    callTimes: window.__callTimes,
    batchSizes: window.__batchSizes,
    state: window.__SK.YT.fullTrackState,
    captionMapSize: window.__SK.YT.captionMap.size,
  })`);

  expect(result.batchSizes).toEqual([12, 12, 1]);
  expect(result.state).toBe('ready');
  expect(result.captionMapSize).toBe(25);

  const callSpread = Math.max(...result.callTimes) - Math.min(...result.callTimes);
  expect(
    callSpread,
    `all three batches should be dispatched together (spread: ${callSpread.toFixed(1)}ms)`,
  ).toBeLessThan(50);

  await page.close();
});
