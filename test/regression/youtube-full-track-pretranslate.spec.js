// Regression: YouTube two-stage timeline buffering.
//
// The first continuous 30 seconds are published atomically and playback resumes
// immediately. Remaining batches translate in the background and are merged
// only after the entire remainder succeeds.

import { test, expect } from '../fixtures/extension.js';
import { getShinkansenEvaluator } from './helpers/run-inject.js';

const FIXTURE = 'youtube-streaming-inject';

test('youtube buffered timeline: 前 30 秒完成即播放，剩余全轨完成前不逐句并入', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`
    window.__videoPaused = false;
    window.__pauseCalls = 0;
    window.__playCalls = 0;
    const video = document.querySelector('video');
    Object.defineProperty(video, 'paused', { configurable: true, get: () => window.__videoPaused });
    video.pause = () => { window.__videoPaused = true; window.__pauseCalls++; };
    video.play = () => { window.__videoPaused = false; window.__playCalls++; return Promise.resolve(); };

    const container = document.querySelector('.ytp-caption-window-container');
    const nativeWindow = document.createElement('div');
    nativeWindow.className = 'caption-window';
    const nativeOne = document.createElement('span');
    nativeOne.id = 'native-one';
    nativeOne.className = 'ytp-caption-segment';
    nativeOne.textContent = 'line 0';
    const nativeTwo = document.createElement('span');
    nativeTwo.id = 'native-two';
    nativeTwo.className = 'ytp-caption-segment';
    nativeTwo.textContent = 'an unmatched rolling fragment';
    nativeWindow.append(nativeOne, nativeTwo);
    container.append(nativeWindow);

    chrome.runtime.sendMessage = async function(msg) {
      if (msg?.type === 'TRANSLATE_SUBTITLE_BATCH') {
        const texts = msg.payload?.texts || [];
        const firstIndex = Number((texts[0] || '').replace('line ', ''));
        // Initial 0-29s buffer finishes quickly. In the background, one batch
        // finishes early while the other batches stay pending longer.
        const delay = firstIndex < 30 ? 60 : (firstIndex === 30 ? 160 : 600);
        await new Promise(resolve => setTimeout(resolve, delay));
        return {
          ok: true,
          result: texts.map(text => '译文 ' + text),
          usage: {
            inputTokens: 1, outputTokens: 1, cachedTokens: 0,
            billedInputTokens: 1, billedCostUSD: 0, cacheHits: 0,
          },
        };
      }
      return { ok: true };
    };

    window.__SK.YT.rawSegments = Array.from({ length: 60 }, (_, i) => ({
      startMs: i * 1000,
      endMs: (i * 1000) + 900,
      text: 'line ' + i,
      normText: 'line ' + i,
      groupId: null,
    }));
    window.__initialPromise = window.__SK.translateYouTubeSubtitles();
    true;
  `);

  // Initial batches are complete, playback is already resumed, and at least
  // one background batch has completed. The visible map must still be 30 only.
  await page.waitForTimeout(300);
  const mid = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    initialCompleted: window.__SK.YT.initialBufferCompleted,
    initialTotal: window.__SK.YT.initialBufferTotal,
    backgroundCompleted: window.__SK.YT.backgroundCompleted,
    backgroundTotal: window.__SK.YT.backgroundTotal,
    captionMapSize: window.__SK.YT.captionMap.size,
    paused: window.__videoPaused,
    playCalls: window.__playCalls,
    nativeOne: document.getElementById('native-one').textContent,
    nativeTwo: document.getElementById('native-two').textContent,
    nativeVisibility: getComputedStyle(document.querySelector('.caption-window')).visibility,
    overlay: document.getElementById('__sk-yt-timeline-overlay')?.textContent,
  })`);

  expect(mid.state).toBe('background-translating');
  expect(mid.initialCompleted).toBe(30);
  expect(mid.initialTotal).toBe(30);
  expect(mid.backgroundCompleted).toBeGreaterThan(0);
  expect(mid.backgroundCompleted).toBeLessThan(mid.backgroundTotal);
  expect(mid.captionMapSize).toBe(30);
  expect(mid.paused).toBe(false);
  expect(mid.playCalls).toBe(1);
  expect(mid.nativeOne).toBe('line 0');
  expect(mid.nativeTwo).toBe('an unmatched rolling fragment');
  expect(mid.nativeVisibility).toBe('hidden');
  expect(mid.overlay).toBe('译文 line 0');

  await page.waitForTimeout(500);
  const final = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    completed: window.__SK.YT.fullTrackCompleted,
    total: window.__SK.YT.fullTrackTotal,
    captionMapSize: window.__SK.YT.captionMap.size,
    paused: window.__videoPaused,
    playCalls: window.__playCalls,
    nativeHidden: !!document.getElementById('__sk-yt-full-track-hide'),
  })`);

  expect(final.state).toBe('ready');
  expect(final.completed).toBe(60);
  expect(final.total).toBe(60);
  expect(final.captionMapSize).toBe(60);
  expect(final.paused).toBe(false);
  expect(final.playCalls).toBe(1);
  expect(final.nativeHidden).toBe(true);
  await page.close();
});

