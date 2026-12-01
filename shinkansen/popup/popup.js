// popup.js — 工具列面板邏輯

import { browser } from '../lib/compat.js';
import {
  DEFAULT_CURRENCY_DISPLAY,
  DEFAULT_USD_CNY_RATE,
  formatBytes,
  formatTokens,
  formatMoneyFromUSD,
} from '../lib/format.js';

const $ = (id) => document.getElementById(id);
const statusEl = $('status');

function setStatus(message, tone = 'neutral') {
  statusEl.textContent = message;
  if (tone === 'neutral') delete statusEl.dataset.tone;
  else statusEl.dataset.tone = tone;
}

function renderCoverage(stats) {
  const card = $('translation-summary');
  if (!stats || !Number.isFinite(Number(stats.total)) || Number(stats.total) <= 0) {
    card.hidden = true;
    return;
  }
  const total = Number(stats.total);
  const done = Math.max(0, Number(stats.done) || 0);
  const failed = Math.max(0, Number(stats.failed) || 0);
  const truncated = Math.max(0, Number(stats.truncated) || 0);
  const integrityWarnings = Math.max(0, Number(stats.integrityWarnings) || 0);
  const residualEligible = Math.max(0, Number(stats.residualEligible) || 0);
  const hasCurrentDomAudit = Number.isFinite(Number(stats.translatedEligible));
  const translatedEligible = hasCurrentDomAudit
    ? Math.max(0, Number(stats.translatedEligible) || 0)
    : done;
  const inaccessibleFrameCount = Math.max(0, Number(stats.inaccessibleFrameCount) || 0);
  // Prefer a current-DOM audit over lifetime attempt counters. Dynamic pages
  // routinely detach translated cards and reuse their nodes; historical done
  // must not remain in the numerator after that generation disappears.
  const observableTotal = hasCurrentDomAudit
    ? translatedEligible + residualEligible
    : Math.max(total, done + residualEligible);
  const percent = observableTotal > 0
    ? Math.min(100, Math.round((translatedEligible / observableTotal) * 100))
    : 0;
  $('coverage-value').textContent = `${translatedEligible} / ${observableTotal} 段 · ${percent}%`;

  const details = [];
  if (failed > 0) details.push(`${failed} 段未成功`);
  if (truncated > 0) details.push(`${truncated} 段因上限跳过`);
  if (integrityWarnings > 0) details.push(`${integrityWarnings} 段结构需复核`);
  if (residualEligible > 0) details.push(`${residualEligible} 处可识别外文待补扫`);
  if (inaccessibleFrameCount > 0) details.push(`${inaccessibleFrameCount} 个跨域 frame 需分帧核对`);
  if ((stats.cacheHits || 0) > 0) details.push(`${stats.cacheHits} 段缓存命中`);
  if ((stats.dedupedSegments || 0) > 0) details.push(`${stats.dedupedSegments} 段重复内容已去重`);
  if (details.length === 0) details.push('覆盖与结构检查通过');
  $('coverage-detail').textContent = details.join(' · ');
  card.dataset.tone = failed > 0 || truncated > 0 || integrityWarnings > 0 ||
    residualEligible > 0 || inaccessibleFrameCount > 0
    ? 'warning'
    : 'success';
  card.hidden = false;
}

