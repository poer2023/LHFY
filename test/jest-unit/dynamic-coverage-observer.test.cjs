'use strict';

const { createEnv, waitForCondition } = require('./helpers/create-env.cjs');

describe('SPA dynamic translation coverage observer', () => {
  let env;

  afterEach(() => {
    if (env) {
      env.window.__SK.stopSpaObserver?.();
      env.cleanup();
    }
    env = null;
  });

  function prepareObserver(html = '<!doctype html><html><body><main id="root"></main></body></html>') {
    env = createEnv({ html });
    const SK = env.window.__SK;
    SK.SPA_OBSERVER_DEBOUNCE_MS = 5;
    SK.SPA_OBSERVER_MAX_RESCANS = Infinity;
    SK.SPA_OBSERVER_MAX_UNITS = 50;
    SK.collectTranslationRoots = () => [env.document.body];
    SK.showToast = jest.fn();
    SK.STATE.translated = true;
    return SK;
  }

  function successfulTranslator(SK, calls) {
    SK.translateDynamicUnits = jest.fn(async (units, options = {}) => {
      calls.push([...units]);
      options.onProgress?.(units.length, units.length);
      return {
        total: units.length,
        done: units.length,
        failures: [],
        pageUsage: {},
      };
    });
  }

  test('pure Text nodes with two letters trigger a rescan', async () => {
    const SK = prepareObserver();
    const calls = [];
    let activeUnit = null;
    SK.collectParagraphs = () => activeUnit ? [activeUnit] : [];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    const textNode = env.document.createTextNode('Go');
    activeUnit = {
      kind: 'fragment',
      el: env.document.getElementById('root'),
      startNode: textNode,
      endNode: textNode,
    };
    activeUnit.el.appendChild(textNode);

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[0][0])).toBe('Go');
  });

  test.each([
    ['hidden', 'element', 'Hidden label'],
    ['class', 'element', 'Class label'],
    ['style', 'element', 'Style label'],
    ['placeholder', 'attribute', 'Go'],
    ['title', 'attribute', 'Go'],
    ['aria-label', 'attribute', 'Go'],
    ['aria-description', 'attribute', 'Go'],
    ['alt', 'attribute', 'Go'],
    ['value', 'attribute', 'Go'],
  ])('observes %s changes and schedules its candidate unit', async (attribute, kind, source) => {
    const SK = prepareObserver();
    const calls = [];
    const root = env.document.getElementById('root');
    const el = attribute === 'alt'
      ? env.document.createElement('img')
      : attribute === 'value'
        ? env.document.createElement('input')
        : env.document.createElement('div');
    if (attribute === 'value') el.type = 'button';
    if (kind === 'element') el.textContent = source;
    root.appendChild(el);

    let activeUnit = null;
    SK.collectParagraphs = () => activeUnit ? [activeUnit] : [];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    activeUnit = kind === 'attribute'
      ? { kind: 'attribute', el, attribute }
      : { kind: 'element', el };
    if (attribute === 'hidden') el.setAttribute(attribute, '');
    else if (attribute === 'class') el.setAttribute(attribute, 'revealed');
    else if (attribute === 'style') el.setAttribute(attribute, 'display: block');
    else el.setAttribute(attribute, source);

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(calls[0]).toEqual([activeUnit]);
  });

  test('editable input value changes do not become translation candidates', async () => {
    const SK = prepareObserver();
    const input = env.document.createElement('input');
    input.type = 'text';
    env.document.getElementById('root').appendChild(input);
    SK.collectParagraphs = jest.fn(() => [{ kind: 'element', el: env.document.body }]);
    SK.translateDynamicUnits = jest.fn();
    SK.startSpaObserver();

    input.setAttribute('value', 'Private user text');
    await new Promise(resolve => setTimeout(resolve, 30));

    expect(SK.collectParagraphs).not.toHaveBeenCalled();
    expect(SK.translateDynamicUnits).not.toHaveBeenCalled();
  });

  test('dynamic option textContent and property-only button values remain discoverable', async () => {
    const SK = prepareObserver();
    const calls = [];
    const root = env.document.getElementById('root');
    let activeUnit = null;
    SK.collectParagraphs = () => activeUnit ? [activeUnit] : [];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    const option = env.document.createElement('option');
    option.textContent = 'Go';
    activeUnit = { kind: 'attribute', el: option, attribute: 'textContent' };
    root.appendChild(option);
    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[0][0])).toBe('Go');

    const input = env.document.createElement('input');
    input.type = 'submit';
    input.removeAttribute('value');
    Object.defineProperty(input, 'value', {
      configurable: true,
      writable: true,
      value: 'Send',
    });
    expect(input.hasAttribute('value')).toBe(false);
    activeUnit = { kind: 'attribute', el: input, attribute: 'value' };
    root.appendChild(input);
    expect(await waitForCondition(() => calls.length === 2, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[1][0])).toBe('Send');
  });

  test('guard queues a property-only button value update that emits no attribute mutation', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><input id="action" type="button" value="Open menu"></body></html>',
    );
    SK.isVisible = () => true;
    const input = env.document.getElementById('action');
    expect(SK.injectTranslation(
      { kind: 'attribute', el: input, attribute: 'value' },
      '打开菜单',
      [],
      'Open menu',
    )).toMatchObject({ applied: true });
    let liveValue = input.value;
    Object.defineProperty(input, 'value', {
      configurable: true,
      get: () => liveValue,
      set: value => { liveValue = value; },
    });

    const calls = [];
    SK.collectParagraphs = () => input.value === 'New action'
      ? [{ kind: 'attribute', el: input, attribute: 'value' }]
      : [];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    await new Promise(resolve => setTimeout(resolve, 20));
    calls.length = 0;
    input.value = 'New action';
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(calls).toHaveLength(0);
    expect(SK.testRunContentGuard()).toBe(0);

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[0][0])).toBe('New action');
  });

  test.each([
    ['an original value attribute', ' value="Open menu"', true, 'Open menu'],
    ['no original value attribute', '', false, null],
  ])('property-only value generations restore %s without retaining an old translation',
    (_label, valueMarkup, expectedHadAttribute, expectedAttributeValue) => {
      const SK = prepareObserver(
        `<!doctype html><html><body><input id="action" type="button"${valueMarkup}></body></html>`,
      );
      const input = env.document.getElementById('action');
      let liveValue = 'Open menu';
      Object.defineProperty(input, 'value', {
        configurable: true,
        get: () => liveValue,
        set: value => { liveValue = value; },
      });

      expect(SK.injectTranslation(
        { kind: 'attribute', el: input, attribute: 'value' },
        '打开菜单',
        [],
        'Open menu',
      )).toMatchObject({ applied: true });
      input.value = 'New action';
      expect(input.getAttribute('value')).toBe('打开菜单');
      expect(input.value).toBe('New action');

      expect(SK.injectTranslation(
        { kind: 'attribute', el: input, attribute: 'value' },
        '新操作',
        [],
        'New action',
      )).toMatchObject({ applied: true });
      expect(SK.restoreAttributeTranslations()).toBe(1);

      expect(input.hasAttribute('value')).toBe(expectedHadAttribute);
      expect(input.getAttribute('value')).toBe(expectedAttributeValue);
      expect(input.value).toBe('New action');
    });

  test('observes an open shadow root supplied by collectTranslationRoots', async () => {
    const SK = prepareObserver();
    const calls = [];
    const host = env.document.createElement('section');
    env.document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    SK.collectTranslationRoots = () => [env.document.body, shadow];

    let activeUnit = null;
    SK.collectParagraphs = root => root === shadow && activeUnit ? [activeUnit] : [];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    const span = env.document.createElement('span');
    span.textContent = 'Go';
    activeUnit = { kind: 'element', el: span };
    shadow.appendChild(span);

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(calls[0]).toEqual([activeUnit]);
  });

  test('same text on distinct nodes is translated and overflow drains in every batch', async () => {
    const SK = prepareObserver();
    const calls = [];
    const root = env.document.getElementById('root');
    const units = Array.from({ length: 5 }, () => {
      const el = env.document.createElement('p');
      el.textContent = 'Read more';
      root.appendChild(el);
      return { kind: 'element', el };
    });
    SK.SPA_OBSERVER_MAX_UNITS = 2;
    SK.collectParagraphs = () => units;
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    root.appendChild(env.document.createTextNode('Go'));

    expect(await waitForCondition(() => calls.length === 3, { timeout: 500, interval: 5 })).toBe(true);
    expect(calls.map(batch => batch.length)).toEqual([2, 2, 1]);
    expect(calls.flat().map(unit => unit.el)).toEqual(units.map(unit => unit.el));
  });

  test('a failed unit automatically retries unchanged source and succeeds without another mutation', async () => {
    const SK = prepareObserver();
    SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES = 2;
    SK.SPA_OBSERVER_RETRY_BASE_MS = 1;
    const root = env.document.getElementById('root');
    const el = env.document.createElement('p');
    el.textContent = 'Retry this text';
    root.appendChild(el);
    const unit = { kind: 'element', el };
    SK.collectParagraphs = () => [unit];
    let attempt = 0;
    SK.translateDynamicUnits = jest.fn(async units => {
      attempt++;
      return attempt === 1
        ? { total: units.length, done: 0, failures: [{ start: 0, count: 1 }] }
        : { total: units.length, done: 1, failures: [] };
    });
    SK.startSpaObserver();

    root.setAttribute('title', 'Go');
    expect(await waitForCondition(() => attempt === 2, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.translateDynamicUnits.mock.calls[0][0]).toEqual([unit]);
    expect(SK.translateDynamicUnits.mock.calls[1][0]).toEqual([unit]);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(SK.translateDynamicUnits).toHaveBeenCalledTimes(2);
  });

  test('continuous failure stops after the initial attempt plus two automatic retries', async () => {
    const SK = prepareObserver();
    SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES = 2;
    SK.SPA_OBSERVER_RETRY_BASE_MS = 1;
    const root = env.document.getElementById('root');
    const el = env.document.createElement('p');
    el.textContent = 'Keep failing this text';
    root.appendChild(el);
    const unit = { kind: 'element', el };
    SK.collectParagraphs = () => [unit];
    SK.translateDynamicUnits = jest.fn(async units => ({
      total: units.length,
      done: 0,
      failures: [{ start: 0, count: 1 }],
    }));
    SK.startSpaObserver();

    root.setAttribute('title', 'Go');
    expect(await waitForCondition(
      () => SK.showToast.mock.calls.some(([kind, message]) =>
        kind === 'error' && message.includes('新内容翻译部分失败')
      ),
      { timeout: 500, interval: 5 },
    )).toBe(true);

    expect(SK.translateDynamicUnits).toHaveBeenCalledTimes(3);
    expect(SK.translateDynamicUnits.mock.calls.map(([units]) => units)).toEqual([
      [unit],
      [unit],
      [unit],
    ]);
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(SK.translateDynamicUnits).toHaveBeenCalledTimes(3);
  });

  test('extension injection and attribute guard writes stay outside the observer loop', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><input id="search" placeholder="Search"></body></html>',
    );
    const input = env.document.getElementById('search');
    SK.collectParagraphs = jest.fn(() => []);
    SK.translateDynamicUnits = jest.fn();
    SK.startSpaObserver();

    expect(SK.injectTranslation(
      { kind: 'attribute', el: input, attribute: 'placeholder' },
      '搜索',
      [],
      'Search',
    )).toMatchObject({ applied: true });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(SK.translateDynamicUnits).not.toHaveBeenCalled();

    input.setAttribute('placeholder', 'Search');
    expect(SK.testRunContentGuard()).toBe(1);
    expect(input.getAttribute('placeholder')).toBe('搜索');

    input.setAttribute('placeholder', 'Find');
    expect(SK.testRunContentGuard()).toBe(0);
    expect(input.getAttribute('placeholder')).toBe('Find');
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(SK.translateDynamicUnits).not.toHaveBeenCalled();
  });

  test('virtualized node reuse preserves novel source and releases the stale translation generation', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><p id="row">First virtual item</p></body></html>',
    );
    const row = env.document.getElementById('row');
    expect(SK.injectTranslation(
      { kind: 'element', el: row },
      '第一条虚拟项目',
      [],
      'First virtual item',
    )).toMatchObject({ applied: true });
    expect(row.hasAttribute('data-shinkansen-translated')).toBe(true);

    const calls = [];
    const unit = { kind: 'element', el: row };
    SK.collectParagraphs = jest.fn(() => [unit]);
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    row.textContent = 'Second virtual item';
    expect(SK.testRunContentGuard()).toBe(0);
    expect(row.textContent).toBe('Second virtual item');
    expect(row.hasAttribute('data-shinkansen-translated')).toBe(false);
    expect(SK.STATE.originalHTML.has(row)).toBe(false);
    expect(SK.STATE.translatedHTML.has(row)).toBe(false);

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[0][0])).toBe('Second virtual item');
  });

  test('live counter changes keep the original restore snapshot instead of snapshotting translated text', () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><a id="category">Heroes 1.2K</a><button id="status" aria-label="Saved 12 items"></button></body></html>',
    );
    const category = env.document.getElementById('category');
    const status = env.document.getElementById('status');

    expect(SK.injectTranslation(
      { kind: 'element', el: category },
      '英雄区 1.2K',
      [],
      'Heroes 1.2K',
    )).toMatchObject({ applied: true });
    expect(SK.injectTranslation(
      { kind: 'attribute', el: status, attribute: 'aria-label' },
      '已保存 12 项',
      [],
      'Saved 12 items',
    )).toMatchObject({ applied: true });

    category.textContent = '英雄区 1.3K';
    status.setAttribute('aria-label', '已保存 13 项');
    expect(SK.testRunContentGuard()).toBe(2);
    expect(category.hasAttribute('data-shinkansen-translated')).toBe(true);
    expect(SK.STATE.translatedHTML.get(category)).toBe('英雄区 1.3K');
    expect(SK.STATE.translatedAttributes.get(status).get('aria-label')).toBe('已保存 13 项');

    expect(SK.restoreElementTranslations()).toBe(1);
    expect(SK.restoreAttributeTranslations()).toBe(1);
    expect(category.textContent).toBe('Heroes 1.2K');
    expect(status.getAttribute('aria-label')).toBe('Saved 12 items');
    expect(category.hasAttribute('data-shinkansen-translated')).toBe(false);
  });

  test('guard never blesses a short English suffix appended to a long translation', () => {
    const SK = prepareObserver(
      '<!doctype html><html><body>' +
        '<p id="card">A long original card description for every account.</p>' +
        '<button id="menu" aria-label="Open the complete account settings menu"></button>' +
      '</body></html>',
    );
    SK.isVisible = () => true;
    const card = env.document.getElementById('card');
    const menu = env.document.getElementById('menu');

    expect(SK.injectTranslation(
      { kind: 'element', el: card },
      '这是面向每一个账户展示的一段很长的中文卡片说明。',
      [],
      card.textContent,
    )).toMatchObject({ applied: true });
    expect(SK.injectTranslation(
      { kind: 'attribute', el: menu, attribute: 'aria-label' },
      '打开完整的账户设置菜单',
      [],
      menu.getAttribute('aria-label'),
    )).toMatchObject({ applied: true });

    const suffix = env.document.createElement('span');
    suffix.textContent = 'New';
    card.appendChild(suffix);
    menu.setAttribute('aria-label', '打开完整的账户设置菜单 New');

    expect(SK.auditTranslationCoverage().translatedEligible).toBe(1);
    // Releasing a novel generation is not counted as a repair; the important
    // contract is that the suffix remains visible and collectible.
    expect(SK.testRunContentGuard()).toBe(0);
    expect(card.hasAttribute('data-shinkansen-translated')).toBe(false);
    expect(card.textContent).toContain('New');
    expect(menu.getAttribute('aria-label')).toContain('New');
    expect(SK.collectParagraphs().some(unit => SK.getUnitText(unit).includes('New'))).toBe(true);
    expect(SK.auditTranslationCoverage().translatedEligible).toBe(1);

    // Show Original restores the exact translated generation while preserving
    // page-owned content appended after translation.
    expect(SK.restoreElementTranslations()).toBe(1);
    expect(SK.restoreAttributeTranslations()).toBe(0);
    expect(card.textContent).toContain('A long original card description');
    expect(card.textContent).toContain('New');
    expect(menu.getAttribute('aria-label')).toContain('New');
  });

  test('virtualized fragment Text node reuse is translated as a new source generation', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><ul><li id="row">First virtual item<p></p></li></ul></body></html>',
    );
    SK.isVisible = () => true;
    const row = env.document.getElementById('row');
    const collectParagraphs = SK.collectParagraphs;
    const initialUnit = collectParagraphs(env.document.body).find(unit =>
      unit.kind === 'fragment' && unit.el === row
    );
    expect(initialUnit).toBeDefined();

    const sourceText = SK.getUnitText(initialUnit);
    expect(SK.injectTranslation(
      initialUnit,
      '第一条 OpenAI virtual item',
      [],
      sourceText,
    )).toMatchObject({ applied: true });

    const reusedTextNode = Array.from(row.childNodes).find(node =>
      node.nodeType === env.window.Node.TEXT_NODE && node.nodeValue === '第一条 OpenAI virtual item'
    );
    expect(reusedTextNode).toBeDefined();
    expect(SK.STATE.translatedFragmentNodes.has(reusedTextNode)).toBe(true);
    expect(collectParagraphs(env.document.body).some(unit =>
      unit.kind === 'fragment' && unit.el === row
    )).toBe(false);

    const calls = [];
    SK.collectParagraphs = root => collectParagraphs(root).filter(unit =>
      unit.kind === 'fragment' && unit.el === row
    );
    successfulTranslator(SK, calls);
    SK.startSpaObserver();

    // The virtualizer keeps the same Text object and swaps only its nodeValue.
    reusedTextNode.nodeValue = 'Second virtual item';

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(calls[0]).toHaveLength(1);
    expect(calls[0][0].startNode).toBe(reusedTextNode);
    expect(SK.getUnitText(calls[0][0])).toBe('Second virtual item');
    expect(SK.STATE.translatedFragmentNodes.has(reusedTextNode)).toBe(false);
  });

  test('a virtual element cycling A to B to A translates every render generation', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body><p id="row">First virtual item</p></body></html>',
    );
    const row = env.document.getElementById('row');
    const calls = [];
    SK.collectParagraphs = () => [{ kind: 'element', el: row }];
    successfulTranslator(SK, calls);
    SK.startSpaObserver();
    SK.scheduleSpaObserverRescan();

    expect(await waitForCondition(() => calls.length === 1, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[0][0])).toBe('First virtual item');

    row.textContent = 'Second virtual item';
    expect(await waitForCondition(() => calls.length === 2, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[1][0])).toBe('Second virtual item');

    row.textContent = 'First virtual item';
    expect(await waitForCondition(() => calls.length === 3, { timeout: 500, interval: 5 })).toBe(true);
    expect(SK.getUnitText(calls[2][0])).toBe('First virtual item');
  });

  test('SPA navigation safely restores persistent shell translations and preserves novel controls', async () => {
    const SK = prepareObserver(
      '<!doctype html><html><body>' +
        '<input id="search" placeholder="Search">' +
        '<input id="reused" placeholder="Browse">' +
      '</body></html>',
    );
    const input = env.document.getElementById('search');
    const reused = env.document.getElementById('reused');
    expect(SK.injectTranslation(
      { kind: 'attribute', el: input, attribute: 'placeholder' },
      '搜索',
      [],
      'Search',
    )).toMatchObject({ applied: true });
    expect(SK.injectTranslation(
      { kind: 'attribute', el: reused, attribute: 'placeholder' },
      '浏览',
      [],
      'Browse',
    )).toMatchObject({ applied: true });
    reused.setAttribute('placeholder', 'Explore');
    expect(SK.STATE.originalAttributes.size).toBe(2);
    expect(SK.STATE.translatedAttributes.size).toBe(2);

    env.navigateHash('https://example.com/#next');
    expect(await waitForCondition(() => SK.STATE.translated === false, { timeout: 300, interval: 5 })).toBe(true);
    expect(SK.STATE.originalAttributes.size).toBe(0);
    expect(SK.STATE.translatedAttributes.size).toBe(0);
    expect(input.getAttribute('placeholder')).toBe('Search');
    expect(reused.getAttribute('placeholder')).toBe('Explore');
  });
});
