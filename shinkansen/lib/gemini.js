// gemini.js — Google Gemini REST API 封裝
// 支援批次翻譯、Service Tier (Flex/Standard/Priority)、除錯 Log。
// v0.69: 新增 extractGlossary() 術語表擷取功能。

import { debugLog } from './logger.js';
import { DEFAULT_UNITS_PER_BATCH, DEFAULT_CHARS_PER_BATCH } from './constants.js';
import { parseSequencedTranslation } from './segment-protocol.js';

export const DELIMITER = '\n<<<SHINKANSEN_SEP>>>\n';
// v0.37 起改為「段數 + 字元預算」雙門檻（雙重保險層 — content.js 已先打包過）
// 數值與 content-ns.js SK.DEFAULT_UNITS/CHARS_PER_BATCH 一致，統一來源見 lib/constants.js
const MAX_UNITS_PER_CHUNK = DEFAULT_UNITS_PER_BATCH;
const MAX_CHARS_PER_CHUNK = DEFAULT_CHARS_PER_BATCH;
const MAX_BACKOFF_MS = 8000;
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

function normalizeGeminiBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim() || DEFAULT_GEMINI_BASE_URL;
  return raw.replace(/\/+$/, '');
}

export function buildGeminiGenerateContentUrl(baseUrl, model, apiKey) {
  const normalized = normalizeGeminiBaseUrl(baseUrl);
  return `${normalized}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
}

export function buildGeminiModelsUrl(baseUrl, apiKey) {
  const normalized = normalizeGeminiBaseUrl(baseUrl);
  return `${normalized}/models?key=${encodeURIComponent(apiKey)}`;
}

/**
 * Greedy 打包：對 texts 陣列用字元預算 + 段數上限雙門檻切成連續子批次，
 * 回傳「起始 index 陣列」讓呼叫端可以對齊結果。
 */
export function packChunks(texts) {
  const batches = [];
  let cur = null;
  const flush = () => { if (cur && cur.end > cur.start) batches.push(cur); cur = null; };
  for (let i = 0; i < texts.length; i++) {
    const len = (texts[i] || '').length;
    if (len > MAX_CHARS_PER_CHUNK) {
      flush();
      batches.push({ start: i, end: i + 1 });
      continue;
    }
    if (cur && (cur.chars + len > MAX_CHARS_PER_CHUNK || (cur.end - cur.start) >= MAX_UNITS_PER_CHUNK)) {
      flush();
    }
    if (!cur) cur = { start: i, end: i, chars: 0 };
    cur.end = i + 1;
    cur.chars += len;
  }
  flush();
  return batches;
}

/** 自訂錯誤:RPD 每日配額用盡,不應該被重試。 */
export class DailyQuotaExceededError extends Error {
  constructor(message) {
    super(message);
    this.name = 'DailyQuotaExceededError';
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 從 Gemini 429 的 response body 找出爆掉的維度(RPM/TPM/RPD)。
 * 若找不到明確線索回傳 null。
 */
function extractQuotaDimension(json) {
  const details = json?.error?.details;
  if (!Array.isArray(details)) return null;
  for (const d of details) {
    const metric = d?.quotaMetric || d?.metric || '';
    const id = d?.quotaId || '';
    const haystack = `${metric} ${id}`.toLowerCase();
    if (haystack.includes('perday') || haystack.includes('_day')) return 'RPD';
    if (haystack.includes('tokens') && haystack.includes('minute')) return 'TPM';
    if (haystack.includes('requests') && haystack.includes('minute')) return 'RPM';
  }
  return null;
}

/**
 * fetch Gemini API,帶 429 退避重試。
 * - 收到 429 → 讀 Retry-After header(秒數)等待後重試
 * - Retry-After 沒給 → 指數退避 2^n * 500ms(上限 8s)
 * - 爆的是 RPD → 丟 DailyQuotaExceededError,不 retry
 * - 重試次數超過 maxRetries → 丟原錯誤
 */
async function fetchWithRetry(url, body, { maxRetries = 3 } = {}) {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    let resp;
    try {
      resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch (err) {
      await debugLog('error', 'api', 'gemini fetch network error', { error: err.message, attempt });
      if (attempt >= maxRetries) throw new Error('网络错误：' + err.message);
      await sleep(Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, attempt)));
      attempt += 1;
      continue;
    }

    // v0.84: 5xx 伺服器錯誤也重試（Gemini 偶爾回 500/503 服務暫時不可用）
    if (resp.status >= 500 && resp.status < 600) {
      await debugLog('warn', 'api', `gemini ${resp.status} server error`, { status: resp.status, attempt });
      if (attempt >= maxRetries) {
        let errMsg = `HTTP ${resp.status}`;
        try { const j = await resp.json(); errMsg = j?.error?.message || errMsg; } catch { /* noop */ }
        throw new Error(errMsg);
      }
      await sleep(Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, attempt)));
      attempt += 1;
      continue;
    }

    if (resp.status !== 429) return resp;

    // 429 處理
    let bodyJson = null;
    try { bodyJson = await resp.clone().json(); } catch { /* noop */ }
    const dim = extractQuotaDimension(bodyJson);
    const retryAfterHeader = resp.headers.get('retry-after');
    const retryAfterSec = retryAfterHeader ? parseInt(retryAfterHeader, 10) : NaN;

    await debugLog('warn', 'api', 'gemini 429 rate limit', {
      dimension: dim,
      retryAfter: retryAfterHeader,
      attempt,
      error: bodyJson?.error?.message,
    });

    if (dim === 'RPD') {
      throw new DailyQuotaExceededError('今日 Gemini API 配额已用尽（RPD 达上限），请明天再试或升级付费层级。');
    }

    if (attempt >= maxRetries) {
      const msg = bodyJson?.error?.message || `HTTP 429(${dim || '未知維度'})`;
      throw new Error(msg);
    }

    const waitMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? retryAfterSec * 1000 + 100
      : Math.min(MAX_BACKOFF_MS, 500 * Math.pow(2, attempt));
    await sleep(waitMs);
    attempt += 1;
  }
}

/**
 * v0.69: 術語表擷取 — 從壓縮過的文章摘要中提取專有名詞對照表。
 * v0.70: 改為直接 fetch + AbortController（不走 fetchWithRetry），
 *        因為術語表是 best-effort，不需要重試，且必須在有限時間內回應。
 *
 * @param {string} compressedText 壓縮後的文章摘要（headings + 每段首句等）
 * @param {object} settings 完整設定
 * @returns {Promise<{ glossary: Array<{source:string, target:string, type:string}>, usage: {inputTokens:number, outputTokens:number, cachedTokens:number} }>}
 *
 * 失敗（包含 JSON 格式錯誤、逾時）一律回傳空陣列 + usage，由上層 fallback。
 */
export async function extractGlossary(compressedText, settings) {
  const { apiKey, geminiConfig, glossary: glossaryConfig } = settings;
  const {
    model,
    serviceTier,
    topP,
    topK,
    maxOutputTokens,
  } = geminiConfig;

  const glossaryPrompt = glossaryConfig?.prompt || '';
  const glossaryTemperature = glossaryConfig?.temperature ?? 0.1;
  const maxTerms = glossaryConfig?.maxTerms ?? 200;
  // v0.70: fetch 層級的 timeout — Structured Output 對大輸入可能需要 30–60 秒
  const fetchTimeoutMs = glossaryConfig?.fetchTimeoutMs ?? 55_000;

  // v0.72: 保底至少 4096，作為額外防線。
  const glossaryMaxOutput = Math.max(maxOutputTokens || 0, 4096);

  const body = {
    contents: [{ role: 'user', parts: [{ text: compressedText }] }],
    systemInstruction: { parts: [{ text: glossaryPrompt }] },
    generationConfig: {
      temperature: glossaryTemperature,
      topP,
      topK,
      maxOutputTokens: glossaryMaxOutput,
      // v0.74: 關閉思考功能，避免思考 token 吃掉 maxOutputTokens 額度。
      thinkingConfig: { thinkingBudget: 0 },
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
    ],
  };

  if (serviceTier && serviceTier !== 'DEFAULT') {
    body.service_tier = serviceTier.toLowerCase();
  }

  const url = buildGeminiGenerateContentUrl(geminiConfig?.baseUrl, model, apiKey);

  await debugLog('info', 'glossary', 'glossary extraction request', { model, chars: compressedText.length, fetchTimeoutMs, maxOutputTokens: glossaryMaxOutput, settingsMaxOutput: maxOutputTokens });

  const t0 = Date.now();

  // v0.70: 直接 fetch + AbortController，不走 fetchWithRetry。
  // 術語表是 best-effort：要嘛一次成功，要嘛放棄。不值得 retry 燒時間。
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), fetchTimeoutMs);
  let resp;
  try {
    resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(abortTimer);
    const reason = err.name === 'AbortError' ? `fetch timeout (${fetchTimeoutMs}ms)` : 'network error';
    await debugLog('error', 'glossary', `glossary extraction failed (${reason})`, { error: err.message, elapsed: Date.now() - t0 });
    return { glossary: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, _diag: `${reason}: ${err.message}` };
  }
  clearTimeout(abortTimer);

  let json;
  try {
    json = await resp.json();
  } catch (parseErr) {
    await debugLog('error', 'glossary', 'glossary response body parse failed', { status: resp.status, error: parseErr.message });
    return { glossary: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, _diag: `resp.json() failed: ${parseErr.message}` };
  }
  const ms = Date.now() - t0;
  const meta = json?.usageMetadata || {};
  const usage = {
    inputTokens: meta.promptTokenCount || 0,
    outputTokens: meta.candidatesTokenCount || 0,
    cachedTokens: meta.cachedContentTokenCount || 0,
  };

  if (!resp.ok) {
    const errMsg = json?.error?.message || `HTTP ${resp.status}`;
    await debugLog('error', 'glossary', 'glossary extraction failed (API)', { status: resp.status, error: errMsg, elapsed: ms });
    // v0.70: 回傳 _diag 供 content.js 顯示，方便從頁面 console 看到錯誤原因
    return { glossary: [], usage, _diag: `API error ${resp.status}: ${errMsg}` };
  }

  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const finishReason = json?.candidates?.[0]?.finishReason || 'unknown';
  await debugLog('info', 'glossary', 'glossary extraction response', {
    elapsed: ms, usage: meta, rawChars: rawText.length, finishReason,
  });

  // v0.72: 不用 responseMimeType 後，模型可能在 JSON 前後附帶說明文字
  // 或用 ```json ... ``` code fence 包裹。需要先提取 JSON 部分再 parse。
  let jsonStr = rawText.trim();

  // 移除 markdown code fence（```json ... ``` 或 ``` ... ```）
  const fenceMatch = jsonStr.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (fenceMatch) {
    jsonStr = fenceMatch[1].trim();
  } else {
    // 找第一個 [ 或 { 到最後一個 ] 或 } 之間的內容
    const firstBracket = jsonStr.search(/[\[{]/);
    const lastBracket = Math.max(jsonStr.lastIndexOf(']'), jsonStr.lastIndexOf('}'));
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      jsonStr = jsonStr.slice(firstBracket, lastBracket + 1);
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (parseErr) {
    await debugLog('warn', 'glossary', 'glossary JSON parse failed', {
      error: parseErr.message, finishReason,
      preview: rawText.slice(0, 500),
    });
    return { glossary: [], usage, _diag: `JSON parse error (finishReason=${finishReason}): ${parseErr.message}, preview: ${rawText.slice(0, 300)}` };
  }

  // 從各種可能的 JSON 結構中找出術語陣列
  let entries;
  if (Array.isArray(parsed)) {
    entries = parsed;
  } else if (parsed && typeof parsed === 'object') {
    // 找第一個值是 array 的 key（模型可能用 "terms"、"glossary"、"entries" 等任何 key）
    const arrKey = Object.keys(parsed).find(k => Array.isArray(parsed[k]));
    entries = arrKey ? parsed[arrKey] : null;
  }

  if (!entries) {
    await debugLog('warn', 'glossary', 'glossary result: no array found in response', {
      type: typeof parsed,
      keys: parsed ? Object.keys(parsed).slice(0, 5) : [],
    });
    return { glossary: [], usage, _diag: `no array in response (rawText first 500): ${rawText.slice(0, 500)}` };
  }

  if (entries.length === 0) {
    return { glossary: [], usage, _diag: `entries array is empty (rawText first 500): ${rawText.slice(0, 500)}` };
  }

  // 過濾有效 entry 並截斷到 maxTerms
  const glossary = entries
    .filter(e => e && typeof e.source === 'string' && typeof e.target === 'string' && e.source && e.target)
    .slice(0, maxTerms);

  // v0.75 診斷：若有 entries 但全被過濾掉，回傳前幾筆的結構讓 content.js 能看到
  if (entries.length > 0 && glossary.length === 0) {
    const sampleDiag = JSON.stringify(entries.slice(0, 3)).slice(0, 500);
    return { glossary: [], usage, _diag: `entries=${entries.length} but 0 valid (missing source/target?). samples: ${sampleDiag}` };
  }

  await debugLog('info', 'glossary', 'glossary extraction done', {
    totalEntries: entries.length, validTerms: glossary.length, elapsed: ms, finishReason,
  });

  return { glossary, usage };
}

/**
 * 組合最終的 system instruction。
 * 基礎翻譯指令 → 多段分隔符規則 → 段內換行規則 → 佔位符規則 → 術語表（最後）。
 * 順序很重要：行為規則緊跟基礎指令，術語表是「參考資料」放末端。
 *
 * @param {string} baseSystem 使用者設定的基礎 system instruction
 * @param {string[]} texts 本批原文陣列
 * @param {string} joined 已用 DELIMITER join 過的完整文字
 * @param {Array<{source:string, target:string}>} [glossary] 可選的自動擷取術語對照表
 * @param {Array<{source:string, target:string}>} [fixedGlossary] 可選的使用者固定術語表（優先級高於 glossary）
 * @returns {string} 完整的 effectiveSystem
 */
export function buildEffectiveSystemInstruction(baseSystem, texts, joined, glossary, fixedGlossary) {
  const parts = [baseSystem];

  // 多段翻譯分隔符與序號規則
  if (texts.length > 1) {
    parts.push(
      `额外规则（多段翻译分隔符与序号，极重要）:\n本批次包含 ${texts.length} 段文字。每段开头有序号标记 «N»（N 为 1 到 ${texts.length}），段与段之间以分隔符 <<<SHINKANSEN_SEP>>> 隔开。\n你的输出必须：\n- 每段译文开头也加上对应的序号标记 «N»（N 与输入的序号一一对应）\n- 段与段之间用完全相同的分隔符 <<<SHINKANSEN_SEP>>> 隔开\n- 恰好输出 ${texts.length} 段译文和 ${texts.length - 1} 个分隔符\n- 不可合并段落、不可省略分隔符、不可增减段数`
    );
  }

  // 段內換行保留規則
  if (texts.some(t => t && t.indexOf('\n') !== -1)) {
    parts.push(
      '额外规则（段落分隔）:\n输入中可能含有段内换行符 \\n（例如 "第一段\\n\\n第二段"），代表原文有对应的段落或行分隔（通常是 <br> 或 <br><br>）。翻译时必须在对应位置原样保留 \\n 字符——译文段落数与输入段落数一致，连续两个 \\n 也要保留两个。不可把段落合并成一行，也不可把空白行多塞或少塞。'
    );
  }

  // 佔位符保留規則
  if (joined.indexOf('\u27E6') !== -1) {
    parts.push(
      '额外规则（极重要，处理占位符标记）:\n⟦N⟧…⟦/N⟧ 与 ⟦*N⟧ 是 DOM 结构标记。输出中的标记 token、半角 ASCII 编号、嵌套关系和出现顺序必须与输入完全一致，不得新增、删除、改写或全角化。配对标记内部文字照常翻译；自闭合标记代表不可翻译区块，只原样保留标记。'
    );
    /* v1.0.1 旧版长示例保留在源码注释中，避免继续作为每批 prompt 重复计费。
    parts.push(
      '额外规则（极重要，处理占位符标记）:\n输入中可能含有两种占位符标记，都是用来保留原文结构，必须原样保留、不可翻译、不可省略、不可改写、不可新增、不可重排。占位符里的数字、斜线、星号 **必须是半角 ASCII 字符**（0-9、/、*），绝对不可改成全角（０-９、／、＊），否则程序无法配对会整段崩坏。\n\n（A）配对型 ⟦数字⟧…⟦/数字⟧（例如 ⟦0⟧Tokugawa Ieyasu⟦/0⟧)：\n- 把标记视为透明外壳。外壳“内部”的文字跟外壳“外部”的文字一样，全部都要翻译成简体中文。\n- ⟦数字⟧ 与 ⟦/数字⟧ 两个标记本身原样保留，数字不变。\n- **配对型可以嵌套**（例如 ⟦0⟧may incorporate text from a ⟦1⟧large language model⟦/1⟧, which is ...⟦/0⟧）。嵌套代表原文是 `<b>text <a>link</a> more text</b>` 这类嵌套结构。翻译时必须**同时**保留外层与内层两组标记、不可扁平化成单层、不可交换顺序、不可遗漏任何一层。外层与内层的内部文字全部要翻成简体中文。\n\n（B）自闭合 ⟦*数字⟧（例如 ⟦*5⟧)：\n- 这是“原子保留”位置记号，代表原文里有一段不可翻译的小区块（例如维基百科脚注参照 [2])。\n- 整个 ⟦*数字⟧ token 原样保留，不可拆开、不可翻译、不可省略，数字不变。\n- 它的位置代表那段内容应该插在译文的哪里。\n\n具体示例 1（单层）：\n输入： ⟦0⟧Tokugawa Ieyasu⟦/0⟧ won the ⟦1⟧Battle of Sekigahara⟦/1⟧ in 1600.⟦*2⟧\n正确输出： ⟦0⟧德川家康⟦/0⟧于 1600 年赢得⟦1⟧关原之战⟦/1⟧。⟦*2⟧\n错误输出 1： ⟦0⟧Tokugawa Ieyasu⟦/0⟧于 1600 年赢得⟦1⟧Battle of Sekigahara⟦/1⟧。⟦*2⟧（配对型内部英文没翻）\n错误输出 2： ⟦0⟧德川家康⟦/0⟧于 1600 年赢得⟦1⟧关原之战⟦/1⟧。[2]（自闭合 ⟦*2⟧ 被擅自还原成 [2])\n\n具体示例 2（嵌套）：\n输入： This article ⟦0⟧may incorporate text from a ⟦1⟧large language model⟦/1⟧, which is ⟦2⟧prohibited in Wikipedia articles⟦/2⟧⟦/0⟧.\n正确输出： 本条目⟦0⟧可能包含来自⟦1⟧大型语言模型⟦/1⟧的文字，这在⟦2⟧维基百科条目中是被禁止的⟦/2⟧⟦/0⟧。\n错误输出 3： 本条目可能包含来自⟦1⟧大型语言模型⟦/1⟧的文字，这在⟦2⟧维基百科条目中是被禁止的⟦/2⟧。（外层 ⟦0⟧…⟦/0⟧ 被扁平化丢掉）'
    );
    */
  }

  // 自動擷取術語對照表
  if (glossary && glossary.length > 0) {
    const lines = glossary.map(e => `${e.source} → ${e.target}`).join('\n');
    parts.push(
      '以下是本篇文章的术语对照表，遇到这些原文一律使用指定译名，不可自行改写，也不需加注英文原文：\n' + lines
    );
  }

  // v1.0.29: 使用者固定術語表（優先級最高，放在最末端讓 LLM 給予最高權重）
  if (fixedGlossary && fixedGlossary.length > 0) {
    const lines = fixedGlossary.map(e => `${e.source} → ${e.target}`).join('\n');
    parts.push(
      '以下是用户指定的固定术语表，优先级高于上方所有术语对照。遇到这些原文一律使用指定译名，不可自行改写，也不需加注英文原文：\n' + lines
    );
  }

  return parts.join('\n\n');
}

/**
 * 批次翻譯文字陣列（會自動切成多批送出）。
 * @param {string[]} texts 原文陣列
 * @param {object} settings 完整設定
 * @param {Array<{source:string, target:string}>} [glossary] 可選的術語對照表（v0.69）
 * @param {Array<{source:string, target:string}>} [fixedGlossary] 可選的使用者固定術語表（v1.0.29）
 * @returns {Promise<{ translations: string[], usage: { inputTokens: number, outputTokens: number, cachedTokens: number } }>}
 *
 * 註：`cachedTokens` 來自 Gemini API 回應的 `usageMetadata.cachedContentTokenCount`，
 * 代表本次輸入中被 Gemini implicit context cache 命中的 token 數。
 * 命中的部分 Gemini 會以全價 25% 計費（2.5 系列 Flash/Pro 預設開啟 implicit cache，
 * 命中條件是 prompt 前綴穩定且達到最低門檻：Flash ~1024、Pro ~2048）。
 * 這個數字跟 `lib/cache.js` 的本地 `tc_<sha1>` 翻譯快取是不同概念 ——
 * 本地快取命中的段落根本不會送 API，而 implicit cache 命中的段落有送 API
 * 但前綴（system prompt 那一大段）被 Gemini 內部 cache 省下。
 */
export async function translateBatch(texts, settings, glossary, fixedGlossary) {
  if (!texts?.length) return { translations: [], usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 }, hadMismatch: false };
  const out = new Array(texts.length);
  const usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
  let hadMismatch = false; // v0.94: 追蹤本批是否有 segment mismatch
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
  if (!texts?.length) return [];
  const { apiKey, geminiConfig } = settings;
  const {
    model,
    serviceTier,
    temperature,
    topP,
    topK,
    maxOutputTokens,
    systemInstruction,
  } = geminiConfig;

  // v0.89: 多段時加序號標記，幫助模型追蹤段數，降低 segment mismatch 機率
  // 格式：«1» text1 <<<SHINKANSEN_SEP>>> «2» text2 ...
  // 使用 «» 而非 [] 避免跟原文的引註 [3] 或佔位符 ⟦⟧ 衝突。
  // parse 時會用 regex 移除每段開頭的 «N» 前綴，不會洩漏到 DOM。
  const useSeqMarkers = texts.length > 1;
  const markedTexts = useSeqMarkers
    ? texts.map((t, i) => `«${i + 1}» ${t}`)
    : texts;
  const joined = markedTexts.join(DELIMITER);

  // 若本批文字含 ⟦…⟧ 佔位符（content.js 為了保留連結 / 樣式而注入的）,
  // 在 systemInstruction 後面追加一條規則，要求 LLM 原樣保留這些標記。
  //
  // v0.71: 建構順序很重要——行為規則（換行、佔位符）必須緊跟在基礎翻譯指令後面，
  // 術語表是「參考資料」放最後。若術語表夾在中間會稀釋 LLM 對佔位符規則的注意力，
  // 導致 ⟦*N⟧ 標記洩漏到譯文裡（v0.70 的 bug）。
  const effectiveSystem = buildEffectiveSystemInstruction(systemInstruction, texts, joined, glossary, fixedGlossary);

  const body = {
    contents: [{ role: 'user', parts: [{ text: joined }] }],
    systemInstruction: { parts: [{ text: effectiveSystem }] },
    generationConfig: {
      temperature,
      topP,
      topK,
      maxOutputTokens,
      // 關閉思考功能，避免思考 token 吃掉 maxOutputTokens 額度。
      thinkingConfig: { thinkingBudget: 0 },
    },
    safetySettings: [
      { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
      { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
    ],
  };

  // 只有在使用者明確選擇 flex/standard/priority 時才送 service_tier。
  // 若為 'DEFAULT' 或空值則完全不送此欄位，避免舊模型拒絕。
  // 注意：REST API 欄位名稱用 snake_case（service_tier），值用小寫（flex）,
  // 對應 Google 官方 REST 範例與 JS SDK 慣例。
  if (serviceTier && serviceTier !== 'DEFAULT') {
    body.service_tier = serviceTier.toLowerCase(); // "flex" / "standard" / "priority"
  }

  const url = buildGeminiGenerateContentUrl(geminiConfig?.baseUrl, model, apiKey);

  await debugLog('info', 'api', 'gemini request', { model, serviceTier, segments: texts.length, chars: joined.length });

  const t0 = Date.now();
  const maxRetries = typeof settings?.maxRetries === 'number' ? settings.maxRetries : 3;
  const resp = await fetchWithRetry(url, body, { maxRetries });

  // v0.84: resp.json() 加 try-catch。API 回傳非 JSON 時（HTML 錯誤頁、空回應、
  // CDN 擋下的 502 HTML 頁面等）原本會直接 crash，現在包成可讀的錯誤訊息。
  let json;
  try {
    json = await resp.json();
  } catch (parseErr) {
    const ms = Date.now() - t0;
    // 嘗試讀 raw text 取前 200 字元作為診斷線索
    let rawPreview = '';
    try { rawPreview = await resp.clone().text().then(t => t.slice(0, 200)); } catch { /* noop */ }
    await debugLog('error', 'api', 'gemini response body is not JSON', {
      status: resp.status, elapsed: ms, parseError: parseErr.message, rawPreview,
    });
    throw new Error(`Gemini API 响应格式异常（非 JSON）：HTTP ${resp.status}。${rawPreview ? '响应前 200 字符：' + rawPreview : ''}`);
  }
  const ms = Date.now() - t0;

  if (!resp.ok) {
    await debugLog('error', 'api', 'gemini error', { status: resp.status, elapsed: ms, error: json?.error?.message });
    const msg = json?.error?.message || `HTTP ${resp.status}`;
    throw new Error(msg);
  }

  // v0.84: candidates 結構驗證。API 可能回傳空 candidates（被安全過濾器擋掉、
  // 模型拒絕回應、promptFeedback.blockReason 不為空等情況）。
  const candidate = json?.candidates?.[0];
  const finishReason = candidate?.finishReason || 'unknown';
  const text = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts.map(part => typeof part?.text === 'string' ? part.text : '').join('')
    : '';

  // 檢查 promptFeedback（整個 prompt 被擋的情況，candidates 會是空陣列）
  const blockReason = json?.promptFeedback?.blockReason;
  if (blockReason) {
    await debugLog('error', 'api', 'gemini prompt blocked', { blockReason, elapsed: ms });
    throw new Error(`Gemini 拒绝处理此请求（promptFeedback.blockReason: ${blockReason}）。可能是安全过滤器误判，请尝试缩短段落或调整内容。`);
  }

  // candidates 為空時，先給出結構層級的可讀錯誤。
  if (!candidate) {
    await debugLog('error', 'api', 'gemini empty candidates', {
      elapsed: ms, finishReason,
      candidatesLength: json?.candidates?.length || 0,
      promptFeedback: json?.promptFeedback,
    });
    throw new Error('Gemini 返回空 candidates，无法确认翻译是否完整。');
  }

  // 有文字也不能掩蓋截斷或安全過濾。只接受明確 STOP；否則若把部分
  // 輸出注入並寫入快取，後續會一直命中不完整譯文。
  if (finishReason !== 'STOP') {
    await debugLog('error', 'api', 'gemini incomplete response rejected', {
      finishReason, elapsed: ms, textLength: text.length,
    });
    const reasonMessages = {
      SAFETY: '内容被 Gemini 安全过滤器拦下，已拒绝使用可能不完整的译文。',
      RECITATION: 'Gemini 的 recitation filter 中止了输出，已拒绝使用不完整译文。',
      MAX_TOKENS: 'Gemini 输出达到 maxOutputTokens 上限并被截断，已拒绝使用不完整译文。请提高上限或减小批次。',
      OTHER: 'Gemini 未正常完成输出（finishReason: OTHER），已拒绝使用该译文。',
    };
    throw new Error(reasonMessages[finishReason]
      || `Gemini 未正常完成输出（finishReason: ${finishReason}），已拒绝使用可能不完整的译文。`);
  }

  if (!text) {
    await debugLog('error', 'api', 'gemini empty response text', { elapsed: ms, finishReason });
    throw new Error('Gemini 正常结束但返回空内容，已拒绝使用该译文。');
  }

  const meta = json?.usageMetadata || {};
  const chunkUsage = {
    inputTokens: meta.promptTokenCount || 0,
    outputTokens: meta.candidatesTokenCount || 0,
    // Gemini 2.5+ implicit context caching 命中的 token 數（輸入 tokens 的子集）。
    // 未命中或舊模型時欄位不會出現，用 || 0 防呆。
    cachedTokens: meta.cachedContentTokenCount || 0,
  };
  await debugLog('info', 'api', 'gemini response', {
    elapsed: ms,
    segments: texts.length,
    inputTokens: chunkUsage.inputTokens,
    outputTokens: chunkUsage.outputTokens,
    cachedTokens: chunkUsage.cachedTokens,
    finishReason,
  });

  const parsed = parseSequencedTranslation(text, texts.length, DELIMITER);
  // 多段協定任何不完整/歧義都 fallback。若只是 delimiter 被模型丟掉、但
  // «N» 完整，parser 會直接恢復，不浪費逐段重發的 tokens。
  if (!parsed.ok) {
    await debugLog('warn', 'api', 'segment protocol invalid — fallback to per-segment', {
      expected: texts.length, reason: parsed.reason, details: parsed, elapsed: ms,
    });
    if (texts.length === 1) {
      throw new Error(`Gemini 单段响应无效（${parsed.reason}）。`);
    }
    // 逐段 fallback：每段都會真的再打一次 API，需累加 usage
    // 注意：此時原本這一批的 chunkUsage 已經付過錢了，但結果沒法對齊要丟掉，
    // 所以還是要算進總成本裡。
    const aligned = [];
    const aggUsage = { ...chunkUsage };
    const tFallback0 = Date.now();
    for (let fi = 0; fi < texts.length; fi++) {
      const tSeg0 = Date.now();
      const r = await translateChunk([texts[fi]], settings, glossary, fixedGlossary);
      await debugLog('info', 'api', `fallback segment ${fi + 1}/${texts.length}`, { elapsed: Date.now() - tSeg0 });
      aligned.push(r.parts[0] || '');
      aggUsage.inputTokens += r.usage.inputTokens;
      aggUsage.outputTokens += r.usage.outputTokens;
      aggUsage.cachedTokens += r.usage.cachedTokens || 0;
    }
    await debugLog('warn', 'api', 'fallback complete', { segments: texts.length, fallbackElapsed: Date.now() - tFallback0, originalElapsed: ms });
    return { parts: aligned, usage: aggUsage, hadMismatch: true };
  }
  if (parsed.reordered || parsed.recoveredDelimiter) {
    await debugLog('info', 'api', 'segment protocol recovered', {
      reordered: parsed.reordered,
      recoveredDelimiter: parsed.recoveredDelimiter,
      segments: texts.length,
    });
  }
  return { parts: parsed.parts, usage: chunkUsage, hadMismatch: false };
}
