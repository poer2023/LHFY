// Regression: once the full translated timeline is ready, seeking must reuse
// it and must never start another translation request.

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'youtube-translated-window-skip';

test('youtube full-track seek: ready 后 seek 不再发送翻译请求', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`window.__SK.isYouTubePage = () => true`);

  await evaluate(`
    window.__batchCount = 0;
    chrome.runtime.sendMessage = async function(msg) {
      if (msg && msg.type === 'TRANSLATE_SUBTITLE_BATCH') {
        window.__batchCount++;
        const texts = (msg.payload && msg.payload.texts) || [];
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

    window.__SK.YT.rawSegments = [
      { startMs: 1000, endMs: 3000, text: 'hello', normText: 'hello', groupId: null },
      { startMs: 5000, endMs: 7000, text: 'world', normText: 'world', groupId: null },
    ];
  `);

  await evaluate(`window.__SK.translateYouTubeSubtitles()`);
  await page.waitForTimeout(300);

  const afterTranslation = await evaluate(`({
    batchCount: window.__batchCount,
    state: window.__SK.YT.fullTrackState,
    captionMapSize: window.__SK.YT.captionMap.size,
    active: window.__SK.YT.active,
  })`);

  expect(afterTranslation.active).toBe(true);
  expect(afterTranslation.state).toBe('ready');
  expect(afterTranslation.batchCount).toBe(1);
  expect(afterTranslation.captionMapSize).toBe(2);

  await evaluate(`
    const video = document.querySelector('video');
    video.currentTime = 0;
    video.dispatchEvent(new Event('seeked'));
    video.currentTime = 6;
    video.dispatchEvent(new Event('seeked'));
  `);
  await page.waitForTimeout(200);

  const afterSeek = await evaluate(`({
    batchCount: window.__batchCount,
    state: window.__SK.YT.fullTrackState,
    captionMapSize: window.__SK.YT.captionMap.size,
  })`);

  expect(afterSeek).toEqual({
    batchCount: afterTranslation.batchCount,
    state: 'ready',
    captionMapSize: afterTranslation.captionMapSize,
  });

  await page.close();
});
