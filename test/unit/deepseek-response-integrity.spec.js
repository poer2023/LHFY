import { test, expect } from '@playwright/test';

globalThis.chrome = {
  storage: {
    sync: { get: async () => ({}), remove: async () => {} },
    local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
  },
};

const DELIMITER = '\n<<<SHINKANSEN_SEP>>>\n';
let fetchCalls = [];
let fetchResponses = [];

function pushResponse(text, finishReason = 'stop', usage = {}) {
  const json = {
    choices: [{ message: { content: text }, finish_reason: finishReason }],
    usage: {
      prompt_tokens: usage.inputTokens ?? 100,
      completion_tokens: usage.outputTokens ?? 50,
    },
  };
  fetchResponses.push({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(json),
  });
}

globalThis.fetch = async (_url, options) => {
  fetchCalls.push(JSON.parse(options.body));
  const response = fetchResponses.shift();
  if (!response) throw new Error('No more mock responses');
  return response;
};

const { translateDeepSeekBatch } = await import('../../shinkansen/lib/deepseek.js');

const settings = {
  primaryEngine: 'deepseek',
  deepseekApiKey: 'test-key',
  deepseekConfig: {
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-test',
    thinking: 'disabled',
    temperature: 0,
    topP: 1,
    maxOutputTokens: 1024,
    systemInstruction: '只输出译文',
  },
  maxRetries: 0,
};

test.beforeEach(() => {
  fetchCalls = [];
  fetchResponses = [];
});

test('DeepSeek reorders complete sequence markers without another request', async () => {
  pushResponse(`«2» 第二段${DELIMITER}«1» 第一段`);

  const result = await translateDeepSeekBatch(['First', 'Second'], settings);

  expect(fetchCalls).toHaveLength(1);
  expect(result.translations).toEqual(['第一段', '第二段']);
  expect(result.hadMismatch).toBe(false);
});

test('DeepSeek recovers complete markers when delimiters are missing', async () => {
  pushResponse('«1» 甲«2» 乙«3» 丙');

  const result = await translateDeepSeekBatch(['A', 'B', 'C'], settings);

  expect(fetchCalls).toHaveLength(1);
  expect(result.translations).toEqual(['甲', '乙', '丙']);
});

test('DeepSeek falls back per segment when sequence markers are missing', async () => {
  pushResponse(`甲${DELIMITER}乙`);
  pushResponse('甲');
  pushResponse('乙');

  const result = await translateDeepSeekBatch(['A', 'B'], settings);

  expect(fetchCalls).toHaveLength(3);
  expect(result.translations).toEqual(['甲', '乙']);
  expect(result.hadMismatch).toBe(true);
});

test('DeepSeek rejects finish_reason=length even when partial text exists', async () => {
  pushResponse('这是截断的部分译文', 'length');

  const err = await translateDeepSeekBatch(['A long source'], settings).catch(error => error);

  expect(err).toBeInstanceOf(Error);
  expect(err.message).toContain('截断');
  expect(err.message).toContain('拒绝');
});

test('DeepSeek rejects every non-stop finish reason', async () => {
  pushResponse('看似正常的译文', 'tool_calls');

  const err = await translateDeepSeekBatch(['Hello'], settings).catch(error => error);

  expect(err).toBeInstanceOf(Error);
  expect(err.message).toContain('tool_calls');
  expect(err.message).toContain('拒绝');
});
