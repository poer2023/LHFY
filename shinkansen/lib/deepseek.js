// deepseek.js — DeepSeek OpenAI-compatible Chat Completions 封装
// 主用于 DeepSeek V4 Flash / V4 Pro 的批量网页翻译与术语提取。

import { debugLog } from './logger.js';
import { DELIMITER, packChunks, buildEffectiveSystemInstruction } from './gemini.js';
import { parseSequencedTranslation } from './segment-protocol.js';
import {
  ZHIPU_BASE_URL,
  ZHIPU_CHAT_COMPLETIONS_URL,
  ZHIPU_MODEL,
} from './provider-constants.js';

export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_SENSENOVA_BASE_URL = 'https://token.sensenova.cn/v1';
export const DEFAULT_ZHIPU_BASE_URL = ZHIPU_BASE_URL;
const MAX_BACKOFF_MS = 8000;
const DEFAULT_FETCH_TIMEOUT_MS = 85_000;

function providerFromSettings(settings) {
  if (settings?.primaryEngine === 'sensenova') return 'sensenova';
  if (settings?.primaryEngine === 'zhipu') return 'zhipu';
  return 'deepseek';
}

function providerLabel(provider) {
  if (provider === 'sensenova') return 'SenseNova';
  if (provider === 'zhipu') return '智谱';
  return 'DeepSeek';
}

function providerDefaultBaseUrl(provider) {
  if (provider === 'sensenova') return DEFAULT_SENSENOVA_BASE_URL;
  if (provider === 'zhipu') return DEFAULT_ZHIPU_BASE_URL;
  return DEFAULT_DEEPSEEK_BASE_URL;
}

function getOpenAICompatibleConfig(settings) {
  const provider = providerFromSettings(settings);
  if (provider === 'sensenova') return settings?.sensenovaConfig || {};
  if (provider === 'zhipu') return settings?.zhipuConfig || {};
  return settings?.deepseekConfig || {};
}

function getOpenAICompatibleApiKey(settings) {
  const provider = providerFromSettings(settings);
  if (provider === 'sensenova') return settings?.sensenovaApiKey || '';
  if (provider === 'zhipu') return settings?.zhipuApiKey || '';
  return settings?.deepseekApiKey || settings?.apiKey || '';
}

function normalizeOpenAICompatibleBaseUrl(baseUrl, provider = 'deepseek') {
  // 智谱端点是产品合同的一部分，不接受 storage / payload 覆盖。
  if (provider === 'zhipu') return DEFAULT_ZHIPU_BASE_URL;
  const raw = String(baseUrl || '').trim() || providerDefaultBaseUrl(provider);
  return raw.replace(/\/+$/, '');
}

export function buildDeepSeekChatCompletionsUrl(baseUrl) {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, 'deepseek');
  if (/\/chat\/completions$/i.test(normalized)) return normalized;
  return `${normalized}/chat/completions`;
}

export function buildDeepSeekModelsUrl(baseUrl) {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, 'deepseek').replace(/\/chat\/completions$/i, '');
  return `${normalized}/models`;
}

export function buildSenseNovaChatCompletionsUrl(baseUrl) {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, 'sensenova');
  if (/\/chat\/completions$/i.test(normalized)) return normalized;
  return `${normalized}/chat/completions`;
}

export function buildSenseNovaModelsUrl(baseUrl) {
  const normalized = normalizeOpenAICompatibleBaseUrl(baseUrl, 'sensenova').replace(/\/chat\/completions$/i, '');
  return `${normalized}/models`;
}

export function buildZhipuChatCompletionsUrl() {
  return ZHIPU_CHAT_COMPLETIONS_URL;
}

function providerDefaultModel(provider) {
  if (provider === 'sensenova') return 'sensenova-6.7-flash-lite';
  if (provider === 'zhipu') return ZHIPU_MODEL;
  return 'deepseek-v4-flash';
}

