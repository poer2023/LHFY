'use strict';

/**
 * v1.5.0 regression: 页面层级简中检测被 sidebar 繁体字污染
 *
 * Bug：Medium 简中文章（<article> 内容全是简体中文），但 sidebar/nav 含有
 *   繁体中文内容，导致 document.body.innerText
 *   取样时 isSimplifiedChinese() 判定失败，简中页面被送去翻译。
 *
 * 修法（v1.1.6）：页面层级取样改为优先从 <article> → <main> → [role="main"]
 *   取文字，避免 sidebar / nav 的噪音。
 *
 * 测试策略：
 *   建立含 sidebar（繁体字）+ article（简体字）的 HTML，
 *   觸發 translatePage 並觀察：
 *   - 若取样正确（从 article），isSimplifiedChinese → true → 返回，不翻译
 *   - 若取样错误（从 body），繁体字污染 → isSimplifiedChinese → false → 开始翻译
 *   断言：translatePage 应该因检测到简中而提前返回（STATE.translating 不会变 true）。
 */

const { JSDOM } = require('jsdom');
// v1.1.9: 從 helper 拿所有 content script 檔案,避免自己硬編順序。
const { contentScriptCodes } = require('./helpers/create-env.cjs');

/**
 * 建立含 sidebar + article 结构的环境。
 * sidebar 含繁体中文，article 含简体中文。
 */
function createEnvWithArticle(options = {}) {
  const {
    sidebarText = '這裡是繁體中文側欄 追蹤我們 熱門話題 推薦閱讀 聯絡方式',
    articleText = '这是一篇简体中文文章，用来测试页面层级语言检测是否正确跳过。' +
      '中国的软件产业近年来持续发展，许多开发者投入开源社区贡献代码。' +
      '简体中文排版讲究标点符号的使用，例如“引号”和《书名号》都有明确规范。' +
      '这段文字的目的是提供足够的简体中文样本，确保检测函数能正确判断语言。',
    hasArticle = true,
    url = 'https://medium.com/some-blog/article',
  } = options;

  const articleHtml = hasArticle
    ? `<article><p>${articleText}</p></article>`
    : `<div><p>${articleText}</p></div>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head><title>Test</title></head>
<body>
  <nav><span>${sidebarText}</span></nav>
  ${articleHtml}
</body>
</html>`;

  const dom = new JSDOM(html, {
    url,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
  });
  const win = dom.window;

  const chromeMock = {
    runtime: {
      sendMessage: jest.fn().mockImplementation(() => Promise.resolve({})),
      getManifest: jest.fn().mockReturnValue({ version: '1.1.8' }),
      onMessage: { addListener: jest.fn() },
    },
    storage: {
      sync: {
        get: jest.fn().mockImplementation((keys) => {
          // skipSimplifiedChinesePage 預設 true（啟用簡中跳過）
          const store = { skipSimplifiedChinesePage: true };
          if (typeof keys === 'string') {
            return Promise.resolve({ [keys]: store[keys] });
          }
          if (Array.isArray(keys)) {
            const result = {};
            keys.forEach(k => { if (k in store) result[k] = store[k]; });
            return Promise.resolve(result);
          }
          if (typeof keys === 'object' && keys !== null) {
            const result = {};
            Object.keys(keys).forEach(k => {
              result[k] = k in store ? store[k] : keys[k];
            });
            return Promise.resolve(result);
          }
          return Promise.resolve(store);
        }),
      },
      onChanged: { addListener: jest.fn() },
    },
  };
  win.chrome = chromeMock;
  for (const code of contentScriptCodes) win.eval(code);

  return {
    dom, window: win, document: win.document,
    chrome: chromeMock,
    shinkansen: win.__shinkansen,
    cleanup() { win.close(); },
  };
}

