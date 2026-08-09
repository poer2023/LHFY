'use strict';

const { createEnv } = require('./helpers/create-env.cjs');

describe('translation routing and integrity contracts', () => {
  let env;

  afterEach(() => {
    if (env) env.cleanup();
    env = null;
  });

  test('partial placeholder preservation is reported instead of silently trusted', () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Read <a href="/a">Alpha</a> and <a href="/b">Beta</a>.</p></body></html>',
    });
    const { __SK: SK } = env.window;
    const el = env.document.getElementById('target');
    const { slots } = SK.serializeWithPlaceholders(el);
    expect(slots).toHaveLength(2);

    const result = SK.injectTranslation(
      { kind: 'element', el },
      '阅读⟦0⟧Alpha⟦/0⟧和 Beta。',
      slots,
    );

    expect(result).toMatchObject({
      applied: true,
      integrity: 'partial',
      matchedSlots: 1,
      expectedSlots: 2,
    });
  });

  test('dynamic content keeps the initial Google route and never falls through to the paid LLM', async () => {
    env = createEnv();
    const { __SK: SK } = env.window;
    SK.STATE.translationRoute = { engine: 'google', modelOverride: null, glossary: null };
    SK.STATE.lastTranslationStats = {
      total: 2, attempted: 2, done: 2, failed: 0, integrityWarnings: 0,
      cacheHits: 0, dedupedSegments: 0,
    };
    SK.translateUnitsGoogle = jest.fn().mockResolvedValue({
      total: 1, done: 1, failures: [], integrityWarnings: 0,
    });
    SK.translateUnits = jest.fn();

    await SK.translateDynamicUnits([{ kind: 'element', el: env.document.body }]);

    expect(SK.translateUnitsGoogle).toHaveBeenCalledTimes(1);
    expect(SK.translateUnits).not.toHaveBeenCalled();
    expect(SK.STATE.lastTranslationStats).toMatchObject({ total: 3, done: 3, failed: 0 });
  });

  test('fragment glossary input reads only its exact node range', () => {
    env = createEnv({
      html: '<!doctype html><html><head><title>Page</title></head><body><div id="box">First fragment sentence.<button>Control</button>Second unrelated sentence.</div></body></html>',
    });
    const { __SK: SK } = env.window;
    const box = env.document.getElementById('box');
    const unit = { kind: 'fragment', el: box, startNode: box.firstChild, endNode: box.firstChild };

    expect(SK.getUnitText(unit)).toBe('First fragment sentence.');
    const glossaryInput = SK.extractGlossaryInput([unit]);
    expect(glossaryInput).toContain('First fragment sentence.');
    expect(glossaryInput).not.toContain('Second unrelated sentence.');
  });

  test('stale React fragment nodes rebind to the unique live text range', () => {
    env = createEnv({
      html: '<!doctype html><html><body><div id="target">Original English copy.<p>Stable block</p></div></body></html>',
    });
    const { __SK: SK } = env.window;
    const el = env.document.getElementById('target');
    const originalNode = el.firstChild;
    const unit = { kind: 'fragment', el, startNode: originalNode, endNode: originalNode };

    el.replaceChild(env.document.createTextNode('Original English copy.'), originalNode);
    const rebound = SK._resolveLiveUnit(unit, 'Original English copy.');
    expect(rebound).not.toBeNull();
    expect(rebound.recovered).toBe(true);
    const result = SK.injectTranslation(unit, '已恢复到实时节点。', [], 'Original English copy.');

    expect(result).toMatchObject({ applied: true, recoveredLiveUnit: true });
    expect(el.textContent).toContain('已恢复到实时节点。');
    expect(el.textContent).not.toContain('Original English copy.');
  });

  test('ambiguous detached replacements are rejected instead of mutating the wrong node', () => {
    env = createEnv({
      html: '<!doctype html><html><body><div class="copy">Repeated copy.</div><div class="copy">Repeated copy.</div></body></html>',
    });
    const { __SK: SK } = env.window;
    const detached = env.document.createElement('div');
    detached.className = 'copy';
    detached.textContent = 'Repeated copy.';

    const result = SK.injectTranslation(
      { kind: 'element', el: detached },
      '不应注入',
      [],
      'Repeated copy.',
    );

    expect(result).toMatchObject({ applied: false, integrity: 'stale-unit' });
    expect([...env.document.querySelectorAll('.copy')].map(el => el.textContent)).toEqual([
      'Repeated copy.',
      'Repeated copy.',
    ]);
  });
});