function normalizeWhitelist(list) {
  const seen = new Set();
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const value = normalizeDomainPattern(item);
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

function normalizeDomainPattern(value) {
  let pattern = String(value || '').trim().toLowerCase();
  if (!pattern) return '';
  pattern = pattern.replace(/^https?:\/\//, '');
  pattern = pattern.split('/')[0];
  pattern = pattern.split(':')[0];
  return pattern;
}

function getHttpHostname(url) {
  try {
    const parsed = new URL(url || '');
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase();
  } catch {
    return '';
  }
}

function patternMatchesHostname(pattern, hostname) {
  if (!pattern || !hostname) return false;
  if (pattern.startsWith('*.')) {
    const root = pattern.slice(2);
    return hostname === root || hostname.endsWith(`.${root}`);
  }
  return hostname === pattern;
}

function findWhitelistMatch(hostname, whitelist) {
  return whitelist.find(pattern => pattern === hostname)
    || whitelist.find(pattern => patternMatchesHostname(pattern, hostname))
    || null;
}

async function getActiveHttpTab() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  const host = getHttpHostname(tab?.url);
  return host ? { id: tab.id, host } : null;
}

function checkAutoTranslate(tab) {
  if (!tab?.id) return;
  return browser.tabs.sendMessage(tab.id, { type: 'CHECK_AUTO_TRANSLATE' }).catch(() => {});
}

async function refreshSiteRule() {
  const { host } = (await getActiveHttpTab()) || {};
  const container = $('site-rule');
  const button = $('site-rule-btn');
  if (!host) {
    container.hidden = false;
    $('site-host').textContent = '不可加入';
    $('site-rule-status').textContent = '仅支持网页';
    button.hidden = true;
    return;
  }

  const [{ domainRules = {} }, { autoTranslate = false }] = await Promise.all([
    browser.storage.sync.get('domainRules'),
    browser.storage.sync.get('autoTranslate'),
  ]);
  const whitelist = normalizeWhitelist(domainRules.whitelist);
  const matchedPattern = findWhitelistMatch(host, whitelist);

  container.hidden = false;
  button.hidden = false;
  $('site-host').textContent = host;
  $('site-rule-status').textContent = matchedPattern
    ? (autoTranslate ? `已匹配 ${matchedPattern}` : `已匹配 ${matchedPattern}，总开关关闭`)
    : '未加入白名单';
  button.textContent = matchedPattern ? '移出白名单' : '加入白名单';
}

async function refreshUsageInfo() {
  try {
    const [resp, currencySettings] = await Promise.all([
      browser.runtime.sendMessage({ type: 'USAGE_STATS' }),
      browser.storage.sync.get(['currencyDisplay', 'usdCnyRate']).catch(() => ({})),
    ]);
    if (resp?.ok) {
      const totalTok = (resp.totalInputTokens || 0) + (resp.totalOutputTokens || 0);
      $('usage-info').textContent =
        `累计：${formatMoneyFromUSD(
          resp.totalCostUSD || 0,
          currencySettings.currencyDisplay || DEFAULT_CURRENCY_DISPLAY,
          currencySettings.usdCnyRate || DEFAULT_USD_CNY_RATE,
        )} / ${formatTokens(totalTok)} tokens`;
    } else {
      $('usage-info').textContent = '累计：读取失败';
    }
  } catch {
    $('usage-info').textContent = '累计：无法读取';
  }
}

async function refreshCacheInfo() {
  try {
    const resp = await browser.runtime.sendMessage({ type: 'CACHE_STATS' });
    if (resp?.ok) {
      $('cache-info').textContent =
        `缓存：${resp.count} 段 / ${formatBytes(resp.bytes)}`;
    } else {
      $('cache-info').textContent = '缓存：读取失败';
    }
  } catch {
    $('cache-info').textContent = '缓存：无法读取';
  }
}

async function refreshTranslateButton() {
  // 詢問 content script 目前是否已翻譯，動態切換按鈕標籤
  const btn = $('translate-btn');
  const editBtn = $('edit-btn');
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return;
    // The service worker aggregates independently reported top/child frames.
    const resp = await browser.runtime.sendMessage({
      type: 'GET_TAB_TRANSLATION_STATE',
      payload: { tabId: tab.id },
    });
    renderCoverage(resp?.coverage);
    if (resp?.translated) {
      btn.textContent = '显示原文';
      btn.dataset.mode = 'restore';
      // v1.0.3: 已翻譯時顯示編輯按鈕
      editBtn.hidden = false;
      editBtn.textContent = resp?.editing ? '结束编辑' : '编辑译文';
    } else {
      btn.textContent = '翻译本页';
      btn.dataset.mode = 'translate';
      editBtn.hidden = true;
    }
  } catch {
    // 頁面尚未注入 content script (例如 chrome:// 頁、剛 reload extension)
    // 維持預設「翻譯本頁」即可
    btn.textContent = '翻译本页';
    btn.dataset.mode = 'translate';
    editBtn.hidden = true;
    renderCoverage(null);
  }
}

async function refreshShortcutHint() {
  // v1.4.13: popup 按鈕觸發 TOGGLE_TRANSLATE 訊息，content.js 將其映射為 preset slot 2（Flash）。
  // 所以這裡讀 translate-preset-2 的當前鍵位顯示。
  // （v1.4.12 前舊名 toggle-translate 已移除，改讀新名稱避免永遠顯示「未設定」）
  const el = $('shortcut-hint');
  if (!el) return;
  try {
    const cmds = await browser.commands.getAll();
    const cmd = cmds.find((c) => c.name === 'translate-preset-2');
    const shortcut = cmd?.shortcut?.trim();
    if (shortcut) {
      el.textContent = `${shortcut} 快速切换`;
    } else {
      // 使用者可能在 chrome://extensions/shortcuts 清掉了快捷鍵
      el.textContent = '未设置快捷键';
    }
  } catch {
    // browser.commands 不可用時靜默留白，不要顯示錯誤
    el.textContent = '';
  }
}