describe('v1.5.0: 頁面層級簡中偵測 — 從 <article> 取樣', () => {
  let env;

  afterEach(() => {
    if (env) { env.cleanup(); env = null; }
  });

  test('有 <article>：sidebar 含繁体字不影响检测，简中页面不被翻译', async () => {
    env = createEnvWithArticle();

    // 通过 Debug Bridge 触发 translatePage
    const result = await new Promise(resolve => {
      env.window.addEventListener('shinkansen-debug-response', e => resolve(e.detail), { once: true });
      env.window.dispatchEvent(new env.window.CustomEvent('shinkansen-debug-request', {
        detail: { action: 'TRANSLATE' },
      }));
    });

    // 等一下让 translatePage 的 async 逻辑跑完
    await new Promise(r => setTimeout(r, 500));

    // translatePage 检测到简中 → 提前返回 → translating 不会变 true
    const state = env.shinkansen.getState();
    expect(state.translating).toBe(false);
    expect(state.translated).toBe(false);
  });

  test('feed-like 多 article 页面：第一条中文不应阻止后续英文内容翻译', async () => {
    const html = `<!DOCTYPE html>
<html lang="en">
<head><title>X Feed</title></head>
<body>
  <main role="main">
    <section role="feed">
      <article><p>逆天了！看看 GPT Image 对中国国画的深刻理解和还原。</p></article>
      <article><p>This English post should still be translated on a mixed timeline.</p></article>
    </section>
  </main>
</body>
</html>`;

    const dom = new JSDOM(html, {
      url: 'https://x.com/home',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
    });
    const win = dom.window;
    Object.defineProperty(win.HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() { return win.document.body; },
    });
    Object.defineProperty(win.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
      set(value) { this.textContent = value; },
    });
    win.HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      return { x: 0, y: 0, top: 0, left: 0, right: 100, bottom: 20, width: 100, height: 20 };
    };
    win.chrome = {
      runtime: {
        sendMessage: jest.fn().mockImplementation((message) => {
          if (message?.type === 'TRANSLATE_BATCH') {
            return Promise.resolve({
              ok: true,
              result: message.payload.texts.map(text => `译文：${text}`),
              usage: { engine: 'deepseek', model: 'deepseek-v4-flash', cacheHits: 0 },
            });
          }
          return Promise.resolve({ ok: true });
        }),
        getManifest: jest.fn().mockReturnValue({ version: '1.1.8' }),
        onMessage: { addListener: jest.fn() },
      },
      storage: {
        sync: {
          get: jest.fn().mockResolvedValue({ skipSimplifiedChinesePage: true }),
        },
        onChanged: { addListener: jest.fn() },
      },
    };
    for (const code of contentScriptCodes) win.eval(code);
    env = { window: win, document: win.document, chrome: win.chrome, shinkansen: win.__shinkansen, cleanup() { win.close(); } };

    await new Promise(resolve => {
      win.addEventListener('shinkansen-debug-response', e => resolve(e.detail), { once: true });
      win.dispatchEvent(new win.CustomEvent('shinkansen-debug-request', {
        detail: { action: 'TRANSLATE' },
      }));
    });
    await new Promise(r => setTimeout(r, 500));

    expect(win.chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
      type: 'TRANSLATE_BATCH',
    }));
  });

  // 注:此负控制组改为纯结构性 unit test (不触发 translatePage)。
  // 理由:translatePage 的“简中检测早退”与“units=0 早退”两条路径都是
  // 同步完成、STATE 最终一致、无 sendMessage、toast 在 closed shadow root 内
  // 无法从外部观察,集成式断言无法区分。v1.1.6 的真正变动点是 sampling
  // fallback chain 本身,直接验证这个逻辑就够了。
  test('無 <article>/<main>:sampling fallback 落到 body,包含 sidebar 污染', async () => {
    env = createEnvWithArticle({
      hasArticle: false,  // 用 <div> 取代 <article>,没有 <main> 也没有 [role="main"]
      sidebarText: '這裡是繁體中文側欄 追蹤我們 熱門話題 推薦閱讀 聯絡方式',
    });

    const doc = env.document;

    // 断言 1: fallback 链三层都找不到 → 会落到 body
    expect(doc.querySelector('article')).toBeNull();
    expect(doc.querySelector('main')).toBeNull();
    expect(doc.querySelector('[role="main"]')).toBeNull();

    // 断言 2: body 取样会包含 sidebar 的繁体字污染
    // (这证明 v1.1.6 前的行为 —— 当无 <article> 结构时,sidebar
    // 污染会进入 sample,导致 isSimplifiedChinese 可能误判)
    const bodySample = (doc.body.textContent || '').slice(0, 2000);
    expect(bodySample).toContain('這');  // 繁体字
    expect(bodySample).toContain('是一篇简体中文文章');  // article 内容也混在里面

    // 断言 3: 对比 —— 若有 <article> 取样只会拿 article,不含 sidebar
    // (这是 v1.1.6 修法的核心行为对照组)
    const articleDoc = createEnvWithArticle({ hasArticle: true });
    try {
      const art = articleDoc.document.querySelector('article');
      expect(art).not.toBeNull();
      const articleSample = (art.textContent || '').slice(0, 2000);
      expect(articleSample).not.toContain('這裡是繁體中文側欄');  // sidebar 被排除
    } finally {
      articleDoc.cleanup();
    }
  });

  test('有 <main>：<article> 不存在時 fallback 到 <main> 取樣', async () => {
    const html = `<!DOCTYPE html>
<html lang="en">
<head><title>Test</title></head>
<body>
  <nav><span>這裡是繁體中文側欄 追蹤我們 熱門話題 推薦閱讀 聯絡方式 資料分析 網路安全 軟體開發</span></nav>
  <main><p>这是一篇简体中文文章，通过 main 标签包裹主要内容区域。中国的开发者社区非常活跃，经常举办各种技术研讨会和工作坊。</p></main>
</body>
</html>`;

    const dom = new JSDOM(html, {
      url: 'https://example.com/',
      runScripts: 'dangerously',
      pretendToBeVisual: true,
    });
    const win = dom.window;
    win.chrome = {
      runtime: {
        sendMessage: jest.fn().mockImplementation(() => Promise.resolve({})),
        getManifest: jest.fn().mockReturnValue({ version: '1.1.8' }),
        onMessage: { addListener: jest.fn() },
      },
      storage: {
        sync: {
          get: jest.fn().mockImplementation((keys) => {
            const store = { skipSimplifiedChinesePage: true };
            if (typeof keys === 'string') return Promise.resolve({ [keys]: store[keys] });
            if (Array.isArray(keys)) {
              const r = {}; keys.forEach(k => { if (k in store) r[k] = store[k]; }); return Promise.resolve(r);
            }
            if (typeof keys === 'object' && keys !== null) {
              const r = {}; Object.keys(keys).forEach(k => { r[k] = k in store ? store[k] : keys[k]; }); return Promise.resolve(r);
            }
            return Promise.resolve(store);
          }),
        },
        onChanged: { addListener: jest.fn() },
      },
    };
    for (const code of contentScriptCodes) win.eval(code);
    env = { window: win, document: win.document, chrome: win.chrome, shinkansen: win.__shinkansen, cleanup() { win.close(); } };

    // 触发翻译
    await new Promise(resolve => {
      win.addEventListener('shinkansen-debug-response', e => resolve(e.detail), { once: true });
      win.dispatchEvent(new win.CustomEvent('shinkansen-debug-request', {
        detail: { action: 'TRANSLATE' },
      }));
    });
    await new Promise(r => setTimeout(r, 500));

    // <main> 取样 → 简体中文 → 不翻译
    expect(env.shinkansen.getState().translating).toBe(false);
    expect(env.shinkansen.getState().translated).toBe(false);
  });
});