function providerChatCompletionsUrl(provider, baseUrl) {
  if (provider === 'sensenova') return buildSenseNovaChatCompletionsUrl(baseUrl);
  if (provider === 'zhipu') return buildZhipuChatCompletionsUrl();
  return buildDeepSeekChatCompletionsUrl(baseUrl);
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function parseJsonResponse(resp, provider = 'deepseek') {
  const raw = await resp.text();
  try {
    return raw ? JSON.parse(raw.trim()) : {};
  } catch (err) {
    const preview = raw.slice(0, 200);
    throw new Error(`${providerLabel(provider)} API 响应格式异常（非 JSON）：HTTP ${resp.status}。${preview ? '响应前 200 字符：' + preview : ''}`);
  }
}

async function fetchWithRetry(body, apiKey, {
  maxRetries = 3,
  apiUrl = buildDeepSeekChatCompletionsUrl(),
  fetchTimeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  provider = 'deepseek',
} = {}) {
  let attempt = 0;
  const timeoutMs = Number.isFinite(Number(fetchTimeoutMs)) && Number(fetchTimeoutMs) > 0
    ? Number(fetchTimeoutMs)
    : DEFAULT_FETCH_TIMEOUT_MS;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    let resp;
    const controller = new AbortController();
    const abortTimer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      resp = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      const isTimeout = err.name === 'AbortError';
      await debugLog(isTimeout ? 'warn' : 'error', 'api', isTimeout ? `${provider} fetch timeout` : `${provider} fetch network error`, {
        error: err.message,
        attempt,
        fetchTimeoutMs: timeoutMs,
      });
      if (isTimeout) throw new Error(`${providerLabel(provider)} 请求超时（${timeoutMs}ms）。`);
      if (attempt >= maxRetries) throw new Error('网络错误：' + err.message);
      await sleep(Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, attempt)));
      attempt += 1;
      continue;
    } finally {
      clearTimeout(abortTimer);
    }

    if (resp.status === 429 || (resp.status >= 500 && resp.status < 600)) {
      let bodyJson = null;
      try {
        bodyJson = await resp.clone().json();
      } catch { /* noop */ }
      await debugLog('warn', 'api', `${provider} ${resp.status} retryable error`, {
        status: resp.status,
        attempt,
        error: bodyJson?.error?.message,
      });
      if (attempt >= maxRetries) return { resp, json: bodyJson || await parseJsonResponse(resp, provider) };

      const retryAfterHeader = resp.headers.get('retry-after');
      const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;
      const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? retryAfterSec * 1000 + 100
        : Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, attempt));
      await sleep(waitMs);
      attempt += 1;
      continue;
    }

    return { resp, json: await parseJsonResponse(resp, provider) };
  }
}

function usageFromResponse(json) {
  const usage = json?.usage || {};
  return {
    inputTokens: usage.prompt_tokens || usage.input_tokens || 0,
    outputTokens: usage.completion_tokens || usage.output_tokens || 0,
    cachedTokens: usage.prompt_cache_hit_tokens
      || usage.input_cache_hit_tokens
      || usage.prompt_tokens_details?.cached_tokens
      || 0,
  };
}

function normalizeReasoningEffort(effort) {
  if (effort === 'max' || effort === 'xhigh') return 'max';
  return 'high';
}

function buildRequestBody({ model, messages, config, glossaryMode = false, provider = 'deepseek' }) {
  const thinking = glossaryMode ? 'disabled' : (config.thinking || 'disabled');
  const body = {
    model,
    messages,
    stream: false,
    max_tokens: Number(config.maxOutputTokens) || 8192,
  };

  if (provider === 'deepseek') {
    body.thinking = { type: thinking === 'enabled' ? 'enabled' : 'disabled' };
  }

  if (provider === 'zhipu') {
    // GLM-5.3-Flash only supports enabled thinking. Keep the official model
    // parameters locked so a legacy DeepSeek "disabled" setting cannot break
    // it. Translation uses the lowest supported reasoning level.
    body.thinking = { type: 'enabled', clear_thinking: false };
    body.reasoning_effort = 'low';
    body.temperature = 1;
    body.top_p = 0.95;
  } else if (provider === 'deepseek' && thinking === 'enabled') {
    body.reasoning_effort = normalizeReasoningEffort(config.reasoningEffort);
  } else {
    body.temperature = Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 1;
    body.top_p = Number.isFinite(Number(config.topP)) ? Number(config.topP) : 1;
  }

  return body;
}

