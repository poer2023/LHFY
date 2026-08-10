'use strict';

const { createEnv, waitForCondition } = require('./helpers/create-env.cjs');

describe('dynamic translation session and tab-budget safety', () => {
  let env;

  afterEach(() => {
    if (env) {
      env.window.__SK.stopSpaObserver?.();
      env.cleanup();
    }
    env = null;
  });

  function deferred() {
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  function restoreThroughDebugBridge() {
    return new Promise(resolve => {
      env.window.addEventListener('shinkansen-debug-response', event => {
        resolve(event.detail);
      }, { once: true });
      env.window.dispatchEvent(new env.window.CustomEvent('shinkansen-debug-request', {
        detail: { action: 'RESTORE' },
      }));
    });
  }

  test.each([
    ['LLM', 'deepseek', 'TRANSLATE_BATCH'],
    ['Google', 'google', 'TRANSLATE_BATCH_GOOGLE'],
  ])('a delayed %s response cannot inject after RESTORE invalidates the session', async (_, engine, providerType) => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Delayed provider source text.</p></body></html>',
    });
    const SK = env.window.__SK;
    const target = env.document.getElementById('target');
    const provider = deferred();

    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 9, unlimited: false });
      }
      if (message?.type === providerType) return provider.promise;
      return Promise.resolve({ ok: true });
    });
    const injectSpy = jest.spyOn(SK, 'injectTranslation');
    SK.STATE.translated = true;
    SK.STATE.translatedBy = engine;
    SK.STATE.translationRoute = { engine, modelOverride: null, glossary: null };

    const pendingTranslation = SK.translateDynamicUnits([{ kind: 'element', el: target }]);
    expect(await waitForCondition(
      () => env.chrome.runtime.sendMessage.mock.calls.some(([message]) => message?.type === providerType),
      { timeout: 500, interval: 5 },
    )).toBe(true);

    const restoreResult = await restoreThroughDebugBridge();
    expect(restoreResult).toMatchObject({ ok: true, restored: true });
    expect(SK.STATE.translated).toBe(false);

    provider.resolve({
      ok: true,
      result: ['迟到的译文不应写入页面。'],
      usage: engine === 'google' ? { chars: 30 } : {},
    });
    const result = await pendingTranslation;

    expect(result).toMatchObject({ done: 0, staleSession: true });
    expect(injectSpy).not.toHaveBeenCalled();
    expect(target.textContent).toBe('Delayed provider source text.');
    expect(target.hasAttribute('data-shinkansen-translated')).toBe(false);
  });

  test.each([
    ['LLM', 'translatePage', 'translateUnits', 'deepseek'],
    ['Google', 'translatePageGoogle', 'translateUnitsGoogle', 'google'],
  ])('cancelling a partially injected initial %s run restores before advancing the epoch', async (
    _label,
    pageMethod,
    unitMethod,
    engine,
  ) => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Partially translated source.</p></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    Object.defineProperty(env.window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const SK = env.window.__SK;
    SK.isVisible = () => true;
    const target = env.document.getElementById('target');
    const injected = deferred();
    const releaseAttempt = deferred();

    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 9, unlimited: false });
      }
      return Promise.resolve({ ok: true });
    });
    SK[unitMethod] = jest.fn(async units => {
      const unit = units[0];
      SK.injectTranslation(unit, '已注入但随后取消的译文。', [], SK.getUnitText(unit));
      injected.resolve();
      await releaseAttempt.promise;
      const common = {
        done: 1,
        total: 1,
        failures: [],
        integrityWarnings: 0,
      };
      if (engine === 'google') return { ...common, chars: 28 };
      return {
        ...common,
        rpdWarning: false,
        pageUsage: {
          engine,
          model: 'test-model',
          inputTokens: 5,
          outputTokens: 3,
          cachedTokens: 0,
          billedInputTokens: 5,
          billedCostUSD: 0.001,
          cacheHits: 0,
          dedupedSegments: 0,
        },
      };
    });

    const startEpoch = SK.STATE.translationEpoch;
    const pagePromise = SK[pageMethod]();
    await injected.promise;
    expect(target.textContent).toContain('已注入');

    const listener = env.chrome.runtime.onMessage.addListener.mock.calls.at(-1)[0];
    listener({ type: 'RESTORE' }, {}, jest.fn());
    expect(SK.STATE.abortController.signal.aborted).toBe(true);
    releaseAttempt.resolve();
    await pagePromise;

    expect(target.textContent).toBe('Partially translated source.');
    expect(target.hasAttribute('data-shinkansen-translated')).toBe(false);
    expect(SK.STATE.translatedElementRecords.size).toBe(0);
    expect(SK.STATE.translationEpoch).toBeGreaterThan(startEpoch);
    if (engine !== 'google') {
      const usage = env.chrome.runtime.sendMessage.mock.calls
        .map(([message]) => message)
        .find(message => message?.type === 'LOG_USAGE');
      expect(usage?.payload).toMatchObject({ cancelled: true, inputTokens: 5, outputTokens: 3 });
    }
  });

  test('a charged provider response that arrives after initial cancel is logged without DOM injection', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Charged cancellation source.</p></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    const SK = env.window.__SK;
    SK.isVisible = () => true;
    const target = env.document.getElementById('target');
    const provider = deferred();
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 9, unlimited: false });
      }
      if (message?.type === 'TRANSLATE_BATCH') return provider.promise;
      return Promise.resolve({ ok: true });
    });

    const pagePromise = SK.translatePage();
    expect(await waitForCondition(
      () => env.chrome.runtime.sendMessage.mock.calls.some(([message]) => message?.type === 'TRANSLATE_BATCH'),
      { timeout: 500, interval: 5 },
    )).toBe(true);
    const listener = env.chrome.runtime.onMessage.addListener.mock.calls.at(-1)[0];
    listener({ type: 'RESTORE' }, {}, jest.fn());
    provider.resolve({
      ok: true,
      result: ['不应注入的已计费译文。'],
      usage: {
        engine: 'deepseek',
        model: 'test-model',
        inputTokens: 9,
        outputTokens: 4,
        billedInputTokens: 9,
        billedCostUSD: 0.002,
      },
    });
    await pagePromise;

    expect(target.textContent).toBe('Charged cancellation source.');
    const usage = env.chrome.runtime.sendMessage.mock.calls
      .map(([message]) => message)
      .find(message => message?.type === 'LOG_USAGE');
    expect(usage?.payload).toMatchObject({
      cancelled: true,
      segments: 1,
      inputTokens: 9,
      outputTokens: 4,
    });
  });

  test.each([
    ['LLM', 'translatePage', 'TRANSLATE_BATCH', '旧页面迟到译文。', '新页面译文。'],
    ['Google', 'translatePageGoogle', 'TRANSLATE_BATCH_GOOGLE', '旧页面迟到译文。', '新页面译文。'],
  ])('a superseded initial %s response cannot restore or clear the newer SPA session', async (
    _label,
    pageMethod,
    providerType,
    oldTranslation,
    newTranslation,
  ) => {
    env = createEnv({
      url: 'https://example.com/app#old',
      html: '<!doctype html><html><body><p id="old">Old page source.</p></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    Object.defineProperty(env.window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const SK = env.window.__SK;
    SK.isVisible = () => true;
    SK.SPA_NAV_SETTLE_MS = 20;
    const oldProvider = deferred();
    let providerCalls = 0;

    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 9, unlimited: false });
      }
      if (message?.type === providerType) {
        providerCalls++;
        if (providerCalls === 1) return oldProvider.promise;
        return Promise.resolve({
          ok: true,
          result: [newTranslation],
          usage: providerType === 'TRANSLATE_BATCH_GOOGLE'
            ? { chars: 20 }
            : { inputTokens: 4, outputTokens: 2, billedInputTokens: 4, billedCostUSD: 0.001 },
        });
      }
      if (message?.type === 'GET_TAB_AUTO_TRANSLATE_STATE') {
        return Promise.resolve({ ok: true, shouldTranslate: false });
      }
      return Promise.resolve({ ok: true });
    });

    const oldPagePromise = SK[pageMethod]();
    expect(await waitForCondition(
      () => providerCalls === 1,
      { timeout: 500, interval: 5 },
    )).toBe(true);

    env.navigateHash('https://example.com/app#new');
    env.document.body.innerHTML = '<p id="new">New page source.</p>';
    const newPagePromise = SK[pageMethod]();
    await newPagePromise;
    const newTarget = env.document.getElementById('new');
    expect(newTarget.textContent).toBe(newTranslation);
    expect(SK.STATE.translated).toBe(true);

    oldProvider.resolve({
      ok: true,
      result: [oldTranslation],
      usage: providerType === 'TRANSLATE_BATCH_GOOGLE'
        ? { chars: 20 }
        : { inputTokens: 7, outputTokens: 3, billedInputTokens: 7, billedCostUSD: 0.002 },
    });
    await oldPagePromise;

    expect(env.document.getElementById('new')).toBe(newTarget);
    expect(newTarget.textContent).toBe(newTranslation);
    expect(SK.STATE.translated).toBe(true);
    expect(SK.STATE.translatedBy).toBe(providerType === 'TRANSLATE_BATCH_GOOGLE' ? 'google' : 'deepseek');
  });

  test.each([
    ['LLM', 'translatePage', 'TRANSLATE_BATCH'],
    ['Google', 'translatePageGoogle', 'TRANSLATE_BATCH_GOOGLE'],
  ])('a silent URL change blocks an in-flight initial %s injection before the SPA poll', async (
    _label,
    pageMethod,
    providerType,
  ) => {
    env = createEnv({
      url: 'https://example.com/app#old',
      html: '<!doctype html><html><body><p id="target">Shared route source.</p></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    Object.defineProperty(env.window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
    const SK = env.window.__SK;
    SK.isVisible = () => true;
    const provider = deferred();
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 9, unlimited: false });
      }
      if (message?.type === providerType) return provider.promise;
      return Promise.resolve({ ok: true });
    });

    const pagePromise = SK[pageMethod]();
    expect(await waitForCondition(
      () => env.chrome.runtime.sendMessage.mock.calls.some(([message]) => message?.type === providerType),
      { timeout: 500, interval: 5 },
    )).toBe(true);

    env.setUrl('https://example.com/app#new');
    env.document.body.innerHTML = '<p id="target">Shared route source.</p>';
    const newTarget = env.document.getElementById('target');
    provider.resolve({
      ok: true,
      result: ['旧路由译文不应闪写。'],
      usage: providerType === 'TRANSLATE_BATCH_GOOGLE'
        ? { chars: 20 }
        : { inputTokens: 6, outputTokens: 3, billedInputTokens: 6, billedCostUSD: 0.001 },
    });
    await pagePromise;

    expect(newTarget.textContent).toBe('Shared route source.');
    expect(newTarget.hasAttribute('data-shinkansen-translated')).toBe(false);
    expect(SK.STATE.translated).toBe(false);
    expect(SK.STATE.translating).toBe(false);
    if (providerType === 'TRANSLATE_BATCH') {
      const usage = env.chrome.runtime.sendMessage.mock.calls
        .map(([message]) => message)
        .find(message => message?.type === 'LOG_USAGE');
      expect(usage?.payload).toMatchObject({
        url: 'https://example.com/app#old',
        outcome: 'superseded',
        segments: 1,
      });
    }
  });

  test('an exhausted shared tab budget never reaches a provider or enters retry/loading churn', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><main id="root"><p id="target">Budget limited source text.</p></main></body></html>',
    });
    const SK = env.window.__SK;
    const root = env.document.getElementById('root');
    const target = env.document.getElementById('target');
    const unit = { kind: 'element', el: target };

    SK.SPA_OBSERVER_DEBOUNCE_MS = 5;
    SK.SPA_OBSERVER_MAX_RESCANS = Infinity;
    SK.collectTranslationRoots = () => [env.document.body];
    SK.collectParagraphs = jest.fn(() => [unit]);
    SK.showToast = jest.fn();
    SK.STATE.translated = true;
    SK.STATE.translatedBy = 'deepseek';
    SK.STATE.translationRoute = { engine: 'deepseek', modelOverride: null, glossary: null };
    SK.STATE.remainingUnitBudget = Infinity;

    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 0, remaining: 0, unlimited: false });
      }
      if (message?.type === 'TRANSLATE_BATCH' || message?.type === 'TRANSLATE_BATCH_GOOGLE') {
        throw new Error(`provider must not be called after budget exhaustion: ${message.type}`);
      }
      return Promise.resolve({ ok: true });
    });

    SK.startSpaObserver();
    root.appendChild(env.document.createTextNode('Go'));

    expect(await waitForCondition(
      () => SK.showToast.mock.calls.some(([kind]) => kind === 'error'),
      { timeout: 500, interval: 5 },
    )).toBe(true);

    const messages = env.chrome.runtime.sendMessage.mock.calls.map(([message]) => message?.type);
    expect(messages.filter(type => type === 'CLAIM_TAB_UNIT_BUDGET')).toHaveLength(1);
    expect(messages).not.toContain('TRANSLATE_BATCH');
    expect(messages).not.toContain('TRANSLATE_BATCH_GOOGLE');
    expect(SK.STATE.remainingUnitBudget).toBe(0);
    expect(SK.showToast.mock.calls.at(-1)[0]).toBe('error');

    const toastCountAfterExhaustion = SK.showToast.mock.calls.length;
    root.setAttribute('title', 'Try again');
    await new Promise(resolve => setTimeout(resolve, 40));

    const messagesAfterMutation = env.chrome.runtime.sendMessage.mock.calls.map(([message]) => message?.type);
    expect(messagesAfterMutation.filter(type => type === 'CLAIM_TAB_UNIT_BUDGET')).toHaveLength(1);
    expect(SK.showToast).toHaveBeenCalledTimes(toastCountAfterExhaustion);
  });

  test('an automatic retry reuses the first unit reservation instead of claiming budget twice', async () => {
    env = createEnv({
      html: '<!doctype html><html><body><p id="target">Retry this dynamic unit.</p></body></html>',
    });
    Object.defineProperty(env.window.HTMLElement.prototype, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
    });
    const SK = env.window.__SK;
    const target = env.document.getElementById('target');
    const unit = { kind: 'element', el: target };
    SK.isVisible = () => true;
    SK.SPA_OBSERVER_DEBOUNCE_MS = 1;
    SK.SPA_OBSERVER_RETRY_BASE_MS = 1;
    SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES = 2;
    SK.SPA_OBSERVER_MAX_RESCANS = Infinity;
    SK.collectTranslationRoots = () => [env.document.body];
    SK.collectParagraphs = () => target.textContent.includes('Retry') ? [unit] : [];
    SK.showToast = jest.fn();
    SK.STATE.translated = true;
    SK.STATE.translatedBy = 'deepseek';
    SK.STATE.translationRoute = { engine: 'deepseek', modelOverride: null, glossary: null };
    SK.STATE.lastTranslationStats = {
      total: 1,
      attempted: 0,
      done: 0,
      failed: 1,
      residualEligible: 1,
      integrityWarnings: 0,
      cacheHits: 0,
      dedupedSegments: 0,
    };
    let attempts = 0;
    SK.translateUnits = jest.fn(async units => {
      attempts++;
      if (attempts === 1) {
        return {
          done: 0,
          total: 1,
          failures: [{ start: 0, count: 1, error: 'temporary failure' }],
          integrityWarnings: 0,
          pageUsage: {},
        };
      }
      const applied = SK.injectTranslation(units[0], '动态重试成功。', [], SK.getUnitText(units[0])).applied;
      return {
        done: applied ? 1 : 0,
        total: 1,
        failures: [],
        integrityWarnings: 0,
        pageUsage: {},
      };
    });
    env.chrome.runtime.sendMessage.mockImplementation(message => {
      if (message?.type === 'CLAIM_TAB_UNIT_BUDGET') {
        return Promise.resolve({ ok: true, granted: 1, remaining: 0, unlimited: false });
      }
      return Promise.resolve({ ok: true });
    });

    SK.startSpaObserver();
    SK.scheduleSpaObserverRescan();
    expect(await waitForCondition(
      () => target.textContent === '动态重试成功。',
      { timeout: 700, interval: 5 },
    )).toBe(true);

    const claims = env.chrome.runtime.sendMessage.mock.calls
      .map(([message]) => message?.type)
      .filter(type => type === 'CLAIM_TAB_UNIT_BUDGET');
    expect(claims).toHaveLength(1);
    expect(SK.translateUnits).toHaveBeenCalledTimes(2);
    expect(SK.STATE.remainingUnitBudget).toBe(0);
  });
});