test('youtube buffered timeline: 后台慢于播放时边界暂停，全部完成后自动恢复', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`
    window.__videoPaused = false;
    window.__videoCurrentTime = 0;
    window.__playCalls = 0;
    const video = document.querySelector('video');
    Object.defineProperty(video, 'paused', { configurable: true, get: () => window.__videoPaused });
    Object.defineProperty(video, 'currentTime', {
      configurable: true,
      get: () => window.__videoCurrentTime,
      set: value => { window.__videoCurrentTime = value; },
    });
    video.pause = () => { window.__videoPaused = true; };
    video.play = () => { window.__videoPaused = false; window.__playCalls++; return Promise.resolve(); };
    window.__backgroundGate = new Promise(resolve => { window.__releaseBackground = resolve; });

    chrome.runtime.sendMessage = async function(msg) {
      if (msg?.type === 'TRANSLATE_SUBTITLE_BATCH') {
        const texts = msg.payload?.texts || [];
        const firstIndex = Number((texts[0] || '').replace('line ', ''));
        if (firstIndex >= 30) await window.__backgroundGate;
        return {
          ok: true,
          result: texts.map(text => '译文 ' + text),
          usage: {
            inputTokens: 1, outputTokens: 1, cachedTokens: 0,
            billedInputTokens: 1, billedCostUSD: 0, cacheHits: 0,
          },
        };
      }
      return { ok: true };
    };
    window.__SK.YT.rawSegments = Array.from({ length: 45 }, (_, i) => ({
      startMs: i * 1000,
      endMs: (i * 1000) + 900,
      text: 'line ' + i,
      normText: 'line ' + i,
      groupId: null,
    }));
    window.__initialPromise = window.__SK.translateYouTubeSubtitles();
    true;
  `);
  await evaluate(`window.__initialPromise`);

  await evaluate(`
    window.__videoCurrentTime = 29.5;
    true;
  `);
  await page.waitForTimeout(150);

  const guarded = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    boundaryPaused: window.__SK.YT.boundaryPaused,
    paused: window.__videoPaused,
    captionMapSize: window.__SK.YT.captionMap.size,
    status: document.getElementById('__sk-yt-caption-status')?.textContent,
  })`);
  expect(guarded.state).toBe('background-translating');
  expect(guarded.boundaryPaused).toBe(true);
  expect(guarded.paused).toBe(true);
  expect(guarded.captionMapSize).toBe(30);
  expect(guarded.status).toContain('正在补齐剩余字幕');

  await evaluate(`window.__releaseBackground()`);
  await evaluate(`window.__SK.YT.backgroundPromise`);
  await page.waitForTimeout(100);
  const resumed = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    boundaryPaused: window.__SK.YT.boundaryPaused,
    paused: window.__videoPaused,
    playCalls: window.__playCalls,
    captionMapSize: window.__SK.YT.captionMap.size,
    statusExists: !!document.getElementById('__sk-yt-caption-status'),
  })`);
  expect(resumed.state).toBe('ready');
  expect(resumed.boundaryPaused).toBe(false);
  expect(resumed.paused).toBe(false);
  expect(resumed.playCalls).toBe(2);
  expect(resumed.captionMapSize).toBe(45);
  expect(resumed.statusExists).toBe(false);
  await page.close();
});

test('youtube buffered timeline: 首缓冲失败时零发布并恢复原字幕', async ({
  context,
  localServer,
}) => {
  const page = await context.newPage();
  await page.goto(`${localServer.baseUrl}/${FIXTURE}.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('video', { timeout: 10_000 });

  const { evaluate } = await getShinkansenEvaluator(page);
  await evaluate(`
    window.__videoPaused = false;
    window.__playCalls = 0;
    const video = document.querySelector('video');
    Object.defineProperty(video, 'paused', { configurable: true, get: () => window.__videoPaused });
    video.pause = () => { window.__videoPaused = true; };
    video.play = () => { window.__videoPaused = false; window.__playCalls++; return Promise.resolve(); };
    chrome.runtime.sendMessage = async function(msg) {
      if (msg?.type === 'TRANSLATE_SUBTITLE_BATCH') return { ok: false, error: 'mock initial failure' };
      return { ok: true };
    };
    window.__SK.YT.rawSegments = Array.from({ length: 13 }, (_, i) => ({
      startMs: i * 1000,
      endMs: (i * 1000) + 900,
      text: 'line ' + i,
      normText: 'line ' + i,
      groupId: null,
    }));
    window.__SK.translateYouTubeSubtitles();
    true;
  `);

  await page.waitForTimeout(2800);
  const failed = await evaluate(`({
    state: window.__SK.YT.fullTrackState,
    captionMapSize: window.__SK.YT.captionMap.size,
    paused: window.__videoPaused,
    playCalls: window.__playCalls,
    nativeHidden: !!document.getElementById('__sk-yt-full-track-hide'),
    overlayExists: !!document.getElementById('__sk-yt-timeline-overlay'),
  })`);
  expect(failed.state).toBe('error');
  expect(failed.captionMapSize).toBe(0);
  expect(failed.paused).toBe(false);
  expect(failed.playCalls).toBe(1);
  expect(failed.nativeHidden).toBe(false);
  expect(failed.overlayExists).toBe(false);
  await page.close();
});
