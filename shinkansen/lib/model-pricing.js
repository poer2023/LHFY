// model-pricing.js — 模型计价表（每 1M tokens）
// Gemini 来源：https://ai.google.dev/gemini-api/docs/pricing
// DeepSeek 中国 API 来源：https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
//
// 背景页和历史用量字段仍沿用 USD 命名；DeepSeek 中国官网按人民币计价，
// 这里会按当前 USD→CNY 汇率转成内部 USD 等值，界面默认再显示为人民币。
//
// v1.4.12：preset 快速鍵按 modelOverride 觸發翻譯時，由 background.js handleTranslate
// 依當下 model 查此表覆蓋 settings.pricing，讓 toast 顯示的費用與 usage log 跟 model 走。
// 使用者若在 options 頁有自訂 settings.pricing，該值在「沒有 modelOverride」時仍會被使用。
import { DEFAULT_USD_CNY_RATE, normalizeUsdCnyRate } from './format.js';

export const MODEL_PRICE_SOURCES = {
  'deepseek-v4-flash':             { currency: 'CNY', inputPerMTok: 1, cachedInputPerMTok: 0.2, outputPerMTok: 2 },
  'deepseek-v4-pro':               { currency: 'CNY', inputPerMTok: 12, cachedInputPerMTok: 1, outputPerMTok: 24 },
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
