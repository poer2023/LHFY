// content-spa.js — LHFY SPA 導航支援 + Content Guard
// 負責：SPA 導航偵測（History API 攔截 + URL 輪詢 + hashchange）、
// MutationObserver 動態段落偵測、Content Guard 週期性修復。

(function(SK) {
  if (!SK || !SK.STATE) {
    console.warn('[LHFY] content-spa skipped: namespace not initialized');
    return;
  }

  const STATE = SK.STATE;

  let spaLastUrl = location.href;
  let spaObserver = null;
  let spaObservedRoots = new Set();
  let spaObserverPauseDepth = 0;
  let spaObserverDebounceTimer = null;
  let spaObserverRescanCount = 0;
  let spaObserverRescanInFlight = false;
  let spaObserverRescanQueued = false;
  let spaObserverRetryTimer = null;
  let spaObserverAutomaticRetryCount = 0;
  let contentGuardInterval = null;
  let spaUrlPollTimer = null;
  let spaDisabled = false;
  const GUARD_SWEEP_INTERVAL_MS = 1000;
  const SPA_OBSERVER_ATTRIBUTE_FILTER = [
    'hidden',
    'class',
    'style',
    'placeholder',
    'title',
    'aria-label',
    'aria-description',
    'alt',
    'value',
  ];
  const SPA_OBSERVER_OPTIONS = {
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: SPA_OBSERVER_ATTRIBUTE_FILTER,
    subtree: true,
  };
  const EXTENSION_HOST_IDS = new Set([
    'shinkansen-toast-host',
    'lhfy-selection-translate-host',
  ]);

  function isExtensionContextInvalidatedError(err) {
    return /Extension context invalidated|Extension context was invalidated/i.test(err?.message || String(err));
  }

  function cleanupBestEffort(fn) {
    try { fn(); } catch { /* extension context may already be invalidated */ }
  }

  function sendSpaLog(level, category, message, data) {
    cleanupBestEffort(() => SK.sendLog?.(level, category, message, data));
  }

  function disableSpaHooks() {
    spaDisabled = true;
    cleanupBestEffort(stopSpaObserver);
    cleanupBestEffort(() => {
      if (spaUrlPollTimer) clearInterval(spaUrlPollTimer);
    });
    spaUrlPollTimer = null;
    cleanupBestEffort(() => window.removeEventListener('popstate', onPopState));
    cleanupBestEffort(() => window.removeEventListener('hashchange', onHashChange));
  }

  function runSpaNavigation() {
    if (spaDisabled) return;
    handleSpaNavigation().catch((err) => {
      if (isExtensionContextInvalidatedError(err)) {
        try { disableSpaHooks(); } catch { /* noop */ }
        return;
      }
      sendSpaLog('warn', 'spa', 'SPA navigation handler failed', { error: err?.message || String(err) });
    });
  }

  // ─── 重置翻譯狀態 ────────────────────────────────────

  function resetForSpaNavigation() {
    if (STATE.translating && STATE.abortController) {
      STATE.abortController.abort();
      STATE.translating = false;
      STATE.abortController = null;
    }
    STATE.dynamicAbortController?.abort();
    STATE.dynamicAbortController = null;
    SK.cancelRescan?.();
    stopSpaObserver();
    // Persistent SPA shells keep header/search/nav nodes connected across
    // routes. Generation-aware restore helpers only undo DOM that is still
    // exactly our last translation; novel page-owned content is preserved.
    SK.restoreElementTranslations?.();
    SK.restoreAttributeTranslations?.();
    STATE.translationEpoch = (STATE.translationEpoch || 0) + 1;
    STATE.dynamicBudgetReservations = new WeakMap();
    STATE.originalHTML.clear();
    STATE.translatedHTML.clear();
    STATE.translatedElementRecords?.clear();
    STATE.translatedFragmentRecords?.clear();
    // Release any detached/novel generation references left after safe restore.
    STATE.originalAttributes.clear();
    STATE.translatedAttributes.clear();
    STATE.cache.clear();
    STATE.translated = false;
    STATE.translatedBy = null;
    STATE.translationRoute = null;
    STATE.lastTranslationStats = null;
    STATE.stickyTranslate = false;
    STATE.stickySlot = null;
    STATE._glossaryPromise = null;
    const isTopFrame = window === window.top;
    if (isTopFrame) {
      const reset = SK.safeRuntimeSendMessage?.({ type: 'RESET_TAB_TRANSLATION_SESSION' });
      Promise.resolve(reset).finally(() => SK.reportFrameState?.({ resetTab: true }));
    } else {
      SK.reportFrameState?.();
    }
    SK.hideToast?.();
    sendSpaLog('info', 'spa', 'SPA navigation detected, state reset', { url: location.href, stickyTranslate: STATE.stickyTranslate });
  }

  // ─── 自動翻譯網站名單比對 ────────────────────────────

  SK.isDomainWhitelisted = async function isDomainWhitelisted() {
    try {
      const response = await browser.runtime.sendMessage({ type: 'GET_TAB_AUTO_TRANSLATE_STATE' });
      return !!response?.ok && !!response.shouldTranslate;
    } catch (err) {
      sendSpaLog('warn', 'system', 'isDomainWhitelisted: failed to read storage', { error: err.message });
      return false;
    }
  };

  // ─── SPA 導航處理 ────────────────────────────────────

  async function handleSpaNavigation() {
    if (spaDisabled) return;
    const newUrl = location.href;
    if (newUrl === spaLastUrl) return;
    spaLastUrl = newUrl;
    resetForSpaNavigation();

    await new Promise(r => setTimeout(r, SK.SPA_NAV_SETTLE_MS));

    try {
      if (await SK.isDomainWhitelisted()) {
        if (typeof SK.translatePage !== 'function') {
          sendSpaLog('warn', 'spa', 'SPA nav: translatePage not ready, skipping auto-translate', { url: location.href });
          return;
        }
        sendSpaLog('info', 'spa', 'SPA nav: domain in auto-translate list, translating', { url: location.href });
        SK.translatePage({ label: '自动翻译' });
        return;
      }
    } catch (err) {
      sendSpaLog('warn', 'spa', 'SPA nav: auto-translate list check failed', { error: err.message });
    }
  }

  // ─── History API 攔截 ─────────────────────────────────
  // 防止 content script 重複執行時（例如 extension reload）產生雙層 patch，
  // 導致 _origPushState 指向已被 patch 的版本，形成循環呼叫。

  const nativePushState = History.prototype.pushState;
  const nativeReplaceState = History.prototype.replaceState;

  if (typeof nativePushState === 'function' && typeof nativeReplaceState === 'function') {
    history.pushState = function (...args) {
      const result = nativePushState.apply(history, args);
      runSpaNavigation();
      return result;
    };
    history.replaceState = function (...args) {
      const result = nativeReplaceState.apply(history, args);
      runSpaNavigation();
      return result;
    };
    history.pushState.__sk_patched = true;
  }

  function onPopState() { runSpaNavigation(); }
  function onHashChange() { runSpaNavigation(); }
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);

  // ─── URL 輪詢（SPA 導航 safety net） ─────────────────

  const SPA_URL_POLL_MS = 500;
  spaUrlPollTimer = setInterval(() => {
    if (spaDisabled) return;
    if (location.href !== spaLastUrl) {
      runSpaNavigation();
    }
  }, SPA_URL_POLL_MS);

  // ─── MutationObserver（動態段落偵測） ─────────────────

  // 全域文字去重會漏掉無限捲動裡不同節點上的相同文案。改以
  // 「節點身份 + unit kind/attribute + 原文」追蹤成功與 pending 單元。
  let spaObserverSeenUnits = new WeakMap();
  let spaObserverPendingUnits = new WeakMap();

  function isExtensionOwnedRoot(root) {
    return !!root?.host && EXTENSION_HOST_IDS.has(root.host.id);
  }

  function getTranslationRoots() {
    const roots = [];
    const seen = new Set();
    const add = root => {
      if (!root || seen.has(root) || isExtensionOwnedRoot(root)) return;
      if (![Node.DOCUMENT_NODE, Node.DOCUMENT_FRAGMENT_NODE, Node.ELEMENT_NODE].includes(root.nodeType)) return;
      seen.add(root);
      roots.push(root);
    };

    const currentDocument = typeof document === 'undefined' ? null : document;
    add(currentDocument?.body);
    if (typeof SK.collectTranslationRoots === 'function') {
      try {
        const supplied = SK.collectTranslationRoots();
        if (supplied && typeof supplied[Symbol.iterator] === 'function') {
          for (const root of supplied) add(root);
        } else {
          add(supplied);
        }
      } catch (err) {
        sendSpaLog('warn', 'spa', 'collectTranslationRoots failed, using body only', {
          error: err?.message || String(err),
        });
      }
    }
    return roots;
  }

  function syncSpaObserverRoots() {
    if (!spaObserver || spaObserverPauseDepth > 0) return { newRoots: 0, totalRoots: 0 };
    const roots = getTranslationRoots();
    const currentRoots = new Set(roots);
    for (const oldRoot of spaObservedRoots) {
      if (!currentRoots.has(oldRoot)) spaObservedRoots.delete(oldRoot);
    }

    let newRoots = 0;
    for (const root of roots) {
      if (!spaObservedRoots.has(root)) {
        spaObservedRoots.add(root);
        newRoots++;
      }
      try {
        spaObserver.observe(root, SPA_OBSERVER_OPTIONS);
      } catch (err) {
        sendSpaLog('warn', 'spa', 'failed to observe translation root', {
          error: err?.message || String(err),
          nodeType: root?.nodeType,
        });
      }
    }
    return { newRoots, totalRoots: roots.length };
  }

  function withSpaObserverPaused(writeFn) {
    const observerAtEntry = spaObserver;
    const outermost = !!observerAtEntry && spaObserverPauseDepth === 0;
    spaObserverPauseDepth++;
    if (outermost) {
      const queued = observerAtEntry.takeRecords();
      if (queued.length > 0) onSpaObserverMutations(queued);
      observerAtEntry.disconnect();
    }
    try {
      return writeFn();
    } finally {
      spaObserverPauseDepth = Math.max(0, spaObserverPauseDepth - 1);
      if (outermost && spaObserver === observerAtEntry && spaObserverPauseDepth === 0) {
        syncSpaObserverRoots();
      }
    }
  }

  // API 等待期間仍持續觀察，只在同步 DOM 注入的一瞬間暫停 observer。
  if (typeof SK.injectTranslation === 'function' && !SK.injectTranslation.__skSpaObserverPaused) {
    const originalInjectTranslation = SK.injectTranslation;
    const pausedInjectTranslation = function pausedInjectTranslation(...args) {
      return withSpaObserverPaused(() => originalInjectTranslation.apply(this, args));
    };
    pausedInjectTranslation.__skSpaObserverPaused = true;
    SK.injectTranslation = pausedInjectTranslation;
  }

  SK.startSpaObserver = function startSpaObserver() {
    if (spaObserver) {
      syncSpaObserverRoots();
      return;
    }
    spaObserverRescanCount = 0;
    spaObserverRescanQueued = false;
    spaObserverAutomaticRetryCount = 0;
    spaObserverSeenUnits = new WeakMap();
    spaObserverPendingUnits = new WeakMap();
    spaObservedRoots = new Set();
    spaObserver = new MutationObserver(onSpaObserverMutations);
    const { totalRoots } = syncSpaObserverRoots();
    if (!contentGuardInterval) {
      contentGuardInterval = setInterval(() => {
        // attachShadow() 不必然產生 light-DOM mutation；週期同步補上後建 root。
        const { newRoots } = syncSpaObserverRoots();
        if (newRoots > 0) scheduleSpaObserverRescan();
        runContentGuard();
      }, GUARD_SWEEP_INTERVAL_MS);
    }
    sendSpaLog('info', 'spa', 'SPA observer started', { roots: totalRoots });
  };

  function stopSpaObserver() {
    if (spaObserverDebounceTimer) {
      clearTimeout(spaObserverDebounceTimer);
      spaObserverDebounceTimer = null;
    }
    if (spaObserverRetryTimer) {
      clearTimeout(spaObserverRetryTimer);
      spaObserverRetryTimer = null;
    }
    if (contentGuardInterval) {
      clearInterval(contentGuardInterval);
      contentGuardInterval = null;
    }
    if (spaObserver) {
      spaObserver.disconnect();
      spaObserver = null;
    }
    spaObservedRoots.clear();
    spaObserverPauseDepth = 0;
    spaObserverRescanCount = 0;
    spaObserverRescanQueued = false;
    spaObserverAutomaticRetryCount = 0;
    spaObserverSeenUnits = new WeakMap();
    spaObserverPendingUnits = new WeakMap();
  }
  SK.stopSpaObserver = stopSpaObserver;

  // ─── Content Guard ────────────────────────────────────

  const GUARDED_TRANSLATED_ATTRIBUTES = new Set([
    'placeholder',
    'title',
    'aria-label',
    'aria-description',
    'alt',
    'value',
    'textContent',
  ]);

  function translatedTextFingerprint(value) {
    return String(value || '')
      .normalize('NFKC')
      .toLocaleLowerCase()
      // Live counters commonly change while the translated label stays the
      // same ("Heroes 1.2K" → "英雄区 1.3K"). They are page state, not a new
      // source generation.
      .replace(/\p{N}+(?:[.,]\p{N}+)*\s*[kmb]?/giu, ' ')
      .replace(/[^\p{L}]+/gu, ' ')
      .trim();
  }

  function isTranslatedTextDerivative(currentValue, translatedValue) {
    const current = translatedTextFingerprint(currentValue);
    const translated = translatedTextFingerprint(translatedValue);
    if (!current || !translated) return false;
    // Numeric counters and punctuation are removed by the fingerprint above,
    // so their ordinary live updates still compare exactly. A substring rule
    // is unsafe here: appending a short English label to a long translated
    // card also looks like an 80% match, which would incorrectly bless that
    // novel source as translated and later delete it during restore.
    return current === translated;
  }

  function htmlVisibleText(el, html) {
    const template = el.ownerDocument.createElement('template');
    template.innerHTML = html;
    return template.content.textContent || '';
  }

  function readGuardedAttributeValue(el, attribute) {
    if (attribute === 'textContent') return el.textContent || '';
    if (attribute === 'value' && typeof el.value === 'string') return el.value;
    return el.hasAttribute(attribute) ? (el.getAttribute(attribute) || '') : '';
  }

  function isKnownAttributeOverwrite(el, attribute, translatedValue, originalSnapshot) {
    if (!originalSnapshot) return false;
    if (attribute === 'textContent') {
      const currentText = el.textContent || '';
      if (currentText === translatedValue) return false;
      return currentText === originalSnapshot.value;
    }
    if (attribute === 'value') {
      const currentAttribute = el.hasAttribute('value') ? el.getAttribute('value') : null;
      const originalAttribute = originalSnapshot.hadAttribute
        ? (originalSnapshot.value ?? '')
        : null;
      const currentProperty = typeof el.value === 'string' ? el.value : currentAttribute;
      const originalProperty = originalSnapshot.propertyValue ?? originalAttribute;
      if (currentAttribute === translatedValue && currentProperty === translatedValue) return false;
      const attributeIsKnown = currentAttribute === translatedValue || currentAttribute === originalAttribute;
      const propertyIsKnown = currentProperty === translatedValue || currentProperty === originalProperty;
      const reverted = currentAttribute === originalAttribute || currentProperty === originalProperty;
      return attributeIsKnown && propertyIsKnown && reverted;
    }
    const currentValue = el.hasAttribute(attribute) ? el.getAttribute(attribute) : null;
    if (currentValue === translatedValue) return false;
    const originalValue = originalSnapshot.hadAttribute
      ? (originalSnapshot.value ?? '')
      : null;
    return currentValue === originalValue;
  }

  function applyTranslatedAttributeValue(el, attribute, value) {
    if (attribute === 'textContent') {
      el.textContent = value;
      return;
    }
    if (attribute === 'value') {
      el.setAttribute('value', value);
      if (typeof el.value === 'string') el.value = value;
      return;
    }
    el.setAttribute(attribute, value);
  }

  function collectAttributeGuardActions() {
    const repairs = [];
    const refreshes = [];
    const rescans = [];
    for (const [el, translatedValues] of STATE.translatedAttributes) {
      if (!el?.isConnected) continue;
      for (const [attribute, translatedValue] of translatedValues) {
        if (!GUARDED_TRANSLATED_ATTRIBUTES.has(attribute)) continue;
        const originalSnapshot = STATE.originalAttributes.get(el)?.get(attribute);
        // A framework frequently replays the exact source snapshot. Repair
        // only that known rollback. Novel text belongs to the page and must
        // remain visible so the observer can collect and translate it.
        if (isKnownAttributeOverwrite(el, attribute, translatedValue, originalSnapshot)) {
          repairs.push([el, attribute, translatedValue]);
          continue;
        }
        const currentValue = readGuardedAttributeValue(el, attribute);
        if (currentValue !== translatedValue &&
            isTranslatedTextDerivative(currentValue, translatedValue)) {
          refreshes.push([el, attribute, currentValue]);
        } else if (currentValue !== translatedValue) {
          // Property-only updates such as input[type=button].value = 'New'
          // do not emit an attribute mutation. Keep the novel value untouched,
          // but explicitly wake the shared observer queue so it can be collected.
          rescans.push([el, attribute]);
        }
      }
    }
    return { repairs, refreshes, rescans };
  }

  function collectHtmlGuardActions({ respectViewport }) {
    const repairs = [];
    const refreshes = [];
    const releases = [];
    const fragmentParents = new Set(
      Array.from(STATE.translatedFragmentRecords || [], record => record.parent),
    );
    for (const [el, savedHTML] of Array.from(STATE.translatedHTML.entries())) {
      // Fragment generations are repaired/restored at their exact Text nodes.
      // Whole-parent innerHTML writes can detach nested buttons and other
      // independently translated fragments, so they never enter this path.
      if (fragmentParents.has(el)) continue;
      if (!el?.isConnected) {
        STATE.originalHTML.delete(el);
        STATE.translatedHTML.delete(el);
        continue;
      }
      if (el.innerHTML === savedHTML) continue;
      const originalHTML = STATE.originalHTML.get(el);
      if (originalHTML !== undefined && el.innerHTML === originalHTML) {
        if (respectViewport) {
          const rect = el.getBoundingClientRect();
          if (rect.bottom < -500 || rect.top > window.innerHeight + 500) continue;
        }
        repairs.push([el, savedHTML]);
        continue;
      }

      if (isTranslatedTextDerivative(el.textContent || '', htmlVisibleText(el, savedHTML))) {
        // The page changed a live counter or wrapper around our current
        // translation. Keep the original snapshot, but advance the exact
        // translated guard value so Show Original can still restore English.
        refreshes.push([el, el.innerHTML]);
        continue;
      }

      // React/virtualized feeds reuse a stable element for a different item.
      // Release the old generation instead of forcing its translation onto
      // novel DOM; removing our marker makes the new source collectible.
      releases.push(el);
    }
    return { repairs, refreshes, releases };
  }

  function normalizedFragmentRecordText(record) {
    return String((record?.textNodes || []).map(node => node?.nodeValue || '').join(' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function collectFragmentGuardRepairs() {
    const repairs = [];
    for (const record of Array.from(STATE.translatedFragmentRecords || [])) {
      if (record?.epoch !== (STATE.translationEpoch || 0) || !record.parent?.isConnected) continue;
      if (!Array.isArray(record.textNodes) || record.textNodes.length === 0) continue;
      if (!record.textNodes.every(node => node?.isConnected)) continue;
      if (!Array.isArray(record.translatedTextValues) ||
          record.translatedTextValues.length !== record.textNodes.length) continue;
      const current = normalizedFragmentRecordText(record);
      const source = String(record.sourceText || '').replace(/\s+/g, ' ').trim();
      if (current && source && current === source) repairs.push(record);
    }
    return repairs;
  }

  function applyFragmentGuardRepair(record) {
    record.textNodes.forEach((node, index) => {
      node.nodeValue = record.translatedTextValues[index];
      SK.markTranslatedFragmentNode?.(node, record.sourceText || 'guard-fragment-repair');
    });
  }

  function runContentGuard() {
    if (!STATE.translated) return;
    const {
      repairs: htmlRepairs,
      refreshes: htmlRefreshes,
      releases: htmlReleases,
    } = collectHtmlGuardActions({
      respectViewport: true,
    });
    const {
      repairs: attributeRepairs,
      refreshes: attributeRefreshes,
      rescans: attributeRescans,
    } = collectAttributeGuardActions();
    const fragmentRepairs = collectFragmentGuardRepairs();
    if (htmlRepairs.length === 0 && htmlRefreshes.length === 0 &&
        attributeRepairs.length === 0 && attributeRefreshes.length === 0 &&
        htmlReleases.length === 0 && fragmentRepairs.length === 0 &&
        attributeRescans.length === 0) return;
    withSpaObserverPaused(() => {
      for (const record of fragmentRepairs) applyFragmentGuardRepair(record);
      for (const [el, savedHTML] of htmlRepairs) {
        el.innerHTML = savedHTML;
        SK.refreshTranslatedElementGeneration?.(el, 'guard-repair');
      }
      for (const [el, currentHTML] of htmlRefreshes) {
        STATE.translatedHTML.set(el, currentHTML);
        SK.refreshTranslatedElementGeneration?.(el, 'guard-refresh');
      }
      for (const [el, attribute, value] of attributeRepairs) {
        applyTranslatedAttributeValue(el, attribute, value);
      }
      for (const [el, attribute, value] of attributeRefreshes) {
        const translatedValues = STATE.translatedAttributes.get(el);
        if (translatedValues) translatedValues.set(attribute, value);
      }
      for (const el of htmlReleases) {
        STATE.originalHTML.delete(el);
        STATE.translatedHTML.delete(el);
        el.removeAttribute('data-shinkansen-translated');
      }
    });
    if (htmlReleases.length > 0 || attributeRescans.length > 0) scheduleSpaObserverRescan();
    sendSpaLog('info', 'guard', 'Content guard restored overwritten translations', {
      html: htmlRepairs.length,
      attributes: attributeRepairs.length,
      refreshedHtmlGeneration: htmlRefreshes.length,
      refreshedAttributeGeneration: attributeRefreshes.length,
      novelAttributesQueued: attributeRescans.length,
      releasedNovelHtml: htmlReleases.length,
      fragmentText: fragmentRepairs.length,
    });
  }

  // 暴露給 Debug API
  SK.testRunContentGuard = function testRunContentGuard() {
    if (!STATE.translated) return 0;
    const {
      repairs: htmlRepairs,
      refreshes: htmlRefreshes,
      releases: htmlReleases,
    } = collectHtmlGuardActions({
      respectViewport: false,
    });
    const {
      repairs: attributeRepairs,
      refreshes: attributeRefreshes,
      rescans: attributeRescans,
    } = collectAttributeGuardActions();
    const fragmentRepairs = collectFragmentGuardRepairs();
    if (htmlRepairs.length === 0 && htmlRefreshes.length === 0 &&
        attributeRepairs.length === 0 && attributeRefreshes.length === 0 &&
        htmlReleases.length === 0 && fragmentRepairs.length === 0 &&
        attributeRescans.length === 0) return 0;
    withSpaObserverPaused(() => {
      for (const record of fragmentRepairs) applyFragmentGuardRepair(record);
      for (const [el, savedHTML] of htmlRepairs) {
        el.innerHTML = savedHTML;
        SK.refreshTranslatedElementGeneration?.(el, 'guard-repair');
      }
      for (const [el, currentHTML] of htmlRefreshes) {
        STATE.translatedHTML.set(el, currentHTML);
        SK.refreshTranslatedElementGeneration?.(el, 'guard-refresh');
      }
      for (const [el, attribute, value] of attributeRepairs) {
        applyTranslatedAttributeValue(el, attribute, value);
      }
      for (const [el, attribute, value] of attributeRefreshes) {
        const translatedValues = STATE.translatedAttributes.get(el);
        if (translatedValues) translatedValues.set(attribute, value);
      }
      for (const el of htmlReleases) {
        STATE.originalHTML.delete(el);
        STATE.translatedHTML.delete(el);
        el.removeAttribute('data-shinkansen-translated');
      }
    });
    if (htmlReleases.length > 0 || attributeRescans.length > 0) scheduleSpaObserverRescan();
    return htmlRepairs.length + htmlRefreshes.length +
      attributeRepairs.length + attributeRefreshes.length + fragmentRepairs.length;
  };

  function closestAcrossOpenRoots(node, selector) {
    let el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (el) {
      if (el.matches?.(selector) || el.closest?.(selector)) return true;
      el = el.getRootNode?.()?.host || null;
    }
    return false;
  }

  function isIgnoredObserverNode(node) {
    return closestAcrossOpenRoots(node,
      '#shinkansen-toast-host, #lhfy-selection-translate-host, ' +
      '.ytp-caption-window-container, .ytp-caption-segment');
  }

  function hasAtLeastTwoLetters(text) {
    const letters = String(text || '').match(/\p{L}/gu);
    return !!letters && letters.length >= 2;
  }

  function isButtonValueElement(el) {
    if (el?.tagName !== 'INPUT') return false;
    return ['button', 'submit', 'reset'].includes(String(el.type || '').toLowerCase());
  }

  function observerAttributeText(el, attribute) {
    if (attribute === 'value') {
      if (!isButtonValueElement(el)) return '';
      return typeof el.value === 'string' ? el.value : el.getAttribute?.('value');
    }
    return el.getAttribute?.(attribute);
  }

  function elementHasCandidateText(el) {
    if (!el) return false;
    if (hasAtLeastTwoLetters(el.textContent)) return true;
    const textAttributes = SPA_OBSERVER_ATTRIBUTE_FILTER.filter(name =>
      name !== 'hidden' && name !== 'class' && name !== 'style');
    for (const name of textAttributes) {
      if (hasAtLeastTwoLetters(observerAttributeText(el, name))) return true;
    }
    const selector = '[placeholder], [title], [aria-label], [aria-description], [alt], [value]';
    for (const descendant of el.querySelectorAll?.(selector) || []) {
      for (const name of textAttributes) {
        if (hasAtLeastTwoLetters(observerAttributeText(descendant, name))) return true;
      }
    }
    return false;
  }

  function mutationContainsCandidate(mutation) {
    if (isIgnoredObserverNode(mutation.target)) return false;
    if (mutation.type === 'characterData') {
      // Validate the fragment marker before collecting. Virtualized feeds often
      // retain a Text node and only change nodeValue for the next row; a stale
      // marker must be released so that generation enters the pending ledger.
      SK.isCurrentTranslatedFragmentNode?.(mutation.target);
      return hasAtLeastTwoLetters(mutation.target.textContent);
    }
    if (mutation.type === 'attributes') {
      return elementHasCandidateText(mutation.target);
    }
    if (mutation.type !== 'childList') return false;
    return Array.from(mutation.addedNodes).some(node => {
      if (isIgnoredObserverNode(node)) return false;
      if (node.nodeType === Node.TEXT_NODE) return hasAtLeastTwoLetters(node.nodeValue);
      return node.nodeType === Node.ELEMENT_NODE && elementHasCandidateText(node);
    });
  }

  function onSpaObserverMutations(mutations) {
    if (!STATE.translated) { stopSpaObserver(); return; }
    if (spaObserverRescanCount >= SK.SPA_OBSERVER_MAX_RESCANS) return;

    const { newRoots } = syncSpaObserverRoots();
    const removedVisibleContent = mutations.some(mutation =>
      mutation.type === 'childList' && mutation.removedNodes?.length > 0
    );
    if (newRoots === 0 && !removedVisibleContent && !mutations.some(mutationContainsCandidate)) return;
    // A genuine page mutation starts a fresh bounded retry window. Provider
    // failures themselves do not create DOM mutations because injection is
    // paused around extension writes.
    spaObserverAutomaticRetryCount = 0;
    if (spaObserverRetryTimer) {
      clearTimeout(spaObserverRetryTimer);
      spaObserverRetryTimer = null;
    }
    scheduleSpaObserverRescan();
  }

  function unitText(unit) {
    return SK.getUnitText(unit);
  }

  function unitIdentity(unit) {
    if (!unit) return null;
    if (unit.kind === 'fragment') return unit.startNode || unit.el || null;
    return unit.el || null;
  }

  function normalizedUnitText(unit) {
    return String(unitText(unit) || '').replace(/\s+/g, ' ').trim();
  }

  function unitSignature(unit, source = normalizedUnitText(unit)) {
    return `${unit?.kind || 'element'}|${unit?.attribute || ''}|${source}`;
  }

  function unitSignatureChannel(unit) {
    return `${unit?.kind || 'element'}|${unit?.attribute || ''}|`;
  }

  function signatureSetFor(map, identity, create) {
    if (!identity || (typeof identity !== 'object' && typeof identity !== 'function')) return null;
    let signatures = map.get(identity);
    if (!signatures && create) {
      signatures = new Set();
      map.set(identity, signatures);
    }
    return signatures || null;
  }

  function hasUnitSignature(map, unit, signature) {
    return !!signatureSetFor(map, unitIdentity(unit), false)?.has(signature);
  }

  function addUnitSignature(map, unit, signature) {
    signatureSetFor(map, unitIdentity(unit), true)?.add(signature);
  }

  function deleteUnitSignature(map, unit, signature) {
    const identity = unitIdentity(unit);
    const signatures = signatureSetFor(map, identity, false);
    if (!signatures) return;
    signatures.delete(signature);
    if (signatures.size === 0) map.delete(identity);
  }

  function releaseOlderGenerationSignatures(map, unit, currentSignature) {
    const signatures = signatureSetFor(map, unitIdentity(unit), false);
    if (!signatures || signatures.has(currentSignature)) return;
    const channel = unitSignatureChannel(unit);
    for (const signature of Array.from(signatures)) {
      if (signature.startsWith(channel)) signatures.delete(signature);
    }
    if (signatures.size === 0) map.delete(unitIdentity(unit));
  }

  function collectUnseenUnits() {
    const units = [];
    const scanSignatures = new WeakMap();
    for (const root of getTranslationRoots()) {
      let collected = [];
      try {
        collected = SK.collectParagraphs(root) || [];
      } catch (err) {
        sendSpaLog('warn', 'spa', 'collectParagraphs failed for translation root', {
          error: err?.message || String(err),
          nodeType: root?.nodeType,
        });
        continue;
      }
      for (const unit of collected) {
        if (!unitIdentity(unit)) continue;
        const source = normalizedUnitText(unit);
        const signature = unitSignature(unit, source);
        if (!source || hasUnitSignature(scanSignatures, unit, signature)) continue;
        addUnitSignature(scanSignatures, unit, signature);
        // A virtual row may legitimately cycle A → B → A on the same node.
        // Keep only the current source generation per unit channel; a lifetime
        // set would suppress the third render forever as a historical duplicate.
        releaseOlderGenerationSignatures(spaObserverSeenUnits, unit, signature);
        releaseOlderGenerationSignatures(spaObserverPendingUnits, unit, signature);
        if (hasUnitSignature(spaObserverSeenUnits, unit, signature)) continue;
        if (hasUnitSignature(spaObserverPendingUnits, unit, signature)) continue;
        units.push(unit);
      }
    }
    return units;
  }

  function scheduleSpaObserverRescan() {
    if (!STATE.translated) return;
    if (spaObserverRescanInFlight) {
      spaObserverRescanQueued = true;
      return;
    }
    if (spaObserverDebounceTimer) clearTimeout(spaObserverDebounceTimer);
    spaObserverDebounceTimer = setTimeout(() => {
      spaObserverDebounceTimer = null;
      spaObserverRescan().catch(err => {
        sendSpaLog('warn', 'spa', 'SPA observer rescan crashed', {
          error: err?.message || String(err),
        });
      });
    }, SK.SPA_OBSERVER_DEBOUNCE_MS);
  }
  SK.scheduleSpaObserverRescan = scheduleSpaObserverRescan;

  async function spaObserverRescan() {
    spaObserverDebounceTimer = null;
    if (!STATE.translated) return;
    if (spaObserverRescanInFlight) {
      spaObserverRescanQueued = true;
      return;
    }
    if (spaObserverRescanCount >= SK.SPA_OBSERVER_MAX_RESCANS) {
      sendSpaLog('info', 'spa', 'SPA observer: reached max rescans, stopping NEW translations only', { maxRescans: SK.SPA_OBSERVER_MAX_RESCANS });
      return;
    }
    if (typeof SK.collectParagraphs !== 'function' || typeof SK.translateDynamicUnits !== 'function') return;

    spaObserverRescanInFlight = true;
    spaObserverRescanQueued = false;
    spaObserverRescanCount++;
    try {
      syncSpaObserverRoots();
      let newUnits = collectUnseenUnits();
      if (newUnits.length === 0) {
        SK.refreshCurrentCoverage?.();
        SK.reportFrameState?.();
        return;
      }
      const configuredLimit = Number(SK.SPA_OBSERVER_MAX_UNITS);
      const batchLimit = Number.isFinite(configuredLimit) && configuredLimit > 0
        ? Math.max(1, Math.floor(configuredLimit))
        : newUnits.length;
      const batchCount = Math.ceil(newUnits.length / batchLimit);
      if (batchCount > 1) {
        sendSpaLog('info', 'spa', 'SPA observer draining all discovered units', {
          found: newUnits.length,
          batchLimit,
          batches: batchCount,
        });
      }

      let processed = 0;
      let totalDone = 0;
      let totalFailed = 0;
      let totalBudgetSkipped = 0;
      sendSpaLog('info', 'spa', `SPA observer rescan #${spaObserverRescanCount}`, {
        newUnits: newUnits.length,
        batches: batchCount,
      });
      SK.showToast('loading', `翻译新内容… 0 / ${newUnits.length}`, { progress: 0, startTimer: true });

      for (let start = 0; start < newUnits.length && STATE.translated; start += batchLimit) {
        const batch = newUnits.slice(start, start + batchLimit);
        const pendingEntries = batch.map(unit => ({ unit, signature: unitSignature(unit) }));
        for (const entry of pendingEntries) {
          addUnitSignature(spaObserverPendingUnits, entry.unit, entry.signature);
        }

        try {
          const result = await SK.translateDynamicUnits(batch, {
            onProgress: d => {
              const current = Math.min(newUnits.length, processed + d);
              SK.showToast('loading', `翻译新内容… ${current} / ${newUnits.length}`, {
                progress: current / newUnits.length,
              });
            },
          });
          const failures = Array.isArray(result?.failures) ? result.failures : [];
          const attemptedIndexes = Array.isArray(result?.attemptedIndexes)
            ? result.attemptedIndexes
              .map(index => Number(index))
              .filter(index => Number.isInteger(index) && index >= 0 && index < batch.length)
            : Array.from({ length: Math.max(0, Number(result?.total) || 0) }, (_, index) => index);
          const attemptedIndexSet = new Set(attemptedIndexes);
          const failedIndexes = new Set();
          for (const failure of failures) {
            const failureStart = Number.isFinite(Number(failure?.start)) ? Number(failure.start) : 0;
            const failureCount = Math.max(1, Number(failure?.count) || 1);
            for (let i = 0; i < failureCount; i++) {
              const originalIndex = attemptedIndexes[failureStart + i];
              if (originalIndex !== undefined) failedIndexes.add(originalIndex);
            }
          }
          const done = Math.max(0, Number(result?.done) || 0);
          const attempted = attemptedIndexes.length;
          const budgetSkipped = Math.max(0, Math.min(
            batch.length - attempted,
            Number(result?.skippedByBudget) || 0,
          ));
          const expectedSuccesses = attempted - failedIndexes.size;
          const canTrustSuccessfulIndexes = done >= expectedSuccesses;

          pendingEntries.forEach((entry, index) => {
            deleteUnitSignature(spaObserverPendingUnits, entry.unit, entry.signature);
            if (!attemptedIndexSet.has(index)) {
              // Budget-blocked units stay visible to the coverage audit but do
              // not churn the provider queue until a fresh translation session.
              addUnitSignature(spaObserverSeenUnits, entry.unit, entry.signature);
            } else if (canTrustSuccessfulIndexes && !failedIndexes.has(index)) {
              addUnitSignature(spaObserverSeenUnits, entry.unit, entry.signature);
            }
          });
          totalDone += done;
          totalBudgetSkipped += budgetSkipped;
          totalFailed += failures.reduce((sum, failure) =>
            sum + Math.max(1, Number(failure?.count) || 1), 0);
        } catch (err) {
          // 整批失敗只清 pending，不進 seen；後續 mutation 可重試。
          for (const entry of pendingEntries) {
            deleteUnitSignature(spaObserverPendingUnits, entry.unit, entry.signature);
          }
          totalFailed += batch.length;
          sendSpaLog('warn', 'spa', 'SPA observer batch failed; units remain retryable', {
            start,
            count: batch.length,
            error: err?.message || String(err),
          });
        }
        processed += batch.length;
      }

      if (!STATE.translated) return;
      sendSpaLog('info', 'spa', `SPA observer rescan #${spaObserverRescanCount} done`, {
        done: totalDone,
        failed: totalFailed,
        budgetSkipped: totalBudgetSkipped,
        batches: batchCount,
      });
      if (totalBudgetSkipped > 0) {
        SK.showToast('error', `已达到本页翻译段落上限，${totalBudgetSkipped} 段未发送`, { stopTimer: true });
      } else if (totalFailed > 0) {
        const maxAutomaticRetries = Math.max(
          0,
          Number(SK.SPA_OBSERVER_MAX_AUTOMATIC_RETRIES) || 0,
        );
        if (spaObserverAutomaticRetryCount < maxAutomaticRetries && !spaObserverRescanQueued) {
          spaObserverAutomaticRetryCount++;
          const retryBaseMs = Math.max(1, Number(SK.SPA_OBSERVER_RETRY_BASE_MS) || 750);
          const retryDelay = retryBaseMs * (2 ** (spaObserverAutomaticRetryCount - 1));
          if (spaObserverRetryTimer) clearTimeout(spaObserverRetryTimer);
          spaObserverRetryTimer = setTimeout(() => {
            spaObserverRetryTimer = null;
            if (STATE.translated) scheduleSpaObserverRescan();
          }, retryDelay);
          SK.showToast('loading', `新内容翻译暂时失败，正在重试 ${spaObserverAutomaticRetryCount} / ${maxAutomaticRetries}`, {
            stopTimer: false,
          });
        } else {
          SK.showToast('error', `新内容翻译部分失败:${totalFailed} / ${newUnits.length} 段`, { stopTimer: true });
        }
      } else if (totalDone > 0) {
        spaObserverAutomaticRetryCount = 0;
        SK.showToast('success', `已翻译 ${totalDone} 段新内容`, { progress: 1, stopTimer: true, autoHideMs: 2000 });
      }
    } finally {
      spaObserverRescanInFlight = false;
      if (spaObserverRescanQueued && STATE.translated) {
        spaObserverRescanQueued = false;
        scheduleSpaObserverRescan();
      }
    }
  }

  // ─── 頁面離開時取消進行中的翻譯 ──────────────────────
  window.addEventListener('beforeunload', () => {
    if (STATE.translating && STATE.abortController) {
      STATE.abortController.abort();
    }
    STATE.dynamicAbortController?.abort();
  });

})(window.__SK);
