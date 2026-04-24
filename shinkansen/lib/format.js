// format.js — 共用格式化工具函数
// 由 popup.js 与 options.js 共用，消除重复代码。

export const DEFAULT_CURRENCY_DISPLAY = 'CNY';
export const DEFAULT_USD_CNY_RATE = 6.83;

/**
 * 格式化 bytes 为人类可读的 B / KB / MB 字符串。
 */
export function formatBytes(b) {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  return (b / 1024 / 1024).toFixed(2) + ' MB';
}

/**
 * 格式化 token 数为 K / M 字符串。
 */
export function formatTokens(n) {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(2) + 'M';
  if (n >= 1_000) return (n / 1_000).toFixed(1) + 'K';
  return String(n);
}

/**
 * 格式化美金金额。
 */
export function formatUSD(n) {
  if (!n) return '$0';
  if (n < 0.01) return '$' + n.toFixed(4);
  if (n < 1) return '$' + n.toFixed(3);
  return '$' + n.toFixed(2);
}

/**
 * 格式化人民币金额。
 */
export function formatCNY(n) {
  if (!n) return '¥0';
  if (n < 0.01) return '¥' + n.toFixed(4);
  if (n < 1) return '¥' + n.toFixed(3);
  return '¥' + n.toFixed(2);
}

export function normalizeCurrencyDisplay(currency) {
  return currency === 'USD' ? 'USD' : 'CNY';
}

export function normalizeUsdCnyRate(rate) {
  const v = Number(rate);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_USD_CNY_RATE;
}

/**
 * 内部成本仍以 USD 记录；展示时按用户选择转换。
 */
export function formatMoneyFromUSD(usd, currency = DEFAULT_CURRENCY_DISPLAY, usdCnyRate = DEFAULT_USD_CNY_RATE) {
  const amountUSD = Number(usd);
  const safeUSD = Number.isFinite(amountUSD) && amountUSD > 0 ? amountUSD : 0;
  const display = normalizeCurrencyDisplay(currency);
  if (display === 'USD') return formatUSD(safeUSD);
  return formatCNY(safeUSD * normalizeUsdCnyRate(usdCnyRate));
}
