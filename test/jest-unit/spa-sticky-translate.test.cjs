'use strict';

/**
 * SPA 導航的一次性翻譯語意
 *
 * 手動觸發網頁翻譯只應作用於當前頁。後續 SPA 導航不能因 legacy
 * stickyTranslate 狀態自動翻譯；只有 autoTranslate + 白名單命中才可自動翻譯。
 *
 * 這組測試保護一次性手動翻譯與白名單自動翻譯的邊界。
 */

const { createEnv, waitForCondition } = require('./helpers/create-env.cjs');

describe('SPA 導航：手動翻譯一次性，白名單才自動續翻', () => {
  let env;

  afterEach(() => {
    if (env) { env.cleanup(); env = null; }
  });

  test('hashchange + legacy stickyTranslate=true + 無白名單 → 不觸發 translatePage', async () => {
    env = createEnv({ url: 'https://mail.google.com/mail/u/0/#inbox' });

    // 模擬舊版殘留狀態：已翻譯且 stickyTranslate=true。
    env.shinkansen.setTestState({ translated: true, stickyTranslate: true });
    env.chrome.storage.sync.get.mockClear();

    // 模擬 Gmail hash navigation（使用者點進一封 email）
    env.navigateHash('https://mail.google.com/mail/u/0/#inbox/FMfcgzQXKzgfBbGPNjKnGjTdbRMpNBFM');

    await waitForCondition(() => env.shinkansen.getState().translated === false, { timeout: 300 });
    expect(env.shinkansen.getState().translated).toBe(false);

    await new Promise(r => setTimeout(r, 1200));
    const hasTranslateCall = env.chrome.storage.sync.get.mock.calls.some(
      ([keys]) => keys === null
    );
    expect(hasTranslateCall).toBe(false);
    expect(env.shinkansen.getState().stickyTranslate).toBe(false);
  });

  test('hashchange + autoTranslate ON + 白名單命中 → 觸發 translatePage', async () => {
    env = createEnv({
      url: 'https://medium.com/@user/article-1',
      html: '<!DOCTYPE html><html><body><p>Hello world test paragraph with enough words to translate.</p></body></html>',
    });

    env.shinkansen.setTestState({ translated: true, stickyTranslate: false });
    env.chrome.runtime.sendMessage.mockImplementation((message) => {
      if (message?.type === 'GET_TAB_AUTO_TRANSLATE_STATE') {
        return Promise.resolve({ ok: true, shouldTranslate: true });
      }
      return Promise.resolve({});
    });
    env.chrome.storage.sync.get.mockImplementation((keys) => {
      if (keys === 'autoTranslate') return Promise.resolve({ autoTranslate: true });
      if (keys === 'domainRules') return Promise.resolve({ domainRules: { whitelist: ['medium.com'] } });
      if (keys === null) return Promise.resolve({ autoTranslate: true, domainRules: { whitelist: ['medium.com'] } });
      return Promise.resolve({});
    });
    env.chrome.storage.sync.get.mockClear();

    env.navigateHash('https://medium.com/@user/article-2');

    const gotTranslateCall = await waitForCondition(() => {
      return env.chrome.storage.sync.get.mock.calls.some(([keys]) => keys === null);
    }, { timeout: 2500 });
    expect(gotTranslateCall).toBe(true);
  });

  test('restorePage 關閉 stickyTranslate', async () => {
    env = createEnv({ url: 'https://example.com/' });

    // 建立一段有內容的段落，讓 testInject + restorePage 有東西操作
    const p = env.document.createElement('p');
    p.textContent = 'Hello world this is a long paragraph for testing purposes only.';
    env.document.body.appendChild(p);

    // 注入翻譯 + 開啟 sticky 模式
    env.shinkansen.testInject(p, '你好世界，這是一段僅用於測試的長段落。');
    env.shinkansen.setTestState({ translated: true, stickyTranslate: true });
    expect(env.shinkansen.getState().stickyTranslate).toBe(true);

    // 透過 Debug Bridge 觸發 restorePage（等同使用者按 Option+S 還原）
    await new Promise(resolve => {
      env.window.addEventListener('shinkansen-debug-response', (e) => {
        resolve(e.detail);
      }, { once: true });
      env.window.dispatchEvent(new env.window.CustomEvent('shinkansen-debug-request', {
        detail: { action: 'RESTORE' },
      }));
    });

    // restorePage 會關閉 stickyTranslate（v1.0.23 修法的一部分）
    expect(env.shinkansen.getState().stickyTranslate).toBe(false);
    // 也會關閉 translated
    expect(env.shinkansen.getState().translated).toBe(false);
  });
});
