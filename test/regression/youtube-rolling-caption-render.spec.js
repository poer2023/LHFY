// Regression: native YouTube caption fragments are never individually mutated.
// The extension hides the entire native caption layer and renders one complete
// translated frame from the timed timeline.

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'youtube-onthefly-observer';

test('youtube timeline renderer: 同帧多个滚动片段只显示完整译文，不出现半中半英', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.ytp-caption-window-container', { timeout: 10_000, state: 'attached' });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`
    window.__subtitleBatchCalls = 0;
    chrome.runtime.sendMessage = async function(msg) {
      if (msg?.type === 'TRANSLATE_SUBTITLE_BATCH') {
        window.__subtitleBatchCalls++;
        return {
          ok: true,
          result: ['快速提一下这期视频的', 'Merlin AI 是一款一体化工具。'],
          usage: {
            inputTokens: 1, outputTokens: 1, cachedTokens: 0,
            billedInputTokens: 1, billedCostUSD: 0, cacheHits: 0,
          },
        };
      }
      return { ok: true };
    };
    window.__SK.YT.rawSegments = [
      {
        startMs: 0, endMs: 4000,
        text: 'quick mention of this video',
        normText: 'quick mention of this video',
        groupId: null,
      },
      {
        startMs: 0, endMs: 4000,
        text: 'video, Merlin AI. It is an all-in-one',
        normText: 'video, merlin ai. it is an all-in-one',
        groupId: null,
      },
    ];
    window.__readyPromise = window.__SK.translateYouTubeSubtitles();
    true;
  `);
  await evaluate(`window.__readyPromise`);

  await evaluate(`
    const container = document.querySelector('.ytp-caption-window-container');
    const nativeWindow = document.createElement('div');
    nativeWindow.id = 'native-caption-window';
    nativeWindow.className = 'caption-window';
    const first = document.createElement('span');
    first.id = 'native-first';
    first.className = 'ytp-caption-segment';
    first.textContent = 'quick mention of this video';
    const rolling = document.createElement('span');
    rolling.id = 'native-rolling';
    rolling.className = 'ytp-caption-segment';
    rolling.textContent = 'video, Merlin AI. It is an all-in-one';
    nativeWindow.append(first, rolling);
    container.append(nativeWindow);
    const video = document.querySelector('video');
    video.currentTime = 1;
    video.dispatchEvent(new Event('timeupdate'));
  `);
  await page.waitForTimeout(150);

  const frame = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    nativeFirst: document.getElementById('native-first').textContent,
    nativeRolling: document.getElementById('native-rolling').textContent,
    nativeVisibility: getComputedStyle(document.getElementById('native-caption-window')).visibility,
    overlayDisplay: getComputedStyle(document.getElementById('__sk-yt-timeline-overlay')).display,
    overlay: document.getElementById('__sk-yt-timeline-overlay').textContent,
    subtitleBatchCalls: window.__subtitleBatchCalls,
  })`);

  expect(frame.state).toBe('ready');
  expect(frame.nativeFirst).toBe('quick mention of this video');
  expect(frame.nativeRolling).toBe('video, Merlin AI. It is an all-in-one');
  expect(frame.nativeVisibility).toBe('hidden');
  expect(frame.overlayDisplay).toBe('block');
  expect(frame.overlay).toBe('快速提一下这期视频的\nMerlin AI 是一款一体化工具。');
  expect(frame.overlay).not.toContain('video, Merlin AI. It is an all-in-one');
  expect(frame.subtitleBatchCalls).toBe(1);
  await page.screenshot({ path: 'artifacts/ui/youtube-timeline-no-mix.png' });
  await page.close();
});
