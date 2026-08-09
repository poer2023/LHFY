'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('x.ai coverage regressions', () => {
  let env;

  afterEach(() => {
    if (env) env.cleanup();
    env = null;
  });

  test('short button-like CTA anchors enter the translation candidate set', () => {
    env = createEnv({
      html: `<!doctype html><html><body>
        <div class="hero-actions">
          <a href="/api" style="display:inline-flex;width:140px;height:40px">Get API Access</a>
          <a href="/docs" style="display:inline-flex;width:160px;height:40px">View Documentation</a>
        </div>
      </body></html>`,
    });
    const { __SK: SK } = env.window;
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    SK.isVisible = () => true;
    const texts = SK.collectParagraphs().map(unit => SK.getUnitText(unit));

    expect(texts).toContain('Get API Access');
    expect(texts).toContain('View Documentation');
  });

  test('rich card leaf action labels are collected without selecting the card container', () => {
    env = createEnv({
      html: `<!doctype html><html><body>
        <a href="/grok" class="card"><div><h3>Long product explanation that is handled separately.</h3><span>Chat</span><span>Explore →</span></div></a>
      </body></html>`,
    });
    const { __SK: SK } = env.window;
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    SK.isVisible = () => true;
    const units = SK.collectParagraphs();
    const texts = units.map(unit => SK.getUnitText(unit));

    expect(texts).toContain('Chat');
    expect(texts).toContain('Explore →');
    expect(units.some(unit => unit.el?.classList?.contains('card'))).toBe(false);
  });
});