async function init() {
  // 從 manifest 動態讀版本號，避免日後忘記同步
  const manifest = browser.runtime.getManifest();
  $('version').textContent = 'v' + manifest.version;

  refreshShortcutHint();

  // 各模型服务的 API Key 分开存 local（不同步）。
  const { autoTranslate = false } = await browser.storage.sync.get(['autoTranslate']);
  const {
    deepseekApiKey = '',
    sensenovaApiKey = '',
    zhipuApiKey = '',
    geminiApiKey = '',
    apiKey: legacyApiKey = '',
  } = await browser.storage.local.get([
    'deepseekApiKey',
    'sensenovaApiKey',
    'zhipuApiKey',
    'geminiApiKey',
    'apiKey',
  ]);
  const { primaryEngine = 'deepseek' } = await browser.storage.sync.get(['primaryEngine']);
  $('auto').checked = autoTranslate;

  // v0.73: 術語表一致化開關（讀 browser.storage.sync 的 glossary.enabled）
  try {
    const { glossary: gc } = await browser.storage.sync.get('glossary');
    $('glossary-toggle').checked = gc?.enabled ?? false;
  } catch { /* 讀取失敗時維持預設 checked */ }

  // v1.2.12: YouTube 字幕 toggle — 只在 YouTube 影片頁才顯示
  // v1.4.13: toggle 語意從「當前 active 狀態」改為「ytSubtitle.autoTranslate 設定值」，
  // 讓使用者一打開 popup 就看到預設 ON（DEFAULT_SETTINGS.ytSubtitle.autoTranslate=true），
  // 不再因為 content script 尚未啟動 active 就顯示 off 造成「預設沒開」的錯覺。
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url || '';
    if (url.includes('youtube.com/watch')) {
      $('yt-subtitle-row').hidden = false;
      const { ytSubtitle = {} } = await browser.storage.sync.get('ytSubtitle');
      // 沒設定過視為 true（與 DEFAULT_SETTINGS.ytSubtitle.autoTranslate 對齊）
      $('yt-subtitle-toggle').checked = ytSubtitle.autoTranslate !== false;
    }
  } catch { /* 非 YouTube 頁面，保持 hidden */ }

  const keyByEngine = {
    deepseek: deepseekApiKey,
    sensenova: sensenovaApiKey,
    zhipu: zhipuApiKey,
    gemini: geminiApiKey || legacyApiKey,
  };
  const labelByEngine = {
    deepseek: 'DeepSeek',
    sensenova: 'SenseNova',
    zhipu: '智谱',
    gemini: 'Gemini',
  };
  const requiredKey = keyByEngine[primaryEngine] || '';
  if (!requiredKey) {
    const label = labelByEngine[primaryEngine] || 'DeepSeek';
    setStatus(`状态：尚未设置 ${label} API Key`, 'error');
  }

  refreshCacheInfo();
  refreshUsageInfo();
  refreshTranslateButton();
  refreshSiteRule();
}

$('translate-btn').addEventListener('click', async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const mode = $('translate-btn').dataset.mode;
  setStatus(mode === 'restore' ? '状态：正在还原原文…' : '状态：正在翻译…');
  const reset = await browser.runtime.sendMessage({
    type: 'RESET_TAB_TRANSLATION_SESSION',
    payload: { tabId: tab.id, clearCoverage: false },
  }).catch(() => null);
  if (!reset?.ok) {
    setStatus('状态：翻译后台未响应，请重新加载 LHFY 后刷新本页', 'error');
    return;
  }
  try {
    // Explicit intent keeps every injected frame in the same state even when
    // one frame had no eligible text during the previous pass.
    await browser.tabs.sendMessage(tab.id, {
      type: mode === 'restore' ? 'RESTORE' : 'TRANSLATE',
      ...(mode === 'restore' ? {} : { payload: { slot: 2 } }),
    });
    window.close();
  } catch (err) {
    setStatus('状态：无法在此页面执行，请刷新后重试', 'error');
  }
});

