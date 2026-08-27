// model-pricing.js — 模型计价表（每 1M tokens）
// Gemini 来源：https://ai.google.dev/gemini-api/docs/pricing
// DeepSeek API 来源：https://api-docs.deepseek.com/quick_start/pricing
//
// 背景页和历史用量字段沿用 USD 命名；界面可按用户选择的币种显示。
//
// v1.4.12：preset 快速鍵按 modelOverride 觸發翻譯時，由 background.js handleTranslate
// 依當下 model 查此表覆蓋 settings.pricing，讓 toast 顯示的費用與 usage log 跟 model 走。
// 使用者若在 options 頁有自訂 settings.pricing，該值在「沒有 modelOverride」時仍會被使用。
import { DEFAULT_USD_CNY_RATE, normalizeUsdCnyRate } from './format.js';

export const MODEL_PRICE_SOURCES = {
  'deepseek-v4-flash':             { currency: 'USD', inputPerMTok: 0.14, cachedInputPerMTok: 0.0028, outputPerMTok: 0.28 },
  // DeepSeek official limited-time 75% off price, valid until 2026-05-05 15:59 UTC.
  'deepseek-v4-pro':               { currency: 'USD', inputPerMTok: 0.435, cachedInputPerMTok: 0.003625, outputPerMTok: 0.87 },
  // BigModel domestic API list price: https://open.bigmodel.cn/pricing
  // The launch promotion is temporary, so estimates use the durable list price.
  'glm-5.3-flash':                 { currency: 'CNY', inputPerMTok: 0.80, cachedInputPerMTok: 0.23, outputPerMTok: 2.80 },
  'gemini-3.1-flash-lite-preview': { currency: 'USD', inputPerMTok: 0.10, outputPerMTok: 0.30 },
  'gemini-3-flash-preview':        { currency: 'USD', inputPerMTok: 0.50, outputPerMTok: 3.00 },
  'gemini-3.1-pro-preview':        { currency: 'USD', inputPerMTok: 2.00, outputPerMTok: 12.00 },
};

function toInternalUsdPricing(source, usdCnyRate = DEFAULT_USD_CNY_RATE) {
  if (!source) return null;
  const rate = normalizeUsdCnyRate(usdCnyRate);
  const divisor = source.currency === 'CNY' ? rate : 1;
  const pricing = {
    inputPerMTok: Number(source.inputPerMTok || 0) / divisor,
    outputPerMTok: Number(source.outputPerMTok || 0) / divisor,
  };
  if (source.cachedInputPerMTok != null) {
    pricing.cachedInputPerMTok = Number(source.cachedInputPerMTok || 0) / divisor;
  }
  return pricing;
}

export const MODEL_PRICING = Object.fromEntries(
  Object.entries(MODEL_PRICE_SOURCES).map(([model, source]) => [
    model,
    toInternalUsdPricing(source, DEFAULT_USD_CNY_RATE),
  ]),
);

export function getPricingForModel(model, usdCnyRate = DEFAULT_USD_CNY_RATE) {
  if (!model) return null;
  return toInternalUsdPricing(MODEL_PRICE_SOURCES[model], usdCnyRate);
}

export function getPricingSourceForModel(model) {
  if (!model) return null;
  return MODEL_PRICE_SOURCES[model] || null;
}
