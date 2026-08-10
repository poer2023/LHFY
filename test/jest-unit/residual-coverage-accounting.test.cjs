'use strict';

const fs = require('fs');
const path = require('path');
const { createEnv } = require('./helpers/create-env.cjs');

describe('current-page residual coverage accounting', () => {
  let env;

  afterEach(() => {
    env?.cleanup();
    env = null;
  });

  function exposeTextAndVisibility() {
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    env.window.__SK.isVisible = () => true;
  }

  function fixture(name) {
    return fs.readFileSync(
      path.resolve(__dirname, `../regression/fixtures/${name}.html`),
      'utf8',
    );
  }

  function textNodesForUnit(SK, unit) {
    if (unit.kind === 'attribute') return [];
    const nodes = [];
    const add = node => {
      if (node.nodeType === env.window.Node.TEXT_NODE) {
        if ((node.nodeValue || '').trim()) nodes.push(node);
        return;
      }
      if (node.nodeType !== env.window.Node.ELEMENT_NODE) return;
      const walker = env.document.createTreeWalker(node, env.window.NodeFilter.SHOW_TEXT);
      let textNode;
      while ((textNode = walker.nextNode())) {
        if ((textNode.nodeValue || '').trim()) nodes.push(textNode);
      }
    };
    if (unit.kind !== 'fragment') {
      add(unit.el);
      return nodes;
    }
    let node = unit.startNode;
    while (node) {
      add(node);
      if (node === unit.endNode) break;
      node = node.nextSibling;
    }
    return nodes;
  }

  test.each([
    ['gmail-mjml-body', '#target'],
    ['hr-in-td', '#target'],
    ['media-card-attachment', 'body'],
  ])('%s gives every visible Text node one non-attribute owner', (name, selector) => {
    env = createEnv({ html: fixture(name) });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const units = SK.collectParagraphs(env.document.querySelector(selector));
    const owners = new Map();
    for (const unit of units) {
      for (const node of textNodesForUnit(SK, unit)) {
        owners.set(node, (owners.get(node) || 0) + 1);
      }
    }
    expect(Math.max(0, ...owners.values())).toBeLessThanOrEqual(1);
  });

  test('Latin product names preserved by a translated parent are not residuals', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Read about <a href="/docs">OpenAI API</a> today.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const target = env.document.querySelector('#target');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === target);
    const serialized = SK.serializeWithPlaceholders(target);
    const translation = serialized.text
      .replace('Read about', '阅读')
      .replace('today.', '今天。');

    expect(SK.injectTranslation(unit, translation, serialized.slots, SK.getUnitText(unit)).applied).toBe(true);
    expect(target.textContent).toContain('OpenAI API');
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 0,
    });
  });

  test('a novel child added inside a translated parent remains a residual', () => {
    env = createEnv({
      html: '<!doctype html><html><body><ul><li id="card">Original translated card content.</li></ul></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);

    expect(SK.injectTranslation(
      unit,
      '已翻译的卡片内容。',
      [],
      SK.getUnitText(unit),
    ).applied).toBe(true);
    expect(SK.auditTranslationCoverage().residualEligible).toBe(0);

    const novelChild = env.document.createElement('span');
    novelChild.textContent = 'View release notes';
    card.appendChild(novelChild);

    const residualUnits = SK.collectParagraphs();
    expect(residualUnits).toHaveLength(1);
    expect(SK.getUnitText(residualUnits[0])).toContain('View release notes');
    expect(SK.auditTranslationCoverage().residualEligible).toBe(1);
  });

  test('novel direct text appended to a translated container remains a residual', () => {
    env = createEnv({
      html: '<!doctype html><html><body><ul><li id="card">Original card.</li></ul></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);

    expect(SK.injectTranslation(unit, '原卡片。', [], SK.getUnitText(unit)).applied).toBe(true);
    card.appendChild(env.document.createTextNode(' View release notes'));

    expect(SK.auditTranslationCoverage().residualEligible).toBe(1);
    expect(SK.collectParagraphs().some(candidate =>
      SK.getUnitText(candidate).includes('View release notes')
    )).toBe(true);
  });

  test('show original restores an older translated generation and preserves a later child', () => {
    env = createEnv({
      html: '<!doctype html><html><body><article id="card">Original English card.</article></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const initialUnit = SK.collectParagraphs().find(candidate => candidate.el === card);

    expect(SK.injectTranslation(
      initialUnit,
      '原始英文卡片。',
      [],
      SK.getUnitText(initialUnit),
    ).applied).toBe(true);

    const laterChild = env.document.createElement('span');
    laterChild.textContent = ' New release notes';
    card.appendChild(laterChild);
    const laterUnit = SK.collectParagraphs().find(candidate =>
      SK.getUnitText(candidate).includes('New release notes')
    );
    expect(laterUnit).toBeDefined();
    expect(SK.injectTranslation(
      laterUnit,
      ' 新版本说明',
      [],
      SK.getUnitText(laterUnit),
    ).applied).toBe(true);

    expect(SK.restoreElementTranslations()).toBe(2);
    expect(env.document.querySelector('#card')).toBe(card);
    expect(env.document.querySelector('#card span')).toBe(laterChild);
    expect(card.textContent).toContain('Original English card.');
    expect(card.textContent).toContain('New release notes');
    expect(card.textContent).not.toContain('原始英文卡片');
    expect(card.textContent).not.toContain('新版本说明');
  });

  test('show original restores a translated Text node after the page wraps it', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="card">Original wrapped source.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);
    expect(SK.injectTranslation(unit, '被包装的中文译文。', [], SK.getUnitText(unit)).applied).toBe(true);

    const wrapper = env.document.createElement('span');
    wrapper.appendChild(card.firstChild);
    card.appendChild(wrapper);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 0,
    });

    expect(SK.restoreElementTranslations()).toBe(1);
    expect(card.firstChild).toBe(wrapper);
    expect(card.textContent).toBe('Original wrapped source.');
    expect(card.textContent).not.toContain('中文译文');
  });

  test('show original replaces a known translated prefix and preserves an in-place suffix', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="card">Original suffix source.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);
    expect(SK.injectTranslation(unit, '中文译文。', [], SK.getUnitText(unit)).applied).toBe(true);

    card.firstChild.nodeValue += ' New';
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 0,
      residualEligible: 1,
    });
    expect(SK.testRunContentGuard()).toBe(0);
    expect(SK.restoreElementTranslations()).toBe(1);
    expect(card.textContent).toBe('Original suffix source. New');
  });

  test('show original preserves a novel badge appended inside a translated slot', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="card">Read <a id="docs" href="/docs">OpenAI docs</a> today.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);
    const serialized = SK.serializeWithPlaceholders(card);
    const translation = serialized.text.replace('Read', '阅读').replace('today.', '今天。');

    expect(SK.injectTranslation(
      unit,
      translation,
      serialized.slots,
      SK.getUnitText(unit),
    ).applied).toBe(true);
    const translatedAnchor = env.document.querySelector('#docs');
    const badge = env.document.createElement('span');
    badge.id = 'badge';
    badge.textContent = 'New';
    translatedAnchor.appendChild(badge);

    expect(SK.testRunContentGuard()).toBe(0);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 1,
    });
    expect(SK.restoreElementTranslations()).toBe(1);
    expect(env.document.querySelector('#badge')).toBe(badge);
    expect(env.document.querySelector('#docs').contains(badge)).toBe(true);
    expect(card.textContent).toContain('Read');
    expect(card.textContent).toContain('OpenAI docs');
    expect(card.textContent).toContain('today.');
    expect(card.textContent).toContain('New');
  });

  test('show original keeps a new same-href action alongside the original link', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="card">Read <a href="/docs">documentation</a> today.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);
    const serialized = SK.serializeWithPlaceholders(card);
    expect(SK.injectTranslation(
      unit,
      serialized.text.replace('Read', '阅读').replace('today.', '今天。'),
      serialized.slots,
      SK.getUnitText(unit),
    ).applied).toBe(true);

    const translatedAnchor = env.document.querySelector('#card a');
    const newAction = env.document.createElement('a');
    newAction.href = '/docs';
    newAction.textContent = 'New duplicate action';
    translatedAnchor.appendChild(newAction);

    expect(SK.restoreElementTranslations()).toBe(1);
    const links = env.document.querySelectorAll('#card a');
    expect(links).toHaveLength(2);
    expect(links[0].firstChild.nodeValue).toBe('documentation');
    expect(Array.from(links)).toContain(newAction);
  });

  test('show original preserves a live media node and page-owned attribute updates', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="card"><img id="hero" src="old.jpg"> Original caption for readers.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const image = env.document.querySelector('#hero');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);

    expect(SK.injectTranslation(
      unit,
      '面向读者的原始说明。',
      [],
      SK.getUnitText(unit),
    ).applied).toBe(true);
    expect(env.document.querySelector('#hero')).toBe(image);
    image.setAttribute('src', 'new.jpg');
    image.setAttribute('data-loaded', '1');

    expect(SK.restoreElementTranslations()).toBe(1);
    expect(env.document.querySelector('#hero')).toBe(image);
    expect(image.getAttribute('src')).toBe('new.jpg');
    expect(image.getAttribute('data-loaded')).toBe('1');
    expect(card.textContent).toContain('Original caption for readers.');
  });

  test('show original treats a replaced media descendant as replacement, not an addition', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="card"><span id="wrap"><img id="hero" src="old.jpg"></span> Original caption.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);

    expect(SK.injectTranslation(unit, '原始说明。', [], SK.getUnitText(unit)).applied).toBe(true);
    const wrap = env.document.querySelector('#wrap');
    const replacement = env.document.createElement('img');
    replacement.id = 'hero';
    replacement.src = 'new.jpg';
    wrap.replaceChild(replacement, env.document.querySelector('#hero'));

    expect(SK.restoreElementTranslations()).toBe(1);
    expect(env.document.querySelectorAll('#hero')).toHaveLength(1);
    expect(env.document.querySelector('#hero')).toBe(replacement);
    expect(env.document.querySelector('#hero').getAttribute('src')).toBe('new.jpg');
    expect(card.textContent).toContain('Original caption.');
  });

  test('element restore does not transplant an extension-owned attribute translation', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="card">Read <a id="docs" href="/docs" aria-label="Open documentation">documentation</a> today.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const card = env.document.querySelector('#card');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === card);
    const serialized = SK.serializeWithPlaceholders(card);

    expect(SK.injectTranslation(
      unit,
      serialized.text.replace('Read', '阅读').replace('today.', '今天。'),
      serialized.slots,
      SK.getUnitText(unit),
    ).applied).toBe(true);
    const translatedAnchor = env.document.querySelector('#docs');
    expect(SK.injectTranslation(
      { kind: 'attribute', el: translatedAnchor, attribute: 'aria-label' },
      '打开文档',
      [],
      'Open documentation',
    ).applied).toBe(true);

    expect(SK.abortAndRestoreTranslationDom()).toMatchObject({
      restoredElements: 1,
      restoredAttributes: 1,
    });
    expect(env.document.querySelector('#docs').getAttribute('aria-label')).toBe('Open documentation');
  });

  test('fragment guard never marks an untranslated block child as translated', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<div id="host">Read item 1<p id="child">Untranslated block 1</p></div>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    const host = env.document.querySelector('#host');
    const child = env.document.querySelector('#child');
    const hostUnit = SK.collectParagraphs().find(candidate =>
      candidate.kind === 'fragment' && candidate.el === host && SK.getUnitText(candidate) === 'Read item 1'
    );
    expect(hostUnit).toBeDefined();
    expect(SK.injectTranslation(
      hostUnit,
      '阅读项目 1',
      [],
      SK.getUnitText(hostUnit),
    ).applied).toBe(true);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 1,
    });

    child.textContent = 'Untranslated block 2';
    expect(SK.testRunContentGuard()).toBe(0);
    expect(SK.collectParagraphs().some(candidate =>
      SK.getUnitText(candidate).includes('Untranslated block 2')
    )).toBe(true);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 1,
    });
  });

  test('an untranslated descendant attribute remains residual until that attribute is injected', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="parent">Use <a id="control" href="/settings" aria-label="Open account settings">account controls</a> safely.</p>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const parent = env.document.querySelector('#parent');
    const parentUnit = SK.collectParagraphs().find(candidate => candidate.el === parent);
    const serialized = SK.serializeWithPlaceholders(parent);
    const translation = serialized.text
      .replace('Use', '使用')
      .replace('account controls', '账户控件')
      .replace('safely.', '安全操作。');

    expect(SK.injectTranslation(
      parentUnit,
      translation,
      serialized.slots,
      SK.getUnitText(parentUnit),
    ).applied).toBe(true);

    const translatedParent = env.document.querySelector('#parent');
    const translatedControl = env.document.querySelector('#control');
    expect(translatedParent.hasAttribute('data-shinkansen-translated')).toBe(true);
    expect(translatedControl.getAttribute('aria-label')).toBe('Open account settings');

    const residualUnits = SK.collectParagraphs();
    const attributeUnit = residualUnits.find(candidate =>
      candidate.kind === 'attribute' &&
      candidate.el === translatedControl &&
      candidate.attribute === 'aria-label'
    );
    expect(residualUnits).toEqual([attributeUnit]);
    expect(SK.auditTranslationCoverage().residualEligible).toBe(1);

    expect(SK.injectTranslation(
      attributeUnit,
      '打开账户设置',
      [],
      SK.getUnitText(attributeUnit),
    ).applied).toBe(true);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 2,
      residualEligible: 0,
    });

  });

  test('translated OPTION text counts through its visible SELECT surface', () => {
    env = createEnv({
      html: '<!doctype html><html><body><select id="channel"><option id="release">Release channel</option></select></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    const SK = env.window.__SK;
    const select = env.document.querySelector('#channel');
    const option = env.document.querySelector('#release');
    SK.isVisible = el => el === select;
    const unit = SK.collectParagraphs().find(candidate =>
      candidate.kind === 'attribute' && candidate.el === option && candidate.attribute === 'textContent'
    );

    expect(unit).toBeDefined();
    expect(SK.injectTranslation(unit, '发布频道', [], SK.getUnitText(unit)).applied).toBe(true);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 0,
    });
  });

  test('a translated top-level inline anchor may retain an English product name without residual', () => {
    env = createEnv({
      html: '<!doctype html><html><body><a id="docs" href="/docs">Explore OpenAI API documentation</a></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const docs = env.document.querySelector('#docs');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === docs);

    expect(unit).toEqual(expect.objectContaining({ kind: 'element', el: docs }));
    expect(SK.injectTranslation(
      unit,
      '浏览 OpenAI API 文档',
      [],
      SK.getUnitText(unit),
    ).applied).toBe(true);
    expect(SK.isCandidateTextValue(docs.textContent)).toBe(true);
    expect(SK.auditTranslationCoverage().residualEligible).toBe(0);
  });

  test('starting dynamic observation keeps fresh fragment provenance current', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><div id="target">This production guide explains <a href="/docs">OpenAI API</a> usage for engineering teams.</div></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.translateUnits = jest.fn(async units => {
      let done = 0;
      for (const unit of units) {
        const source = SK.getUnitText(unit);
        const serialized = unit.kind === 'fragment'
          ? SK.serializeFragmentWithPlaceholders(unit)
          : SK.serializeWithPlaceholders(unit.el);
        const translated = serialized.text
          .replace('This production guide explains', '本生产指南介绍')
          .replace('usage for engineering teams.', '在工程团队中的用法。');
        if (SK.injectTranslation(unit, translated, serialized.slots, source).applied) done++;
      }
      return {
        done,
        total: units.length,
        failures: [],
        integrityWarnings: 0,
        rpdWarning: false,
        pageUsage: {
          engine: 'deepseek', model: 'test-model', inputTokens: 0, outputTokens: 0,
          billedInputTokens: 0, billedCostUSD: 0, cachedTokens: 0, cacheHits: 0,
          dedupedSegments: 0,
        },
      };
    });

    await SK.translatePage();

    const target = env.document.querySelector('#target');
    const translatedNode = Array.from(target.childNodes).find(node =>
      (node.textContent || '').includes('本生产指南介绍'));
    expect(translatedNode).toBeTruthy();
    expect(SK.isCurrentTranslatedFragmentNode(translatedNode)).toBe(true);
    expect(SK.auditTranslationCoverage().residualEligible).toBe(0);
  });

  test('a successful dynamic retry resolves an existing slot instead of growing total', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Retry this untranslated paragraph.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    SK.STATE.translatedBy = 'deepseek';
    SK.STATE.translationRoute = { engine: 'deepseek', modelOverride: 'test-model' };
    SK.STATE.lastTranslationStats = {
      total: 2, attempted: 2, done: 1, failed: 1, truncated: 0,
      integrityWarnings: 0, cacheHits: 0, dedupedSegments: 0,
      residualEligible: 1,
    };
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 99 });
      }
      return Promise.resolve({ ok: true });
    });
    SK.translateUnits = jest.fn(async units => {
      const unit = units[0];
      const source = SK.getUnitText(unit);
      const injected = SK.injectTranslation(unit, '重试后的译文。', [], source);
      return {
        done: injected.applied ? 1 : 0,
        total: 1,
        failures: [],
        integrityWarnings: 0,
        pageUsage: { cacheHits: 0, dedupedSegments: 0 },
      };
    });

    const units = SK.collectParagraphs();
    await SK.translateDynamicUnits(units);

    expect(SK.STATE.lastTranslationStats).toMatchObject({
      total: 2,
      attempted: 3,
      done: 2,
      failed: 0,
      residualEligible: 0,
    });
  });

  test('fresh content found during the initial request grows the current-page total once', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">A newly loaded paragraph.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    SK.STATE.translatedBy = 'deepseek';
    SK.STATE.translationRoute = { engine: 'deepseek', modelOverride: 'test-model' };
    SK.STATE.lastTranslationStats = {
      total: 2, attempted: 2, done: 2, failed: 0, truncated: 0,
      integrityWarnings: 0, cacheHits: 0, dedupedSegments: 0,
      // The initial completion audit already saw the newly appended node, but
      // it is not represented by an unresolved slot in total/done.
      residualEligible: 1,
    };
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 99 });
      }
      return Promise.resolve({ ok: true });
    });
    SK.translateUnits = jest.fn(async units => {
      const unit = units[0];
      const applied = SK.injectTranslation(
        unit,
        '新加载的段落。',
        [],
        SK.getUnitText(unit),
      ).applied;
      return {
        done: applied ? 1 : 0,
        total: 1,
        failures: [],
        integrityWarnings: 0,
        pageUsage: { cacheHits: 0, dedupedSegments: 0 },
      };
    });

    await SK.translateDynamicUnits(SK.collectParagraphs());

    expect(SK.STATE.lastTranslationStats).toMatchObject({
      total: 3,
      attempted: 3,
      done: 3,
      failed: 0,
      residualEligible: 0,
    });
  });

  test('heading text and nested button label translate without replacing the control', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<h2 id="heading">Release notes for all users <button id="copy">Copy link</button></h2>' +
      '</body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.STATE.translated = true;
    const heading = env.document.querySelector('#heading');
    const button = env.document.querySelector('#copy');
    const clicked = jest.fn();
    button.addEventListener('click', clicked);

    const units = SK.collectParagraphs();
    const headingUnit = units.find(unit =>
      unit.kind === 'fragment' && unit.el === heading && SK.getUnitText(unit).includes('Release notes')
    );
    const buttonUnit = units.find(unit =>
      unit.kind === 'fragment' && unit.el === button && SK.getUnitText(unit) === 'Copy link'
    );
    expect(headingUnit).toBeDefined();
    expect(buttonUnit).toBeDefined();

    expect(SK.injectTranslation(
      headingUnit,
      '面向所有用户的发行说明',
      [],
      SK.getUnitText(headingUnit),
    ).applied).toBe(true);
    expect(SK.injectTranslation(
      buttonUnit,
      '复制链接',
      [],
      SK.getUnitText(buttonUnit),
    ).applied).toBe(true);

    expect(env.document.querySelector('#copy')).toBe(button);
    button.click();
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(heading.textContent).toContain('面向所有用户的发行说明');
    expect(button.textContent).toBe('复制链接');
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 2,
      residualEligible: 0,
    });

    expect(SK.restoreElementTranslations()).toBe(2);
    expect(env.document.querySelector('#copy')).toBe(button);
    expect(heading.textContent).toContain('Release notes for all users');
    expect(button.textContent).toBe('Copy link');
    button.click();
    expect(clicked).toHaveBeenCalledTimes(2);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 0,
      residualEligible: 2,
    });

    const retryUnits = SK.collectParagraphs();
    const retryHeading = retryUnits.find(unit =>
      unit.kind === 'fragment' && unit.el === heading && SK.getUnitText(unit).includes('Release notes')
    );
    const retryButton = retryUnits.find(unit =>
      unit.kind === 'fragment' && unit.el === button && SK.getUnitText(unit) === 'Copy link'
    );
    expect(SK.injectTranslation(
      retryHeading,
      '面向所有用户的发行说明',
      [],
      SK.getUnitText(retryHeading),
    ).applied).toBe(true);
    expect(SK.injectTranslation(
      retryButton,
      '复制链接',
      [],
      SK.getUnitText(retryButton),
    ).applied).toBe(true);

    const headingText = Array.from(heading.childNodes).find(node =>
      node.nodeType === env.window.Node.TEXT_NODE && node.nodeValue.includes('面向所有用户')
    );
    const buttonText = button.firstChild;
    headingText.nodeValue = 'Release notes for all users ';
    buttonText.nodeValue = 'Copy link';
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 0,
      residualEligible: 2,
    });

    expect(SK.testRunContentGuard()).toBe(2);
    expect(env.document.querySelector('#copy')).toBe(button);
    expect(heading.textContent).toContain('面向所有用户的发行说明');
    expect(button.textContent).toBe('复制链接');
    button.click();
    expect(clicked).toHaveBeenCalledTimes(3);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 2,
      residualEligible: 0,
    });
  });

  test('current coverage drops a detached virtual generation from the numerator', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="row">First virtual item.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const row = env.document.querySelector('#row');
    const firstUnit = SK.collectParagraphs().find(unit => unit.el === row);

    expect(SK.injectTranslation(
      firstUnit,
      '第一条虚拟项目。',
      [],
      SK.getUnitText(firstUnit),
    ).applied).toBe(true);
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 1,
      residualEligible: 0,
    });

    row.textContent = 'Second virtual item.';
    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 0,
      residualEligible: 1,
    });
  });

  test('current coverage only counts visible translated and residual units', () => {
    env = createEnv({
      html: '<!doctype html><html><body>' +
        '<p id="translated">Translated surface.</p>' +
        '<p id="residual">Visible untranslated surface.</p>' +
      '</body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    const SK = env.window.__SK;
    SK.isVisible = el => el.style.display !== 'none';
    const translated = env.document.querySelector('#translated');
    const residual = env.document.querySelector('#residual');
    const translatedUnit = SK.collectParagraphs().find(unit => unit.el === translated);

    expect(SK.injectTranslation(
      translatedUnit,
      '已经翻译的可见内容。',
      [],
      SK.getUnitText(translatedUnit),
    ).applied).toBe(true);
    translated.style.display = 'none';
    residual.style.display = 'block';

    expect(SK.auditTranslationCoverage()).toMatchObject({
      translatedEligible: 0,
      residualEligible: 1,
    });
  });

  test('REQUEST_FRAME_STATE refreshes current DOM coverage before reporting', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="old">Old translated surface.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    const old = env.document.querySelector('#old');
    const unit = SK.collectParagraphs().find(candidate => candidate.el === old);
    expect(SK.injectTranslation(unit, '旧译文。', [], SK.getUnitText(unit)).applied).toBe(true);
    SK.STATE.translated = true;
    SK.STATE.lastTranslationStats = {
      total: 1,
      done: 1,
      translatedEligible: 1,
      residualEligible: 0,
    };

    old.remove();
    const replacement = env.document.createElement('p');
    replacement.textContent = 'New untranslated surface.';
    env.document.body.appendChild(replacement);
    env.chrome.runtime.sendMessage.mockClear();
    const listener = env.chrome.runtime.onMessage.addListener.mock.calls.at(-1)[0];
    const sendResponse = jest.fn();
    listener({ type: 'REQUEST_FRAME_STATE' }, {}, sendResponse);

    const report = env.chrome.runtime.sendMessage.mock.calls
      .map(([message]) => message)
      .find(message => message?.type === 'REPORT_FRAME_STATE');
    expect(report.payload.coverage).toMatchObject({
      translatedEligible: 0,
      residualEligible: 1,
    });
    expect(sendResponse).toHaveBeenCalledWith({ ok: true, frameStateReported: true });
  });

  test('a transient full initial LLM failure retries and establishes a translated session', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Translate this initial paragraph.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES = 2;
    SK.SPA_OBSERVER_RETRY_BASE_MS = 1;
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 99 });
      }
      return Promise.resolve({ ok: true });
    });
    let attempt = 0;
    SK.translateUnits = jest.fn(async units => {
      attempt++;
      const base = {
        total: 1,
        integrityWarnings: 0,
        rpdWarning: false,
        pageUsage: {
          engine: 'deepseek', model: 'test-model', inputTokens: 0, outputTokens: 0,
          billedInputTokens: 0, billedCostUSD: 0, cachedTokens: 0, cacheHits: 0,
          dedupedSegments: 0,
        },
      };
      if (attempt === 1) {
        return { ...base, done: 0, failures: [{ start: 0, count: 1, error: 'temporary network failure' }] };
      }
      const unit = units[0];
      const applied = SK.injectTranslation(unit, '首段译文。', [], SK.getUnitText(unit)).applied;
      return { ...base, done: applied ? 1 : 0, failures: [] };
    });

    await SK.translatePage();

    expect(SK.translateUnits).toHaveBeenCalledTimes(2);
    expect(SK.STATE.translated).toBe(true);
    expect(SK.STATE.lastTranslationStats).toMatchObject({
      attempted: 2,
      done: 1,
      translatedEligible: 1,
      residualEligible: 0,
    });
  });

  test('a transient full initial Google failure retries and establishes a translated session', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Translate this Google paragraph.</p></body></html>',
    });
    exposeTextAndVisibility();
    const SK = env.window.__SK;
    SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES = 2;
    SK.SPA_OBSERVER_RETRY_BASE_MS = 1;
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 99 });
      }
      return Promise.resolve({ ok: true });
    });
    let attempt = 0;
    SK.translateUnitsGoogle = jest.fn(async units => {
      attempt++;
      if (attempt === 1) {
        return {
          total: 1, done: 0, chars: 0, integrityWarnings: 0,
          failures: [{ start: 0, count: 1, error: 'temporary network failure' }],
        };
      }
      const unit = units[0];
      const applied = SK.injectTranslation(unit, 'Google 首段译文。', [], SK.getUnitText(unit)).applied;
      return {
        total: 1, done: applied ? 1 : 0, chars: 31, integrityWarnings: 0, failures: [],
      };
    });

    await SK.translatePageGoogle();

    expect(SK.translateUnitsGoogle).toHaveBeenCalledTimes(2);
    expect(SK.STATE.translated).toBe(true);
    expect(SK.STATE.lastTranslationStats).toMatchObject({
      attempted: 2,
      done: 1,
      translatedEligible: 1,
      residualEligible: 0,
    });
  });
});
