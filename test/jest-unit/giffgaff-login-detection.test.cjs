'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('giffgaff login detection', () => {
  let env;

  afterEach(() => {
    if (env) { env.cleanup(); env = null; }
  });

  function setupEnv() {
    env = createEnv({
      url: 'https://www.giffgaff.com/auth/login?redirect=%2Fdashboard',
      html: `<!DOCTYPE html><html lang="en"><head></head><body>
        <main>
          <form>
            <label id="member-label" for="member">Mobile number, member name or email address</label>
            <input id="member" name="member">
            <label id="password-wrapper">
              Password
              <input id="password" type="password">
              <button id="show-password" type="button" aria-label="Show password"></button>
            </label>
          </form>
        </main>
        <footer role="contentinfo" id="site-footer">
          <section>
            <h2 id="footer-heading">Network, SIM and plans</h2>
            <ul>
              <li><a id="sim-deals" href="/sim-only-deals">Our best SIM only deals</a></li>
              <li><a id="rates" href="/pay-as-you-go-rates">Pay as you go rates</a></li>
            </ul>
          </section>
          <section>
            <h2 id="legal-heading">Legal bits</h2>
            <p id="legal-copy">giffgaff Limited is authorised and regulated by the Financial Conduct Authority.</p>
          </section>
        </footer>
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

  test('form labels, accessibility labels and site-wide footer content are collected', () => {
    setupEnv();

    const stats = {};
    const units = env.window.__SK.collectParagraphs(env.document.body, stats);

    expect(units.find(unit => unit.kind === 'element' && unit.el.id === 'member-label')).toBeDefined();

    const passwordUnit = units.find(unit =>
      unit.kind === 'fragment' &&
      unit.el.id === 'password-wrapper' &&
      unit.startNode.nodeValue.trim() === 'Password'
    );
    expect(passwordUnit).toBeDefined();

    expect(units.find(unit => unit.kind === 'element' && unit.el.id === 'footer-heading')).toBeDefined();
    expect(units.find(unit => unit.kind === 'element' && unit.el.id === 'legal-heading')).toBeDefined();
    expect(units.find(unit => unit.kind === 'element' && unit.el.id === 'legal-copy')).toBeDefined();
    expect(units.find(unit => unit.kind === 'element' && unit.el.id === 'sim-deals')).toBeDefined();
    expect(units.filter(unit => env.window.__SK.getUnitText(unit) === 'Our best SIM only deals')).toHaveLength(1);
    expect(units.find(unit =>
      unit.kind === 'attribute' &&
      unit.el.id === 'show-password' &&
      unit.attribute === 'aria-label'
    )).toBeDefined();

    expect(stats.formLabel || 0).toBeGreaterThanOrEqual(2);
  });

  test('wrapped label translation preserves input and button controls', () => {
    setupEnv();

    const units = env.window.__SK.collectParagraphs(env.document.body, {});
    const passwordUnit = units.find(unit =>
      unit.kind === 'fragment' &&
      unit.el.id === 'password-wrapper' &&
      unit.startNode.nodeValue.trim() === 'Password'
    );

    env.window.__SK.injectTranslation(passwordUnit, '密码', []);

    expect(env.document.querySelector('#password-wrapper').textContent).toContain('密码');
    expect(env.document.querySelector('#password')).not.toBeNull();
    expect(env.document.querySelector('#show-password')).not.toBeNull();
  });
});
