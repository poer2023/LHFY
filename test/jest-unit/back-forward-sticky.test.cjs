'use strict';

/**
 * 初始化時不再查詢 sticky 自動翻譯。
 *
 * 手動翻譯是一次性動作，back_forward / navigate 初始化不能透過 STICKY_QUERY
 * 從 opener 或 session 狀態繼承翻譯。reload 仍可送 STICKY_CLEAR 清理舊版 session sticky。
 *
 * 這組 test 直接 mock jsdom window.performance.getEntriesByType + 攔截
 * chrome.runtime.sendMessage 觀察不再發送 STICKY_QUERY。
 */

const { JSDOM } = require('jsdom');
const { contentScriptCodes } = require('./helpers/create-env.cjs');

/**
 * 建立 jsdom 環境，指定 `performance.getEntriesByType('navigation')` 的回傳型別。
 * 同時攔截 chrome.runtime.sendMessage，記錄被送出的訊息。
 */
function createEnvWithNavType({ navType, url = 'https://example.com/page-a' }) {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const win = dom.window;

  // Mock performance.getEntriesByType：只覆寫 'navigation' 這條路徑
  const origGet = win.performance.getEntriesByType?.bind(win.performance);
  win.performance.getEntriesByType = (type) => {
    if (type === 'navigation') {
      return navType == null ? [] : [{ type: navType }];
    }
    return origGet ? origGet(type) : [];
  };

  const sentMessages = [];
  const chromeMock = {
    runtime: {
      sendMessage: jest.fn().mockImplementation((msg) => {
        sentMessages.push(msg);
        if (msg?.type === 'STICKY_QUERY') {
          return Promise.resolve({ ok: true, shouldTranslate: false, slot: null });
        }
        return Promise.resolve({ ok: true });
      }),
      getManifest: jest.fn().mockReturnValue({ version: '1.4.18' }),
      onMessage: { addListener: jest.fn() },
    },
    storage: {
      sync: {
        get: jest.fn().mockImplementation(() => Promise.resolve({})),
      },
      onChanged: { addListener: jest.fn() },
    },
  };
  win.chrome = chromeMock;

  for (const code of contentScriptCodes) {
    win.eval(code);
  }

  return {
    win,
    chrome: chromeMock,
    sentMessages,
    cleanup: () => win.close(),
  };
}

// reload path 會送 STICKY_CLEAR，等到訊息出現或 timeout。
async function waitForInitSettled(sentMessages, { timeout = 2000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (sentMessages.some(m => m?.type === 'STICKY_CLEAR')) {
      return;
    }
    await new Promise(r => setTimeout(r, 30));
  }
}

async function waitForStorageCheck(chromeMock, { timeout = 2000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (chromeMock.storage.sync.get.mock.calls.length > 0) return;
    await new Promise(r => setTimeout(r, 30));
  }
}

describe('初始化：不继承 sticky 自动翻译', () => {
  let env;
  afterEach(() => { if (env) { env.cleanup(); env = null; } });

  test('navType=back_forward → 不送 STICKY_QUERY / STICKY_CLEAR', async () => {
    env = createEnvWithNavType({ navType: 'back_forward' });
    await waitForStorageCheck(env.chrome);

    const types = env.sentMessages.map(m => m?.type);
    expect(types).not.toContain('STICKY_CLEAR');
    expect(types).not.toContain('STICKY_QUERY');
  });

  test('navType=reload → 只送 STICKY_CLEAR 清理舊版 sticky', async () => {
    env = createEnvWithNavType({ navType: 'reload' });
    await waitForInitSettled(env.sentMessages);

    const types = env.sentMessages.map(m => m?.type);
    expect(types).toContain('STICKY_CLEAR');
    expect(types).not.toContain('STICKY_QUERY');
  });

  test('navType=navigate → 不送 STICKY_QUERY / STICKY_CLEAR', async () => {
    env = createEnvWithNavType({ navType: 'navigate' });
    await waitForStorageCheck(env.chrome);

    const types = env.sentMessages.map(m => m?.type);
    expect(types).not.toContain('STICKY_CLEAR');
    expect(types).not.toContain('STICKY_QUERY');
  });
});
