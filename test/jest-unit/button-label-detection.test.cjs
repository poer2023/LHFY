'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('button label detection', () => {
  let env;

  afterEach(() => {
    if (env) { env.cleanup(); env = null; }
  });

  function setupEnv() {
    env = createEnv({
      url: 'https://www.harvey.ai/',
      html: `<!DOCTYPE html><html lang="en"><head></head><body>
        <header role="banner">
          <nav role="navigation" aria-label="Main">
            <button id="platform-button" data-slot="dropdown-menu-trigger" aria-haspopup="menu">
              <span id="platform-label" class="nav-label">Platform</span>
              <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"></path></svg>
            </button>
            <button id="mobile-resources-button" aria-haspopup="menu">
              Resources
              <svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4"></path></svg>
            </button>
            <a id="customers-link" href="/customers">Customers</a>
          </nav>
        </header>
        <main>
          <article>
            <p id="article-copy">
              Harvey helps elite legal teams automate complex knowledge work with precise workflows.
            </p>
            <ul>
              <li id="widget">
                <span>Jane Doe</span>
                <button id="follow-button">Follow</button>
              </li>
            </ul>
          </article>
        </main>
      </body></html>`,
    });

    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
      set(value) { this.textContent = value; },
    });

    env.window.__SK.isVisible = () => true;
    return env;
  }

  test('navigation labels and safe widget leaves/buttons are collected', () => {
    setupEnv();

    const stats = {};
    const units = env.window.__SK.collectParagraphs(env.document.body, stats);

    const platformUnit = units.find(unit => unit.kind === 'element' && unit.el.id === 'platform-label');
    expect(platformUnit).toBeDefined();
    expect(platformUnit.el.tagName).toBe('SPAN');
    expect(platformUnit.el.textContent.trim()).toBe('Platform');

    const mobileUnit = units.find(unit =>
      unit.kind === 'fragment' && unit.el.id === 'mobile-resources-button'
    );
    expect(mobileUnit).toBeDefined();
    expect(mobileUnit.startNode.nodeValue.trim()).toBe('Resources');

    const widgetLeafUnit = units.find(unit =>
      env.window.__SK.getUnitText(unit) === 'Jane Doe'
    );
    expect(widgetLeafUnit).toBeDefined();

    const followUnit = units.find(unit =>
      unit.kind === 'fragment' && unit.el?.id === 'follow-button'
    );
    expect(followUnit).toBeDefined();
    expect(env.window.__SK.getUnitText(followUnit)).toBe('Follow');

    expect(stats.buttonLabel || 0).toBeGreaterThanOrEqual(3);
    expect(stats.interactiveWidget || 0).toBeGreaterThanOrEqual(1);
  });

  test('button label injection preserves chevron svg elements', () => {
    setupEnv();

    const stats = {};
    const units = env.window.__SK.collectParagraphs(env.document.body, stats);
    const platformUnit = units.find(unit => unit.kind === 'element' && unit.el.id === 'platform-label');
    const mobileUnit = units.find(unit =>
      unit.kind === 'fragment' && unit.el.id === 'mobile-resources-button'
    );

    env.window.__SK.injectTranslation(platformUnit, '平台', []);
    env.window.__SK.injectTranslation(mobileUnit, '资源', []);

    expect(env.document.querySelector('#platform-label').textContent.trim()).toBe('平台');
    expect(env.document.querySelectorAll('#platform-button svg')).toHaveLength(1);
    expect(env.document.querySelector('#mobile-resources-button').textContent.trim()).toContain('资源');
    expect(env.document.querySelectorAll('#mobile-resources-button svg')).toHaveLength(1);
  });
});
