'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('primary navigation link detection', () => {
  let env;

  afterEach(() => {
    if (env) env.cleanup();
    env = null;
  });

  function exposeTextAndVisibility() {
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    env.window.__SK.isVisible = () => true;
  }

  test('collects THQ-style short links from named header navigation containers', () => {
    env = createEnv({
      html: `<!doctype html><html><body>
        <div id="header-main-nav">
          <a href="/games">Games</a>
          <a href="/store">Store</a>
          <a href="/news">News</a>
          <a href="/limited">Limited Print Runs</a>
        </div>
        <div id="header-sub-nav">
          <a href="/career">Career</a>
          <a href="/press">Press</a>
          <a href="/creators">Content Creators</a>
          <a href="/company">Company</a>
          <a href="/contact">Contact</a>
        </div>
      </body></html>`,
    });
    exposeTextAndVisibility();

    const { __SK: SK } = env.window;
    const units = SK.collectParagraphs();
    const texts = units.map(unit => SK.getUnitText(unit));

    expect(texts).toEqual(expect.arrayContaining([
      'Games',
      'Store',
      'News',
      'Limited Print Runs',
      'Career',
      'Press',
      'Content Creators',
      'Company',
      'Contact',
    ]));
    expect(
      units.filter(unit => unit.el?.closest?.('#header-main-nav, #header-sub-nav')),
    ).toEqual(expect.arrayContaining([
      expect.objectContaining({ translationContext: 'navigation-label' }),
    ]));
  });

  test('collects breadcrumb links as navigation labels and safe standalone body links', () => {
    env = createEnv({
      html: `<!doctype html><html><body>
        <nav aria-label="Breadcrumb" class="breadcrumb">
          <a href="/">Home</a>
          <a href="/company">Company</a>
        </nav>
        <main>
          <a href="/help">Learn more</a>
          <p>This ordinary article paragraph remains a translation candidate.</p>
        </main>
      </body></html>`,
    });
    exposeTextAndVisibility();

    const { __SK: SK } = env.window;
    const units = SK.collectParagraphs();
    const texts = units.map(unit => SK.getUnitText(unit));

    expect(units.find(unit => SK.getUnitText(unit) === 'Home')).toEqual(
      expect.objectContaining({ translationContext: 'navigation-label' }),
    );
    expect(units.find(unit => SK.getUnitText(unit) === 'Company')).toEqual(
      expect.objectContaining({ translationContext: 'navigation-label' }),
    );
    expect(units.find(unit => SK.getUnitText(unit) === 'Learn more')).toEqual(
      expect.not.objectContaining({ translationContext: 'navigation-label' }),
    );
    expect(texts).toContain('This ordinary article paragraph remains a translation candidate.');
  });

  test('routes navigation labels in a dedicated context batch', async () => {
    env = createEnv({
      html: `<!doctype html><html><body>
        <nav id="main-nav">
          <a href="/games">Games</a>
          <a href="/store">Store</a>
        </nav>
        <main><p>This article paragraph uses the ordinary translation context.</p></main>
      </body></html>`,
    });
    exposeTextAndVisibility();

    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'TRANSLATE_BATCH') {
        return Promise.resolve({
          ok: true,
          result: message.payload.texts.map(text => `译：${text}`),
          usage: {},
        });
      }
      return Promise.resolve({ ok: true });
    });

    const { __SK: SK } = env.window;
    await SK.translateUnits(SK.collectParagraphs());

    const requests = env.chrome.runtime.sendMessage.mock.calls
      .map(([message]) => message)
      .filter(message => message?.type === 'TRANSLATE_BATCH');
    const navigationRequest = requests.find(
      message => message.payload.translationContext === 'navigation-label',
    );
    const ordinaryRequest = requests.find(
      message => !message.payload.translationContext,
    );

    expect(navigationRequest?.payload.texts).toEqual(['Games', 'Store']);
    expect(ordinaryRequest?.payload.texts).toContain(
      'This article paragraph uses the ordinary translation context.',
    );
  });
});
