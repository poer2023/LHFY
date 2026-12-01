// content.js — LHFY Content Script 主模組
// 職責：Debug Bridge、translatePage、restorePage、translateUnits、
// 編輯模式、訊息處理、Debug API、初始化。
// 注意：content script 不支援 ES module import。
// v1.1.9: 拆分為 7 個檔案，本檔為主協調層，依賴 content-ns/toast/detect/serialize/inject/spa。

(function(SK) {

  const STATE = SK.STATE;
  let editModeActive = false;

  function getVisibleArticles() {
    return Array.from(document.querySelectorAll('article'))
      .filter(el => !SK.isVisible || SK.isVisible(el));
  }

  function isFeedLikePage() {
    const visibleArticles = getVisibleArticles();
    if (visibleArticles.length > 1) return true;
    if (document.querySelector('[role="feed"]')) return true;
    const host = location.hostname;
    if ((host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com'))
      && document.querySelector('[data-testid="primaryColumn"]')) {
      return true;
    }
    return false;
  }

  function getPageLanguageSampleRoot() {
    const visibleArticles = getVisibleArticles();
    if (visibleArticles.length === 1) return visibleArticles[0];
    return document.querySelector('main') ||
      document.querySelector('[role="main"]') ||
      document.body;
  }

  function shouldSkipSimplifiedChinesePage(settings, units = []) {
    const enabled = (settings.skipSimplifiedChinesePage ?? settings.skipTraditionalChinesePage) !== false;
    if (!enabled) return false;

    if (isFeedLikePage()) {
      SK.sendLog('info', 'translate', 'skip simplified-page precheck on feed-like page', {
        url: location.href,
        articles: getVisibleArticles().length,
      });
      return false;
    }

    // A simplified-Chinese shell does not imply that the page content is fully
    // Chinese. Webmail, dashboards and mixed-language feeds often keep Chinese
    // navigation around an English/Japanese/Korean document. The collector is
    // the stronger signal: if it found any eligible foreign unit, translate it.
    if (Array.isArray(units) && units.length > 0) {
      SK.sendLog('info', 'translate', 'simplified-page precheck kept mixed-language candidates', {
        candidates: units.length,
      });
      return false;
    }

    const contentRoot = getPageLanguageSampleRoot();
    const pageSample = ((contentRoot?.innerText || contentRoot?.textContent || '')).slice(0, 2000);
    if (pageSample.length > 20 && SK.isSimplifiedChinese(pageSample)) {
      SK.showToast('error', '此页面已是简体中文，不需翻译', { autoHideMs: 3000 });
      return true;
    }
    return false;
  }

  function invalidateDynamicTranslationSession() {
    STATE.dynamicAbortController?.abort();
    STATE.dynamicAbortController = null;
    STATE.translationEpoch = (STATE.translationEpoch || 0) + 1;
    STATE.remainingUnitBudget = Infinity;
    STATE.dynamicBudgetReservations = new WeakMap();
  }

  function startDynamicTranslationSession(remainingBudget) {
    // Initial injection has already marked fragment nodes with the current
    // epoch. Starting the follow-up observer must not advance that epoch or all
    // freshly injected fragment provenance becomes stale before the first
    // coverage audit. A new manual translation invalidates the old session
    // before injection instead.
    STATE.dynamicAbortController?.abort();
    STATE.dynamicAbortController = new AbortController();
    STATE.dynamicBudgetReservations = new WeakMap();
    STATE.remainingUnitBudget = Number.isFinite(remainingBudget)
      ? Math.max(0, remainingBudget)
      : Infinity;
  }

  function abortAndRestoreTranslationDom() {
    STATE.dynamicAbortController?.abort();
    STATE.dynamicAbortController = null;
    SK.cancelRescan?.();
    SK.stopSpaObserver?.();
    const restoredElements = SK.restoreElementTranslations?.() || 0;
    const restoredAttributes = SK.restoreAttributeTranslations?.() || 0;
    STATE.translationEpoch = (STATE.translationEpoch || 0) + 1;
    STATE.remainingUnitBudget = Infinity;
    STATE.dynamicBudgetReservations = new WeakMap();
    return { restoredElements, restoredAttributes };
  }
  SK.abortAndRestoreTranslationDom = abortAndRestoreTranslationDom;

  async function claimTabUnitBudget(requested, maxTotalUnits) {
    try {
      const response = await browser.runtime.sendMessage({
        type: 'CLAIM_TAB_UNIT_BUDGET',
        payload: { requested, maxTotalUnits },
      });
      if (response?.ok && Number.isFinite(Number(response.granted))) {
        return {
          granted: Math.max(0, Math.min(requested, Math.floor(Number(response.granted)))),
          remaining: response.unlimited ? Infinity : Math.max(0, Number(response.remaining) || 0),
        };
      }
    } catch { /* test/legacy background fallback below */ }
    const limit = Number(maxTotalUnits);
    const granted = Number.isFinite(limit) && limit > 0
      ? Math.min(requested, Math.floor(limit))
      : requested;
    return {
      granted,
      remaining: Number.isFinite(limit) && limit > 0 ? Math.max(0, limit - granted) : Infinity,
    };
  }

  function reportFrameState({ resetTab = false } = {}) {
    return browser.runtime.sendMessage({
      type: 'REPORT_FRAME_STATE',
      payload: {
        resetTab,
        translated: STATE.translated,
        translating: STATE.translating,
        editing: typeof editModeActive === 'boolean' ? editModeActive : false,
        engine: STATE.translatedBy,
        coverage: STATE.lastTranslationStats,
      },
    }).catch(() => null);
  }
  SK.reportFrameState = reportFrameState;

  SK.maybeAutoTranslatePage = async function maybeAutoTranslatePage() {
    if (SK.isYouTubePage?.() || STATE.translated || STATE.translating) return;
    const url = location.href;
    if (!(await SK.isDomainWhitelisted()) || location.href !== url) return;
    SK.sendLog('info', 'system', 'domain in auto-translate list, translating', { url });
    await SK.translatePage({ label: '自动翻译', automatic: true });
  };

  function refreshCurrentCoverage() {
    const coverage = SK.auditTranslationCoverage?.();
    if (coverage && STATE.lastTranslationStats) {
      Object.assign(STATE.lastTranslationStats, coverage);
    }
    return coverage;
  }
  SK.refreshCurrentCoverage = refreshCurrentCoverage;

  // ─── v0.88: Debug Bridge ──────────────────────────────
  window.addEventListener('shinkansen-debug-request', (e) => {
    const { action, afterSeq } = (e.detail || {});
    const respond = (detail) => {
      window.dispatchEvent(new CustomEvent('shinkansen-debug-response', { detail }));
    };

    if (action === 'GET_LOGS') {
      browser.runtime.sendMessage(
        { type: 'GET_LOGS', payload: { afterSeq: afterSeq || 0 } },
        (res) => respond(res || { ok: false, error: 'no response' }),
      );
    } else if (action === 'CLEAR_LOGS') {
      browser.runtime.sendMessage({ type: 'CLEAR_LOGS' }, (res) => {
        respond(res || { ok: true });
      });
    } else if (action === 'CLEAR_CACHE') {
      browser.runtime.sendMessage({ type: 'CLEAR_CACHE' }, (res) => {
        respond(res || { ok: true });
      });
    } else if (action === 'TRANSLATE') {
      respond({ ok: true, triggered: true });
      SK.translatePage();
    } else if (action === 'RESTORE') {
      if (STATE.translated) {
        restorePage();
        respond({ ok: true, restored: true });
      } else {
        respond({ ok: false, error: 'not translated' });
      }
    } else if (action === 'CLEAR_RPD') {
      browser.runtime.sendMessage({ type: 'CLEAR_RPD' }, (res) => {
        respond(res || { ok: true });
      });
    } else if (action === 'GET_PERSISTED_LOGS') {
      // v1.2.52: 讀取跨 service worker 重啟仍保留的持久化 log
      browser.runtime.sendMessage({ type: 'GET_PERSISTED_LOGS' }, (res) => {
        respond(res || { ok: false, error: 'no response' });
      });
    } else if (action === 'CLEAR_PERSISTED_LOGS') {
      // v1.2.52: 清除持久化 log（測試前呼叫，避免舊資料干擾）
      browser.runtime.sendMessage({ type: 'CLEAR_PERSISTED_LOGS' }, (res) => {
        respond(res || { ok: true });
      });
    } else if (action === 'GET_STATE') {
      respond({
        ok: true,
        translated: STATE.translated,
        translating: STATE.translating,
        segmentCount: STATE.originalHTML.size,
        coverage: STATE.lastTranslationStats,
      });
    } else if (action === 'GET_YT_DEBUG') {
      // 暴露 YT 字幕翻譯的內部狀態，供除錯比對用
      const YT = SK.YT;
      if (!YT) { respond({ ok: false, error: 'SK.YT not available' }); return; }
      const rawNorms    = YT.rawSegments.map(s => s.normText);
      const rawTexts    = YT.rawSegments.map(s => s.text);
      const rawStartMs  = YT.rawSegments.map(s => s.startMs);
      const rawGroupIds = YT.rawSegments.map(s => s.groupId);
      const mapKeys     = Array.from(YT.captionMap.keys());
      const rawSet      = new Set(rawNorms);
      const onTheFlyKeys = mapKeys.filter(k => !rawSet.has(k));
      respond({
        ok: true,
        active:           YT.active,
        translating:      YT.translating,
        rawCount:         YT.rawSegments.length,
        rawNormTexts:     rawNorms,
        rawTexts:         rawTexts,
        rawStartMs:       rawStartMs,
        rawGroupIds:      rawGroupIds,
        captionMapSize:   YT.captionMap.size,
        captionMapKeys:   mapKeys,
        captionAliasMapSize: YT.captionAliasMap?.size || 0,
        captionAliasEntries: Array.from(YT.captionAliasMap?.entries?.() || []),
        fullTrackState:      YT.fullTrackState,
        fullTrackCompleted:  YT.fullTrackCompleted,
        fullTrackTotal:      YT.fullTrackTotal,
        initialBufferCompleted: YT.initialBufferCompleted,
        initialBufferTotal:     YT.initialBufferTotal,
        initialBufferStartMs:   YT.initialBufferStartMs,
        initialBufferEndMs:     YT.initialBufferEndMs,
        publishedRangeStartMs:  YT.publishedRangeStartMs,
        publishedRangeEndMs:    YT.publishedRangeEndMs,
        backgroundCompleted:    YT.backgroundCompleted,
        backgroundTotal:        YT.backgroundTotal,
        boundaryPaused:         YT.boundaryPaused,
        timelineOverlayText:    YT.timelineOverlayEl?.textContent || '',
        onTheFlyKeys:     onTheFlyKeys,
        translatedUpToMs: YT.translatedUpToMs,
        ytConfig:         YT.config,
      });
    } else {
      respond({ ok: false, error: 'unknown action: ' + action });
    }
  });

  // ─── 延遲 Rescan 機制 ────────────────────────────────

  // Late content and MutationObserver changes must share one pending ledger.
  // The old independent timer could race the SPA observer and bill the same
  // node twice. Keep the compatibility hooks but route them to that queue.
  SK.cancelRescan = function cancelRescan() {};

  function scheduleRescanForLateContent() {
    SK.scheduleSpaObserverRescan?.();
  }

  // ─── 並行執行器 ──────────────────────────────────────

  // 每批 API 呼叫逾時門檻：超過此時間視為逾時，以 error 記錄並繼續下一批。
  // 防止模型 API 無回應時整頁翻譯永久卡住。
  const BATCH_TIMEOUT_MS = 90_000;

  async function runWithConcurrency(jobs, maxConcurrent, workerFn) {
    const n = Math.min(maxConcurrent, jobs.length);
    if (n === 0) return;
    let cursor = 0;
    const workers = [];
    for (let w = 0; w < n; w++) {
      workers.push((async () => {
        // eslint-disable-next-line no-constant-condition
        while (true) {
          if (STATE.abortController?.signal.aborted) return;
          const idx = cursor++;
          if (idx >= jobs.length) return;
          await workerFn(jobs[idx]);
        }
      })());
    }
    await Promise.all(workers);
  }

  // ─── Greedy 打包 ─────────────────────────────────────

  function packBatches(texts, units, slotsList, maxUnits, maxChars) {
    const jobs = [];
    let cur = null;
    const flush = () => {
      if (cur && cur.texts.length > 0) jobs.push(cur);
      cur = null;
    };
    for (let i = 0; i < texts.length; i++) {
      const len = (texts[i] || '').length;
      const translationContext = units[i]?.translationContext || null;
      if (len > maxChars) {
        flush();
        jobs.push({
          start: i,
          texts: [texts[i]],
          units: [units[i]],
          slots: [slotsList[i]],
          chars: len,
          oversized: true,
          translationContext,
        });
        continue;
      }
      if (cur && (
        cur.chars + len > maxChars ||
        cur.texts.length >= maxUnits ||
        cur.translationContext !== translationContext
      )) {
        flush();
      }
      if (!cur) {
        cur = {
          start: i,
          texts: [],
          units: [],
          slots: [],
          chars: 0,
          translationContext,
        };
      }
      cur.texts.push(texts[i]);
      cur.units.push(units[i]);
      cur.slots.push(slotsList[i]);
      cur.chars += len;
    }
    flush();
    return jobs;
  }

  // ─── translateUnits ──────────────────────────────────

  SK.translateUnits = async function translateUnits(units, {
    onProgress,
    glossary,
    signal,
    engine,
    modelOverride,
    isSessionCurrent,
  } = {}) {
    const total = units.length;
    // Capture the exact visible source before any concurrent API response can
    // arrive. React/SPA pages may replace the original nodes while translation
    // is in flight; injection uses this text to rebind to the unique live node.
    const sourceTexts = units.map(unit => SK.getUnitText(unit));
    const serialized = units.map(unit => {
      if (unit.kind === 'fragment') {
        return SK.serializeFragmentWithPlaceholders(unit);
      }
      if (unit.kind === 'attribute') {
        return { text: SK.getUnitText(unit), slots: [] };
      }
      const el = unit.el;
      // v1.2.4: 移除 containsMedia 強制 slots:[] 的早返回。
      // 含媒體元素（如 <img> emoji + <a> 連結）的段落應正常序列化 slots，
      // 讓 LLM 能保留 <a> 佔位符，injection path B 的 fragment 注入已支援此情境。
      if (!SK.hasPreservableInline(el)) {
        return { text: SK.getUnitText(unit), slots: [] };
      }
      return SK.serializeWithPlaceholders(el);
    });
    const texts = serialized.map(s => s.text);
    const slotsList = serialized.map(s => s.slots);

    // v1.1.9: 合併讀取設定（減少 browser.storage.sync.get 呼叫次數）
    let maxConcurrent = SK.DEFAULT_MAX_CONCURRENT;
    let maxUnitsPerBatch = SK.DEFAULT_UNITS_PER_BATCH;
    let maxCharsPerBatch = SK.DEFAULT_CHARS_PER_BATCH;
    try {
      const batchCfg = await browser.storage.sync.get(['maxConcurrentBatches', 'maxUnitsPerBatch', 'maxCharsPerBatch']);
      if (Number.isFinite(batchCfg.maxConcurrentBatches) && batchCfg.maxConcurrentBatches > 0) {
        maxConcurrent = batchCfg.maxConcurrentBatches;
      }
      if (Number.isFinite(batchCfg.maxUnitsPerBatch) && batchCfg.maxUnitsPerBatch >= 1) {
        maxUnitsPerBatch = batchCfg.maxUnitsPerBatch;
      }
      if (Number.isFinite(batchCfg.maxCharsPerBatch) && batchCfg.maxCharsPerBatch >= 500) {
        maxCharsPerBatch = batchCfg.maxCharsPerBatch;
      }
    } catch (_) { /* 保持 default */ }

    let done = 0;
    const pageUsage = {
      inputTokens: 0, outputTokens: 0, cachedTokens: 0, costUSD: 0,
      billedInputTokens: 0, billedCostUSD: 0,
      cacheHits: 0, dedupedSegments: 0,
      engine: engine || null,
      model: modelOverride || null,
    };
    const jobs = packBatches(texts, units, slotsList, maxUnitsPerBatch, maxCharsPerBatch);
    const failures = [];
    let rpdWarning = false;
    let hadAnyMismatch = false;
    let integrityWarnings = 0;

    const t0All = Date.now();
    SK.sendLog('info', 'translate', 'translateUnits start', { batches: jobs.length, total, maxConcurrent });

    await runWithConcurrency(jobs, maxConcurrent, async (job) => {
      if (signal?.aborted || (isSessionCurrent && !isSessionCurrent())) return;
      const batchIdx = jobs.indexOf(job);
      const t0 = Date.now();
      SK.sendLog('info', 'translate', `batch ${batchIdx + 1}/${jobs.length} start`, { units: job.texts.length, chars: job.chars });
      try {
        const response = await Promise.race([
          browser.runtime.sendMessage({
            type: 'TRANSLATE_BATCH',
            payload: {
              texts: job.texts,
              glossary: glossary || null,
              engine: engine || null,
              modelOverride: modelOverride || null,
              translationContext: job.translationContext || null,
            },
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error(`批次超时（${BATCH_TIMEOUT_MS / 1000}s）`)), BATCH_TIMEOUT_MS)
          ),
        ]);
        const elapsed = Date.now() - t0;
        const cacheHit = response?.usage?.cacheHits || 0;
        const apiCalls = job.texts.length - cacheHit;
        SK.sendLog('info', 'translate', `batch ${batchIdx + 1}/${jobs.length} done`, { elapsed, cacheHits: cacheHit, apiCalls });
        if (!response?.ok) throw new Error(response?.error || '未知错误');
        if (response.usage) {
          pageUsage.inputTokens += response.usage.inputTokens || 0;
          pageUsage.outputTokens += response.usage.outputTokens || 0;
          pageUsage.cachedTokens += response.usage.cachedTokens || 0;
          pageUsage.costUSD += response.usage.costUSD || 0;
          pageUsage.billedInputTokens += response.usage.billedInputTokens || 0;
          pageUsage.billedCostUSD += response.usage.billedCostUSD || 0;
          pageUsage.cacheHits += response.usage.cacheHits || 0;
          pageUsage.dedupedSegments = (pageUsage.dedupedSegments || 0) + (response.usage.dedupedSegments || 0);
          pageUsage.engine = response.usage.engine || pageUsage.engine;
          pageUsage.model = response.usage.model || pageUsage.model;
        }
        if (response.rpdExceeded) rpdWarning = true;
        if (response.hadMismatch) hadAnyMismatch = true;
        // A completed provider response may already be billable when the user
        // cancels. Retain its usage, then skip every DOM write after abort.
        if (signal?.aborted || (isSessionCurrent && !isSessionCurrent())) return;
        const translations = response.result;
        if (!Array.isArray(translations) || translations.length !== job.texts.length) {
          throw new Error(`返回段数异常：预期 ${job.texts.length}，实际 ${Array.isArray(translations) ? translations.length : 0}`);
        }
        let applied = 0;
        translations.forEach((tr, j) => {
          const injection = SK.injectTranslation(
            job.units[j],
            tr,
            job.slots[j],
            sourceTexts[job.start + j],
          );
          if (injection?.applied) applied++;
          else failures.push({ start: job.start + j, count: 1, error: '译文为空或页面节点已失效' });
          if (injection?.applied && injection.integrity !== 'complete') integrityWarnings++;
          if (injection?.recoveredLiveUnit) {
            SK.sendLog('info', 'translate', 'rebound stale SPA node before injection', {
              start: job.start + j,
              kind: job.units[j]?.kind,
            });
          }
        });
        done += applied;
        if (onProgress) onProgress(done, total, hadAnyMismatch);
      } catch (err) {
        const elapsed = Date.now() - t0;
        SK.sendLog('error', 'translate', `batch ${batchIdx + 1}/${jobs.length} FAILED`, { elapsed, start: job.start, error: err.message });
        failures.push({ start: job.start, count: job.texts.length, error: err.message });
      }
    });

    SK.sendLog('info', 'translate', 'translateUnits complete', { elapsed: Date.now() - t0All, done, total, failures: failures.length });

    return { done, total, failures, pageUsage, rpdWarning, integrityWarnings };
  };

  const PAGE_USAGE_SUM_FIELDS = [
    'inputTokens', 'outputTokens', 'cachedTokens', 'costUSD',
    'billedInputTokens', 'billedCostUSD', 'cacheHits', 'dedupedSegments',
  ];

  function mergePageUsage(totalUsage, attemptUsage) {
    if (!attemptUsage) return totalUsage;
    const merged = { ...(totalUsage || {}) };
    for (const field of PAGE_USAGE_SUM_FIELDS) {
      merged[field] = (Number(merged[field]) || 0) + (Number(attemptUsage[field]) || 0);
    }
    merged.engine = attemptUsage.engine || merged.engine || null;
    merged.model = attemptUsage.model || merged.model || null;
    return merged;
  }

  function waitForInitialRetry(delayMs, signal) {
    return new Promise(resolve => {
      const timer = setTimeout(resolve, delayMs);
      if (!signal) return;
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
    });
  }

  async function runInitialTranslationWithRetries(runAttempt, {
    signal,
    labelPrefix = '',
  } = {}) {
    let result = await runAttempt();
    let attemptedUnits = Math.max(0, Number(result?.total) || 0);
    let pageUsage = mergePageUsage(null, result?.pageUsage);
    let totalChars = Math.max(0, Number(result?.chars) || 0);
    let integrityWarnings = Math.max(0, Number(result?.integrityWarnings) || 0);
    let rpdWarning = !!result?.rpdWarning;
    let retryCount = 0;
    const maxRetries = Math.max(0, Number(SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES) || 0);
    const retryBaseMs = Math.max(1, Number(SK.SPA_OBSERVER_RETRY_BASE_MS) || 750);

    while (!signal?.aborted &&
           (Number(result?.done) || 0) === 0 &&
           Array.isArray(result?.failures) && result.failures.length > 0 &&
           retryCount < maxRetries) {
      retryCount++;
      SK.showToast('loading', `${labelPrefix}首轮翻译暂时失败，正在重试 ${retryCount} / ${maxRetries}`, {
        stopTimer: false,
      });
      await waitForInitialRetry(retryBaseMs * (2 ** (retryCount - 1)), signal);
      if (signal?.aborted) break;
      const next = await runAttempt();
      attemptedUnits += Math.max(0, Number(next?.total) || 0);
      pageUsage = mergePageUsage(pageUsage, next?.pageUsage);
      totalChars += Math.max(0, Number(next?.chars) || 0);
      integrityWarnings += Math.max(0, Number(next?.integrityWarnings) || 0);
      rpdWarning = rpdWarning || !!next?.rpdWarning;
      result = next;
    }

    return {
      result: {
        ...result,
        ...(pageUsage ? { pageUsage } : {}),
        ...(Object.prototype.hasOwnProperty.call(result || {}, 'chars') ? { chars: totalChars } : {}),
        integrityWarnings,
        rpdWarning,
      },
      attemptedUnits,
      retryCount,
    };
  }

  // ─── Google Docs 偵測 ────────────────────────────────

  function isGoogleDocsEditorPage() {
    return location.hostname === 'docs.google.com'
      && /^\/document\/d\/[^/]+\/(edit|preview|view)/.test(location.pathname);
  }

  function isGoogleDocsMobileBasic() {
    return location.hostname === 'docs.google.com'
      && /^\/document\/d\/[^/]+\/mobilebasic/.test(location.pathname);
  }

  function getGoogleDocsMobileBasicUrl() {
    const match = location.pathname.match(/^\/document\/d\/([^/]+)/);
    if (!match) return null;
    return `https://docs.google.com/document/d/${match[1]}/mobilebasic`;
  }

  // ─── translatePage ───────────────────────────────────

  SK.translatePage = async function translatePage(options = {}) {
    // v1.2.12: YouTube 頁面的 Option+S 翻譯頁面內容（說明、留言等），
    // 字幕翻譯改由 popup toggle 或 autoTranslate 設定控制，與快捷鍵無關。
    // v1.4.12: options.modelOverride / options.slot 由 preset 快速鍵注入，
    // modelOverride 覆蓋對應引擎的 model。slot 僅用於本次手動 preset 選擇；
    // v1.5.x 起網頁翻譯是一次性動作，不再把 slot 傳給後續 tab / SPA 導航。
    // v1.4.13: options.label 由 preset 傳入，在 loading toast 顯示讓使用者知道目前哪個 preset 在跑。
    const labelPrefix = options.label ? `[${options.label}] ` : '';
    const sessionUrl = location.href;
    const sessionTitle = document.title;

    if (STATE.translated) {
      if (!options.automatic) restorePage();
      return;
    }

    if (isGoogleDocsEditorPage()) {
      const mobileUrl = getGoogleDocsMobileBasicUrl();
      if (mobileUrl) {
        SK.sendLog('info', 'translate', 'Google Docs detected, redirecting to mobilebasic', { mobileUrl });
        SK.showToast('loading', '检测到 Google Docs，正在打开可翻译的阅读版⋯');
        browser.runtime.sendMessage({
          type: 'OPEN_GDOC_MOBILE',
          payload: { url: mobileUrl },
        }).catch(() => {});
        return;
      }
    }

    if (STATE.translating) {
      if (options.automatic) return;
      SK.sendLog('info', 'translate', 'aborting in-progress translation');
      STATE.abortController?.abort();
      SK.showToast('loading', '正在取消翻译⋯');
      return;
    }

    if (!navigator.onLine) {
      SK.showToast('error', '当前处于离线状态，无法翻译。请确认网络连接后重试', { autoHideMs: 5000 });
      return;
    }

    // v1.1.9: 合併所有設定讀取為單一 browser.storage.sync.get(null)
    let settings = {};
    try {
      settings = await browser.storage.sync.get(null);
    } catch (_) { /* 讀取失敗用 default */ }
    if (location.href !== sessionUrl || STATE.translated || STATE.translating) return;

    let units = SK.collectParagraphs();
    if (shouldSkipSimplifiedChinesePage(settings, units)) return;

    invalidateDynamicTranslationSession();
    STATE.translating = true;
    const initialController = new AbortController();
    STATE.abortController = initialController;
    const initialEpoch = STATE.translationEpoch || 0;
    const ownsInitialSession = () =>
      STATE.abortController === initialController &&
      (STATE.translationEpoch || 0) === initialEpoch &&
      location.href === sessionUrl;
    const translateStartTime = Date.now();
    const abortSignal = initialController.signal;

    if (units.length === 0) {
      STATE.lastTranslationStats = {
        total: 0, attempted: 0, done: 0, failed: 0, truncated: 0,
        integrityWarnings: 0, cacheHits: 0, dedupedSegments: 0,
        ...(SK.auditTranslationCoverage?.() || {}),
      };
      SK.showToast('error', '找不到可翻译的内容', { autoHideMs: 3000 });
      STATE.translating = false;
      STATE.abortController = null;
      reportFrameState();
      return;
    }

    // 超大頁面防護
    let maxTotalUnits = SK.DEFAULT_MAX_TOTAL_UNITS;
    {
      const v = settings.maxTranslateUnits;
      if (Number.isFinite(v) && v >= 0) maxTotalUnits = v;
    }

    const discoveredUnitCount = units.length;
    const budgetClaim = await claimTabUnitBudget(discoveredUnitCount, maxTotalUnits);
    if (!ownsInitialSession()) return;
    let truncatedCount = discoveredUnitCount - budgetClaim.granted;
    if (truncatedCount > 0) {
      SK.sendLog('warn', 'translate', 'tab page budget truncated frame units', {
        discovered: discoveredUnitCount,
        granted: budgetClaim.granted,
        skipped: truncatedCount,
      });
      units = units.slice(0, budgetClaim.granted);
    }
    const total = units.length;
    if (total === 0) {
      STATE.lastTranslationStats = {
        total: discoveredUnitCount,
        attempted: 0,
        done: 0,
        failed: 0,
        truncated: truncatedCount,
        integrityWarnings: 0,
        cacheHits: 0,
        dedupedSegments: 0,
        ...(SK.auditTranslationCoverage?.() || {}),
      };
      STATE.translating = false;
      STATE.abortController = null;
      SK.showToast('error', '已达到本页翻译段落上限，剩余内容未发送', { autoHideMs: 4000 });
      reportFrameState();
      return;
    }

    // ─── 術語表前置流程 ────────────────────────────
    let glossaryEnabled = false;
    let skipThreshold = SK.GLOSSARY_SKIP_THRESHOLD_DEFAULT;
    let blockingThreshold = SK.GLOSSARY_BLOCKING_THRESHOLD_DEFAULT;
    let glossaryTimeout = SK.GLOSSARY_TIMEOUT_DEFAULT;
    {
      const gc = settings.glossary;
      if (gc) {
        glossaryEnabled = gc.enabled !== false;
        skipThreshold = gc.skipThreshold ?? skipThreshold;
        blockingThreshold = gc.blockingThreshold ?? blockingThreshold;
        glossaryTimeout = gc.timeoutMs ?? glossaryTimeout;
      }
    }

    const preTexts = units.map(unit => SK.getUnitText(unit));

    // 估算批次數
    let estUnitsPerBatch = SK.DEFAULT_UNITS_PER_BATCH;
    let estCharsPerBatch = SK.DEFAULT_CHARS_PER_BATCH;
    {
      const uv = settings.maxUnitsPerBatch;
      const cv = settings.maxCharsPerBatch;
      if (Number.isFinite(uv) && uv >= 1) estUnitsPerBatch = uv;
      if (Number.isFinite(cv) && cv >= 500) estCharsPerBatch = cv;
    }

    let batchCount = 0;
    {
      let chars = 0, segs = 0;
      for (const t of preTexts) {
        const len = t.length;
        if (len > estCharsPerBatch) { batchCount++; chars = 0; segs = 0; continue; }
        if (chars + len > estCharsPerBatch || segs >= estUnitsPerBatch) {
          batchCount++; chars = 0; segs = 0;
        }
        chars += len; segs++;
      }
      if (segs > 0) batchCount++;
    }

    let glossary = null;

    if (glossaryEnabled && batchCount > skipThreshold) {
      const compressedText = SK.extractGlossaryInput(units);
      const inputHash = await SK.sha1(compressedText);
      SK.sendLog('info', 'glossary', 'glossary preprocessing', { batchCount, mode: batchCount > blockingThreshold ? 'blocking' : 'fire-and-forget', compressedChars: compressedText.length, hash: inputHash.slice(0, 8) });

      if (batchCount > blockingThreshold) {
        SK.showToast('loading', '正在建立术语表⋯', { progress: 0, startTimer: true });
        try {
          const glossaryResult = await Promise.race([
            browser.runtime.sendMessage({
              type: 'EXTRACT_GLOSSARY',
              payload: { compressedText, inputHash },
            }),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error('术语表超时')), glossaryTimeout)
            ),
          ]);
          if (glossaryResult?.ok && glossaryResult.glossary?.length > 0) {
            glossary = glossaryResult.glossary;
            SK.sendLog('info', 'glossary', 'glossary ready', { terms: glossary.length, fromCache: !!glossaryResult.fromCache });
          } else if (glossaryResult?.ok) {
            SK.sendLog('warn', 'glossary', 'glossary returned empty', { fromCache: glossaryResult.fromCache, diag: glossaryResult._diag, inputTokens: glossaryResult.usage?.inputTokens || 0, outputTokens: glossaryResult.usage?.outputTokens || 0 });
          } else {
            SK.sendLog('warn', 'glossary', 'glossary returned not ok', { error: glossaryResult?.error, diag: glossaryResult?._diag });
          }
        } catch (err) {
          SK.sendLog('warn', 'glossary', 'glossary failed/timeout, proceeding without', { error: err.message });
        }
      } else {
        const glossaryPromise = browser.runtime.sendMessage({
          type: 'EXTRACT_GLOSSARY',
          payload: { compressedText, inputHash },
        }).then(res => {
          if (res?.ok && res.glossary?.length > 0) {
            SK.sendLog('info', 'glossary', 'glossary arrived (async)', { terms: res.glossary.length });
            return res.glossary;
          }
          return null;
        }).catch(err => {
          SK.sendLog('warn', 'glossary', 'glossary async failed', { error: err.message });
          return null;
        });
        STATE._glossaryPromise = glossaryPromise;
      }
    }

    if (!ownsInitialSession()) return;
    SK.showToast('loading', `${labelPrefix}翻译中… 0 / ${total}`, {
      progress: 0,
      startTimer: true,
    });

    try {
      if (!glossary && STATE._glossaryPromise) {
        try {
          glossary = await Promise.race([
            STATE._glossaryPromise,
            new Promise(resolve => setTimeout(() => resolve(null), 2000)),
          ]);
        } catch (_) { /* ignore */ }
        STATE._glossaryPromise = null;
      }

      const initialRun = await runInitialTranslationWithRetries(
        () => SK.translateUnits(units, {
          glossary,
          signal: abortSignal,
          engine: options.engine || null,
          modelOverride: options.modelOverride || null,
          isSessionCurrent: ownsInitialSession,
          onProgress: (d, t, mismatch) => SK.showToast('loading', `${labelPrefix}翻译中… ${d} / ${t}`, {
            progress: d / t,
            mismatch: !!mismatch,
          }),
        }),
        { signal: abortSignal, labelPrefix },
      );
      const { done, failures, pageUsage, rpdWarning, integrityWarnings } = initialRun.result;

      if (abortSignal.aborted) {
        SK.sendLog('info', 'translate', 'translation aborted', { done, total, url: sessionUrl });
        if (done > 0 || (pageUsage?.inputTokens || 0) > 0 || (pageUsage?.outputTokens || 0) > 0) {
          browser.runtime.sendMessage({
            type: 'LOG_USAGE',
            payload: {
              url: sessionUrl,
              title: sessionTitle,
              engine: pageUsage.engine || options.engine || 'deepseek',
              model: pageUsage.model || options.modelOverride || undefined,
              inputTokens: pageUsage.inputTokens || 0,
              outputTokens: pageUsage.outputTokens || 0,
              cachedTokens: pageUsage.cachedTokens || 0,
              billedInputTokens: pageUsage.billedInputTokens || 0,
              billedCostUSD: pageUsage.billedCostUSD || 0,
              segments: initialRun.attemptedUnits,
              cacheHits: pageUsage.cacheHits || 0,
              durationMs: Date.now() - translateStartTime,
              timestamp: Date.now(),
              cancelled: true,
            },
          }).catch(() => {});
        }
        if (!ownsInitialSession()) return;
        abortAndRestoreTranslationDom();
        STATE.translatedHTML.clear();
        STATE.translated = false;
        STATE.translatedBy = null;
        STATE.translationRoute = null;
        STATE.lastTranslationStats = null;
        SK.showToast('success', '已取消翻译', { progress: 1, stopTimer: true, autoHideMs: 2000 });
        return;
      }

      if (!ownsInitialSession()) {
        if ((pageUsage?.inputTokens || 0) > 0 || (pageUsage?.outputTokens || 0) > 0 ||
            (pageUsage?.billedCostUSD || 0) > 0) {
          browser.runtime.sendMessage({
            type: 'LOG_USAGE',
            payload: {
              url: sessionUrl,
              title: sessionTitle,
              engine: pageUsage.engine || options.engine || 'deepseek',
              model: pageUsage.model || options.modelOverride || undefined,
              inputTokens: pageUsage.inputTokens || 0,
              outputTokens: pageUsage.outputTokens || 0,
              cachedTokens: pageUsage.cachedTokens || 0,
              billedInputTokens: pageUsage.billedInputTokens || 0,
              billedCostUSD: pageUsage.billedCostUSD || 0,
              segments: initialRun.attemptedUnits,
              cacheHits: pageUsage.cacheHits || 0,
              durationMs: Date.now() - translateStartTime,
              timestamp: Date.now(),
              outcome: 'superseded',
            },
          }).catch(() => {});
        }
        return;
      }

      if (failures.length) {
        const failedSegs = failures.reduce((s, f) => s + f.count, 0);
        const firstErr = failures[0].error;
        SK.showToast('error', `翻译部分失败:${failedSegs} / ${total} 段失败`, {
          stopTimer: true,
          detail: firstErr.slice(0, 120),
        });
      }

      const activeEngine = pageUsage.engine || options.engine || 'deepseek';
      const activeModel = pageUsage.model || options.modelOverride || null;
      STATE.translated = done > 0;
      STATE.translatedBy = done > 0 ? activeEngine : null;
      STATE.translationRoute = done > 0
        ? { engine: activeEngine, modelOverride: activeModel, glossary: glossary || null }
        : null;
      if (done > 0) startDynamicTranslationSession(budgetClaim.remaining);
      STATE.lastTranslationStats = {
        engine: activeEngine,
        model: activeModel,
        total: total + truncatedCount,
        attempted: initialRun.attemptedUnits,
        done,
        failed: Math.max(0, total - done),
        truncated: truncatedCount,
        integrityWarnings: integrityWarnings || 0,
        cacheHits: pageUsage.cacheHits || 0,
        dedupedSegments: pageUsage.dedupedSegments || 0,
      };
      Object.assign(STATE.lastTranslationStats, SK.auditTranslationCoverage?.() || {});
      STATE.stickyTranslate = false;
      STATE.stickySlot = null;

      if (!failures.length) {
        const totalTokens = pageUsage.inputTokens + pageUsage.outputTokens;
        const successMsg = truncatedCount > 0
          ? `翻译完成（${total} 段，另有 ${truncatedCount} 段因页面过长被跳过）`
          : `翻译完成（${total} 段）`;
        let detail;
        if (totalTokens > 0) {
          const billedTotalTokens = pageUsage.billedInputTokens + pageUsage.outputTokens;
          let line1 = `${SK.formatTokens(billedTotalTokens)} tokens`;
          let line2 = SK.formatMoneyFromUSD(
            pageUsage.billedCostUSD,
            settings.currencyDisplay || SK.DEFAULT_CURRENCY_DISPLAY,
            settings.usdCnyRate || SK.DEFAULT_USD_CNY_RATE,
          );
          if (pageUsage.cachedTokens > 0 && pageUsage.inputTokens > 0) {
            const hitPct = (pageUsage.cachedTokens / pageUsage.inputTokens) * 100;
            const savedPct = pageUsage.costUSD > 0
              ? ((pageUsage.costUSD - pageUsage.billedCostUSD) / pageUsage.costUSD) * 100
              : 0;
            line1 += ` (${hitPct.toFixed(0)}% hit)`;
            line2 += ` (${savedPct.toFixed(0)}% saved)`;
          }
          detail = `${line1}\n${line2}`;
        } else if (pageUsage.cacheHits === total) {
          detail = '全部缓存命中 · 本次未计费';
        }
        SK.sendLog('info', 'translate', 'page translation usage', {
          segments: total,
          inputTokens: pageUsage.inputTokens,
          cachedTokens: pageUsage.cachedTokens,
          outputTokens: pageUsage.outputTokens,
          billedInputTokens: pageUsage.billedInputTokens,
          billedTotalTokens: pageUsage.billedInputTokens + pageUsage.outputTokens,
          implicitCacheHitRate: pageUsage.inputTokens > 0
            ? `${((pageUsage.cachedTokens / pageUsage.inputTokens) * 100).toFixed(1)}%`
            : 'n/a',
          billedCostUSD: pageUsage.billedCostUSD,
          localCacheHitSegments: pageUsage.cacheHits,
          url: sessionUrl,
        });
        const residualEligible = STATE.lastTranslationStats.residualEligible || 0;
        if (residualEligible > 0 && STATE.remainingUnitBudget > 0) {
          SK.showToast('loading', `首轮完成，正在补扫 ${residualEligible} 处新内容`, {
            progress: 1,
            stopTimer: false,
            detail,
          });
        } else {
          SK.showToast('success', successMsg, {
            progress: 1,
            stopTimer: true,
            detail,
          });
        }
      }

      // 記錄用量到 IndexedDB
      if (done > 0 || (pageUsage?.inputTokens || 0) > 0 ||
          (pageUsage?.outputTokens || 0) > 0 || (pageUsage?.billedCostUSD || 0) > 0) {
        browser.runtime.sendMessage({
          type: 'LOG_USAGE',
          payload: {
            url: sessionUrl,
            title: sessionTitle,
            engine: pageUsage.engine || options.engine || 'deepseek',
            model: pageUsage.model || options.modelOverride || undefined,
            inputTokens: pageUsage.inputTokens,
            outputTokens: pageUsage.outputTokens,
            cachedTokens: pageUsage.cachedTokens,
            billedInputTokens: pageUsage.billedInputTokens,
            billedCostUSD: pageUsage.billedCostUSD,
            segments: initialRun.attemptedUnits,
            cacheHits: pageUsage.cacheHits,
            durationMs: Date.now() - translateStartTime,
            timestamp: Date.now(),
            outcome: done > 0 ? 'completed' : 'failed',
          },
        }).catch(() => {});
      }

      if (rpdWarning) {
        setTimeout(() => {
          SK.showToast('error', '提醒：今日 API 请求次数已超过预算上限', {
            detail: '翻译仍可正常使用，但请留意用量。每日计数于太平洋时间午夜重置（约北京时间下午 3 点）',
            autoHideMs: 6000,
          });
        }, 1500);
      }

      SK.startSpaObserver();
      scheduleRescanForLateContent();
    } catch (err) {
      SK.sendLog('error', 'translate', 'translatePage error', { error: err.message || String(err) });
      if (ownsInitialSession() && !abortSignal.aborted) {
        SK.showToast('error', `翻译失败:${err.message}`, { stopTimer: true });
      }
    } finally {
      if (STATE.abortController === initialController) {
        STATE.translating = false;
        STATE.abortController = null;
        reportFrameState();
      }
    }
  };

  // ─── restorePage ─────────────────────────────────────

  function restorePage() {
    if (editModeActive) toggleEditMode(false);
    // Abort first, but keep the current epoch until its exact DOM generations
    // have been restored. Advancing the epoch before restore would make every
    // fine-grained element/fragment record appear stale and leave translations
    // stranded in the page.
    abortAndRestoreTranslationDom();
    STATE.translated = false;
    STATE.translatedBy = null;  // v1.4.0
    STATE.translationRoute = null;
    STATE.lastTranslationStats = null;
    STATE.stickyTranslate = false;
    STATE.stickySlot = null;    // v1.4.12
    browser.runtime.sendMessage({
      type: 'RESET_TAB_TRANSLATION_SESSION',
      payload: { clearCoverage: false },
    }).catch(() => null).finally(() => reportFrameState());
    // 清除舊版 sticky session，避免升級後殘留狀態。
    browser.runtime.sendMessage({ type: 'STICKY_CLEAR' }).catch(() => {});
    SK.showToast('success', '已还原原文', { progress: 1, autoHideMs: 2000 });
  }

  // ─── v1.4.0: Google Translate 批次送出 ──────────────────────
  // 與 SK.translateUnits 相同架構，但送 TRANSLATE_BATCH_GOOGLE 訊息，
  // 不走術語表（Google MT 無 LLM 語意支援），回傳含 chars 的用量資訊。
  //
  // v1.4.2 格式保留：使用 serializeForGoogleTranslate 專用序列化，只標記
  // <a> 連結（【N】/【/N】）與 atomic 元素（【*N】），其餘 span/b/i/abbr 直接取文字。
  // 相比 v1.4.1 的 serializeWithPlaceholders+⟦→【 轉換，本版大幅減少標記數量
  // （通常 2-4 個，而非 10+），Google MT 不再被過多標記搞亂位置。
  SK.translateUnitsGoogle = async function translateUnitsGoogle(units, {
    onProgress,
    signal,
    isSessionCurrent,
  } = {}) {
    const total = units.length;
    const sourceTexts = units.map(unit => SK.getUnitText(unit));

    // ── 序列化：只標 <a> 連結與 atomic 元素（footnote sup 等），其餘取純文字 ──
    // 使用 Google Translate 專用序列化（【N】標記），避免 Gemini 路徑的 ⟦N⟧ 標記
    // 在 Google MT 下位置錯亂（⟦⟧ 是數學符號；【】是 CJK 標點，Google MT 原樣保留）。
    const serialized = units.map(unit => {
      if (unit.kind === 'fragment') {
        return SK.serializeFragmentForGoogleTranslate(unit);
      }
      if (unit.kind === 'attribute') {
        return { text: SK.getUnitText(unit), slots: [] };
      }
      return SK.serializeForGoogleTranslate(unit.el);
    });

    const texts = serialized.map(s => s.text);
    const slotsList = serialized.map(s => s.slots);

    let done = 0;
    let totalChars = 0;
    const failures = [];
    let integrityWarnings = 0;

    const jobs = packBatches(texts, units, slotsList, 20, 4000);
    const t0All = Date.now();
    SK.sendLog('info', 'translate', 'translateUnitsGoogle start', { batches: jobs.length, total });

    await runWithConcurrency(jobs, 5, async (job) => {
      if (signal?.aborted || (isSessionCurrent && !isSessionCurrent())) return;
      const batchIdx = jobs.indexOf(job);
      try {
        const response = await Promise.race([
          browser.runtime.sendMessage({
            type: 'TRANSLATE_BATCH_GOOGLE',
            payload: {
              texts: job.texts,
              translationContext: job.translationContext || null,
            },
          }),
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error('批次超时（90s）')), BATCH_TIMEOUT_MS)
          ),
        ]);
        if (!response?.ok) throw new Error(response?.error || '未知错误');
        totalChars += response.usage?.chars || 0;
        if (signal?.aborted || (isSessionCurrent && !isSessionCurrent())) return;
        const translations = response.result;
        if (!Array.isArray(translations) || translations.length !== job.texts.length) {
          throw new Error(`返回段数异常：预期 ${job.texts.length}，实际 ${Array.isArray(translations) ? translations.length : 0}`);
        }
        translations.forEach((tr, j) => {
          const unit = job.units[j];
          if (!tr) {
            failures.push({ start: job.start + j, count: 1, error: '译文为空' });
            return;
          }
          const slots = job.slots[j];
          // 【N】/【/N】/【*N】 換回 ⟦N⟧/⟦/N⟧/⟦*N⟧，走現有 deserializeWithPlaceholders
          const restored = slots?.length
            ? SK.restoreGoogleTranslateMarkers(tr)
            : tr;
          const injection = SK.injectTranslation(
            unit,
            restored,
            slots || [],
            sourceTexts[job.start + j],
          );
          if (injection?.applied) {
            done++;
            if (injection.integrity !== 'complete') integrityWarnings++;
          } else {
            failures.push({ start: job.start + j, count: 1, error: '页面节点已失效' });
          }
        });
        if (onProgress) onProgress(done, total);
      } catch (err) {
        SK.sendLog('error', 'translate', `google batch ${batchIdx + 1} FAILED`, { error: err.message });
        failures.push({ start: job.start, count: job.texts.length, error: err.message });
      }
    });

    SK.sendLog('info', 'translate', 'translateUnitsGoogle complete', {
      elapsed: Date.now() - t0All, done, total, failures: failures.length, chars: totalChars,
    });

    return { done, total, failures, chars: totalChars, integrityWarnings };
  };

  function dynamicBudgetIdentity(unit) {
    if (!unit || typeof unit !== 'object') return null;
    if (unit.kind === 'fragment') return unit.startNode || unit.el || null;
    return unit.el || null;
  }

  function dynamicBudgetSignature(unit) {
    return `${unit?.kind || 'element'}|${unit?.attribute || ''}|${String(SK.getUnitText(unit) || '')
      .replace(/\s+/g, ' ')
      .trim()}`;
  }

  function dynamicBudgetSignatureSet(unit, create = false) {
    const identity = dynamicBudgetIdentity(unit);
    if (!identity || (typeof identity !== 'object' && typeof identity !== 'function')) return null;
    if (!STATE.dynamicBudgetReservations?.get) STATE.dynamicBudgetReservations = new WeakMap();
    let signatures = STATE.dynamicBudgetReservations.get(identity);
    if (!signatures && create) {
      signatures = new Set();
      STATE.dynamicBudgetReservations.set(identity, signatures);
    }
    return signatures || null;
  }

  function hasDynamicBudgetReservation(unit, signature) {
    return !!dynamicBudgetSignatureSet(unit)?.has(signature);
  }

  function reserveDynamicBudget(unit, signature) {
    dynamicBudgetSignatureSet(unit, true)?.add(signature);
  }

  // 动态内容必须沿用首次翻译的引擎、模型与术语表。过去 Google 页面和备用模型
  // 在 rescan 时会悄悄切回默认主 LLM，既破坏一致性也可能产生意外费用。
  SK.translateDynamicUnits = async function translateDynamicUnits(units, { onProgress, signal } = {}) {
    // A residual unit is already represented in the current coverage
    // denominator. Retrying it must replace that unresolved slot rather than
    // append a second historical attempt to total; genuinely new SPA content
    // still expands the observable page total.
    const priorResidualEligible = Math.max(
      0,
      Number(STATE.lastTranslationStats?.residualEligible) || 0,
    );
    if (!STATE.dynamicAbortController || STATE.dynamicAbortController.signal.aborted) {
      STATE.dynamicAbortController = new AbortController();
    }
    const sessionController = STATE.dynamicAbortController;
    const epoch = STATE.translationEpoch || 0;
    const sessionUrl = location.href;
    const sessionSignal = sessionController.signal;
    const effectiveSignal = signal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([sessionSignal, signal])
      : sessionSignal;
    if (effectiveSignal.aborted) {
      return { done: 0, total: 0, failures: [], skippedByBudget: 0 };
    }

    const budgetEntries = units.map((unit, index) => {
      const signature = dynamicBudgetSignature(unit);
      return {
        unit,
        index,
        signature,
        reserved: hasDynamicBudgetReservation(unit, signature),
      };
    });
    const unreservedEntries = budgetEntries.filter(entry => !entry.reserved);
    const budgetClaim = unreservedEntries.length > 0
      ? await claimTabUnitBudget(unreservedEntries.length, null)
      : { granted: 0, remaining: STATE.remainingUnitBudget };
    if (effectiveSignal.aborted || epoch !== (STATE.translationEpoch || 0)) {
      return { done: 0, total: 0, failures: [], skippedByBudget: units.length, staleSession: true };
    }
    STATE.remainingUnitBudget = budgetClaim.remaining;
    const newlyGranted = new Set(
      unreservedEntries.slice(0, budgetClaim.granted).map(entry => entry.index),
    );
    for (const entry of unreservedEntries) {
      if (newlyGranted.has(entry.index)) reserveDynamicBudget(entry.unit, entry.signature);
    }
    const attemptedEntries = budgetEntries.filter(entry => entry.reserved || newlyGranted.has(entry.index));
    const effectiveUnits = attemptedEntries.map(entry => entry.unit);
    const attemptedIndexes = attemptedEntries.map(entry => entry.index);
    const skippedByBudget = units.length - effectiveUnits.length;
    if (effectiveUnits.length === 0) {
      return { done: 0, total: 0, failures: [], skippedByBudget, attemptedIndexes };
    }

    const route = STATE.translationRoute || { engine: STATE.translatedBy || 'deepseek' };
    const isSessionCurrent = () =>
      !effectiveSignal.aborted &&
      STATE.dynamicAbortController === sessionController &&
      epoch === (STATE.translationEpoch || 0) &&
      location.href === sessionUrl;
    let result;
    if (route.engine === 'google') {
      result = await SK.translateUnitsGoogle(effectiveUnits, {
        onProgress,
        signal: effectiveSignal,
        isSessionCurrent,
      });
    } else {
      result = await SK.translateUnits(effectiveUnits, {
        onProgress,
        signal: effectiveSignal,
        glossary: route.glossary || null,
        engine: route.engine || null,
        modelOverride: route.modelOverride || null,
        isSessionCurrent,
      });
    }
    if (!isSessionCurrent()) {
      return { ...result, done: 0, skippedByBudget, attemptedIndexes, staleSession: true };
    }
    if (STATE.lastTranslationStats) {
      const attempted = Math.max(0, Number(result.total) || 0);
      const currentTotal = Math.max(
        0,
        Number(STATE.lastTranslationStats.total) || 0,
      );
      const currentDone = Math.max(
        0,
        Number(STATE.lastTranslationStats.done) || 0,
      );
      // Only unresolved slots already present in `total` are retries. A page
      // can append fresh content while the initial request is in flight; that
      // content may already be present in the audit, but still needs to grow
      // the denominator when it is first attempted.
      const existingUnresolved = Math.min(
        priorResidualEligible,
        Math.max(0, currentTotal - currentDone),
      );
      const retriedExisting = Math.min(existingUnresolved, attempted);
      const newlyObserved = Math.max(0, attempted - retriedExisting);
      STATE.lastTranslationStats.total = currentTotal + newlyObserved;
      STATE.lastTranslationStats.attempted = Math.max(
        0,
        Number(STATE.lastTranslationStats.attempted) || 0,
      ) + attempted;
      STATE.lastTranslationStats.done = Math.min(
        STATE.lastTranslationStats.total,
        currentDone +
          Math.max(0, Number(result.done) || 0),
      );
      // `failed` is an unresolved current-batch signal, not a lifetime attempt
      // counter. Previously failed nodes may succeed on a later dynamic retry;
      // residualEligible below remains the page-level source of truth.
      STATE.lastTranslationStats.failed = Math.max(
        0,
        attempted - (Number(result.done) || 0),
      );
      STATE.lastTranslationStats.integrityWarnings += result.integrityWarnings || 0;
      STATE.lastTranslationStats.cacheHits += result.pageUsage?.cacheHits || 0;
      STATE.lastTranslationStats.dedupedSegments += result.pageUsage?.dedupedSegments || 0;
      Object.assign(STATE.lastTranslationStats, SK.auditTranslationCoverage?.() || {});
    }
    reportFrameState();
    return { ...result, skippedByBudget, attemptedIndexes };
  };

  // ─── v1.4.0: Google Translate 翻譯整頁 ──────────────────────
  SK.translatePageGoogle = async function translatePageGoogle(gtOptions = {}) {
    // v1.4.12: gtOptions.slot 由 preset 快速鍵注入，僅代表本次手動 preset。
    // v1.4.13: gtOptions.label 顯示於 loading toast
    const labelPrefix = gtOptions.label ? `[${gtOptions.label}] ` : '';
    const sessionUrl = location.href;
    const sessionTitle = document.title;
    // 若同一引擎已翻譯 → 還原（toggle）
    if (STATE.translated && STATE.translatedBy === 'google') {
      restorePage();
      return;
    }

    // 若正在翻譯中（任何引擎）→ 中止
    if (STATE.translating) {
      STATE.abortController?.abort();
      SK.showToast('loading', '正在取消翻译⋯');
      return;
    }

    // 若 LLM 翻譯已完成 → 先還原，再用 Google 翻
    if (STATE.translated) {
      restorePage();
    }

    if (!navigator.onLine) {
      SK.showToast('error', '当前处于离线状态，无法翻译。请确认网络连接后重试', { autoHideMs: 5000 });
      return;
    }

    // 簡中偵測（與 LLM 路徑相同邏輯）
    let settings = {};
    try { settings = await browser.storage.sync.get(null); } catch (_) {}
    if (location.href !== sessionUrl) return;
    let units = SK.collectParagraphs();
    if (shouldSkipSimplifiedChinesePage(settings, units)) return;

    invalidateDynamicTranslationSession();
    STATE.translating = true;
    const initialController = new AbortController();
    STATE.abortController = initialController;
    const initialEpoch = STATE.translationEpoch || 0;
    const ownsInitialSession = () =>
      STATE.abortController === initialController &&
      (STATE.translationEpoch || 0) === initialEpoch &&
      location.href === sessionUrl;
    const translateStartTime = Date.now();
    const abortSignal = initialController.signal;

    if (units.length === 0) {
      STATE.lastTranslationStats = {
        engine: 'google', model: null,
        total: 0, attempted: 0, done: 0, failed: 0, truncated: 0,
        integrityWarnings: 0, cacheHits: 0, dedupedSegments: 0,
        ...(SK.auditTranslationCoverage?.() || {}),
      };
      SK.showToast('error', '找不到可翻译的内容', { autoHideMs: 3000 });
      STATE.translating = false;
      STATE.abortController = null;
      reportFrameState();
      return;
    }

    // 超大頁面防護（沿用相同上限設定）
    let maxTotalUnits = SK.DEFAULT_MAX_TOTAL_UNITS;
    const v = settings.maxTranslateUnits;
    if (Number.isFinite(v) && v >= 0) maxTotalUnits = v;
    const discoveredUnitCount = units.length;
    const budgetClaim = await claimTabUnitBudget(discoveredUnitCount, maxTotalUnits);
    if (!ownsInitialSession()) return;
    let truncatedCount = discoveredUnitCount - budgetClaim.granted;
    if (truncatedCount > 0) units = units.slice(0, budgetClaim.granted);
    const total = units.length;
    if (total === 0) {
      STATE.lastTranslationStats = {
        engine: 'google',
        model: null,
        total: discoveredUnitCount,
        attempted: 0,
        done: 0,
        failed: 0,
        truncated: truncatedCount,
        integrityWarnings: 0,
        cacheHits: 0,
        dedupedSegments: 0,
        ...(SK.auditTranslationCoverage?.() || {}),
      };
      STATE.translating = false;
      STATE.abortController = null;
      SK.showToast('error', '已达到本页翻译段落上限，剩余内容未发送', { autoHideMs: 4000 });
      reportFrameState();
      return;
    }

    SK.showToast('loading', `${labelPrefix}Google 翻译中… 0 / ${total}`, { progress: 0, startTimer: true });

    try {
      const initialRun = await runInitialTranslationWithRetries(
        () => SK.translateUnitsGoogle(units, {
          signal: abortSignal,
          isSessionCurrent: ownsInitialSession,
          onProgress: (d, t) => SK.showToast('loading', `${labelPrefix}Google 翻译中… ${d} / ${t}`, {
            progress: d / t,
          }),
        }),
        { signal: abortSignal, labelPrefix: `${labelPrefix}Google ` },
      );
      const { done, failures, chars, integrityWarnings } = initialRun.result;

      if (abortSignal.aborted) {
        if (!ownsInitialSession()) return;
        abortAndRestoreTranslationDom();
        STATE.translatedHTML.clear();
        STATE.translated = false;
        STATE.translatedBy = null;
        STATE.translationRoute = null;
        STATE.lastTranslationStats = null;
        SK.showToast('success', '已取消翻译', { progress: 1, stopTimer: true, autoHideMs: 2000 });
        return;
      }

      if (!ownsInitialSession()) return;

      if (failures.length) {
        const failedSegs = failures.reduce((s, f) => s + f.count, 0);
        SK.showToast('error', `翻译部分失败：${failedSegs} / ${total} 段失败`, {
          stopTimer: true,
          detail: failures[0].error.slice(0, 120),
        });
      }

      STATE.translated = done > 0;
      STATE.translatedBy = done > 0 ? 'google' : null;  // v1.4.0
      STATE.translationRoute = done > 0 ? { engine: 'google', modelOverride: null, glossary: null } : null;
      if (done > 0) startDynamicTranslationSession(budgetClaim.remaining);
      STATE.lastTranslationStats = {
        engine: 'google',
        model: null,
        total: total + truncatedCount,
        attempted: initialRun.attemptedUnits,
        done,
        failed: Math.max(0, total - done),
        truncated: truncatedCount,
        integrityWarnings: integrityWarnings || 0,
        cacheHits: 0,
        dedupedSegments: 0,
      };
      Object.assign(STATE.lastTranslationStats, SK.auditTranslationCoverage?.() || {});
      STATE.stickyTranslate = false;
      STATE.stickySlot = null;

      if (!failures.length) {
        const successMsg = truncatedCount > 0
          ? `Google 翻译完成（${total} 段，另有 ${truncatedCount} 段因页面过长被跳过）`
          : `Google 翻译完成（${total} 段）`;
        const residualEligible = STATE.lastTranslationStats.residualEligible || 0;
        if (residualEligible > 0 && STATE.remainingUnitBudget > 0) {
          SK.showToast('loading', `首轮完成，正在补扫 ${residualEligible} 处新内容`, {
            progress: 1,
            stopTimer: false,
            detail: `${chars.toLocaleString()} 字元 · 免費`,
          });
        } else {
          SK.showToast('success', successMsg, {
            progress: 1,
            stopTimer: true,
            detail: `${chars.toLocaleString()} 字元 · 免費`,
          });
        }
      }

      // 記錄用量（engine 欄位由 background 的 handleTranslateGoogle 寫入）
      SK.sendLog('info', 'translate', 'google page translation done', {
        segments: total, chars, elapsed: Date.now() - translateStartTime, url: sessionUrl, title: sessionTitle,
      });

      SK.startSpaObserver();
      scheduleRescanForLateContent();
    } catch (err) {
      SK.sendLog('error', 'translate', 'translatePageGoogle error', { error: err.message || String(err) });
      if (ownsInitialSession() && !abortSignal.aborted) {
        SK.showToast('error', `翻译失败：${err.message}`, { stopTimer: true });
      }
    } finally {
      if (STATE.abortController === initialController) {
        STATE.translating = false;
        STATE.abortController = null;
        reportFrameState();
      }
    }
  };

  // ─── 編輯譯文模式 ────────────────────────────────────

  function toggleEditMode(forceState) {
    if (!STATE.translated && forceState !== false) {
      return { ok: false, error: 'translation not complete' };
    }
    const enable = typeof forceState === 'boolean' ? forceState : !editModeActive;
    const roots = SK.collectTranslationRoots?.() || [document.body];
    const els = roots.flatMap(root =>
      Array.from(root.querySelectorAll?.('[data-shinkansen-translated]') || [])
    );
    if (els.length === 0) return { ok: false, error: 'no translated elements' };

    for (const el of els) {
      if (enable) {
        el.setAttribute('contenteditable', 'true');
        el.classList.add('shinkansen-editable');
      } else {
        el.removeAttribute('contenteditable');
        el.classList.remove('shinkansen-editable');
      }
    }
    editModeActive = enable;
    SK.sendLog('info', 'system', enable ? 'edit mode ON' : 'edit mode OFF', { elements: els.length });
    reportFrameState();
    return { ok: true, editing: editModeActive, elements: els.length };
  }

  // ─── 訊息接收 ────────────────────────────────────────

  // v1.4.12: 依 preset slot 觸發對應 engine + model 翻譯。
  // 行為：閒置 → 啟動對應 preset；翻譯中 → abort；已翻譯 → restorePage（任一 slot）。
  async function handleTranslatePreset(slot) {
    // 已翻譯：任意 preset 快速鍵皆取消翻譯（統一還原）
    if (STATE.translated) {
      restorePage();
      return;
    }
    // 翻譯中：abort
    if (STATE.translating) {
      SK.sendLog('info', 'translate', 'aborting in-progress translation (preset key)');
      STATE.abortController?.abort();
      SK.showToast('loading', '正在取消翻译⋯');
      return;
    }
    // 閒置：讀 preset 定義。若 storage 還沒寫入（例如從 v1.4.11 升級第一次按快捷鍵）
    // 就 fallback 到 SK.DEFAULT_PRESETS，避免「按鍵無反應」。
    let presets = SK.DEFAULT_PRESETS;
    let modelRouting = SK.DEFAULT_MODEL_ROUTING || null;
    try {
      const { translatePresets, modelRouting: savedModelRouting } = await browser.storage.sync.get(['translatePresets', 'modelRouting']);
      if (Array.isArray(translatePresets) && translatePresets.length > 0) {
        presets = translatePresets;
      }
      modelRouting = savedModelRouting || modelRouting;
    } catch { /* 讀取失敗沿用 DEFAULT_PRESETS */ }
    const preset = presets.find(p => p.slot === slot);
    if (!preset) {
      SK.sendLog('warn', 'translate', 'preset not found for slot', { slot });
      return;
    }
    if (preset.role) {
      const normalizedRole = preset.role === 'backup' ? 'backup1' : preset.role;
      const route = (Array.isArray(modelRouting?.routes) ? modelRouting.routes : [])
        .find(item => item.role === normalizedRole)
        || (normalizedRole === 'primary' ? modelRouting?.primary : modelRouting?.backup);
      if (route?.engine && route?.model) {
        SK.translatePage({
          engine: route.engine || 'deepseek',
          modelOverride: route.model || null,
          slot,
          label: preset.label || (normalizedRole === 'primary' ? '主模型' : '备用模型'),
        });
        return;
      }
    }
    if (preset.engine === 'google') {
      SK.translatePageGoogle({ slot, label: preset.label || null });
    } else {
      SK.translatePage({
        engine: preset.engine || 'deepseek',
        modelOverride: preset.model || null,
        slot,
        label: preset.label || null,
      });
    }
  }
  // 掛到 SK 讓 command / message / 測試共用同一 preset 入口
  SK.handleTranslatePreset = handleTranslatePreset;

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === 'TRANSLATE') {
      if (!STATE.translated && !STATE.translating) handleTranslatePreset(Number(msg.payload?.slot) || 2);
      return;
    }
    if (msg?.type === 'CHECK_AUTO_TRANSLATE') {
      SK.maybeAutoTranslatePage().catch(err => {
        SK.sendLog('warn', 'system', 'auto-translate check failed', { error: err.message });
      });
      return;
    }
    if (msg?.type === 'RESTORE') {
      if (STATE.translating) STATE.abortController?.abort();
      else if (STATE.translated) restorePage();
      return;
    }
    if (msg?.type === 'TRANSLATE_PRESET') {
      handleTranslatePreset(Number(msg.payload?.slot));
      return;
    }
    if (msg?.type === 'TOGGLE_TRANSLATE') {
      // v1.4.12: 舊訊息保留（popup 按鈕用），映射為 preset slot 2（主預設）
      handleTranslatePreset(2);
      return;
    }
    if (msg?.type === 'TOGGLE_EDIT_MODE') {
      sendResponse(toggleEditMode());
      return true;
    }
    if (msg?.type === 'REQUEST_FRAME_STATE') {
      refreshCurrentCoverage();
      reportFrameState();
      sendResponse({ ok: true, frameStateReported: true });
      return true;
    }
    if (msg?.type === 'GET_STATE') {
      refreshCurrentCoverage();
      sendResponse({
        ok: true,
        translated: STATE.translated,
        editing: editModeActive,
        engine: STATE.translatedBy,
        coverage: STATE.lastTranslationStats,
      });
      return true;
    }
    // v1.2.12: YouTube 字幕翻譯開關（popup toggle 用）
    if (msg?.type === 'GET_SUBTITLE_STATE') {
      sendResponse({ ok: true, active: SK.YT?.active ?? false });
      return true;
    }
    // v1.4.0: Google Translate 快捷鍵（Opt+G）
    if (msg?.type === 'TOGGLE_TRANSLATE_GOOGLE') {
      SK.translatePageGoogle();
      return;
    }
    // v1.4.21: popup 勾選狀態直接決定「應該啟或停」，不再走 toggle 翻面
    if (msg?.type === 'SET_SUBTITLE') {
      const enabled = !!msg.payload?.enabled;
      const active = !!(SK.YT && SK.YT.active);
      if (enabled && !active) {
        SK.translateYouTubeSubtitles?.().catch(err => {
          SK.sendLog('warn', 'system', 'SET_SUBTITLE start failed', { error: err.message });
        });
      } else if (!enabled && active) {
        try { SK.stopYouTubeTranslation?.(); }
        catch (err) {
          SK.sendLog('warn', 'system', 'SET_SUBTITLE stop failed', { error: err.message });
        }
      }
      // 其餘兩種（enabled 與當前狀態相同）no-op
      return;
    }
  });

  window.__shinkansen_translate = SK.translatePage;

  // ─── Debug API ────────────────────────────────────────

  function buildSelectorPath(el) {
    const parts = [];
    let cur = el;
    while (cur && cur !== document.body && parts.length < 6) {
      let s = cur.tagName.toLowerCase();
      if (cur.id) {
        s += '#' + cur.id;
        parts.unshift(s);
        break;
      }
      if (cur.className && typeof cur.className === 'string') {
        const cls = cur.className.trim().split(/\s+/).slice(0, 2).join('.');
        if (cls) s += '.' + cls;
      }
      parts.unshift(s);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  function unitSummary(unit, i) {
    if (unit.kind === 'fragment') {
      let text = '';
      let n = unit.startNode;
      while (n) {
        text += n.textContent || '';
        if (n === unit.endNode) break;
        n = n.nextSibling;
      }
      const trimmed = text.trim();
      return {
        index: i,
        kind: 'fragment',
        tag: unit.el.tagName,
        id: unit.el.id || null,
        textLength: trimmed.length,
        textPreview: trimmed.slice(0, 200),
        hasMedia: false,
        selectorPath: buildSelectorPath(unit.el),
      };
    }
    if (unit.kind === 'attribute') {
      const text = SK.getUnitText(unit);
      return {
        index: i,
        kind: 'attribute',
        attribute: unit.attribute,
        tag: unit.el?.tagName || null,
        id: unit.el?.id || null,
        textLength: text.length,
        textPreview: text.slice(0, 200),
        hasMedia: false,
        selectorPath: buildSelectorPath(unit.el),
      };
    }
    const el = unit.el;
    return {
      index: i,
      kind: 'element',
      tag: el.tagName,
      id: el.id || null,
      textLength: (el.innerText || '').trim().length,
      textPreview: (el.innerText || '').trim().slice(0, 200),
      hasMedia: SK.containsMedia(el),
      selectorPath: buildSelectorPath(el),
    };
  }

  window.__shinkansen = {
    get version() { return browser.runtime.getManifest().version; },
    collectParagraphs() {
      return SK.collectParagraphs().map(unitSummary);
    },
    collectParagraphsWithStats() {
      const stats = {};
      const units = SK.collectParagraphs(undefined, stats);
      return {
        units: units.map(unitSummary),
        skipStats: stats,
      };
    },
    auditTranslationCoverage() {
      return SK.auditTranslationCoverage?.() || null;
    },
    serialize(el) { return SK.serializeWithPlaceholders(el); },
    deserialize(text, slots) { return SK.deserializeWithPlaceholders(text, slots); },
    testInject(el, translation) {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) {
        throw new Error('testInject: el must be an Element');
      }
      const { text, slots } = SK.serializeWithPlaceholders(el);
      const unit = { kind: 'element', el };
      SK.injectTranslation(unit, translation, slots);
      return { sourceText: text, slotCount: slots.length };
    },
    selectBestSlotOccurrences(text) {
      return SK.selectBestSlotOccurrences(text);
    },
    getState() {
      return {
        translated: STATE.translated,
        translating: STATE.translating,
        stickyTranslate: STATE.stickyTranslate,
        replacedCount: STATE.originalHTML.size,
        cacheSize: STATE.cache.size,
        guardCacheSize: STATE.translatedHTML.size,
        coverage: STATE.lastTranslationStats,
      };
    },
    setTestState(overrides) {
      if ('translated' in overrides) STATE.translated = !!overrides.translated;
      if ('stickyTranslate' in overrides) STATE.stickyTranslate = !!overrides.stickyTranslate;
    },
    testRunContentGuard() {
      return SK.testRunContentGuard();
    },
    testGoogleDocsUrl(urlString) {
      try {
        const url = new URL(urlString);
        const isEditor = url.hostname === 'docs.google.com'
          && /^\/document\/d\/[^/]+\/(edit|preview|view)/.test(url.pathname);
        const isMobileBasic = url.hostname === 'docs.google.com'
          && /^\/document\/d\/[^/]+\/mobilebasic/.test(url.pathname);
        const match = url.pathname.match(/^\/document\/d\/([^/]+)/);
        const mobileBasicUrl = match
          ? `https://docs.google.com/document/d/${match[1]}/mobilebasic`
          : null;
        return { isEditor, isMobileBasic, mobileBasicUrl };
      } catch { return { isEditor: false, isMobileBasic: false, mobileBasicUrl: null }; }
    },
  };

  // ─── 初始化 ──────────────────────────────────────────

  reportFrameState({ resetTab: window === window.top });

  SK.sendLog('info', 'system', 'content script ready', { version: browser.runtime.getManifest().version, url: location.href });

  // 首次載入時的自動翻譯
  (async () => {
    try {
      // v1.2.11: YouTube 字幕自動翻譯（優先於一般 auto-translate）
      // v1.4.13: 使用者沒設過 ytSubtitle 時視為 true（對齊 DEFAULT_SETTINGS.ytSubtitle.autoTranslate=true）
      if (SK.isYouTubePage?.()) {
        const saved = await browser.storage.sync.get('ytSubtitle');
        const ytAutoOn = (saved.ytSubtitle?.autoTranslate !== false);
        if (ytAutoOn) {
          SK.sendLog('info', 'system', 'YouTube auto-subtitle enabled, activating on load');
          // MAIN-world 攔截器從 document_start 起會保留最近字幕；立即啟動可讓首屏
          // 在模型请求期间显示“预翻译中”，不再人为多等 800ms。
          SK.translateYouTubeSubtitles?.().catch(err => {
            SK.sendLog('warn', 'system', 'YouTube auto-subtitle failed', { error: err.message });
          });
        }
        return; // YouTube 頁面不走一般 auto-translate
      }

      // 手動網頁翻譯只作用於當前頁。後續頁面是否自動翻譯，只由
      // autoTranslate + domainRules.whitelist 決定。reload 時順手清掉舊版 session sticky。
      let navType = null;
      try {
        navType = performance.getEntriesByType('navigation')?.[0]?.type || null;
      } catch { /* 舊環境不支援，視為 navigate */ }
      if (navType === 'reload') {
        await browser.runtime.sendMessage({ type: 'STICKY_CLEAR' }).catch(() => {});
        SK.sendLog('info', 'system', 'page reload, legacy sticky cleared', { navType, url: location.href });
      }

      await SK.maybeAutoTranslatePage();
    } catch (err) {
      SK.sendLog('warn', 'system', 'auto-translate check failed on load', { error: err.message });
    }
  })();

})(window.__SK);
