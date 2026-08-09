'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('translation unit deduplication', () => {
  let env;

  afterEach(() => {
    if (env) env.cleanup();
    env = null;
  });

  test('a text-only DIV collected as a fragment is not collected again as an element', () => {
    env = createEnv({
      html: `<!doctype html><html lang="en"><body>
        <div class="bg-black text-white px-4">
          <div id="legal-copy" class="max-w-screen-2xl ml-auto mr-auto">
            © 2026 TARSIER STUDIOS AB. REANIMAL is developed by TARSIER STUDIOS
            and published by THQ Nordic. All related rights, titles, trademarks,
            logotypes, and copyrights are reserved by their respective owners.
          </div>
        </div>
      </body></html>`,
    });

    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });

    const SK = env.window.__SK;
    SK.isVisible = () => true;

    const units = SK.collectParagraphs();
    const target = env.document.querySelector('#legal-copy');
    const targetUnits = units.filter(unit => unit.el === target);

    expect(targetUnits).toHaveLength(1);
    expect(targetUnits[0].kind).toBe('fragment');
    expect(units.some(unit => unit.kind === 'element' && unit.el === target)).toBe(false);
  });
});
