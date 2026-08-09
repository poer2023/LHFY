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
});
