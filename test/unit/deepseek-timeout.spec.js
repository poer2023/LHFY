// Unit test: DeepSeek main translation requests must not hang indefinitely.
import { test, expect } from '@playwright/test';

globalThis.chrome = {
  storage: {
    sync: { get: async () => ({}), remove: async () => {} },
    local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
  },
};

let fetchCalls = 0;

globalThis.fetch = async (_url, options = {}) => {
  fetchCalls += 1;
  return new Promise((_, reject) => {
    options.signal?.addEventListener('abort', () => {
      const err = new Error('aborted');
      err.name = 'AbortError';
      reject(err);
    }, { once: true });
  });
};

const { translateDeepSeekBatch } = await import('../../shinkansen/lib/deepseek.js');

const settings = {
  apiKey: 'test-key',
  deepseekConfig: {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
    thinking: 'disabled',
    temperature: 1,
    topP: 1,
    maxOutputTokens: 8192,
    systemInstruction: '翻译指令',
    fetchTimeoutMs: 20,
  },
  maxRetries: 3,
};

test.beforeEach(() => {
  fetchCalls = 0;
});

test('DeepSeek fetch timeout aborts the request without retrying the same hung call', async () => {
  const err = await translateDeepSeekBatch(['Hello'], settings).catch(e => e);

  expect(err).toBeInstanceOf(Error);
  expect(err.message).toContain('DeepSeek 请求超时');
  expect(fetchCalls).toBe(1);
});
