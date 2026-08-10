'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('translation coverage expansion', () => {
  let env;

  afterEach(() => {
    if (env) env.cleanup();
    env = null;
  });

  function setup(html = '<!doctype html><html lang="en"><body></body></html>') {
    env = createEnv({ html });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
      set(value) { this.textContent = value; },
    });
    env.window.__SK.isVisible = () => true;
    return env.window.__SK;
  }

  test('banner, search, grid and short widget leaves are traversed instead of rejected', () => {
    const SK = setup(`<!doctype html><html lang="en"><body>
      <header role="banner">Account <h2 id="banner-copy">Welcome back</h2></header>
      <section role="search">
        Search tools
        <div id="widget"><span id="widget-label">Filter</span><button id="apply">Apply</button></div>
      </section>
      <table role="grid"><tbody><tr><td id="grid-copy">Current subscription status</td></tr></tbody></table>
    </body></html>`);

    const units = SK.collectParagraphs();
    const texts = units.map(unit => SK.getUnitText(unit));

    expect(texts).toEqual(expect.arrayContaining([
      'Welcome back',
      'Account',
      'Search tools',
      'Filter',
      'Apply',
      'Current subscription status',
    ]));
  });

  test('mixed Simplified Chinese and foreign text remains a candidate', () => {
    const SK = setup(`<!doctype html><html lang="zh-CN"><body>
      <p id="mixed">这是 OpenAI API 的最新指南</p>
      <p id="simplified">这是已经完整翻译的简体中文内容</p>
    </body></html>`);

    expect(SK.isCandidateTextValue('这是 OpenAI API 的最新指南')).toBe(true);
    expect(SK.isCandidateTextValue('这是已经完整翻译的简体中文内容')).toBe(false);

    const texts = SK.collectParagraphs().map(unit => SK.getUnitText(unit));
    expect(texts).toContain('这是 OpenAI API 的最新指南');
    expect(texts).not.toContain('这是已经完整翻译的简体中文内容');
  });

  test('short standalone links and component-overlay leaves are collected without duplicating represented ancestors', () => {
    const SK = setup(`<!doctype html><html lang="en"><body>
      <section><div class="category-grid"><a id="category">Marketing blocks</a></div></section>
      <main><a id="ordinary-short-link" href="/help">Learn more</a></main>
      <div id="floating-overlay"><span id="feature">Features</span><span id="count">318 components</span></div>
      <p id="represented">Read the complete guide and <a id="inline-link">more details</a> before continuing.</p>
    </body></html>`);

    const units = SK.collectParagraphs();
    const texts = units.map(unit => SK.getUnitText(unit));

    expect(texts).toEqual(expect.arrayContaining([
      'Marketing blocks',
      'Learn more',
      'Features',
      '318 components',
    ]));
    expect(texts).not.toContain('more details');
    expect(texts.some(text => text.includes('Read the complete guide'))).toBe(true);
  });

  test('safe attributes and option labels inject and restore without touching user input', () => {
    const SK = setup(`<!doctype html><html lang="en"><body>
      <input id="query" type="text" placeholder="Search products" value="Alice">
      <input id="submit" type="submit" value="Send request">
      <button id="menu" aria-label="Open menu" aria-description="Shows account actions" aria-labelledby="menu-name"></button>
      <span id="menu-name">Menu</span>
      <img id="hero" alt="Product preview" title="View larger image">
      <select id="language"><option id="english">English language</option></select>
    </body></html>`);

    const units = SK.collectParagraphs();
    const attrUnit = (id, attribute) => units.find(unit =>
      unit.kind === 'attribute' && unit.el.id === id && unit.attribute === attribute
    );

    expect(attrUnit('query', 'placeholder')).toBeDefined();
    expect(attrUnit('submit', 'value')).toBeDefined();
    expect(attrUnit('menu', 'aria-label')).toBeDefined();
    expect(attrUnit('menu', 'aria-description')).toBeDefined();
    expect(attrUnit('hero', 'alt')).toBeDefined();
    expect(attrUnit('hero', 'title')).toBeDefined();
    expect(attrUnit('english', 'textContent')).toBeDefined();
    expect(attrUnit('query', 'value')).toBeUndefined();
    expect(attrUnit('menu', 'aria-labelledby')).toBeUndefined();

    const apply = (unit, translation) => {
      const source = SK.getUnitText(unit);
      expect(SK.injectTranslation(unit, translation, [], source)).toEqual(
        expect.objectContaining({ applied: true, integrity: 'complete' }),
      );
    };
    apply(attrUnit('query', 'placeholder'), '搜索产品');
    apply(attrUnit('submit', 'value'), '发送请求');
    apply(attrUnit('menu', 'aria-label'), '打开菜单');
    apply(attrUnit('menu', 'aria-description'), '显示账户操作');
    apply(attrUnit('hero', 'alt'), '产品预览');
    apply(attrUnit('hero', 'title'), '查看大图');
    apply(attrUnit('english', 'textContent'), '英语');

    expect(env.document.querySelector('#query').value).toBe('Alice');
    expect(env.document.querySelector('#query').placeholder).toBe('搜索产品');
    expect(env.document.querySelector('#submit').value).toBe('发送请求');
    expect(env.document.querySelector('#menu').getAttribute('aria-label')).toBe('打开菜单');
    expect(env.document.querySelector('#menu').getAttribute('aria-description')).toBe('显示账户操作');
    expect(env.document.querySelector('#english').textContent).toBe('英语');

    expect(SK.restoreAttributeTranslations()).toBe(7);
    expect(env.document.querySelector('#query').value).toBe('Alice');
    expect(env.document.querySelector('#query').placeholder).toBe('Search products');
    expect(env.document.querySelector('#submit').value).toBe('Send request');
    expect(env.document.querySelector('#menu').getAttribute('aria-label')).toBe('Open menu');
    expect(env.document.querySelector('#menu').getAttribute('aria-description')).toBe('Shows account actions');
    expect(env.document.querySelector('#hero').alt).toBe('Product preview');
    expect(env.document.querySelector('#hero').title).toBe('View larger image');
    expect(env.document.querySelector('#english').textContent).toBe('English language');
    expect(SK.STATE.originalAttributes.size).toBe(0);
    expect(SK.STATE.translatedAttributes.size).toBe(0);
  });

  test('default collection scans recursive open shadow roots and stale recovery stays root-aware', () => {
    const SK = setup(`<!doctype html><html lang="en"><body>
      <p id="light-copy">Light DOM paragraph remains visible.</p>
      <div id="page-host"></div>
      <div id="lhfy-selection-translate-host"></div>
    </body></html>`);

    const pageHost = env.document.querySelector('#page-host');
    const pageShadow = pageHost.attachShadow({ mode: 'open' });
    pageShadow.innerHTML = '<p id="shadow-copy" class="copy">Shadow DOM paragraph is translated.</p><div id="nested-host"></div>';
    const nestedShadow = pageShadow.querySelector('#nested-host').attachShadow({ mode: 'open' });
    nestedShadow.innerHTML = '<p id="nested-copy">Nested shadow content is translated too.</p>';

    const extensionHost = env.document.querySelector('#lhfy-selection-translate-host');
    const extensionShadow = extensionHost.attachShadow({ mode: 'open' });
    extensionShadow.innerHTML = '<p>Extension owned text must stay private.</p>';

    const roots = SK.collectTranslationRoots();
    expect(roots).toHaveLength(3);

    const defaultTexts = SK.collectParagraphs().map(unit => SK.getUnitText(unit));
    expect(defaultTexts).toEqual(expect.arrayContaining([
      'Light DOM paragraph remains visible.',
      'Shadow DOM paragraph is translated.',
      'Nested shadow content is translated too.',
    ]));
    expect(defaultTexts).not.toContain('Extension owned text must stay private.');

    const scopedTexts = SK.collectParagraphs(pageShadow).map(unit => SK.getUnitText(unit));
    expect(scopedTexts).toContain('Shadow DOM paragraph is translated.');
    expect(scopedTexts).not.toContain('Light DOM paragraph remains visible.');
    expect(scopedTexts).not.toContain('Nested shadow content is translated too.');

    const staleUnit = SK.collectParagraphs(pageShadow).find(unit => unit.el.id === 'shadow-copy');
    const replacement = env.document.createElement('p');
    replacement.id = 'shadow-copy-new';
    replacement.className = 'copy';
    replacement.textContent = 'Shadow DOM paragraph is translated.';
    pageShadow.querySelector('#shadow-copy').replaceWith(replacement);

    const injection = SK.injectTranslation(
      staleUnit,
      '影子 DOM 段落已翻译。',
      [],
      'Shadow DOM paragraph is translated.',
    );
    expect(injection).toEqual(expect.objectContaining({ applied: true, recoveredLiveUnit: true }));
    expect(replacement.textContent).toBe('影子 DOM 段落已翻译。');

    const audit = SK.auditTranslationCoverage();
    expect(audit).toEqual(expect.objectContaining({
      shadowRootCount: 2,
      frameCount: 0,
      inaccessibleFrameCount: 0,
    }));
  });

  test('coverage audit reports inaccessible frames explicitly', () => {
    const SK = setup();
    const frame = env.document.createElement('iframe');
    Object.defineProperty(frame, 'contentDocument', {
      configurable: true,
      get() { throw new env.window.DOMException('Blocked', 'SecurityError'); },
    });
    env.document.body.appendChild(frame);

    expect(SK.auditTranslationCoverage()).toEqual({
      translatedEligible: 0,
      residualEligible: 0,
      shadowRootCount: 0,
      frameCount: 1,
      inaccessibleFrameCount: 1,
    });
  });
});
