'use strict';

const fs = require('fs');
const path = require('path');
const { createEnv, waitForCondition, SHINKANSEN_DIR } = require('./helpers/create-env.cjs');

const interactionsCode = fs.readFileSync(path.join(SHINKANSEN_DIR, 'content-interactions.js'), 'utf8');

async function loadInteractions(env, settings = {}) {
  env.chrome.storage.sync.get.mockImplementation(() => Promise.resolve(settings));
  env.window.eval(interactionsCode);
  await new Promise(r => setTimeout(r, 0));
  env.chrome.runtime.sendMessage.mockClear();
}

function dispatchKey(env, el, key) {
  const event = new env.window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  el.dispatchEvent(event);
  return event;
}

function insertText(el, text) {
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  const next = start + text.length;
  el.setSelectionRange(next, next);
}

function typeChar(env, el, char) {
  const event = dispatchKey(env, el, char);
  if (!event.defaultPrevented) insertText(el, char);
  return event;
}

function typeText(env, el, text) {
  for (const char of text) typeChar(env, el, char);
}

function pressSpace(env, el) {
  return typeChar(env, el, ' ');
}

function translateCalls(env) {
  return env.chrome.runtime.sendMessage.mock.calls
    .map(([message]) => message)
    .filter(message => message?.type === 'TRANSLATE_SELECTION');
}

describe('input translate triple-space trigger', () => {
  let env;

  afterEach(() => {
    env?.cleanup();
    env = null;
  });

  test('连续三下空格触发输入框翻译，并移除触发空格', async () => {
    env = createEnv();
    env.chrome.runtime.sendMessage.mockImplementation((message) => {
      if (message?.type === 'TRANSLATE_SELECTION') {
        return Promise.resolve({ ok: true, results: [{ ok: true, text: 'hello' }] });
      }
      return Promise.resolve({});
    });
    await loadInteractions(env, {
      inputTranslate: { enabled: true, targetLanguage: 'en' },
    });

    const input = env.document.createElement('input');
    env.document.body.appendChild(input);
    input.value = '你好';
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);

    pressSpace(env, input);
    pressSpace(env, input);
    const third = pressSpace(env, input);

    expect(third.defaultPrevented).toBe(true);
    await waitForCondition(() => translateCalls(env).length === 1 && input.value === 'hello');

    const [call] = translateCalls(env);
    expect(call.payload).toMatchObject({
      mode: 'input',
      text: '你好',
      targetLanguages: ['en'],
    });
    expect(input.value).toBe('hello');
  });

  test('用逗号和单个空格分隔多个词时不会被误判成三连空格', async () => {
    env = createEnv();
    env.chrome.runtime.sendMessage.mockImplementation((message) => {
      if (message?.type === 'TRANSLATE_SELECTION') {
        return Promise.resolve({ ok: true, results: [{ ok: true, text: 'translated' }] });
      }
      return Promise.resolve({});
    });
    await loadInteractions(env, {
      inputTranslate: { enabled: true, targetLanguage: 'en' },
    });

    const input = env.document.createElement('input');
    env.document.body.appendChild(input);
    input.focus();

    typeText(env, input, 'alpha,');
    pressSpace(env, input);
    typeText(env, input, 'beta,');
    pressSpace(env, input);
    typeText(env, input, 'gamma');
    const separator = pressSpace(env, input);

    expect(separator.defaultPrevented).toBe(false);
    await new Promise(r => setTimeout(r, 20));
    expect(translateCalls(env)).toHaveLength(0);
    expect(input.value).toBe('alpha, beta, gamma ');
  });
});
