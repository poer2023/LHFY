'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('YouTube 字幕只走字幕专用翻译通道', () => {
  let env;

  afterEach(() => {
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  test('普通网页扫描排除 caption window，但保留页面正文', () => {
    env = createEnv({
      url: 'https://www.youtube.com/watch?v=caption-routing',
      html: `<!doctype html><html lang="en"><body>
        <main>
          <p id="article">This ordinary YouTube page paragraph should remain eligible for normal page translation.</p>
          <div class="ytp-caption-window-container">
            <span id="caption" class="ytp-caption-segment">This live caption must use the subtitle pipeline.</span>
          </div>
        </main>
      </body></html>`,
    });

    const article = env.document.getElementById('article');
    const captionWindow = env.document.querySelector('.ytp-caption-window-container');
    expect(env.window.__SK.isCandidateTextValue(article.textContent)).toBe(true);

    const units = env.window.__SK.collectParagraphs();
    expect(units.some(unit => unit.el?.id === 'caption')).toBe(false);
    expect(units.some(unit => unit.el?.closest?.('.ytp-caption-window-container'))).toBe(false);
    expect(env.window.__SK.collectParagraphs(captionWindow)).toHaveLength(0);
  });
});
