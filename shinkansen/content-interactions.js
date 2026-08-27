// content-interactions.js — LHFY 输入框翻译 + 划词翻译面板

(function(SK) {
  if (!SK) return;

  const PANEL_HOST_ID = 'lhfy-selection-translate-host';
  const TARGET_LANGUAGES = {
    'zh-CN': '简体中文',
    en: '英文',
    ja: '日文',
    'zh-TW': '繁体中文',
    ko: '韩文',
    fr: '法文',
    es: '西班牙文',
  };
  const DEFAULT_INPUT_TRANSLATE = { enabled: true, targetLanguage: 'en' };
  const DEFAULT_QUICK_TRANSLATE = { targetLanguage: 'en' };
  const DEFAULT_MODEL_ROUTING = {
    primary: { engine: 'deepseek', model: 'deepseek-v4-flash' },
    backup: { engine: 'gemini', model: 'gemini-3-flash-preview' },
    routes: [
      { role: 'primary', engine: 'deepseek', model: 'deepseek-v4-flash' },
      { role: 'backup1', engine: 'gemini', model: 'gemini-3-flash-preview' },
    ],
  };
  const MODEL_PROVIDER_LABELS = { deepseek: 'DeepSeek', sensenova: 'SenseNova', zhipu: '智谱', gemini: 'Gemini' };
  const MODEL_PROVIDER_DEFAULTS = {
    deepseek: 'deepseek-v4-flash',
    sensenova: 'sensenova-6.7-flash-lite',
    zhipu: 'glm-5.3-flash',
    gemini: 'gemini-3-flash-preview',
  };
  const DEFAULT_SELECTION_TRANSLATE = {
    enabled: true,
    targetLanguages: ['zh-CN'],
    modelRoles: ['primary'],
    presetSlots: [2],
    maxChars: 5000,
  };
  const SPACE_TRIGGER_WINDOW_MS = 800;
  const inputSpaceState = new WeakMap();
  let interactionSettingsCache = null;
  let selectionPanelHost = null;
  let quickRequestSeq = 0;
  const panelSizeState = {
    selection: null,
    quick: null,
  };

  document.getElementById(PANEL_HOST_ID)?.remove();

  function normalizeLanguage(language, fallback = 'zh-CN') {
    return TARGET_LANGUAGES[language] ? language : fallback;
  }

  function getRuntimeErrorMessage(err) {
    const message = err?.message || String(err || '');
    if (message.includes('Extension context invalidated')) {
      return '扩展刚刚重新加载，当前网页里的旧脚本已失效。请刷新当前页面后再试。';
    }
    return message;
  }

  function normalizeModelRole(role) {
    if (role === 'primary') return 'primary';
    if (role === 'backup') return 'backup1';
    const value = String(role || '');
    return /^backup\d+$/.test(value) ? value : null;
  }

  function normalizeModelRoute(route, fallback) {
    const raw = route && typeof route === 'object' ? route : {};
    const engine = raw.engine === 'gemini' || raw.engine === 'deepseek' || raw.engine === 'sensenova' || raw.engine === 'zhipu'
      ? raw.engine
      : fallback.engine;
    const engineDefault = MODEL_PROVIDER_DEFAULTS[engine] || DEFAULT_MODEL_ROUTING.primary.model;
    return {
      engine,
      model: engine === 'zhipu'
        ? MODEL_PROVIDER_DEFAULTS.zhipu
        : String(raw.model || (fallback.engine === engine ? fallback.model : '') || engineDefault || '').trim(),
    };
  }

  function normalizeModelRouting(rawRouting = {}) {
    const rawRoutes = Array.isArray(rawRouting.routes) ? rawRouting.routes : [];
    const legacyPrimary = normalizeModelRoute(rawRouting.primary, DEFAULT_MODEL_ROUTING.primary);
    const legacyBackup = normalizeModelRoute(rawRouting.backup, DEFAULT_MODEL_ROUTING.backup);
    const sourceRoutes = rawRoutes.length > 0
      ? rawRoutes
      : [
          { role: 'primary', ...legacyPrimary },
          { role: 'backup1', ...legacyBackup },
        ];
    const cleaned = sourceRoutes
      .map((route, index) => ({
        ...normalizeModelRoute(route, index === 0 ? legacyPrimary : legacyBackup),
        role: normalizeModelRole(route?.role) || (index === 0 ? 'primary' : 'backup1'),
      }))
      .filter(route => route.model);
    if (cleaned.length === 0) cleaned.push({ role: 'primary', ...legacyPrimary });
    const primaryIndex = Math.max(0, cleaned.findIndex(route => route.role === 'primary'));
    const primary = { ...cleaned[primaryIndex], role: 'primary' };
    const backups = cleaned
      .filter((_, index) => index !== primaryIndex)
      .map((route, index) => ({ ...route, role: `backup${index + 1}` }));
    const routes = [primary, ...backups];
    return {
      primary: { engine: primary.engine, model: primary.model },
      backup: backups[0] ? { engine: backups[0].engine, model: backups[0].model } : DEFAULT_MODEL_ROUTING.backup,
      routes,
    };
  }

  function normalizeSelectionModelRoles(selectionTranslate, modelRouting = DEFAULT_MODEL_ROUTING) {
    const availableRoles = new Set((modelRouting.routes || DEFAULT_MODEL_ROUTING.routes).map(route => route.role));
    const rawRoles = Array.isArray(selectionTranslate.modelRoles)
      ? selectionTranslate.modelRoles
      : [];
    const roles = rawRoles
      .map(normalizeModelRole)
      .filter((role, index, arr) => role && availableRoles.has(role) && arr.indexOf(role) === index);
    if (roles.length > 0) return roles;

    const legacySlots = Array.isArray(selectionTranslate.presetSlots)
      ? selectionTranslate.presetSlots.map(Number).filter(slot => Number.isInteger(slot) && slot >= 1 && slot <= 3)
      : [];
    if (legacySlots.length > 1 && availableRoles.has('backup1')) return ['primary', 'backup1'];
    if (legacySlots.length === 1) return ['primary'];
    return DEFAULT_SELECTION_TRANSLATE.modelRoles;
  }

  function modelRoleLabel(role) {
    if (role === 'primary') return '主模型';
    const index = Number(String(role).replace('backup', '')) || 1;
    return `备用 ${index}`;
  }

  function buildSelectionModels(settings, roles) {
    const routes = settings.modelRouting?.routes || DEFAULT_MODEL_ROUTING.routes;
    return roles
      .map(normalizeModelRole)
      .filter((role, index, arr) => role && arr.indexOf(role) === index)
      .map((role) => {
        const route = routes.find(item => item.role === role);
        if (!route) return null;
        const engineLabel = MODEL_PROVIDER_LABELS[route.engine] || route.engine;
        const roleLabel = modelRoleLabel(role);
        return {
          slot: role,
          role,
          engine: route.engine,
          model: route.model,
          label: `${roleLabel} · ${engineLabel}${route.model ? ` ${route.model}` : ''}`,
        };
      })
      .filter(Boolean);
  }

  function normalizeInteractionSettings(raw = {}) {
    const inputTranslate = { ...DEFAULT_INPUT_TRANSLATE, ...(raw.inputTranslate || {}) };
    const quickTranslate = { ...DEFAULT_QUICK_TRANSLATE, ...(raw.quickTranslate || {}) };
    const rawSelectionTranslate = raw.selectionTranslate || {};
    const selectionTranslate = { ...DEFAULT_SELECTION_TRANSLATE, ...rawSelectionTranslate };
    const modelRouting = normalizeModelRouting(raw.modelRouting || {});
    const nativeLanguage = normalizeLanguage(raw.nativeLanguage, 'zh-CN');

    inputTranslate.targetLanguage = normalizeLanguage(inputTranslate.targetLanguage, 'en');
    quickTranslate.targetLanguage = normalizeLanguage(quickTranslate.targetLanguage, DEFAULT_QUICK_TRANSLATE.targetLanguage);
    selectionTranslate.targetLanguages = (Array.isArray(selectionTranslate.targetLanguages)
      ? selectionTranslate.targetLanguages
      : DEFAULT_SELECTION_TRANSLATE.targetLanguages)
      .map(lang => normalizeLanguage(lang))
      .filter((lang, idx, arr) => arr.indexOf(lang) === idx);
    if (selectionTranslate.targetLanguages.length === 0) {
      selectionTranslate.targetLanguages = DEFAULT_SELECTION_TRANSLATE.targetLanguages;
    }
    selectionTranslate.modelRoles = normalizeSelectionModelRoles(rawSelectionTranslate, modelRouting);
    selectionTranslate.maxChars = Number(selectionTranslate.maxChars) || DEFAULT_SELECTION_TRANSLATE.maxChars;
    return { inputTranslate, quickTranslate, selectionTranslate, modelRouting, nativeLanguage };
  }

  async function getInteractionSettings() {
    try {
      const raw = await browser.storage.sync.get(['inputTranslate', 'quickTranslate', 'selectionTranslate', 'modelRouting', 'nativeLanguage']);
      return normalizeInteractionSettings(raw);
    } catch {
      return normalizeInteractionSettings();
    }
  }

  function refreshInteractionSettingsCache() {
    getInteractionSettings().then((settings) => {
      interactionSettingsCache = settings;
    }).catch(() => {
      interactionSettingsCache = normalizeInteractionSettings();
    });
  }

  refreshInteractionSettingsCache();
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync') return;
    if (changes.inputTranslate || changes.quickTranslate || changes.selectionTranslate || changes.modelRouting || changes.nativeLanguage) {
      refreshInteractionSettingsCache();
    }
  });

  function isEditableTarget(target) {
    if (!target) return false;
    if (target instanceof HTMLTextAreaElement) {
      return !target.disabled && !target.readOnly;
    }
    if (target instanceof HTMLInputElement) {
      const type = (target.type || 'text').toLowerCase();
      if (target.disabled || target.readOnly) return false;
      return ['text', 'search', 'url', 'email', 'tel'].includes(type);
    }
    const editable = target.closest?.('[contenteditable="true"],[contenteditable="plaintext-only"]');
    return editable || null;
  }

  function resolveEditableTarget(target) {
    const editable = isEditableTarget(target);
    if (!editable) return null;
    if (editable === true) return target;
    return editable;
  }

  function readEditableText(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
    return el.innerText || el.textContent || '';
  }

  function placeCaretAtEnd(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const end = el.value.length;
      try { el.setSelectionRange(end, end); } catch { /* noop */ }
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function writeEditableText(el, text) {
    try { el.focus({ preventScroll: true }); } catch { /* noop */ }
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      el.value = text;
      placeCaretAtEnd(el);
    } else {
      el.textContent = text;
      placeCaretAtEnd(el);
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function removeTriggerSpaces(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      const before = el.value.slice(0, start);
      const after = el.value.slice(end);
      const stripped = before.endsWith('  ') ? before.slice(0, -2) : before.replace(/\s{1,2}$/, '');
      el.value = stripped + after;
      const nextPos = stripped.length;
      try { el.setSelectionRange(nextPos, nextPos); } catch { /* noop */ }
      return;
    }
    const text = readEditableText(el);
    el.textContent = text.endsWith('  ') ? text.slice(0, -2) : text.replace(/\s{1,2}$/, '');
    placeCaretAtEnd(el);
  }

  function hasTriggerSpacesBeforeCaret(el) {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const start = el.selectionStart ?? el.value.length;
      const end = el.selectionEnd ?? start;
      if (start !== end) return false;
      return el.value.slice(0, start).endsWith('  ');
    }

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || !sel.isCollapsed) return false;
    const range = sel.getRangeAt(0);
    if (!el.contains(range.startContainer)) return false;

    const beforeRange = document.createRange();
    beforeRange.selectNodeContents(el);
    beforeRange.setEnd(range.startContainer, range.startOffset);
    return beforeRange.toString().endsWith('  ');
  }

  async function translateInputBox(el) {
    const { inputTranslate } = interactionSettingsCache || await getInteractionSettings();
    if (inputTranslate.enabled === false) return;

    removeTriggerSpaces(el);
    const original = readEditableText(el);
    if (!original.trim()) return;

    SK.showToast('loading', '输入框翻译中…', { startTimer: true });
    try {
      const response = await browser.runtime.sendMessage({
        type: 'TRANSLATE_SELECTION',
        payload: {
          mode: 'input',
          text: original,
          modelRoles: ['primary'],
          targetLanguages: [inputTranslate.targetLanguage || 'en'],
        },
      });
      const result = response?.results?.find(item => item.ok);
      if (!response?.ok || !result?.text) throw new Error(response?.error || result?.error || '翻译失败');
      writeEditableText(el, result.text);
      SK.showToast('success', '输入框已翻译', { stopTimer: true, autoHideMs: 1800 });
    } catch (err) {
      writeEditableText(el, original);
      SK.showToast('error', `输入框翻译失败:${getRuntimeErrorMessage(err)}`, { stopTimer: true, autoHideMs: 4000 });
    }
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    const editable = resolveEditableTarget(event.target);
    if (!editable) return;
    if (event.key !== ' ') {
      inputSpaceState.set(editable, { count: 0, ts: 0 });
      return;
    }
    if (!interactionSettingsCache || interactionSettingsCache.inputTranslate.enabled === false) return;

    const now = Date.now();
    const prev = inputSpaceState.get(editable) || { count: 0, ts: 0 };
    const count = now - prev.ts <= SPACE_TRIGGER_WINDOW_MS ? prev.count + 1 : 1;
    inputSpaceState.set(editable, { count, ts: now });
    if (count < 3 || !hasTriggerSpacesBeforeCaret(editable)) return;

    event.preventDefault();
    inputSpaceState.set(editable, { count: 0, ts: 0 });
    translateInputBox(editable);
  }, true);

  function getSelectionText(payloadText = '') {
    const text = String(payloadText || '').trim();
    if (text) return text;
    return (window.getSelection()?.toString() || '').trim();
  }

  function getEditableSelectionText() {
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      if (end > start) return el.value.slice(start, end).trim();
    }
    return '';
  }

  function getQuickSeedText(payloadText = '') {
    const explicit = String(payloadText || '').trim();
    if (explicit) return explicit;
    return getEditableSelectionText() || (window.getSelection()?.toString() || '').trim();
  }

  function getSelectionRect() {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return null;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return rect;
  }

  function closePanel(shadow = selectionPanelHost?.shadowRoot) {
    const panel = shadow?.querySelector('.panel');
    const toggle = shadow?.querySelector('.panel-open-toggle');
    if (toggle) toggle.checked = false;
    if (panel) {
      panel.dataset.open = 'false';
      panel.hidden = true;
    }
    closeQuickLanguageMenu(shadow);
    quickRequestSeq++;
  }

  function closeQuickLanguageMenu(shadow = selectionPanelHost?.shadowRoot) {
    const picker = shadow?.querySelector('.quick-language-picker');
    if (picker) picker.dataset.open = 'false';
  }

  function setQuickLanguageValue(value, shadow = selectionPanelHost?.shadowRoot) {
    const language = normalizeLanguage(value, DEFAULT_QUICK_TRANSLATE.targetLanguage);
    const picker = shadow?.querySelector('.quick-language-picker');
    if (!picker) return language;
    const trigger = picker.querySelector('.quick-language-trigger');
    picker.dataset.value = language;
    picker.dataset.open = 'false';
    if (trigger) trigger.textContent = TARGET_LANGUAGES[language] || language;
    picker.querySelectorAll('.quick-language-option').forEach((option) => {
      option.dataset.selected = option.dataset.value === language ? 'true' : 'false';
    });
    return language;
  }

  function getQuickLanguageValue(shadow = selectionPanelHost?.shadowRoot) {
    const value = shadow?.querySelector('.quick-language-picker')?.dataset.value;
    return normalizeLanguage(value, DEFAULT_QUICK_TRANSLATE.targetLanguage);
  }

  function ensureSelectionPanelHost() {
    if (selectionPanelHost) return selectionPanelHost;
    selectionPanelHost = document.createElement('div');
    selectionPanelHost.id = PANEL_HOST_ID;
    selectionPanelHost.style.cssText = 'all: initial; position: fixed; z-index: 2147483646;';
    const shadow = selectionPanelHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host, * { box-sizing: border-box; }
        .panel {
          position: fixed;
          width: 380px;
          height: min(620px, calc(100vh - 24px));
          min-width: 320px;
          min-height: 300px;
          max-width: calc(100vw - 24px);
          max-height: calc(100vh - 24px);
          overflow: hidden;
          display: flex;
          flex-direction: column;
          padding: 14px;
          border: 1px solid #e5e7eb;
          border-radius: 10px;
          background: #fff;
          color: #111827;
          box-shadow: 0 18px 44px rgba(15, 23, 42, .18);
          font: 13px -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
        }
        .panel[data-open="false"] { display: none !important; }
        .panel[data-open="true"] { display: flex; }
        .panel-open-toggle:not(:checked) + .panel { display: none !important; }
        .panel-open-toggle:checked + .panel { display: flex; }
        .panel.quick-mode {
          width: 460px;
          min-width: 320px;
          max-width: calc(100vw - 24px);
        }
        .header {
          position: relative;
          z-index: 5;
          flex: 0 0 auto;
          display: flex;
          align-items: center;
          gap: 10px;
          margin: -14px -14px 10px;
          padding: 14px;
          border-bottom: 1px solid #f3f4f6;
          background: #fff;
          cursor: move;
          user-select: none;
        }
        .header.dragging { cursor: grabbing; }
        .title { flex: 1; font-size: 14px; font-weight: 700; }
        .close {
          position: relative;
          z-index: 8;
          width: 28px;
          height: 28px;
          border: 0;
          border-radius: 6px;
          background: transparent;
          color: #6b7280;
          cursor: pointer;
          font-size: 18px;
        }
        .close:hover { background: #f3f4f6; color: #111827; }
        .source {
          flex: 0 0 auto;
          margin-bottom: 12px;
          padding: 8px 10px;
          border-radius: 7px;
          background: #f9fafb;
          color: #4b5563;
          line-height: 1.5;
          max-height: 72px;
          overflow: auto;
        }
        .quick-form { flex: 0 0 auto; margin-bottom: 12px; }
        .quick-input {
          display: block;
          width: 100%;
          min-height: 86px;
          max-height: 180px;
          resize: none;
          padding: 10px 11px;
          border: 1px solid #d1d5db;
          border-radius: 8px;
          background: #fff;
          color: #111827;
          outline: none;
          font: inherit;
          line-height: 1.5;
        }
        .quick-input:focus { border-color: #166534; box-shadow: 0 0 0 3px rgba(22, 101, 52, .12); }
        .quick-actions { display: flex; align-items: end; justify-content: space-between; gap: 10px; margin-top: 8px; }
        .quick-language-label { flex: 1; min-width: 0; color: #6b7280; font-size: 12px; }
        .quick-language-picker {
          position: relative;
          margin-top: 5px;
          color: #111827;
        }
        .quick-language-trigger {
          display: flex;
          align-items: center;
          justify-content: space-between;
          width: 100%;
          min-height: 36px;
          padding: 7px 10px;
          border: 1px solid #d1d5db;
          border-radius: 8px;
          background: #fff;
          color: #111827;
          cursor: pointer;
          font: inherit;
          text-align: left;
        }
        .quick-language-trigger::after {
          content: "";
          width: 8px;
          height: 8px;
          margin-left: 12px;
          border-right: 2px solid #6b7280;
          border-bottom: 2px solid #6b7280;
          transform: rotate(45deg) translateY(-2px);
        }
        .quick-language-picker[data-open="true"] .quick-language-trigger {
          border-color: #166534;
          box-shadow: 0 0 0 3px rgba(22, 101, 52, .12);
        }
        .quick-language-menu {
          position: absolute;
          z-index: 6;
          left: 0;
          right: 0;
          top: calc(100% + 6px);
          max-height: min(260px, 40vh);
          overflow: auto;
          padding: 6px;
          border: 1px solid #d1d5db;
          border-radius: 10px;
          background: #fff;
          box-shadow: 0 14px 30px rgba(15, 23, 42, .16);
        }
        .quick-language-picker[data-open="false"] .quick-language-menu { display: none; }
        .quick-language-option {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          min-height: 32px;
          padding: 6px 9px;
          border: 0;
          border-radius: 8px;
          background: transparent;
          color: #111827;
          cursor: pointer;
          font: inherit;
          text-align: left;
        }
        .quick-language-option:hover { background: #f0fdf4; }
        .quick-language-option[data-selected="true"] {
          background: #dcfce7;
          color: #166534;
          font-weight: 700;
        }
        .quick-language-option[data-selected="true"]::before {
          content: "✓";
          width: 14px;
          color: #166534;
          font-weight: 800;
        }
        .quick-language-option:not([data-selected="true"])::before {
          content: "";
          width: 14px;
        }
        .quick-submit {
          flex: 0 0 auto;
          border: 0;
          border-radius: 8px;
          background: #166534;
          color: #fff;
          padding: 7px 14px;
          cursor: pointer;
          font: inherit;
          font-weight: 700;
        }
        .quick-submit:disabled { opacity: .55; cursor: default; }
        .groups {
          flex: 1 1 auto;
          min-height: 0;
          overflow: auto;
          padding-right: 3px;
          overscroll-behavior: contain;
        }
        .group { border-top: 1px solid #e5e7eb; padding-top: 10px; margin-top: 10px; }
        .group:first-of-type { border-top: 0; margin-top: 0; padding-top: 0; }
        .group-title { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; font-weight: 700; color: #166534; }
        .item { padding: 8px 0; border-top: 1px solid #f3f4f6; }
        .item:first-child { border-top: 0; }
        .item-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 5px; color: #6b7280; font-size: 12px; }
        .copy { border: 1px solid #d1d5db; border-radius: 6px; background: #fff; color: #166534; padding: 3px 8px; cursor: pointer; font-size: 12px; }
        .copy:hover { background: #f0fdf4; }
        .result { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.55; color: #111827; }
        .quick-term { font-weight: 700; color: #111827; }
        .quick-note { margin-top: 4px; white-space: pre-wrap; line-height: 1.5; color: #4b5563; }
        .pending { color: #6b7280; }
        .error { color: #dc2626; }
        .resize-handle {
          position: absolute;
          z-index: 4;
          background: transparent;
          user-select: none;
          touch-action: none;
        }
        .resize-handle::after {
          content: "";
          position: absolute;
          border-radius: 999px;
          background: #166534;
          opacity: 0;
          transition: opacity .12s ease;
        }
        .resize-handle:hover::after { opacity: .18; }
        .resize-n,
        .resize-s {
          left: 50%;
          width: 104px;
          height: 10px;
          transform: translateX(-50%);
          cursor: ns-resize;
        }
        .resize-n { top: 0; }
        .resize-s { bottom: 0; }
        .resize-n::after,
        .resize-s::after {
          left: 28px;
          right: 28px;
          height: 3px;
        }
        .resize-n::after { top: 3px; }
        .resize-s::after { bottom: 3px; }
        .resize-e,
        .resize-w {
          top: 50%;
          width: 10px;
          height: 104px;
          transform: translateY(-50%);
          cursor: ew-resize;
        }
        .resize-e { right: 0; }
        .resize-w { left: 0; }
        .resize-e::after,
        .resize-w::after {
          top: 28px;
          bottom: 28px;
          width: 3px;
        }
        .resize-e::after { right: 3px; }
        .resize-w::after { left: 3px; }
        .resize-ne { top: 0; right: 0; width: 18px; height: 18px; cursor: nesw-resize; }
        .resize-nw { top: 0; left: 0; width: 18px; height: 18px; cursor: nwse-resize; }
        .resize-se { right: 0; bottom: 0; width: 18px; height: 18px; cursor: nwse-resize; }
        .resize-sw { left: 0; bottom: 0; width: 18px; height: 18px; cursor: nesw-resize; }
      </style>
      <input class="panel-open-toggle" id="lhfy-panel-open-toggle" type="checkbox" hidden>
      <div class="panel" data-open="false" hidden>
        <div class="header">
          <div class="title">划词翻译</div>
          <label class="close" for="lhfy-panel-open-toggle" role="button" title="关闭" aria-label="关闭">×</label>
        </div>
        <form class="quick-form" hidden>
          <textarea class="quick-input" rows="3" placeholder="输入词语或句子"></textarea>
          <div class="quick-actions">
            <label class="quick-language-label">
              目标语言
              <div class="quick-language-picker" data-value="en" data-open="false">
                <button type="button" class="quick-language-trigger">英文</button>
                <div class="quick-language-menu" role="listbox">
                  <button type="button" class="quick-language-option" data-value="en" data-selected="true">英文</button>
                  <button type="button" class="quick-language-option" data-value="zh-CN">简体中文</button>
                  <button type="button" class="quick-language-option" data-value="ja">日文</button>
                  <button type="button" class="quick-language-option" data-value="zh-TW">繁体中文</button>
                  <button type="button" class="quick-language-option" data-value="ko">韩文</button>
                  <button type="button" class="quick-language-option" data-value="fr">法文</button>
                  <button type="button" class="quick-language-option" data-value="es">西班牙文</button>
                </div>
              </div>
            </label>
            <button type="submit" class="quick-submit">翻译</button>
          </div>
        </form>
        <div class="source"></div>
        <div class="groups"></div>
        <div class="resize-handle resize-n" data-resize="n"></div>
        <div class="resize-handle resize-s" data-resize="s"></div>
        <div class="resize-handle resize-e" data-resize="e"></div>
        <div class="resize-handle resize-w" data-resize="w"></div>
        <div class="resize-handle resize-ne" data-resize="ne"></div>
        <div class="resize-handle resize-nw" data-resize="nw"></div>
        <div class="resize-handle resize-se" data-resize="se"></div>
        <div class="resize-handle resize-sw" data-resize="sw"></div>
      </div>
    `;
    enablePanelDragging(shadow);
    enablePanelResizing(shadow);
    shadow.querySelector('.close').addEventListener('pointerdown', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    shadow.querySelector('.close').addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      closePanel(shadow);
    });
    shadow.querySelector('.quick-form').addEventListener('submit', (event) => {
      event.preventDefault();
      submitQuickTranslation();
    });
    shadow.querySelector('.quick-input').addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        submitQuickTranslation();
      }
    });
    shadow.querySelector('.quick-language-trigger').addEventListener('click', (event) => {
      event.preventDefault();
      const picker = shadow.querySelector('.quick-language-picker');
      picker.dataset.open = picker.dataset.open === 'true' ? 'false' : 'true';
    });
    shadow.querySelector('.quick-language-menu').addEventListener('click', (event) => {
      const option = event.target.closest('.quick-language-option');
      if (!option) return;
      event.preventDefault();
      const prevLanguage = getQuickLanguageValue(shadow);
      const nextLanguage = setQuickLanguageValue(option.dataset.value, shadow);
      const input = shadow.querySelector('.quick-input');
      if (nextLanguage !== prevLanguage && input.value.trim()) submitQuickTranslation();
    });
    shadow.addEventListener('click', (event) => {
      if (!event.target.closest('.quick-language-picker')) closeQuickLanguageMenu(shadow);
    });
    shadow.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (shadow.querySelector('.quick-language-picker')?.dataset.open === 'true') {
          closeQuickLanguageMenu(shadow);
          return;
        }
        closePanel(shadow);
      }
    });
    shadow.addEventListener('click', async (event) => {
      const btn = event.target.closest('.copy');
      if (!btn) return;
      const text = btn.closest('.item')?.querySelector('.result')?.textContent || '';
      if (!text || btn.closest('.item')?.querySelector('.result')?.classList.contains('error')) return;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = '已复制';
        setTimeout(() => { btn.textContent = '复制'; }, 1200);
      } catch {
        btn.textContent = '复制失败';
        setTimeout(() => { btn.textContent = '复制'; }, 1200);
      }
    });
    document.documentElement.appendChild(selectionPanelHost);
    return selectionPanelHost;
  }

  function clampPanelPosition(panel, left, top) {
    const margin = 12;
    const rect = panel.getBoundingClientRect();
    const width = rect.width || 380;
    const height = rect.height || 160;
    return {
      left: Math.max(margin, Math.min(left, window.innerWidth - width - margin)),
      top: Math.max(margin, Math.min(top, window.innerHeight - Math.min(height, window.innerHeight - margin * 2) - margin)),
    };
  }

  function enablePanelDragging(shadow) {
    const panel = shadow.querySelector('.panel');
    const header = shadow.querySelector('.header');
    let dragging = false;
    let dragOffsetX = 0;
    let dragOffsetY = 0;

    header.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target?.closest?.('.close')) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      dragOffsetX = event.clientX - rect.left;
      dragOffsetY = event.clientY - rect.top;
      header.classList.add('dragging');
      try { header.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
      event.preventDefault();
    });

    header.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      const next = clampPanelPosition(panel, event.clientX - dragOffsetX, event.clientY - dragOffsetY);
      panel.style.left = `${next.left}px`;
      panel.style.top = `${next.top}px`;
      event.preventDefault();
    });

    function stopDragging(event) {
      if (!dragging) return;
      dragging = false;
      header.classList.remove('dragging');
      try { header.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
    }

    header.addEventListener('pointerup', stopDragging);
    header.addEventListener('pointercancel', stopDragging);
  }

  function clampValue(value, min, max) {
    return Math.max(min, Math.min(value, max));
  }

  function getPanelSizeMode(panel) {
    return panel.classList.contains('quick-mode') ? 'quick' : 'selection';
  }

  function rememberPanelSize(panel) {
    const rect = panel.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    panelSizeState[getPanelSizeMode(panel)] = {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  }

  function applyStoredPanelSize(panel) {
    const margin = 12;
    const minWidth = 320;
    const minHeight = 300;
    const size = panelSizeState[getPanelSizeMode(panel)];
    if (!size) {
      panel.style.width = '';
      panel.style.height = '';
      return;
    }
    panel.style.width = `${clampValue(size.width, minWidth, window.innerWidth - margin * 2)}px`;
    panel.style.height = `${clampValue(size.height, minHeight, window.innerHeight - margin * 2)}px`;
  }

  function enablePanelResizing(shadow) {
    const panel = shadow.querySelector('.panel');
    const margin = 12;
    const minWidth = 320;
    const minHeight = 300;

    shadow.querySelectorAll('.resize-handle').forEach((handle) => {
      let resizing = false;
      let startX = 0;
      let startY = 0;
      let startRect = null;
      let direction = '';

      handle.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        resizing = true;
        startX = event.clientX;
        startY = event.clientY;
        startRect = panel.getBoundingClientRect();
        direction = handle.dataset.resize || '';
        try { handle.setPointerCapture?.(event.pointerId); } catch { /* noop */ }
        event.preventDefault();
        event.stopPropagation();
      });

      handle.addEventListener('pointermove', (event) => {
        if (!resizing || !startRect) return;
        if (event.buttons !== 1) {
          resizing = false;
          startRect = null;
          return;
        }
        const dx = event.clientX - startX;
        const dy = event.clientY - startY;
        let left = startRect.left;
        let top = startRect.top;
        let width = startRect.width;
        let height = startRect.height;

        if (direction.includes('w')) {
          const right = startRect.right;
          left = clampValue(startRect.left + dx, margin, right - minWidth);
          width = right - left;
        }
        if (direction.includes('e')) {
          width = clampValue(startRect.width + dx, minWidth, window.innerWidth - left - margin);
        }
        if (direction.includes('n')) {
          const bottom = startRect.bottom;
          top = clampValue(startRect.top + dy, margin, bottom - minHeight);
          height = bottom - top;
        }
        if (direction.includes('s')) {
          height = clampValue(startRect.height + dy, minHeight, window.innerHeight - top - margin);
        }

        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.width = `${width}px`;
        panel.style.height = `${height}px`;
        panelSizeState[getPanelSizeMode(panel)] = {
          width: Math.round(width),
          height: Math.round(height),
        };
        event.preventDefault();
      });

      function stopResizing(event) {
        if (!resizing) return;
        resizing = false;
        startRect = null;
        rememberPanelSize(panel);
        try { handle.releasePointerCapture?.(event.pointerId); } catch { /* noop */ }
      }

      handle.addEventListener('pointerup', stopResizing);
      handle.addEventListener('pointercancel', stopResizing);
    });
  }

  function positionPanel(panel, rect, options = {}) {
    const width = 380;
    const margin = 12;
    const rectNow = panel.getBoundingClientRect();
    const panelWidth = rectNow.width || width;
    const panelHeight = Math.min(rectNow.height || 260, window.innerHeight - margin * 2);
    let left = rect ? rect.left : (window.innerWidth - panelWidth) / 2;
    let top = rect ? rect.bottom + 8 : 96;
    if (options.center) {
      left = (window.innerWidth - panelWidth) / 2;
      top = (window.innerHeight - panelHeight) / 2;
    }
    const next = clampPanelPosition(panel, Math.max(margin, Math.min(left, window.innerWidth - panelWidth - margin)), top);
    panel.style.left = `${next.left}px`;
    panel.style.top = `${next.top}px`;
  }

  function renderSelectionPanel({ text, presets, languages, rect, message }) {
    const host = ensureSelectionPanelHost();
    const shadow = host.shadowRoot;
    const panel = shadow.querySelector('.panel');
    const groups = shadow.querySelector('.groups');
    const toggle = shadow.querySelector('.panel-open-toggle');
    panel.classList.remove('quick-mode');
    shadow.querySelector('.title').textContent = '划词翻译';
    shadow.querySelector('.quick-form').hidden = true;
    const source = shadow.querySelector('.source');
    source.hidden = false;
    source.textContent = text;
    groups.innerHTML = '';

    if (message) {
      const div = document.createElement('div');
      div.className = 'result error';
      div.textContent = message;
      groups.appendChild(div);
    } else {
      for (const preset of presets) {
        const group = document.createElement('div');
        group.className = 'group';
        const title = document.createElement('div');
        title.className = 'group-title';
        title.textContent = preset.label || preset.model || `预设 ${preset.slot}`;
        group.appendChild(title);
        for (const lang of languages) {
          const item = document.createElement('div');
          item.className = 'item';
          item.dataset.key = `${preset.slot}:${lang}`;
          item.innerHTML = `
            <div class="item-head">
              <span>${TARGET_LANGUAGES[lang] || lang}</span>
              <button type="button" class="copy" hidden>复制</button>
            </div>
            <div class="result pending">翻译中…</div>
          `;
          group.appendChild(item);
        }
        groups.appendChild(group);
      }
    }
    panel.hidden = false;
    if (toggle) toggle.checked = true;
    panel.dataset.open = 'true';
    applyStoredPanelSize(panel);
    positionPanel(panel, rect);
  }

  function updateSelectionItem(slot, language, result) {
    const item = selectionPanelHost?.shadowRoot?.querySelector(`[data-key="${slot}:${language}"]`);
    if (!item) return;
    const resultEl = item.querySelector('.result');
    const copyBtn = item.querySelector('.copy');
    resultEl.classList.remove('pending', 'error');
    if (result?.ok && result.text) {
      resultEl.textContent = result.text;
      copyBtn.hidden = false;
    } else {
      resultEl.classList.add('error');
      resultEl.textContent = result?.error || '翻译失败';
      copyBtn.hidden = true;
    }
  }

  function stripJsonFence(text) {
    return String(text || '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
  }

  function fallbackQuickVariants(text) {
    return stripJsonFence(text)
      .split(/\n{2,}|\n(?=\s*(?:[-*]|\d+[.)、]))/)
      .map(line => line.replace(/^\s*(?:[-*]|\d+[.)、])\s*/, '').trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/[:：]\s*/);
        if (parts.length > 1 && parts[0].length <= 40) {
          return { term: parts.shift().trim(), note: parts.join('：').trim() };
        }
        return { term: line, note: '' };
      });
  }

  function normalizeQuickVariant(item) {
    if (typeof item === 'string') return { term: item.trim(), note: '' };
    if (!item || typeof item !== 'object') return null;
    const term = String(item.term || item.translation || item.text || item.candidate || item.expression || '').trim();
    const notes = [
      item.note,
      item.usage,
      item.context,
      item.region,
      item.tone,
      item.scenario,
    ]
      .map(value => String(value || '').trim())
      .filter((value, index, arr) => value && arr.indexOf(value) === index);
    if (!term) return null;
    return { term, note: notes.join('；') };
  }

  function parseQuickVariants(text) {
    const raw = stripJsonFence(text);
    try {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed)
        ? parsed
        : (Array.isArray(parsed?.variants) ? parsed.variants
          : (Array.isArray(parsed?.items) ? parsed.items : []));
      const variants = list.map(normalizeQuickVariant).filter(Boolean);
      if (variants.length > 0) return variants;
    } catch {
      // fallback below
    }
    return fallbackQuickVariants(raw);
  }

  function renderQuickMessage(message, isError = false) {
    const host = ensureSelectionPanelHost();
    const groups = host.shadowRoot.querySelector('.groups');
    groups.innerHTML = '';
    const div = document.createElement('div');
    div.className = `result ${isError ? 'error' : 'pending'}`;
    div.textContent = message;
    groups.appendChild(div);
  }

  function renderQuickResults(rawText, targetLanguage) {
    const host = ensureSelectionPanelHost();
    const shadow = host.shadowRoot;
    const groups = shadow.querySelector('.groups');
    const variants = parseQuickVariants(rawText);
    groups.innerHTML = '';
    if (variants.length === 0) {
      renderQuickMessage('没有可展示的候选译法。', true);
      return;
    }

    const group = document.createElement('div');
    group.className = 'group';
    const title = document.createElement('div');
    title.className = 'group-title';
    title.textContent = TARGET_LANGUAGES[targetLanguage] || targetLanguage;
    group.appendChild(title);

    variants.slice(0, 8).forEach((variant, index) => {
      const item = document.createElement('div');
      item.className = 'item';
      const head = document.createElement('div');
      head.className = 'item-head';
      const label = document.createElement('span');
      label.textContent = `候选 ${index + 1}`;
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'copy';
      copy.textContent = '复制';
      head.append(label, copy);
      const term = document.createElement('div');
      term.className = 'result quick-term';
      term.textContent = variant.term;
      item.append(head, term);
      if (variant.note) {
        const note = document.createElement('div');
        note.className = 'quick-note';
        note.textContent = variant.note;
        item.appendChild(note);
      }
      group.appendChild(item);
    });
    groups.appendChild(group);
  }

  function setQuickSubmitting(submitting) {
    const shadow = selectionPanelHost?.shadowRoot;
    const button = shadow?.querySelector('.quick-submit');
    const input = shadow?.querySelector('.quick-input');
    if (button) {
      button.disabled = submitting;
      button.textContent = submitting ? '翻译中…' : '翻译';
    }
    if (input) input.disabled = submitting;
  }

  async function submitQuickTranslation() {
    const host = ensureSelectionPanelHost();
    const shadow = host.shadowRoot;
    const input = shadow.querySelector('.quick-input');
    const text = input.value.trim();
    if (!text) {
      renderQuickMessage('请输入要翻译的内容。', true);
      return;
    }

    const settings = interactionSettingsCache || await getInteractionSettings();
    const maxChars = settings.selectionTranslate?.maxChars || DEFAULT_SELECTION_TRANSLATE.maxChars;
    if (text.length > maxChars) {
      renderQuickMessage(`输入内容过长，最多支持 ${maxChars} 字符。`, true);
      return;
    }

    const targetLanguage = getQuickLanguageValue(shadow);
    const requestId = ++quickRequestSeq;
    setQuickSubmitting(true);
    renderQuickMessage('翻译中…');
    try {
      const response = await browser.runtime.sendMessage({
        type: 'TRANSLATE_SELECTION',
        payload: {
          mode: 'quick',
          text,
          modelRoles: ['primary'],
          targetLanguages: [targetLanguage],
        },
      });
      if (requestId !== quickRequestSeq) return;
      const result = response?.results?.find(item => item.ok);
      if (!response?.ok || !result?.text) throw new Error(response?.error || result?.error || '翻译失败');
      renderQuickResults(result.text, targetLanguage);
    } catch (err) {
      if (requestId !== quickRequestSeq) return;
      renderQuickMessage(getRuntimeErrorMessage(err), true);
    } finally {
      if (requestId === quickRequestSeq) {
        setQuickSubmitting(false);
        try { input.focus({ preventScroll: true }); } catch { /* noop */ }
      }
    }
  }

  async function openQuickTranslation(payload = {}) {
    const host = ensureSelectionPanelHost();
    const shadow = host.shadowRoot;
    const panel = shadow.querySelector('.panel');
    const input = shadow.querySelector('.quick-input');
    const toggle = shadow.querySelector('.panel-open-toggle');
    const settings = interactionSettingsCache || await getInteractionSettings();
    const seedText = getQuickSeedText(payload.text);
    panel.classList.add('quick-mode');
    shadow.querySelector('.title').textContent = '快捷翻译';
    shadow.querySelector('.source').hidden = true;
    shadow.querySelector('.quick-form').hidden = false;
    shadow.querySelector('.groups').innerHTML = '';
    setQuickLanguageValue(settings.quickTranslate?.targetLanguage, shadow);
    input.value = seedText;
    input.disabled = false;
    setQuickSubmitting(false);
    panel.hidden = false;
    if (toggle) toggle.checked = true;
    panel.dataset.open = 'true';
    applyStoredPanelSize(panel);
    positionPanel(panel, null, { center: true });
    setTimeout(() => {
      try { input.focus({ preventScroll: true }); } catch { /* noop */ }
    }, 0);
    if (seedText) submitQuickTranslation();
  }

  async function openSelectionTranslation(payload = {}) {
    const settings = await getInteractionSettings();
    const selectionCfg = settings.selectionTranslate;
    if (selectionCfg.enabled === false) {
      SK.showToast('error', '划词翻译未启用', { autoHideMs: 2500 });
      return;
    }

    const text = getSelectionText(payload.text);
    const rect = getSelectionRect();
    if (!text) {
      SK.showToast('error', '没有选中的文本', { autoHideMs: 2500 });
      return;
    }
    if (text.length > selectionCfg.maxChars) {
      renderSelectionPanel({
        text: text.slice(0, 500),
        presets: [],
        languages: [],
        rect,
        message: `选中文本过长，最多支持 ${selectionCfg.maxChars} 字符。`,
      });
      return;
    }

    const presets = buildSelectionModels(settings, selectionCfg.modelRoles);
    const languages = selectionCfg.targetLanguages;
    if (presets.length === 0 || languages.length === 0) {
      renderSelectionPanel({ text, presets: [], languages: [], rect, message: '请先在设置中选择划词模型和目标语言。' });
      return;
    }

    renderSelectionPanel({ text, presets, languages, rect });
    for (const preset of presets) {
      for (const language of languages) {
        browser.runtime.sendMessage({
          type: 'TRANSLATE_SELECTION',
          payload: {
            mode: 'selection',
            text,
            modelRoles: [preset.role],
            targetLanguages: [language],
          },
        }).then((response) => {
          const result = response?.results?.[0] || { ok: false, error: response?.error || '翻译失败' };
          updateSelectionItem(preset.slot, language, result);
        }).catch((err) => {
          updateSelectionItem(preset.slot, language, { ok: false, error: err?.message || String(err) });
        });
      }
    }
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'OPEN_SELECTION_TRANSLATION') {
      openSelectionTranslation(msg.payload || {});
      return;
    }
    if (msg?.type === 'OPEN_QUICK_TRANSLATION') {
      openQuickTranslation(msg.payload || {});
    }
  });

})(window.__SK);
