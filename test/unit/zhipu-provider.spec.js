import { test, expect } from '@playwright/test';

globalThis.chrome = {
  storage: {
    sync: { get: async () => ({}), remove: async () => {} },
    local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
  },
};

let fetchCalls = [];

globalThis.fetch = async (url, options) => {
  fetchCalls.push({ url, options, body: JSON.parse(options.body) });
  return {
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify({
      choices: [{ message: { content: '你好' }, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: 120,
        completion_tokens: 8,
        prompt_tokens_details: { cached_tokens: 40 },
      },
    }),
  };
};

const {
  buildZhipuChatCompletionsUrl,
  translateDeepSeekBatch,
} = await import('../../shinkansen/lib/deepseek.js');

test.beforeEach(() => {
  fetchCalls = [];
});

test('GLM-5.3-Flash always uses the official endpoint and model-specific parameters', async () => {
  const result = await translateDeepSeekBatch(['Hello'], {
    primaryEngine: 'zhipu',
    zhipuApiKey: 'test-zhipu-key',
    zhipuConfig: {
      baseUrl: 'https://invalid.example/v1',
      model: 'wrong-model',
      thinking: 'disabled',
      reasoningEffort: 'high',
      temperature: 0,
      topP: 0.1,
      maxOutputTokens: 512,
      systemInstruction: '只输出译文',
    },
    maxRetries: 0,
  });

  expect(fetchCalls).toHaveLength(1);
  const [{ url, options, body }] = fetchCalls;
  expect(url).toBe('https://open.bigmodel.cn/api/paas/v4/chat/completions');
  expect(url).toBe(buildZhipuChatCompletionsUrl());
  expect(options.headers.Authorization).toBe('Bearer test-zhipu-key');
  expect(body).toMatchObject({
    model: 'glm-5.3-flash',
    stream: false,
    thinking: { type: 'enabled', clear_thinking: false },
    reasoning_effort: 'max',
    temperature: 1,
    top_p: 0.95,
  });
  expect(result.translations).toEqual(['你好']);
  expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 8, cachedTokens: 40 });
});
