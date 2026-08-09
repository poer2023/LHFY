// batch-plan.js — 純函式：翻譯批次規劃、快取上下文序列化與串行任務佇列。

/**
 * 翻譯輸出協定版本。只要分段、佔位符或輸出解析規則有語意變更就應遞增，
 * 讓舊協定產生的譯文不會被新版本誤當成可信快取。
 */
export const TRANSLATION_CACHE_PROTOCOL_VERSION = 2;

export const NAVIGATION_LABEL_TRANSLATION_CONTEXT = 'navigation-label';

const NAVIGATION_LABEL_SYSTEM_INSTRUCTION =
  '额外规则（网站主导航标签）：本批文字均为网站主导航或次导航标签。普通词语必须翻译成简体中文，即使采用全大写或标题式大小写也不得因此保留英文；只有品牌、产品名、缩写和没有可靠译名的专有名词保留原文。只输出标签本身的译文。';

/**
 * 为需要额外语境的翻译批次追加系统规则。普通正文保持原 config 对象不变，
 * 避免无关页面产生新的快取上下文。
 */
export function applyTranslationContextToConfig(effectiveConfig, translationContext) {
  if (translationContext !== NAVIGATION_LABEL_TRANSLATION_CONTEXT) return effectiveConfig;
  const baseInstruction = effectiveConfig?.systemInstruction || '';
  return {
    ...(effectiveConfig || {}),
    systemInstruction: [baseInstruction, NAVIGATION_LABEL_SYSTEM_INSTRUCTION]
      .filter(Boolean)
      .join('\n\n'),
  };
}

/** 主导航译文不能复用普通标题/正文的同文快取（例如全大写 GAMES）。 */
export function scopeCacheTagForTranslationContext(cacheTag = '', translationContext) {
  return translationContext === NAVIGATION_LABEL_TRANSLATION_CONTEXT
    ? `${cacheTag || ''}_nav`
    : (cacheTag || '');
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const item = value[key];
      if (item === undefined || typeof item === 'function' || typeof item === 'symbol') continue;
      out[key] = canonicalize(item);
    }
    return out;
  }
  return value;
}

/** 以穩定 key 順序序列化設定，避免物件建立順序造成不必要的快取 miss。 */
export function stableStringify(value) {
  return JSON.stringify(canonicalize(value));
}

/**
 * 建立會影響翻譯輸出的完整快取上下文。
 * API key 與計價不在 effectiveConfig 內，因此不會被寫入或雜湊。
 */
export function serializeTranslationCacheContext({
  cacheTag = '',
  engine,
  targetLanguage = null,
  effectiveConfig,
  glossary = null,
  fixedGlossary = null,
}) {
  return stableStringify({
    protocolVersion: TRANSLATION_CACHE_PROTOCOL_VERSION,
    cacheTag,
    engine,
    targetLanguage,
    effectiveConfig,
    glossary: glossary || [],
    fixedGlossary: fixedGlossary || [],
  });
}

/**
 * 將冷快取 miss 依原文去重，同時保留每個唯一原文應回填的所有結果位置。
 */
export function planColdCacheMisses(texts, cached) {
  const uniqueTexts = [];
  const resultIndexes = [];
  const uniqueIndexByText = new Map();
  let missingCount = 0;

  for (let i = 0; i < texts.length; i++) {
    if (cached[i] != null) continue;
    missingCount += 1;
    const text = texts[i];
    let uniqueIndex = uniqueIndexByText.get(text);
    if (uniqueIndex === undefined) {
      uniqueIndex = uniqueTexts.length;
      uniqueIndexByText.set(text, uniqueIndex);
      uniqueTexts.push(text);
      resultIndexes.push([]);
    }
    resultIndexes[uniqueIndex].push(i);
  }

  return {
    uniqueTexts,
    resultIndexes,
    missingCount,
    deduplicatedCount: missingCount - uniqueTexts.length,
  };
}

/** 將唯一原文的譯文依規劃映射回原始輸入順序。 */
export function mergePlannedTranslations(cached, plan, translations) {
  const result = cached.slice();
  plan.resultIndexes.forEach((indexes, uniqueIndex) => {
    for (const resultIndex of indexes) {
      result[resultIndex] = translations[uniqueIndex];
    }
  });
  return result;
}

/**
 * 建立一條遇錯仍會繼續的 Promise 串行佇列。
 * 呼叫順序就是執行順序，適合保護 storage 的 read-modify-write。
 */
export function createSerialTaskQueue() {
  let tail = Promise.resolve();
  return function enqueue(task) {
    const operation = tail.then(task, task);
    tail = operation.then(() => undefined, () => undefined);
    return operation;
  };
}