$('auto').addEventListener('change', async (e) => {
  const enabled = e.target.checked;
  const tab = enabled ? await getActiveHttpTab() : null;
  await browser.storage.sync.set({ autoTranslate: enabled });
  if (enabled) await checkAutoTranslate(tab);
  refreshSiteRule();
});

$('site-rule-btn').addEventListener('click', async () => {
  const tab = await getActiveHttpTab();
  if (!tab) return;
  const { domainRules = {} } = await browser.storage.sync.get('domainRules');
  const whitelist = normalizeWhitelist(domainRules.whitelist);
  const matchedPattern = findWhitelistMatch(tab.host, whitelist);
  const nextWhitelist = matchedPattern
    ? whitelist.filter(pattern => pattern !== matchedPattern)
    : [...whitelist, tab.host];
  await browser.storage.sync.set({
    domainRules: { ...domainRules, whitelist: nextWhitelist },
    ...(!matchedPattern && { autoTranslate: true }),
  });
  if (!matchedPattern) {
    $('auto').checked = true;
    await checkAutoTranslate(tab);
  }
  setStatus(matchedPattern ? '状态：已移出自动翻译白名单' : '状态：已加入自动翻译白名单', 'success');
  refreshSiteRule();
});

// v0.73: 術語表一致化開關 — 寫入 browser.storage.sync 的 glossary.enabled
$('glossary-toggle').addEventListener('change', async (e) => {
  try {
    const { glossary: gc = {} } = await browser.storage.sync.get('glossary');
    gc.enabled = e.target.checked;
    await browser.storage.sync.set({ glossary: gc });
  } catch (err) {
    console.error('[LHFY] popup: failed to save glossary toggle', err);
  }
});

// v1.2.12: YouTube 字幕翻譯開關
// v1.4.13: toggle 變更時同時更新設定（autoTranslate）+ 通知 content script 立即啟/停
// v1.4.21: popup 顯示（讀 ytSubtitle.autoTranslate 設定值）與點擊動作對齊到同一語意——
// 舊版點擊送 TOGGLE_SUBTITLE，content.js 走「翻面」YT.active；當設定值與 YT.active
// desync（例如使用者手動按 Alt+S 啟動過、或處於 init 800ms 延遲窗口）時，點擊會反向作用。
// 改為送 SET_SUBTITLE { enabled }，content.js 依 enabled 直接決定啟/停/no-op。
$('yt-subtitle-toggle').addEventListener('change', async (e) => {
  const enabled = e.target.checked;
  try {
    // 1. 更新設定（影響下次進 YouTube 頁是否自動啟動字幕翻譯）
    const { ytSubtitle = {} } = await browser.storage.sync.get('ytSubtitle');
    await browser.storage.sync.set({ ytSubtitle: { ...ytSubtitle, autoTranslate: enabled } });
    // 2. 通知當前分頁把運行狀態調成 enabled
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (tab?.id) {
      await browser.tabs.sendMessage(tab.id, {
        type: 'SET_SUBTITLE',
        payload: { enabled },
      }).catch(() => {});
    }
  } catch (err) {
    setStatus('状态：无法切换字幕翻译，请刷新页面', 'error');
  }
});

$('options-btn').addEventListener('click', () => {
  browser.runtime.openOptionsPage();
});

// v1.0.3: 編輯譯文按鈕
$('edit-btn').addEventListener('click', async () => {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  try {
    const resp = await browser.tabs.sendMessage(tab.id, { type: 'TOGGLE_EDIT_MODE' });
    if (resp?.ok) {
      $('edit-btn').textContent = resp.editing ? '结束编辑' : '编辑译文';
      setStatus(resp.editing
        ? `状态：编辑模式（${resp.elements} 个区块可编辑）`
        : '状态：已结束编辑', resp.editing ? 'success' : 'neutral');
    }
  } catch {
    setStatus('状态：无法切换编辑模式', 'error');
  }
});

$('clear-cache-btn').addEventListener('click', async () => {
  if (!confirm('确定要清除所有翻译缓存吗？清除后下次翻译会重新调用 API。')) return;
  const resp = await browser.runtime.sendMessage({ type: 'CLEAR_CACHE' });
  if (resp?.ok) {
    setStatus(`状态：已清除 ${resp.removed} 条缓存`, 'success');
    refreshCacheInfo();
  } else {
    setStatus('状态：清除失败 — ' + (resp?.error || '未知错误'), 'error');
  }
});

init();