export async function extractDeepSeekGlossary(compressedText, settings) {
  const provider = providerFromSettings(settings);
  const config = getOpenAICompatibleConfig(settings);
  const { glossary: glossaryConfig } = settings;
  const apiKey = getOpenAICompatibleApiKey(settings);
  const model = provider === 'zhipu' ? ZHIPU_MODEL : (config?.model || providerDefaultModel(provider));
  const apiUrl = providerChatCompletionsUrl(provider, config?.baseUrl);
  const glossaryPrompt = glossaryConfig?.prompt || '';
  const maxTerms = glossaryConfig?.maxTerms ?? 200;
  const fetchTimeoutMs = glossaryConfig?.fetchTimeoutMs ?? 55_000;

  const body = buildRequestBody({
    model,
    config: {
      ...config,
      thinking: 'disabled',
      temperature: glossaryConfig?.temperature ?? 0.1,
      maxOutputTokens: Math.max(config?.maxOutputTokens || 0, 4096),
    },
    glossaryMode: true,
    provider,
    messages: [
      { role: 'system', content: glossaryPrompt },
      { role: 'user', content: compressedText },
    ],
  });

  await debugLog('info', 'glossary', `${provider} glossary extraction request`, {
    model,
    chars: compressedText.length,
    fetchTimeoutMs,
  });

  const t0 = Date.now();
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), fetchTimeoutMs);

  let resp;
  let json;
  try {
    resp = await fetch(apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    json = await parseJsonResponse(resp, provider);
  } catch (err) {
    clearTimeout(abortTimer);
    const reason = err.name === 'AbortError' ? `fetch timeout (${fetchTimeoutMs}ms)` : 'network error';
    await debugLog('error', 'glossary', `${provider} glossary extraction failed (${reason})`, {
      error: err.message,
      elapsed: Date.now() - t0,
    });
    return { glossary: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, _diag: `${reason}: ${err.message}` };
  }
  clearTimeout(abortTimer);

  const usage = usageFromResponse(json);
  const ms = Date.now() - t0;

  if (!resp.ok) {
    const errMsg = json?.error?.message || `HTTP ${resp.status}`;
    await debugLog('error', 'glossary', `${provider} glossary extraction failed (API)`, { status: resp.status, error: errMsg, elapsed: ms });
    return { glossary: [], usage, _diag: `API error ${resp.status}: ${errMsg}` };
  }

  const rawText = json?.choices?.[0]?.message?.content || '';
  let jsonStr = rawText.trim();
  const fenceMatch = jsonStr.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (fenceMatch) {
    jsonStr = fenceMatch[1].trim();
  } else {
    const firstBracket = jsonStr.search(/[\[{]/);
    const lastBracket = Math.max(jsonStr.lastIndexOf(']'), jsonStr.lastIndexOf('}'));
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      jsonStr = jsonStr.slice(firstBracket, lastBracket + 1);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    await debugLog('warn', 'glossary', `${provider} glossary JSON parse failed`, {
      error: err.message,
      preview: rawText.slice(0, 500),
    });
    return { glossary: [], usage, _diag: `JSON parse error: ${err.message}, preview: ${rawText.slice(0, 300)}` };
  }

  let entries;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const arrKey = Object.keys(parsed).find(k => Array.isArray(parsed[k]));
    entries = arrKey ? parsed[arrKey] : null;
  }

  if (!entries) {
    return { glossary: [], usage, _diag: `no array in response (rawText first 500): ${rawText.slice(0, 500)}` };
  }

  const glossary = entries
    .filter(e => e && typeof e.source === 'string' && typeof e.target === 'string' && e.source && e.target)
    .slice(0, maxTerms);

  await debugLog('info', 'glossary', `${provider} glossary extraction done`, {
    totalEntries: entries.length,
    validTerms: glossary.length,
    elapsed: ms,
  });

  return { glossary, usage };
}

export async function translateDeepSeekBatch(texts, settings, glossary, fixedGlossary) {
  if (!texts?.length) return { translations: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, hadMismatch: false };
  const out = new Array(texts.length);
  const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let hadMismatch = false;
  const chunks = packChunks(texts);
  for (const { start, end } of chunks) {
    const slice = texts.slice(start, end);
    const result = await translateChunk(slice, settings, glossary, fixedGlossary);
    for (let j = 0; j < result.parts.length; j++) out[start + j] = result.parts[j];
    usage.inputTokens += result.usage.inputTokens;
    usage.outputTokens += result.usage.outputTokens;
    usage.cachedTokens += result.usage.cachedTokens || 0;
    if (result.hadMismatch) hadMismatch = true;
  }
  return { translations: out, usage, hadMismatch };
}

async function translateChunk(texts, settings, glossary, fixedGlossary) {
  const provider = providerFromSettings(settings);
  const apiKey = getOpenAICompatibleApiKey(settings);
  const config = getOpenAICompatibleConfig(settings) || {};
  const model = provider === 'zhipu' ? ZHIPU_MODEL : (config.model || providerDefaultModel(provider));
  const apiUrl = providerChatCompletionsUrl(provider, config.baseUrl);

  const useSeqMarkers = texts.length > 1;
  const markedTexts = useSeqMarkers
    ? texts.map((t, i) => `«${i + 1}» ${t}`)
    : texts;
  const joined = markedTexts.join(DELIMITER);
  const effectiveSystem = buildEffectiveSystemInstruction(
    config.systemInstruction,
    texts,
    joined,
    glossary,
    fixedGlossary,
  );

  const body = buildRequestBody({
    model,
    config,
    provider,
    messages: [
      { role: 'system', content: effectiveSystem },
      { role: 'user', content: joined },
    ],
  });

  await debugLog('info', 'api', `${provider} request`, {
    model,
    thinking: body.thinking?.type || null,
    reasoningEffort: body.reasoning_effort || null,
    segments: texts.length,
    chars: joined.length,
    fetchTimeoutMs: config.fetchTimeoutMs || DEFAULT_FETCH_TIMEOUT_MS,
  });

  const t0 = Date.now();
  const maxRetries = typeof settings?.maxRetries === 'number' ? settings.maxRetries : 3;
  const { resp, json } = await fetchWithRetry(body, apiKey, {
    maxRetries,
    apiUrl,
    fetchTimeoutMs: config.fetchTimeoutMs || DEFAULT_FETCH_TIMEOUT_MS,
    provider,
  });
  const ms = Date.now() - t0;

  if (!resp.ok) {
    const msg = json?.error?.message || `HTTP ${resp.status}`;
    await debugLog('error', 'api', `${provider} error`, { status: resp.status, elapsed: ms, error: msg });
    throw new Error(msg);
  }

  const choice = json?.choices?.[0];
  const message = choice?.message;
  const text = typeof message?.content === 'string' ? message.content : '';
  const finishReason = choice?.finish_reason || 'unknown';
  if (!choice) {
    await debugLog('error', 'api', `${provider} missing choice`, { elapsed: ms });
    throw new Error(`${providerLabel(provider)} 返回的 choices 为空，无法确认翻译是否完整。`);
  }

  // OpenAI-compatible providers use "stop" for a complete response. "length"
  // and every other finish reason are rejected even when partial text exists.
  if (finishReason !== 'stop') {
    await debugLog('error', 'api', `${provider} incomplete response rejected`, {
      elapsed: ms, finishReason, textLength: text.length,
    });
    const reasonMessages = {
      length: `${providerLabel(provider)} 输出达到 max_tokens 上限并被截断，已拒绝使用不完整译文。请提高上限或减小批次。`,
      content_filter: `${providerLabel(provider)} 的内容过滤器中止了输出，已拒绝使用不完整译文。`,
      tool_calls: `${providerLabel(provider)} 返回了 tool_calls 而非完整译文，已拒绝使用该响应。`,
    };
    throw new Error(reasonMessages[finishReason]
      || `${providerLabel(provider)} 未正常完成输出（finish_reason: ${finishReason}），已拒绝使用可能不完整的译文。`);
  }

  if (!text) {
    await debugLog('error', 'api', `${provider} empty response`, { elapsed: ms, finishReason, choice });
    throw new Error(`${providerLabel(provider)} 正常结束但返回空内容，已拒绝使用该译文。`);
  }

  const chunkUsage = usageFromResponse(json);
  await debugLog('info', 'api', `${provider} response`, {
    elapsed: ms,
    segments: texts.length,
    inputTokens: chunkUsage.inputTokens,
    outputTokens: chunkUsage.outputTokens,
    cachedTokens: chunkUsage.cachedTokens,
    finishReason,
  });

  const parsed = parseSequencedTranslation(text, texts.length, DELIMITER);
  if (!parsed.ok) {
    await debugLog('warn', 'api', `${provider} segment protocol invalid — fallback to per-segment`, {
      expected: texts.length,
      reason: parsed.reason,
      details: parsed,
      elapsed: ms,
    });
    if (texts.length === 1) {
      throw new Error(`${providerLabel(provider)} 单段响应无效（${parsed.reason}）。`);
    }
    const aligned = [];
    const aggUsage = { ...chunkUsage };
    const tFallback0 = Date.now();
    for (let fi = 0; fi < texts.length; fi++) {
      const tSeg0 = Date.now();
      const r = await translateChunk([texts[fi]], settings, glossary, fixedGlossary);
      await debugLog('info', 'api', `${provider} fallback segment ${fi + 1}/${texts.length}`, { elapsed: Date.now() - tSeg0 });
      aligned.push(r.parts[0] || '');
      aggUsage.inputTokens += r.usage.inputTokens;
      aggUsage.outputTokens += r.usage.outputTokens;
      aggUsage.cachedTokens += r.usage.cachedTokens || 0;
    }
    await debugLog('warn', 'api', `${provider} fallback complete`, {
      segments: texts.length,
      fallbackElapsed: Date.now() - tFallback0,
      originalElapsed: ms,
    });
    return { parts: aligned, usage: aggUsage, hadMismatch: true };
  }

  if (parsed.reordered || parsed.recoveredDelimiter) {
    await debugLog('info', 'api', `${provider} segment protocol recovered`, {
      reordered: parsed.reordered,
      recoveredDelimiter: parsed.recoveredDelimiter,
      segments: texts.length,
    });
  }
  return { parts: parsed.parts, usage: chunkUsage, hadMismatch: false };
}
