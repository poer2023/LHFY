// options.js — 設定頁邏輯
// v1.0.4: 改為 ES module，從 lib/ 匯入共用常數與工具函式，消除重複程式碼。

import { browser } from '../lib/compat.js';
import {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  DEFAULT_GLOSSARY_PROMPT,
  DEFAULT_SUBTITLE_SYSTEM_PROMPT,
  normalizeSavedOptionalPricing,
  normalizeSavedPricing,
} from '../lib/storage.js';
import { TIER_LIMITS } from '../lib/tier-limits.js';
import { formatTokens, formatMoneyFromUSD, normalizeCurrencyDisplay, normalizeUsdCnyRate } from '../lib/format.js';

// 向下相容：舊程式碼大量使用 DEFAULTS，保留別名避免大範圍搜尋取代
const DEFAULTS = DEFAULT_SETTINGS;

// v1.4.12: 模型參考價統一由 lib/model-pricing.js 提供，與 background.js 共用同一份，
// 避免兩邊不同步（以前 background 用 settings.pricing 單一值，options 用 local 表，
// preset 切換 model 時 toast 會算錯）。此處做 input/output key 轉換保留原 options.js 介面。
import { MODEL_PRICING as LIB_MODEL_PRICING, getPricingForModel as getLibPricingForModel } from '../lib/model-pricing.js';
const MODEL_IDS = Object.keys(LIB_MODEL_PRICING);

let lastLoadedSettings = null;


function getSelectedModel() {
  const sel = $('model').value;
  if (sel === '__custom__') {
    return ($('custom-model-input').value || '').trim() || DEFAULTS.deepseekConfig.model;
  }
  return sel;
}

function getGeminiSelectedModel() {
  const el = $('geminiModel');
  return el?.value || DEFAULTS.geminiConfig.model;
}

function syncModelChoiceToEditors() {
  const primary = parseModelChoice($('primaryModelChoice')?.value, DEFAULTS.modelRouting.primary);
  if ($('primaryEngine')) $('primaryEngine').value = primary.engine;
  if (primary.engine === 'deepseek' && $('model')) {
    const modelSelect = $('model');
    if ([...modelSelect.options].some(option => option.value === primary.model)) {
      modelSelect.value = primary.model;
      toggleCustomModelInput();
    }
  }
  if (primary.engine === 'gemini' && $('geminiModel')) {
    const geminiModelEl = $('geminiModel');
    if ([...geminiModelEl.options].some(option => option.value === primary.model)) {
      geminiModelEl.value = primary.model;
    }
  }
}

// v0.64：切換自行輸入欄位的可見性
function toggleCustomModelInput() {
  const isCustom = $('model').value === '__custom__';
  $('custom-model-row').hidden = !isCustom;
}

// v0.64：模型变更 → 自动带入参考价到模型计价栏位
function applyModelPricing(model) {
  const baseModel = model;
  const p = getReferencePricingForModel(baseModel);
  if (!p) return; // 自行輸入或查不到參考價時不動現有值
  setMainPricingInputsFromUSD({
    inputPerMTok: p.input,
    cachedInputPerMTok: p.cachedInput ?? null,
    outputPerMTok: p.output,
  });
}

function applyTierToInputs(tier, model) {
  const rpmEl = $('rpm');
  const tpmEl = $('tpm');
  const rpdEl = $('rpd');
  if (tier === 'custom') {
    rpmEl.readOnly = false;
    tpmEl.readOnly = false;
    rpdEl.readOnly = false;
    return;
  }
  rpmEl.readOnly = true;
  tpmEl.readOnly = true;
  rpdEl.readOnly = true;
  const table = TIER_LIMITS[tier] || {};
  const limits = table[model] || { rpm: 60, tpm: 1000000, rpd: 1000 };
  rpmEl.value = limits.rpm;
  tpmEl.value = limits.tpm;
  rpdEl.value = limits.rpd === Infinity ? '无限制' : limits.rpd;
}

const $ = (id) => document.getElementById(id);
let activePriceDisplayCurrency = DEFAULTS.currencyDisplay;
let activePriceDisplayRate = DEFAULTS.usdCnyRate;
const customSelects = new Map();
const customDateTimes = new Map();
const DATE_TIME_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const VALID_TARGET_LANGUAGES = ['zh-CN', 'en', 'ja', 'zh-TW', 'ko', 'fr', 'es'];
const VALID_SELECTION_MODEL_ROLES = ['primary', 'backup'];
const MODEL_CHOICE_SEPARATOR = ':';

function parseModelChoice(value, fallback = { engine: 'deepseek', model: 'deepseek-v4-flash' }) {
  const [engineRaw, ...modelParts] = String(value || '').split(MODEL_CHOICE_SEPARATOR);
  const engine = engineRaw === 'gemini' ? 'gemini' : 'deepseek';
  const model = modelParts.join(MODEL_CHOICE_SEPARATOR) || fallback.model;
  return { engine, model };
}

function modelChoiceValue(choice, fallback) {
  const normalized = choice && typeof choice === 'object' ? choice : fallback;
  return `${normalized.engine || fallback.engine}${MODEL_CHOICE_SEPARATOR}${normalized.model || fallback.model}`;
}

function normalizeSelectionModelRoles(selectionTranslate = {}) {
  const rawRoles = Array.isArray(selectionTranslate.modelRoles)
    ? selectionTranslate.modelRoles
    : [];
  const roles = rawRoles
    .map(role => String(role))
    .filter((role, index, arr) => VALID_SELECTION_MODEL_ROLES.includes(role) && arr.indexOf(role) === index);
  if (roles.length > 0) return roles;

  // 旧版划词翻译按预设编号选择模型；迁移后只保留“主模型/备用模型”两个角色。
  const legacySlots = Array.isArray(selectionTranslate.presetSlots)
    ? selectionTranslate.presetSlots.map(Number).filter(slot => Number.isInteger(slot) && slot >= 1 && slot <= 3)
    : [];
  if (legacySlots.length > 1) return ['primary', 'backup'];
  if (legacySlots.length === 1) return ['primary'];

  return DEFAULTS.selectionTranslate.modelRoles || ['primary'];
}

function getSelectionModelRolesForSave() {
  const roles = getCheckedValues('selectionModelRole', [])
    .filter(value => VALID_SELECTION_MODEL_ROLES.includes(value));
  if (roles.length > 0) return roles;
  const fallback = DEFAULTS.selectionTranslate.modelRoles || ['primary'];
  setCheckedValues('selectionModelRole', fallback);
  return fallback;
}

function selectedOptionText(select) {
  const opt = select.options[select.selectedIndex];
  return opt ? opt.textContent.trim() : '';
}

function closeCustomSelect(select) {
  const state = customSelects.get(select);
  if (!state) return;
  state.root.dataset.open = 'false';
  state.trigger.setAttribute('aria-expanded', 'false');
}

function closeOtherCustomSelects(activeSelect = null) {
  for (const select of customSelects.keys()) {
    if (select !== activeSelect) closeCustomSelect(select);
  }
}

function syncCustomSelect(select) {
  const state = customSelects.get(select);
  if (!state) return;
  const text = selectedOptionText(select);
  state.value.textContent = text || '请选择';
  state.trigger.disabled = select.disabled;
  state.trigger.setAttribute('aria-disabled', String(select.disabled));
  state.menu.innerHTML = '';

  for (const option of select.options) {
    if (option.hidden) continue;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'custom-select-option';
    item.dataset.value = option.value;
    item.textContent = option.textContent;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(option.selected));
    item.disabled = option.disabled;
    if (option.selected) item.classList.add('selected');
    state.menu.appendChild(item);
  }
}

function setCustomSelectValue(select, value) {
  if (select.value === value) {
    closeCustomSelect(select);
    return;
  }
  select.value = value;
  syncCustomSelect(select);
  closeCustomSelect(select);
  select.dispatchEvent(new Event('input', { bubbles: true }));
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function moveCustomSelectSelection(select, delta) {
  const options = [...select.options].filter(option => !option.disabled && !option.hidden);
  if (options.length === 0) return;
  const current = options.findIndex(option => option.value === select.value);
  const next = options[(Math.max(0, current) + delta + options.length) % options.length];
  if (next) setCustomSelectValue(select, next.value);
}

function enhanceCustomSelect(select) {
  if (!select || customSelects.has(select)) return;

  const root = document.createElement('div');
  root.className = 'custom-select';
  root.dataset.open = 'false';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'custom-select-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const value = document.createElement('span');
  value.className = 'custom-select-value';
  const chevron = document.createElement('span');
  chevron.className = 'custom-select-chevron';
  chevron.setAttribute('aria-hidden', 'true');

  const menu = document.createElement('div');
  menu.className = 'custom-select-menu';
  menu.setAttribute('role', 'listbox');

  trigger.append(value, chevron);
  root.append(trigger, menu);
  select.classList.add('native-select-hidden');
  select.insertAdjacentElement('afterend', root);

  const observer = new MutationObserver(() => syncCustomSelect(select));
  observer.observe(select, {
    attributes: true,
    attributeFilter: ['disabled'],
    childList: true,
    subtree: true,
    characterData: true,
  });

  customSelects.set(select, { root, trigger, value, menu, observer });
  syncCustomSelect(select);

  trigger.addEventListener('click', () => {
    if (select.disabled) return;
    const willOpen = root.dataset.open !== 'true';
    closeOtherCustomSelects(select);
    root.dataset.open = String(willOpen);
    trigger.setAttribute('aria-expanded', String(willOpen));
  });

  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCustomSelect(select);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      moveCustomSelectSelection(select, 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      moveCustomSelectSelection(select, -1);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      trigger.click();
    }
  });

  menu.addEventListener('click', (event) => {
    const item = event.target.closest('.custom-select-option');
    if (!item || item.disabled) return;
    setCustomSelectValue(select, item.dataset.value);
  });
}

function enhanceCustomSelects() {
  document.querySelectorAll('select').forEach(enhanceCustomSelect);
}

function refreshCustomSelects() {
  enhanceCustomSelects();
  for (const select of customSelects.keys()) syncCustomSelect(select);
}

document.addEventListener('click', (event) => {
  if (event.target.closest('.custom-select')) return;
  if (event.target.closest('.custom-datetime')) return;
  closeOtherCustomSelects();
  closeOtherCustomDateTimes();
});

window.addEventListener('resize', () => {
  closeOtherCustomSelects();
  closeOtherCustomDateTimes();
});

function parseDateTimeInputValue(value) {
  if (!value) return null;
  const normalized = value.includes('T') ? value : `${value}T00:00`;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function cloneDate(date) {
  return new Date(date.getTime());
}

function sameCalendarDate(a, b) {
  return a && b &&
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function formatDateTimeDisplay(value) {
  const date = parseDateTimeInputValue(value);
  if (!date) return '请选择时间';
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function dispatchDateTimeChange(input) {
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

function closeCustomDateTime(input) {
  const state = customDateTimes.get(input);
  if (!state) return;
  state.root.dataset.open = 'false';
  state.trigger.setAttribute('aria-expanded', 'false');
}

function closeOtherCustomDateTimes(activeInput = null) {
  for (const input of customDateTimes.keys()) {
    if (input !== activeInput) closeCustomDateTime(input);
  }
}

function setDateTimeViewToDraft(state) {
  const draft = state.draft || new Date();
  state.viewDate = new Date(draft.getFullYear(), draft.getMonth(), 1);
}

function syncCustomDateTime(input) {
  const state = customDateTimes.get(input);
  if (!state) return;
  state.value.textContent = formatDateTimeDisplay(input.value);
  state.trigger.disabled = input.disabled;
  state.trigger.setAttribute('aria-disabled', String(input.disabled));
  if (state.root.dataset.open === 'true') renderCustomDateTimePanel(input);
}

function commitCustomDateTime(input) {
  const state = customDateTimes.get(input);
  if (!state?.draft) return;
  input.value = fmtDateTimeInput(state.draft);
  syncCustomDateTime(input);
  dispatchDateTimeChange(input);
}

function renderCustomDateTimePanel(input) {
  const state = customDateTimes.get(input);
  if (!state) return;
  if (!state.draft) state.draft = parseDateTimeInputValue(input.value) || new Date();
  if (!state.viewDate) setDateTimeViewToDraft(state);

  const draft = state.draft;
  const view = state.viewDate;
  const year = view.getFullYear();
  const month = view.getMonth();
  state.month.textContent = `${year}年${String(month + 1).padStart(2, '0')}月`;
  state.weekdays.innerHTML = DATE_TIME_WEEKDAYS.map(day => `<span>${day}</span>`).join('');
  state.days.innerHTML = '';

  const first = new Date(year, month, 1);
  const start = new Date(year, month, 1 - first.getDay());
  const today = new Date();
  for (let i = 0; i < 42; i++) {
    const date = new Date(start);
    date.setDate(start.getDate() + i);
    const day = document.createElement('button');
    day.type = 'button';
    day.className = 'custom-datetime-day';
    if (date.getMonth() !== month) day.classList.add('muted');
    if (sameCalendarDate(date, today)) day.classList.add('today');
    if (sameCalendarDate(date, draft)) day.classList.add('selected');
    day.dataset.year = String(date.getFullYear());
    day.dataset.month = String(date.getMonth());
    day.dataset.day = String(date.getDate());
    day.textContent = String(date.getDate());
    state.days.appendChild(day);
  }

  state.hour.textContent = String(draft.getHours()).padStart(2, '0');
  state.minute.textContent = String(draft.getMinutes()).padStart(2, '0');
}

function adjustDraftTime(input, unit, delta) {
  const state = customDateTimes.get(input);
  if (!state) return;
  if (!state.draft) state.draft = parseDateTimeInputValue(input.value) || new Date();
  const draft = cloneDate(state.draft);
  if (unit === 'hour') draft.setHours((draft.getHours() + delta + 24) % 24);
  if (unit === 'minute') draft.setMinutes((draft.getMinutes() + delta + 60) % 60);
  state.draft = draft;
  renderCustomDateTimePanel(input);
}

function enhanceCustomDateTime(input) {
  if (!input || customDateTimes.has(input)) return;

  const root = document.createElement('div');
  root.className = 'custom-datetime';
  root.dataset.open = 'false';

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'custom-datetime-trigger';
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');

  const value = document.createElement('span');
  value.className = 'custom-datetime-value';
  const icon = document.createElement('span');
  icon.className = 'custom-datetime-icon';
  icon.setAttribute('aria-hidden', 'true');

  const panel = document.createElement('div');
  panel.className = 'custom-datetime-panel';
  panel.innerHTML = `
    <div class="custom-datetime-header">
      <button type="button" class="custom-datetime-nav" data-nav="-1" aria-label="上个月">‹</button>
      <div class="custom-datetime-month"></div>
      <button type="button" class="custom-datetime-nav" data-nav="1" aria-label="下个月">›</button>
    </div>
    <div class="custom-datetime-weekdays"></div>
    <div class="custom-datetime-days"></div>
    <div class="custom-datetime-time">
      <span>时间</span>
      <div class="custom-datetime-stepper">
        <button type="button" data-time="hour" data-step="-1" aria-label="小时减一">−</button>
        <strong data-value="hour">00</strong>
        <button type="button" data-time="hour" data-step="1" aria-label="小时加一">+</button>
      </div>
      <div class="custom-datetime-stepper">
        <button type="button" data-time="minute" data-step="-1" aria-label="分钟减一">−</button>
        <strong data-value="minute">00</strong>
        <button type="button" data-time="minute" data-step="1" aria-label="分钟加一">+</button>
      </div>
    </div>
    <div class="custom-datetime-actions">
      <button type="button" class="custom-datetime-link" data-action="clear">清除</button>
      <span></span>
      <button type="button" class="custom-datetime-link" data-action="today">今天</button>
      <button type="button" class="custom-datetime-apply" data-action="apply">确定</button>
    </div>
  `;

  trigger.append(value, icon);
  root.append(trigger, panel);
  input.classList.add('native-datetime-hidden');
  input.insertAdjacentElement('afterend', root);

  const state = {
    root,
    trigger,
    value,
    panel,
    month: panel.querySelector('.custom-datetime-month'),
    weekdays: panel.querySelector('.custom-datetime-weekdays'),
    days: panel.querySelector('.custom-datetime-days'),
    hour: panel.querySelector('[data-value="hour"]'),
    minute: panel.querySelector('[data-value="minute"]'),
    draft: parseDateTimeInputValue(input.value) || new Date(),
    viewDate: null,
  };
  customDateTimes.set(input, state);
  setDateTimeViewToDraft(state);
  syncCustomDateTime(input);

  trigger.addEventListener('click', () => {
    if (input.disabled) return;
    const willOpen = root.dataset.open !== 'true';
    closeOtherCustomSelects();
    closeOtherCustomDateTimes(input);
    if (willOpen) {
      state.draft = parseDateTimeInputValue(input.value) || new Date();
      setDateTimeViewToDraft(state);
      renderCustomDateTimePanel(input);
    }
    root.dataset.open = String(willOpen);
    trigger.setAttribute('aria-expanded', String(willOpen));
  });

  trigger.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCustomDateTime(input);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      trigger.click();
    }
  });

  panel.addEventListener('click', (event) => {
    const nav = event.target.closest('[data-nav]');
    if (nav) {
      state.viewDate.setMonth(state.viewDate.getMonth() + Number(nav.dataset.nav));
      renderCustomDateTimePanel(input);
      return;
    }

    const day = event.target.closest('.custom-datetime-day');
    if (day) {
      const next = cloneDate(state.draft || new Date());
      next.setFullYear(Number(day.dataset.year), Number(day.dataset.month), Number(day.dataset.day));
      state.draft = next;
      setDateTimeViewToDraft(state);
      renderCustomDateTimePanel(input);
      return;
    }

    const timeBtn = event.target.closest('[data-time]');
    if (timeBtn) {
      adjustDraftTime(input, timeBtn.dataset.time, Number(timeBtn.dataset.step));
      return;
    }

    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'clear') {
      input.value = '';
      syncCustomDateTime(input);
      closeCustomDateTime(input);
      dispatchDateTimeChange(input);
      return;
    }
    if (action === 'today') {
      state.draft = new Date();
      setDateTimeViewToDraft(state);
      commitCustomDateTime(input);
      closeCustomDateTime(input);
      return;
    }
    if (action === 'apply') {
      commitCustomDateTime(input);
      closeCustomDateTime(input);
    }
  });
}

function enhanceCustomDateTimes() {
  document.querySelectorAll('input[type="datetime-local"]').forEach(enhanceCustomDateTime);
}

function refreshCustomDateTimes() {
  enhanceCustomDateTimes();
  for (const input of customDateTimes.keys()) syncCustomDateTime(input);
}

function setCheckedValues(name, values) {
  const allowed = new Set(Array.isArray(values) ? values.map(String) : []);
  document.querySelectorAll(`input[name="${name}"]`).forEach((input) => {
    input.checked = allowed.has(input.value);
  });
}

function getCheckedValues(name, fallback = []) {
  const values = [...document.querySelectorAll(`input[name="${name}"]:checked`)]
    .map(input => input.value)
    .filter(Boolean);
  return values.length > 0 ? values : fallback;
}

function getCheckedNumberValues(name, fallback = []) {
  return getCheckedValues(name, fallback.map(String))
    .map(value => Number(value))
    .filter(value => Number.isInteger(value));
}

function reorderSortableChoices(listId, orderedValues = []) {
  const list = $(listId);
  if (!list) return;
  const order = Array.isArray(orderedValues) ? orderedValues.map(String) : [];
  const items = [...list.querySelectorAll('.sortable-choice')];
  const byValue = new Map(items.map(item => [String(item.dataset.value), item]));
  for (const value of order) {
    const item = byValue.get(value);
    if (item) list.appendChild(item);
  }
  for (const item of items) {
    if (!order.includes(String(item.dataset.value))) list.appendChild(item);
  }
}

function getOrderedCheckedValues(listId, name, fallback = []) {
  const list = $(listId);
  if (!list) return getCheckedValues(name, fallback);
  const values = [...list.querySelectorAll(`input[name="${name}"]:checked`)]
    .map(input => input.value)
    .filter(Boolean);
  return values.length > 0 ? values : fallback;
}

function getOrderedCheckedNumberValues(listId, name, fallback = []) {
  return getOrderedCheckedValues(listId, name, fallback.map(String))
    .map(value => Number(value))
    .filter(value => Number.isInteger(value));
}

function getCurrencyDisplaySetting() {
  return normalizeCurrencyDisplay($('currencyDisplay')?.value || DEFAULTS.currencyDisplay);
}

function getUsdCnyRateSetting() {
  return normalizeUsdCnyRate($('usdCnyRate')?.value || DEFAULTS.usdCnyRate);
}

function formatConfiguredMoney(usd) {
  return formatMoneyFromUSD(usd, getCurrencyDisplaySetting(), getUsdCnyRateSetting());
}

function currencyName(currency = getCurrencyDisplaySetting()) {
  return currency === 'USD' ? '美元' : '人民币';
}

function currencyUnit(currency = getCurrencyDisplaySetting()) {
  return currency === 'USD' ? 'USD' : 'CNY';
}

function displayUnitPriceFromUSD(usd, currency = getCurrencyDisplaySetting(), rate = getUsdCnyRateSetting()) {
  const value = Number(usd);
  if (!Number.isFinite(value)) return 0;
  return currency === 'USD' ? value : value * normalizeUsdCnyRate(rate);
}

function unitPriceToUSD(value, currency = getCurrencyDisplaySetting(), rate = getUsdCnyRateSetting()) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return currency === 'USD' ? n : n / normalizeUsdCnyRate(rate);
}

function formatRateInputValue(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  const digits = abs < 0.01 ? 6 : abs < 1 ? 5 : abs < 10 ? 4 : 3;
  return n.toFixed(digits).replace(/\.?0+$/, '');
}

function formatUnitPriceForOption(usd) {
  return formatMoneyFromUSD(usd, getCurrencyDisplaySetting(), getUsdCnyRateSetting());
}

function getReferencePricingForModel(model, rate = getUsdCnyRateSetting()) {
  const p = getLibPricingForModel(model, rate);
  if (!p) return null;
  return {
    input: p.inputPerMTok,
    cachedInput: p.cachedInputPerMTok,
    output: p.outputPerMTok,
  };
}

function getModelPriceText(model) {
  const p = getReferencePricingForModel(model);
  if (!p) return '';
  const parts = [formatUnitPriceForOption(p.input)];
  if (p.cachedInput != null) parts.push(`${formatUnitPriceForOption(p.cachedInput)} cache`);
  parts.push(formatUnitPriceForOption(p.output));
  return parts.join(' / ');
}

function modelOptionText(model, note = '') {
  const price = getModelPriceText(model);
  const suffix = note ? ` — ${note}` : '';
  return price ? `${model}（${price}）${suffix}` : `${model}${suffix}`;
}

function setOptionText(selectId, value, text) {
  const select = $(selectId);
  const opt = select ? [...select.options].find(o => o.value === value) : null;
  if (opt) opt.textContent = text;
}

function renderPriceSensitiveText() {
  const unit = currencyUnit();
  const name = currencyName();
  const displayAsCny = getCurrencyDisplaySetting() === 'CNY';

  if ($('model-price-hint')) {
    $('model-price-hint').textContent =
      `括号内为 cache miss input / cache hit input / output，当前按${name}显示（每 1M tokens）。选择“自行输入”可使用未列出的 DeepSeek 模型。`;
  }
  if ($('pricing-title')) {
    $('pricing-title').textContent = displayAsCny ? '模型计价（按人民币显示）' : '模型计价（按美元显示）';
  }
  if ($('pricing-description')) {
    $('pricing-description').innerHTML = displayAsCny
      ? '用于计算翻译成本。当前按人民币显示；DeepSeek 参考价使用中国官网人民币标价，Gemini 参考价按汇率折算显示。切换模型时会自动带入参考价，你也可以手动修改。请至 <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noopener">DeepSeek 官方定价页</a> 查询最新费率'
      : '用于计算翻译成本。当前按美元等值显示；DeepSeek 中国价会按汇率折算，Gemini 保留官方美元价。切换模型时会自动带入参考价，你也可以手动修改。请至 <a href="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/" target="_blank" rel="noopener">DeepSeek 官方定价页</a> 查询最新费率';
  }
  if ($('inputPerMTokLabel')) $('inputPerMTokLabel').textContent = `Input cache miss 单价（${unit} / 1M tokens）`;
  if ($('cachedInputPerMTokLabel')) $('cachedInputPerMTokLabel').textContent = `Input cache hit 单价（${unit} / 1M tokens）`;
  if ($('outputPerMTokLabel')) $('outputPerMTokLabel').textContent = `Output tokens 单价（${unit} / 1M tokens）`;
  if ($('yt-price-hint')) $('yt-price-hint').textContent = `括号为参考价（input / output，当前按${name}显示，每 1M tokens）。`;
  if ($('ytInputPerMTokLabel')) $('ytInputPerMTokLabel').textContent = `字幕 Input 单价（${unit} / 1M tokens）`;
  if ($('ytOutputPerMTokLabel')) $('ytOutputPerMTokLabel').textContent = `字幕 Output 单价（${unit} / 1M tokens）`;

  setOptionText('model', 'deepseek-v4-flash', modelOptionText('deepseek-v4-flash', '默认，普通网页翻译优先使用'));
  setOptionText('model', 'deepseek-v4-pro', modelOptionText('deepseek-v4-pro', '更强，适合长文或难译内容'));
  setOptionText('geminiModel', 'gemini-3.1-flash-lite-preview', modelOptionText('gemini-3.1-flash-lite-preview'));
  setOptionText('geminiModel', 'gemini-3-flash-preview', modelOptionText('gemini-3-flash-preview'));
  setOptionText('geminiModel', 'gemini-3.1-pro-preview', modelOptionText('gemini-3.1-pro-preview'));
  for (const slot of [1, 2, 3]) {
    for (const model of MODEL_IDS) {
      setOptionText(`preset-model-${slot}`, model, model);
    }
  }
  setOptionText('ytModel', 'deepseek-v4-flash', modelOptionText('deepseek-v4-flash', '推荐'));
  setOptionText('ytModel', 'deepseek-v4-pro', modelOptionText('deepseek-v4-pro', '更强'));
  setOptionText('ytModel', 'gemini-3.1-flash-lite-preview', modelOptionText('gemini-3.1-flash-lite-preview', '便宜，字幕质量足够'));
  setOptionText('ytModel', 'gemini-3-flash-preview', modelOptionText('gemini-3-flash-preview', '推荐'));
  setOptionText('ytModel', 'gemini-3.1-pro-preview', modelOptionText('gemini-3.1-pro-preview', '不推荐用于普通字幕'));
  const tier2 = $('tier')?.querySelector('option[value="tier2"]');
  if (tier2) tier2.textContent = `Tier 2（累计消费 ${formatConfiguredMoney(250)}+，首次付款 30 天后）`;
  refreshCustomSelects();
}

function setPricingInputFromUSD(id, usd) {
  const el = $(id);
  if (!el) return;
  el.value = formatRateInputValue(displayUnitPriceFromUSD(usd));
}

function readPricingInputAsUSD(id, currency = getCurrencyDisplaySetting(), rate = getUsdCnyRateSetting()) {
  const el = $(id);
  if (!el || el.value === '') return null;
  return unitPriceToUSD(el.value, currency, rate);
}

function setMainPricingInputsFromUSD(pricing = {}) {
  setPricingInputFromUSD('inputPerMTok', pricing.inputPerMTok ?? 0);
  const cached = pricing.cachedInputPerMTok;
  if ($('cachedInputPerMTok')) {
    $('cachedInputPerMTok').value = cached == null ? '' : formatRateInputValue(displayUnitPriceFromUSD(cached));
  }
  setPricingInputFromUSD('outputPerMTok', pricing.outputPerMTok ?? 0);
}

function readMainPricingInputsAsUSD(currency = getCurrencyDisplaySetting(), rate = getUsdCnyRateSetting()) {
  return {
    inputPerMTok: readPricingInputAsUSD('inputPerMTok', currency, rate) || 0,
    cachedInputPerMTok: $('cachedInputPerMTok') && $('cachedInputPerMTok').value !== ''
      ? readPricingInputAsUSD('cachedInputPerMTok', currency, rate) || 0
      : null,
    outputPerMTok: readPricingInputAsUSD('outputPerMTok', currency, rate) || 0,
  };
}

function setYtPricingInputsFromUSD(pricing = null) {
  const input = pricing?.inputPerMTok;
  const output = pricing?.outputPerMTok;
  $('ytInputPerMTok').value = input == null ? '' : formatRateInputValue(displayUnitPriceFromUSD(input));
  $('ytOutputPerMTok').value = output == null ? '' : formatRateInputValue(displayUnitPriceFromUSD(output));
}

function readYtPricingInputsAsUSD(currency = getCurrencyDisplaySetting(), rate = getUsdCnyRateSetting()) {
  const inp = readPricingInputAsUSD('ytInputPerMTok', currency, rate);
  const out = readPricingInputAsUSD('ytOutputPerMTok', currency, rate);
  if (inp == null && out == null) return null;
  return { inputPerMTok: inp, outputPerMTok: out };
}

function syncPricingDisplayCurrency() {
  activePriceDisplayCurrency = getCurrencyDisplaySetting();
  activePriceDisplayRate = getUsdCnyRateSetting();
}

function updateCurrencyRateVisibility() {
  const row = $('usdCnyRateRow');
  if (row) row.hidden = getCurrencyDisplaySetting() !== 'CNY';
}

function handleCurrencyDisplayChange() {
  const mainPricingUSD = readMainPricingInputsAsUSD(activePriceDisplayCurrency, activePriceDisplayRate);
  const ytPricingUSD = readYtPricingInputsAsUSD(activePriceDisplayCurrency, activePriceDisplayRate);
  updateCurrencyRateVisibility();
  renderPriceSensitiveText();
  setMainPricingInputsFromUSD(mainPricingUSD);
  setYtPricingInputsFromUSD(ytPricingUSD);
  syncPricingDisplayCurrency();
}

async function load() {
  const saved = await browser.storage.sync.get(null);
  const {
    deepseekApiKey = '',
    geminiApiKey = '',
    apiKey: legacyApiKey = '',
  } = await browser.storage.local.get(['deepseekApiKey', 'geminiApiKey', 'apiKey']);
  const s = {
    ...DEFAULTS,
    ...saved,
    modelRouting: {
      primary: { ...DEFAULTS.modelRouting.primary, ...(saved.modelRouting?.primary || {}) },
      backup: { ...DEFAULTS.modelRouting.backup, ...(saved.modelRouting?.backup || {}) },
    },
    deepseekConfig: { ...DEFAULTS.deepseekConfig, ...(saved.deepseekConfig || {}) },
    geminiConfig: { ...DEFAULTS.geminiConfig, ...(saved.geminiConfig || {}) },
    pricing: normalizeSavedPricing(saved.pricing),
    ytSubtitle: {
      ...DEFAULTS.ytSubtitle,
      ...(saved.ytSubtitle || {}),
      pricing: normalizeSavedOptionalPricing(saved.ytSubtitle?.pricing),
    },
    inputTranslate: { ...DEFAULTS.inputTranslate, ...(saved.inputTranslate || {}) },
    quickTranslate: { ...DEFAULTS.quickTranslate, ...(saved.quickTranslate || {}) },
    selectionTranslate: {
      ...DEFAULTS.selectionTranslate,
      ...(saved.selectionTranslate || {}),
      modelRoles: normalizeSelectionModelRoles(saved.selectionTranslate || {}),
    },
    deepseekApiKey,
    geminiApiKey: geminiApiKey || legacyApiKey,
  };
  lastLoadedSettings = s;
  $('apiKey').value = s.deepseekApiKey;
  if ($('geminiApiKey')) $('geminiApiKey').value = s.geminiApiKey;
  if ($('deepseekBaseUrl')) $('deepseekBaseUrl').value = s.deepseekConfig.baseUrl || DEFAULTS.deepseekConfig.baseUrl;
  if ($('geminiBaseUrl')) $('geminiBaseUrl').value = s.geminiConfig.baseUrl || DEFAULTS.geminiConfig.baseUrl;
  const primaryRouting = s.modelRouting?.primary || {
    engine: s.primaryEngine || 'deepseek',
    model: s.primaryEngine === 'gemini' ? s.geminiConfig.model : s.deepseekConfig.model,
  };
  const backupRouting = s.modelRouting?.backup || DEFAULTS.modelRouting.backup;
  if ($('primaryModelChoice')) $('primaryModelChoice').value = modelChoiceValue(primaryRouting, DEFAULTS.modelRouting.primary);
  if ($('backupModelChoice')) $('backupModelChoice').value = modelChoiceValue(backupRouting, DEFAULTS.modelRouting.backup);
  if ($('nativeLanguage')) $('nativeLanguage').value = VALID_TARGET_LANGUAGES.includes(s.nativeLanguage)
    ? s.nativeLanguage
    : DEFAULTS.nativeLanguage;
  if ($('primaryEngine')) $('primaryEngine').value = primaryRouting.engine || s.primaryEngine || 'deepseek';
  const modelSelect = $('model');
  const savedModel = s.deepseekConfig.model;
  const hasOption = [...modelSelect.options].some((o) => o.value === savedModel);
  if (hasOption) {
    modelSelect.value = savedModel;
  } else {
    modelSelect.value = '__custom__';
    $('custom-model-input').value = savedModel;
  }
  toggleCustomModelInput();
  if ($('geminiModel')) {
    const geminiModelEl = $('geminiModel');
    if (![...geminiModelEl.options].some(o => o.value === s.geminiConfig.model)) {
      geminiModelEl.add(new Option(`${s.geminiConfig.model}（自定义）`, s.geminiConfig.model));
    }
    geminiModelEl.value = s.geminiConfig.model;
  }
  if ($('geminiServiceTier')) $('geminiServiceTier').value = s.geminiConfig.serviceTier;
  $('temperature').value = s.deepseekConfig.temperature;
  $('topP').value = s.deepseekConfig.topP;
  if ($('thinkingMode')) $('thinkingMode').value = s.deepseekConfig.thinking || 'disabled';
  if ($('reasoningEffort')) $('reasoningEffort').value = s.deepseekConfig.reasoningEffort || 'high';
  if ($('topK')) $('topK').value = s.geminiConfig.topK;
  $('maxOutputTokens').value = s.deepseekConfig.maxOutputTokens;
  $('systemInstruction').value = s.deepseekConfig.systemInstruction;
  if ($('currencyDisplay')) $('currencyDisplay').value = normalizeCurrencyDisplay(s.currencyDisplay);
  if ($('usdCnyRate')) $('usdCnyRate').value = normalizeUsdCnyRate(s.usdCnyRate);
  updateCurrencyRateVisibility();
  renderPriceSensitiveText();
  setMainPricingInputsFromUSD(s.pricing);
  syncPricingDisplayCurrency();
  $('whitelist').value = (s.domainRules.whitelist || []).join('\n');
  $('debugLog').checked = s.debugLog;

  // 效能與配額
  $('tier').value = s.tier || 'tier1';
  applyTierToInputs($('tier').value, s.deepseekConfig.model);
  // 若有 override 則把 override 填進去覆蓋 tier 預設
  if (s.rpmOverride) $('rpm').value = s.rpmOverride;
  if (s.tpmOverride) $('tpm').value = s.tpmOverride;
  if (s.rpdOverride) $('rpd').value = s.rpdOverride;
  const marginPct = Math.round((s.safetyMargin || 0.1) * 100);
  $('safetyMargin').value = marginPct;
  $('safetyMarginLabel').textContent = marginPct;
  $('maxConcurrentBatches').value = s.maxConcurrentBatches || 10;
  $('maxUnitsPerBatch').value = s.maxUnitsPerBatch ?? 12;
  $('maxCharsPerBatch').value = s.maxCharsPerBatch ?? 3500;
  $('maxTranslateUnits').value = s.maxTranslateUnits ?? 1000;
  $('maxRetries').value = s.maxRetries || 3;

  // v0.69: 術語表一致化設定
  const gl = { ...DEFAULTS.glossary, ...(s.glossary || {}) };
  $('glossaryEnabled').checked = gl.enabled !== false;
  $('glossaryTemperature').value = gl.temperature;
  $('glossaryTimeout').value = gl.timeoutMs;
  $('glossaryPrompt').value = gl.prompt;

  // v1.0.17: Toast 透明度 / v1.0.31: Toast 位置
  const opacityPct = Math.round((s.toastOpacity ?? 0.7) * 100);
  $('toastOpacity').value = opacityPct;
  $('toastOpacityLabel').textContent = opacityPct;
  $('toastPosition').value = s.toastPosition || 'bottom-right';
  // v1.1.3: Toast 自動關閉
  $('toastAutoHide').checked = s.toastAutoHide !== false;

  // v1.0.21: 頁面層級中文偵測開關；v1.5.0 起語義改為跳過簡中頁面
  $('skipSimplifiedChinesePage').checked =
    (s.skipSimplifiedChinesePage ?? s.skipTraditionalChinesePage) !== false;

  const inputTranslate = { ...DEFAULTS.inputTranslate, ...(s.inputTranslate || {}) };
  $('inputTranslateEnabled').checked = inputTranslate.enabled !== false;
  $('inputTranslateTarget').value = VALID_TARGET_LANGUAGES.includes(inputTranslate.targetLanguage)
    ? inputTranslate.targetLanguage
    : DEFAULTS.inputTranslate.targetLanguage;
  const quickTranslate = { ...DEFAULTS.quickTranslate, ...(s.quickTranslate || {}) };
  if ($('quickTranslateTarget')) {
    $('quickTranslateTarget').value = VALID_TARGET_LANGUAGES.includes(quickTranslate.targetLanguage)
      ? quickTranslate.targetLanguage
      : DEFAULTS.quickTranslate.targetLanguage;
  }

  const selectionTranslate = { ...DEFAULTS.selectionTranslate, ...(s.selectionTranslate || {}) };
  $('selectionTranslateEnabled').checked = selectionTranslate.enabled !== false;
  reorderSortableChoices('selection-language-list', selectionTranslate.targetLanguages || DEFAULTS.selectionTranslate.targetLanguages);
  setCheckedValues('selectionTargetLanguage', selectionTranslate.targetLanguages || DEFAULTS.selectionTranslate.targetLanguages);
  setCheckedValues('selectionModelRole', normalizeSelectionModelRoles(selectionTranslate));
  syncSortableCheckedGroups('selection-language-list');

  // v1.0.29: 固定術語表
  fixedGlossary = {
    global: Array.isArray(s.fixedGlossary?.global) ? s.fixedGlossary.global : [],
    byDomain: (s.fixedGlossary?.byDomain && typeof s.fixedGlossary.byDomain === 'object') ? s.fixedGlossary.byDomain : {},
  };
  currentDomain = '';
  renderGlobalTable();
  updateDomainSelect();
  showDomainPanel('');

  // v1.2.11: YouTube 字幕設定
  const yt = { ...DEFAULTS.ytSubtitle, ...(s.ytSubtitle || {}) };
  // v1.4.0: 字幕翻譯引擎
  const ytEngineEl = $('ytEngine');
  if (ytEngineEl) ytEngineEl.value = yt.engine || 'deepseek';
  $('ytAutoTranslate').checked       = yt.autoTranslate       === true;
  $('ytDebugToast').checked          = yt.debugToast          === true;
  $('ytOnTheFly').checked            = yt.onTheFly            === true;  // v1.2.49
  // ytPreserveLineBreaks 已於 v1.2.38 移除（功能改為永遠開啟）
  $('ytWindowSizeS').value           = yt.windowSizeS ?? 30;
  $('ytLookaheadS').value            = yt.lookaheadS  ?? 10;
  $('ytTemperature').value           = yt.temperature  ?? 1;
  $('ytSystemPrompt').value          = yt.systemPrompt || DEFAULT_SUBTITLE_SYSTEM_PROMPT;
  // v1.2.39: 獨立模型 + 計價
  const ytModelSel = $('ytModel');
  const savedYtModel = yt.model || '';
  if ([...ytModelSel.options].some(o => o.value === savedYtModel)) {
    ytModelSel.value = savedYtModel;
  } else {
    ytModelSel.value = '';
  }
  setYtPricingInputsFromUSD(yt.pricing);

  // v1.4.13: 三組 preset 快速鍵
  const presets = Array.isArray(s.translatePresets) && s.translatePresets.length > 0
    ? s.translatePresets
    : DEFAULTS.translatePresets;
  for (const slot of [1, 2, 3]) {
    const p = presets.find(x => x.slot === slot) || DEFAULTS.translatePresets.find(x => x.slot === slot);
    $(`preset-label-${slot}`).value = p.label || '';
    $(`preset-engine-${slot}`).value =
      p.engine === 'google' ? 'google'
        : (p.engine === 'gemini' ? 'gemini' : 'deepseek');
    const modelSel = $(`preset-model-${slot}`);
    if (p.model && [...modelSel.options].some(o => o.value === p.model)) {
      modelSel.value = p.model;
    } else {
      modelSel.value = p.engine === 'gemini' ? 'gemini-3-flash-preview' : 'deepseek-v4-flash';
    }
    updatePresetModelVisibility(slot);
  }
  refreshPresetKeyBindings();
  syncModelChoiceToEditors();
  refreshCustomSelects();
}

// v1.4.13: engine='google' 時隱藏 model 欄
function updatePresetModelVisibility(slot) {
  const engine = $(`preset-engine-${slot}`).value;
  const row = $(`preset-model-row-${slot}`);
  if (row) row.hidden = engine === 'google';
}

// v1.4.13: 從 chrome.commands.getAll() 讀取實際綁定鍵位顯示在每張 card 右上角
async function refreshPresetKeyBindings() {
  try {
    const cmds = await browser.commands.getAll();
    for (const slot of [1, 2, 3]) {
      const cmd = cmds.find(c => c.name === `translate-preset-${slot}`);
      const keyEl = $(`preset-key-${slot}`);
      if (!keyEl) continue;
      if (cmd?.shortcut) {
        keyEl.textContent = cmd.shortcut;
        keyEl.removeAttribute('data-unset');
      } else {
        keyEl.textContent = '未设置';
        keyEl.setAttribute('data-unset', '1');
      }
    }
    const quickCmd = cmds.find(c => c.name === 'open-quick-translate');
    const quickKeyEl = $('quick-translate-key');
    if (quickKeyEl) {
      if (quickCmd?.shortcut) {
        quickKeyEl.textContent = quickCmd.shortcut;
        quickKeyEl.removeAttribute('data-unset');
      } else {
        quickKeyEl.textContent = '未设置';
        quickKeyEl.setAttribute('data-unset', '1');
      }
    }
  } catch { /* Safari / 舊瀏覽器不支援 commands API，欄位維持 '—' */ }
}

async function save() {
  await browser.storage.local.set({
    deepseekApiKey: $('apiKey').value.trim(),
    geminiApiKey: ($('geminiApiKey')?.value || '').trim(),
  });
  await browser.storage.local.remove('apiKey');
  const previousGeminiConfig = {
    ...DEFAULTS.geminiConfig,
    ...(lastLoadedSettings?.geminiConfig || {}),
  };
  const previousDeepSeekConfig = {
    ...DEFAULTS.deepseekConfig,
    ...(lastLoadedSettings?.deepseekConfig || {}),
  };
  const primaryRouting = parseModelChoice($('primaryModelChoice')?.value, DEFAULTS.modelRouting.primary);
  const backupRouting = parseModelChoice($('backupModelChoice')?.value, DEFAULTS.modelRouting.backup);
  const selectedDeepSeekModel = primaryRouting.engine === 'deepseek' ? primaryRouting.model : getSelectedModel();
  const selectedGeminiModel = primaryRouting.engine === 'gemini' ? primaryRouting.model : getGeminiSelectedModel();
  const settings = {
    primaryEngine: primaryRouting.engine,
    nativeLanguage: $('nativeLanguage')?.value || DEFAULTS.nativeLanguage,
    modelRouting: {
      primary: primaryRouting,
      backup: backupRouting,
    },
    deepseekConfig: {
      ...previousDeepSeekConfig,
      baseUrl: ($('deepseekBaseUrl')?.value || DEFAULTS.deepseekConfig.baseUrl).trim(),
      model: selectedDeepSeekModel,
      thinking: $('thinkingMode')?.value || 'disabled',
      reasoningEffort: $('reasoningEffort')?.value || 'high',
      temperature: Number($('temperature').value),
      topP: Number($('topP').value),
      maxOutputTokens: Number($('maxOutputTokens').value),
      systemInstruction: $('systemInstruction').value,
    },
    geminiConfig: {
      ...previousGeminiConfig,
      baseUrl: ($('geminiBaseUrl')?.value || DEFAULTS.geminiConfig.baseUrl).trim(),
      model: selectedGeminiModel,
      serviceTier: $('geminiServiceTier')?.value || previousGeminiConfig.serviceTier || 'DEFAULT',
    },
    pricing: readMainPricingInputsAsUSD(),
    currencyDisplay: getCurrencyDisplaySetting(),
    usdCnyRate: getUsdCnyRateSetting(),
    domainRules: {
      whitelist: $('whitelist').value.split('\n').map(s => s.trim()).filter(Boolean),
    },
    debugLog: $('debugLog').checked,
    tier: $('tier').value,
    safetyMargin: Number($('safetyMargin').value) / 100,
    maxRetries: Number($('maxRetries').value) || 3,
    maxConcurrentBatches: Number($('maxConcurrentBatches').value) || 10,
    maxUnitsPerBatch: Number($('maxUnitsPerBatch').value) || 12,
    maxCharsPerBatch: Number($('maxCharsPerBatch').value) || 3500,
    maxTranslateUnits: Number($('maxTranslateUnits').value) ?? 1000,
    // 只有 custom tier 才寫入 override(其他 tier 的數字從對照表讀,不存)
    rpmOverride: $('tier').value === 'custom' ? (Number($('rpm').value) || null) : null,
    tpmOverride: $('tier').value === 'custom' ? (Number($('tpm').value) || null) : null,
    rpdOverride: $('tier').value === 'custom' ? (Number($('rpd').value) || null) : null,
    // v0.69: 術語表一致化
    glossary: {
      enabled: $('glossaryEnabled').checked,
      prompt: $('glossaryPrompt').value,
      temperature: Number($('glossaryTemperature').value) || 0.1,
      skipThreshold: DEFAULTS.glossary.skipThreshold,
      blockingThreshold: DEFAULTS.glossary.blockingThreshold,
      timeoutMs: Number($('glossaryTimeout').value) || 60000,
      maxTerms: DEFAULTS.glossary.maxTerms,
    },
    // v1.0.17: Toast 透明度 / v1.0.31: Toast 位置
    toastOpacity: Number($('toastOpacity').value) / 100,
    toastPosition: $('toastPosition').value,
    // v1.1.3: Toast 自動關閉
    toastAutoHide: $('toastAutoHide').checked,
    // v1.0.21: 頁面層級中文偵測開關；v1.5.0 起語義改為跳過簡中頁面
    skipSimplifiedChinesePage: $('skipSimplifiedChinesePage').checked,
    inputTranslate: {
      enabled: $('inputTranslateEnabled').checked,
      targetLanguage: $('inputTranslateTarget').value || DEFAULTS.inputTranslate.targetLanguage,
    },
    quickTranslate: {
      targetLanguage: $('quickTranslateTarget')?.value || DEFAULTS.quickTranslate.targetLanguage,
    },
    selectionTranslate: {
      enabled: $('selectionTranslateEnabled').checked,
      targetLanguages: getOrderedCheckedValues('selection-language-list', 'selectionTargetLanguage', DEFAULTS.selectionTranslate.targetLanguages)
        .filter(value => VALID_TARGET_LANGUAGES.includes(value)),
      modelRoles: getSelectionModelRolesForSave(),
      maxChars: DEFAULTS.selectionTranslate.maxChars,
    },
    // v1.2.11: YouTube 字幕設定
    ytSubtitle: {
      engine: ($('ytEngine')?.value || 'deepseek'),  // v1.4.0
      autoTranslate:      $('ytAutoTranslate').checked,
      debugToast:         $('ytDebugToast').checked,
      onTheFly:           $('ytOnTheFly').checked,          // v1.2.49
      // preserveLineBreaks: 已移除 toggle，永遠 true（content-youtube.js 硬編碼）
      windowSizeS:  Number($('ytWindowSizeS').value)  || 30,
      lookaheadS:   Number($('ytLookaheadS').value)   || 10,
      temperature:  Number($('ytTemperature').value)  ?? 1,
      systemPrompt: $('ytSystemPrompt').value || DEFAULT_SUBTITLE_SYSTEM_PROMPT,
      // v1.2.39: 獨立模型 + 計價
      model: $('ytModel').value || '',
      pricing: readYtPricingInputsAsUSD(),
    },
    // v1.4.13: 三組 preset 快速鍵
    translatePresets: [1, 2, 3].map(slot => {
      const engineValue = $(`preset-engine-${slot}`).value;
      const engine = engineValue === 'google' ? 'google' : (engineValue === 'gemini' ? 'gemini' : 'deepseek');
      const model = engine === 'google' ? null : ($(`preset-model-${slot}`).value || null);
      const label = slot === 2
        ? (engine === 'google' ? 'Google Translate' : (model || '快捷翻译'))
        : (($(`preset-label-${slot}`).value || '').trim() || `预设 ${slot}`);
      return { slot, engine, model, label };
    }),
    // v1.0.29: 固定術語表（save 前先同步 UI → 記憶體）
    fixedGlossary: (() => {
      // 同步全域表格的最新 UI 值
      fixedGlossary.global = readGlossaryTableEntries($('fixed-global-tbody'));
      // 同步當前網域表格的最新 UI 值
      if (currentDomain && fixedGlossary.byDomain[currentDomain]) {
        fixedGlossary.byDomain[currentDomain] = readGlossaryTableEntries($('fixed-domain-tbody'));
      }
      // 過濾掉空的 entries（source 和 target 都為空）
      const cleanGlobal = fixedGlossary.global.filter(e => e.source || e.target);
      const cleanByDomain = {};
      for (const [domain, entries] of Object.entries(fixedGlossary.byDomain)) {
        const clean = entries.filter(e => e.source || e.target);
        if (clean.length > 0) cleanByDomain[domain] = clean;
      }
      return { global: cleanGlobal, byDomain: cleanByDomain };
    })(),
  };
  await browser.storage.sync.set(settings);
  lastLoadedSettings = { ...lastLoadedSettings, ...settings };
  syncPricingDisplayCurrency();
  // v0.94: 顯示綠色已儲存提示條
  showSaveBar('saved', '设置已保存');
}

$('save').addEventListener('click', save);
// v1.0.28: Gemini 分頁也共用同一個 save()
$('save-gemini').addEventListener('click', save);
$('save-shortcuts').addEventListener('click', save);
$('save-selection').addEventListener('click', save);
// v1.0.29: 術語表分頁也共用同一個 save()
$('save-glossary').addEventListener('click', save);
// v1.2.11: YouTube 字幕分頁
$('save-youtube').addEventListener('click', save);
// Debug 分頁
$('save-debug').addEventListener('click', save);
$('yt-reset-prompt').addEventListener('click', () => {
  $('ytSystemPrompt').value = DEFAULT_SUBTITLE_SYSTEM_PROMPT;
  markDirty(); // 值已變更，標記為未儲存
});

// v1.4.13: preset engine 下拉切換時隱藏/顯示 model row
for (const slot of [1, 2, 3]) {
  $(`preset-engine-${slot}`).addEventListener('change', () => updatePresetModelVisibility(slot));
}

// v1.2.39: 切換 YouTube 模型時自動帶入參考計價（與主模型的邏輯相同）
$('ytModel').addEventListener('change', () => {
  const model = $('ytModel').value;
  if (!model) {
    // 空 = 與主模型相同，清空計價欄位讓 placeholder 顯示
    $('ytInputPerMTok').value  = '';
    $('ytOutputPerMTok').value = '';
    return;
  }
  const p = getReferencePricingForModel(model);
  if (p) {
    setYtPricingInputsFromUSD({
      inputPerMTok: p.input,
      outputPerMTok: p.output,
    });
  }
});

// ─── v0.94: 儲存狀態提示條 ──────────────────────────────────
let saveBarHideTimer = null;
function showSaveBar(state, text) {
  const bar = $('save-bar');
  bar.textContent = text;
  bar.className = 'save-bar ' + state; // 'dirty' 或 'saved'
  bar.hidden = false;
  if (saveBarHideTimer) clearTimeout(saveBarHideTimer);
  if (state === 'saved') {
    saveBarHideTimer = setTimeout(() => { bar.hidden = true; }, 3000);
  }
}
function markDirty() {
  const bar = $('save-bar');
  // 若目前是「已儲存」狀態，不立即覆蓋（等它自己消失）
  if (bar.classList.contains('saved') && !bar.hidden) return;
  showSaveBar('dirty', '有未保存的更改');
}

function syncSortableCheckedGroups(listId) {
  const list = $(listId);
  if (!list) return;
  const items = [...list.querySelectorAll('.sortable-choice')];
  const checkedItems = items.filter(item => item.querySelector('input[type="checkbox"]')?.checked);
  const uncheckedItems = items.filter(item => !item.querySelector('input[type="checkbox"]')?.checked);
  for (const item of checkedItems) list.appendChild(item);
  for (const item of uncheckedItems) list.appendChild(item);
}

// 監聽設定分頁與 Gemini 分頁內所有 input / select / textarea 的變更
document.getElementById('tab-settings').addEventListener('input', markDirty);
document.getElementById('tab-settings').addEventListener('change', markDirty);
document.getElementById('tab-gemini').addEventListener('input', markDirty);
document.getElementById('tab-gemini').addEventListener('change', markDirty);
document.getElementById('tab-shortcuts').addEventListener('input', markDirty);
document.getElementById('tab-shortcuts').addEventListener('change', markDirty);
document.getElementById('tab-selection').addEventListener('input', markDirty);
document.getElementById('tab-selection').addEventListener('change', markDirty);
document.getElementById('tab-glossary').addEventListener('input', markDirty);
document.getElementById('tab-glossary').addEventListener('change', markDirty);
// v1.2.13: YouTube 字幕分頁也需要 dirty 偵測
document.getElementById('tab-youtube').addEventListener('input', markDirty);
document.getElementById('tab-youtube').addEventListener('change', markDirty);
// tab-log 的 debugLog checkbox 是真實設定，需要單獨監聽
// （tab-log 不在 tab-level delegation 內，因為其他 log 控制項是純 UI 不需要 dirty）
// 只有實際需要存的 checkbox 才個別掛 markDirty
$('debugLog').addEventListener('change', markDirty);
$('ytDebugToast').addEventListener('change', markDirty);
$('ytOnTheFly').addEventListener('change', markDirty);

function initSortableChoiceList(listId) {
  const list = $(listId);
  if (!list) return;
  let dragged = null;
  const groupCheckedItems = listId === 'selection-language-list';

  list.addEventListener('dragstart', (event) => {
    const item = event.target.closest('.sortable-choice');
    if (!item) return;
    dragged = item;
    item.classList.add('dragging');
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', item.dataset.value || '');
  });

  list.addEventListener('dragover', (event) => {
    if (!dragged) return;
    event.preventDefault();
    const after = [...list.querySelectorAll('.sortable-choice:not(.dragging)')]
      .find(item => event.clientY < item.getBoundingClientRect().top + item.offsetHeight / 2);
    if (after) list.insertBefore(dragged, after);
    else list.appendChild(dragged);
  });

  list.addEventListener('dragend', () => {
    if (dragged) dragged.classList.remove('dragging');
    dragged = null;
    if (groupCheckedItems) syncSortableCheckedGroups(listId);
    markDirty();
  });

  list.addEventListener('change', (event) => {
    const input = event.target.closest('input[type="checkbox"]');
    const item = event.target.closest('.sortable-choice');
    if (!input || !item) return;
    if (groupCheckedItems) {
      if (input.checked) list.insertBefore(item, list.firstElementChild);
      else list.appendChild(item);
      syncSortableCheckedGroups(listId);
    }
    markDirty();
  });
}

function renderProviderModelList(containerId, models = []) {
  const container = $(containerId);
  if (!container) return;
  container.hidden = false;
  if (!models.length) {
    container.innerHTML = '<div class="model-list-row"><span>没有返回可用模型</span><span class="model-list-price unknown">请检查接口权限</span></div>';
    return;
  }
  const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
  container.innerHTML = models.map(model => `
    <div class="model-list-row">
      <strong>${escapeHtml(model.id)}</strong>
      <span class="model-list-price ${model.hasKnownPricing ? '' : 'unknown'}">${escapeHtml(model.pricing)}</span>
    </div>
  `).join('');
}

async function testProvider(provider) {
  const isGemini = provider === 'gemini';
  const statusEl = $(isGemini ? 'gemini-test-status' : 'deepseek-test-status');
  const listId = isGemini ? 'gemini-model-list' : 'deepseek-model-list';
  const button = $(isGemini ? 'test-gemini' : 'test-deepseek');
  const payload = {
    provider,
    apiKey: (isGemini ? $('geminiApiKey')?.value : $('apiKey')?.value || '').trim(),
    baseUrl: (isGemini ? $('geminiBaseUrl')?.value : $('deepseekBaseUrl')?.value || '').trim(),
  };
  if (statusEl) statusEl.textContent = '测试中…';
  if (button) button.disabled = true;
  try {
    const response = await browser.runtime.sendMessage({ type: 'TEST_MODEL_PROVIDER', payload });
    if (!response?.ok) throw new Error(response?.error || '测试失败');
    renderProviderModelList(listId, response.models || []);
    if (statusEl) statusEl.textContent = `已获取 ${response.models?.length || 0} 个模型`;
  } catch (err) {
    renderProviderModelList(listId, []);
    if (statusEl) statusEl.textContent = err?.message || String(err);
  } finally {
    if (button) button.disabled = false;
  }
}

initSortableChoiceList('selection-language-list');
$('test-deepseek')?.addEventListener('click', () => testProvider('deepseek'));
$('test-gemini')?.addEventListener('click', () => testProvider('gemini'));

// 顯示/隱藏 DeepSeek API Key 切換（v0.63）— 讓使用者能確認貼上去的 key 沒有貼錯
$('toggle-api-key').addEventListener('click', () => {
  const input = $('apiKey');
  const btn = $('toggle-api-key');
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = '隐藏';
    btn.setAttribute('aria-label', '隐藏 API Key');
  } else {
    input.type = 'password';
    btn.textContent = '显示';
    btn.setAttribute('aria-label', '显示 API Key');
  }
});

// Tier 或 Model 變更 → 自動更新 RPM/TPM/RPD 顯示
$('tier').addEventListener('change', () => {
  applyTierToInputs($('tier').value, getSelectedModel());
});
// v0.64：Model 變更 → 更新 rate limit + 自動帶入參考價 + 切換自行輸入欄位
$('model').addEventListener('change', () => {
  toggleCustomModelInput();
  const model = getSelectedModel();
  applyTierToInputs($('tier').value, model);
  applyModelPricing(model);
});
$('currencyDisplay')?.addEventListener('change', handleCurrencyDisplayChange);
$('usdCnyRate')?.addEventListener('change', handleCurrencyDisplayChange);
$('safetyMargin').addEventListener('input', () => {
  $('safetyMarginLabel').textContent = $('safetyMargin').value;
});
$('toastOpacity').addEventListener('input', () => {
  $('toastOpacityLabel').textContent = $('toastOpacity').value;
});
$('toastPosition').addEventListener('change', markDirty);
$('primaryModelChoice')?.addEventListener('change', syncModelChoiceToEditors);
$('backupModelChoice')?.addEventListener('change', markDirty);
$('nativeLanguage')?.addEventListener('change', markDirty);

$('reset-defaults').addEventListener('click', async () => {
  if (!confirm('确定要恢复所有默认设置吗？\n\nAPI Key 会被保留，翻译缓存与累计使用统计不受影响。\n此操作无法撤销。')) return;
  // v0.62 起：apiKey 在 browser.storage.local，不在 sync 裡，
  // 所以直接 clear sync 即可；apiKey 自然不受影響。
  await browser.storage.sync.clear();
  await load();
  showSaveBar('saved', '已恢复默认设置');
});

// v0.88: 舊的 view-logs 按鈕已移除，Log 改為獨立分頁

$('export-settings').addEventListener('click', async () => {
  const all = await browser.storage.sync.get(null);
  // apiKey 不納入匯出（apiKey 本來就存在 local 不在 sync，defensive 再 delete 一次）
  delete all.apiKey;
  const blob = new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  // 檔名含時間到秒，避免同一天多次匯出檔名重複
  const ts = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  a.href = url;
  a.download = `shinkansen-settings-${ts}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

// ─── 匯入驗證 ────────────────────────────────────────
// 對照 DEFAULTS 結構，只保留已知欄位，並檢查型別與範圍。
// 不認識的 key 直接丟掉，不合法的值回退為預設值。
function sanitizeImport(raw) {
  const clean = {};
  const warnings = [];

  // 頂層純量欄位：型別 + 範圍
  const topRules = {
    autoTranslate:       { type: 'boolean' },
    debugLog:            { type: 'boolean' },
    skipSimplifiedChinesePage: { type: 'boolean' },
    primaryEngine:       { type: 'string', oneOf: ['deepseek', 'gemini'] },
    nativeLanguage:      { type: 'string', oneOf: VALID_TARGET_LANGUAGES },
    currencyDisplay:     { type: 'string', oneOf: ['CNY', 'USD'] },
    usdCnyRate:          { type: 'number', min: 0.001, max: 20 },
    tier:                { type: 'string', oneOf: ['free', 'tier1', 'tier2', 'custom'] },
    safetyMargin:        { type: 'number', min: 0, max: 0.5 },
    maxRetries:          { type: 'number', min: 0, max: 10, int: true },
    maxConcurrentBatches:{ type: 'number', min: 1, max: 50, int: true },
    maxUnitsPerBatch:    { type: 'number', min: 1, max: 100, int: true },
    maxCharsPerBatch:    { type: 'number', min: 500, max: 20000, int: true },
    maxTranslateUnits:   { type: 'number', min: 0, max: 10000, int: true },
    rpmOverride:         { type: 'number', min: 1, nullable: true },
    tpmOverride:         { type: 'number', min: 1, nullable: true },
    rpdOverride:         { type: 'number', min: 1, nullable: true },
    toastAutoHide:       { type: 'boolean' },
  };

  for (const [key, rule] of Object.entries(topRules)) {
    if (!(key in raw)) continue;
    const v = raw[key];
    if (rule.nullable && (v === null || v === undefined)) { clean[key] = null; continue; }
    if (typeof v !== rule.type) { warnings.push(`${key}：类型错误，已跳过`); continue; }
    if (rule.type === 'number') {
      if (!Number.isFinite(v)) { warnings.push(`${key}：非有效数字，已跳过`); continue; }
      if (rule.min !== undefined && v < rule.min) { warnings.push(`${key}：${v} 低于下限 ${rule.min}，已跳过`); continue; }
      if (rule.max !== undefined && v > rule.max) { warnings.push(`${key}：${v} 超过上限 ${rule.max}，已跳过`); continue; }
      if (rule.int && !Number.isInteger(v)) { warnings.push(`${key}：需为整数，已跳过`); continue; }
    }
    if (rule.oneOf && !rule.oneOf.includes(v)) { warnings.push(`${key}：“${v}”不在允许值内，已跳过`); continue; }
    clean[key] = v;
  }

  // deepseekConfig 子物件
  if (raw.deepseekConfig && typeof raw.deepseekConfig === 'object') {
    const dc = raw.deepseekConfig;
    const dcClean = {};
    const dcRules = {
      baseUrl:          { type: 'string' },
      model:            { type: 'string' },
      thinking:         { type: 'string', oneOf: ['disabled', 'enabled'] },
      reasoningEffort:  { type: 'string', oneOf: ['high', 'max'] },
      temperature:      { type: 'number', min: 0, max: 2 },
      topP:             { type: 'number', min: 0, max: 1 },
      maxOutputTokens:  { type: 'number', min: 256, max: 384000, int: true },
      systemInstruction:{ type: 'string' },
    };
    for (const [key, rule] of Object.entries(dcRules)) {
      if (!(key in dc)) continue;
      const v = dc[key];
      if (typeof v !== rule.type) { warnings.push(`deepseekConfig.${key}：类型错误，已跳过`); continue; }
      if (rule.type === 'number') {
        if (!Number.isFinite(v)) { warnings.push(`deepseekConfig.${key}：非有效数字，已跳过`); continue; }
        if (rule.min !== undefined && v < rule.min) { warnings.push(`deepseekConfig.${key}：${v} 低于下限 ${rule.min}，已跳过`); continue; }
        if (rule.max !== undefined && v > rule.max) { warnings.push(`deepseekConfig.${key}：${v} 超过上限 ${rule.max}，已跳过`); continue; }
        if (rule.int && !Number.isInteger(v)) { warnings.push(`deepseekConfig.${key}：需为整数，已跳过`); continue; }
      }
      if (rule.oneOf && !rule.oneOf.includes(v)) { warnings.push(`deepseekConfig.${key}：“${v}”不在允许值内，已跳过`); continue; }
      dcClean[key] = v;
    }
    if (Object.keys(dcClean).length > 0) clean.deepseekConfig = dcClean;
  }

  // geminiConfig 子物件
  if (raw.geminiConfig && typeof raw.geminiConfig === 'object') {
    const gc = raw.geminiConfig;
    const gcClean = {};
    const gcRules = {
      baseUrl:          { type: 'string' },
      model:            { type: 'string' },
      serviceTier:      { type: 'string', oneOf: ['DEFAULT', 'FLEX', 'STANDARD', 'PRIORITY'] },
      temperature:      { type: 'number', min: 0, max: 2 },
      topP:             { type: 'number', min: 0, max: 1 },
      topK:             { type: 'number', min: 1, max: 100, int: true },
      maxOutputTokens:  { type: 'number', min: 256, max: 65535, int: true },
      systemInstruction:{ type: 'string' },
    };
    for (const [key, rule] of Object.entries(gcRules)) {
      if (!(key in gc)) continue;
      const v = gc[key];
      if (typeof v !== rule.type) { warnings.push(`geminiConfig.${key}：类型错误，已跳过`); continue; }
      if (rule.type === 'number') {
        if (!Number.isFinite(v)) { warnings.push(`geminiConfig.${key}：非有效数字，已跳过`); continue; }
        if (rule.min !== undefined && v < rule.min) { warnings.push(`geminiConfig.${key}：${v} 低于下限 ${rule.min}，已跳过`); continue; }
        if (rule.max !== undefined && v > rule.max) { warnings.push(`geminiConfig.${key}：${v} 超过上限 ${rule.max}，已跳过`); continue; }
        if (rule.int && !Number.isInteger(v)) { warnings.push(`geminiConfig.${key}：需为整数，已跳过`); continue; }
      }
      if (rule.oneOf && !rule.oneOf.includes(v)) { warnings.push(`geminiConfig.${key}：“${v}”不在允许值内，已跳过`); continue; }
      gcClean[key] = v;
    }
    if (Object.keys(gcClean).length > 0) clean.geminiConfig = gcClean;
  }

  // pricing 子物件
  if (raw.pricing && typeof raw.pricing === 'object') {
    const pr = raw.pricing;
    const prClean = {};
    for (const key of ['inputPerMTok', 'cachedInputPerMTok', 'outputPerMTok']) {
      if (!(key in pr)) continue;
      const v = pr[key];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
        warnings.push(`pricing.${key}：需为非负数字，已跳过`); continue;
      }
      prClean[key] = v;
    }
    if (Object.keys(prClean).length > 0) clean.pricing = prClean;
  }

  // v0.69: glossary 子物件
  if (raw.glossary && typeof raw.glossary === 'object') {
    const gl = raw.glossary;
    const glClean = {};
    if (typeof gl.enabled === 'boolean') glClean.enabled = gl.enabled;
    if (typeof gl.prompt === 'string') glClean.prompt = gl.prompt;
    if (typeof gl.temperature === 'number' && gl.temperature >= 0 && gl.temperature <= 2) glClean.temperature = gl.temperature;
    if (typeof gl.timeoutMs === 'number' && gl.timeoutMs >= 3000 && gl.timeoutMs <= 60000) glClean.timeoutMs = gl.timeoutMs;
    if (typeof gl.skipThreshold === 'number' && Number.isInteger(gl.skipThreshold) && gl.skipThreshold >= 0) glClean.skipThreshold = gl.skipThreshold;
    if (typeof gl.blockingThreshold === 'number' && Number.isInteger(gl.blockingThreshold) && gl.blockingThreshold >= 1) glClean.blockingThreshold = gl.blockingThreshold;
    if (typeof gl.maxTerms === 'number' && Number.isInteger(gl.maxTerms) && gl.maxTerms >= 1 && gl.maxTerms <= 500) glClean.maxTerms = gl.maxTerms;
    if (Object.keys(glClean).length > 0) clean.glossary = glClean;
  }

  // domainRules 子物件
  if (raw.domainRules && typeof raw.domainRules === 'object') {
    const dr = raw.domainRules;
    const drClean = {};
    for (const key of ['whitelist']) {
      if (!(key in dr)) continue;
      if (Array.isArray(dr[key]) && dr[key].every(x => typeof x === 'string')) {
        drClean[key] = dr[key];
      } else {
        warnings.push(`domainRules.${key}：需为字符串数组，已跳过`);
      }
    }
    if (Object.keys(drClean).length > 0) clean.domainRules = drClean;
  }

  return { clean, warnings };
}

$('import-file').addEventListener('click', () => $('import-input').click());
$('import-input').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const text = await file.text();
  try {
    const data = JSON.parse(text);
    // v0.62 起：匯入時若備份檔含 apiKey（例如舊版本匯出的檔），一律忽略
    if (Object.prototype.hasOwnProperty.call(data, 'apiKey')) {
      delete data.apiKey;
    }
    const { clean, warnings } = sanitizeImport(data);
    if (Object.keys(clean).length === 0) {
      alert('导入失败：文件中没有任何有效的设置字段');
      return;
    }
    await browser.storage.sync.set(clean);
    await load();
    const msg = warnings.length > 0
      ? '导入完成，但部分字段被跳过：\n\n' + warnings.join('\n')
      : '导入成功';
    alert(msg + '\n\n（API Key 不在导入范围，请自行输入）');
  } catch (err) {
    alert('导入失败：' + err.message);
  }
});

// v1.3.16: Safari 沒有 chrome://extensions/shortcuts，偵測平台後隱藏連結
if (typeof globalThis.chrome !== 'undefined') {
  const openShortcutsPage = (e) => {
    e.preventDefault();
    browser.tabs.create({ url: 'chrome://extensions/shortcuts' });
  };
  $('open-shortcuts')?.addEventListener('click', openShortcutsPage);
  $('open-quick-shortcuts')?.addEventListener('click', openShortcutsPage);
} else {
  // Safari：隱藏快捷鍵設定連結（Safari 不支援 chrome:// URL）
  for (const id of ['open-shortcuts', 'open-quick-shortcuts']) {
    const shortcutsLink = $(id);
    if (shortcutsLink) shortcutsLink.style.display = 'none';
  }
}

// ═══════════════════════════════════════════════════════════
// v1.0.29: 固定術語表 CRUD
// ═══════════════════════════════════════════════════════════

// 記憶體中的固定術語表資料（load 時從 storage 讀入，save 時寫回）
let fixedGlossary = { global: [], byDomain: {} };
let currentDomain = ''; // 目前選中的網域

function renderGlossaryTable(tbody, entries) {
  tbody.innerHTML = entries.map((e, i) =>
    `<tr data-idx="${i}">` +
    `<td><input type="text" class="fg-source" value="${escapeAttr(e.source)}" placeholder="英文原文"></td>` +
    `<td><input type="text" class="fg-target" value="${escapeAttr(e.target)}" placeholder="中文译文"></td>` +
    `<td class="glossary-col-action"><button class="glossary-delete-row" data-idx="${i}" title="删除">×</button></td>` +
    `</tr>`
  ).join('');
}

function escapeAttr(str) {
  return (str || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function readGlossaryTableEntries(tbody) {
  const rows = tbody.querySelectorAll('tr');
  const entries = [];
  for (const row of rows) {
    const source = (row.querySelector('.fg-source')?.value || '').trim();
    const target = (row.querySelector('.fg-target')?.value || '').trim();
    if (source || target) entries.push({ source, target });
  }
  return entries;
}

// 全域術語表
function renderGlobalTable() {
  renderGlossaryTable($('fixed-global-tbody'), fixedGlossary.global);
}

$('fixed-global-add').addEventListener('click', () => {
  fixedGlossary.global.push({ source: '', target: '' });
  renderGlobalTable();
  // 自動 focus 新增列的 source 欄
  const rows = $('fixed-global-tbody').querySelectorAll('tr');
  if (rows.length) rows[rows.length - 1].querySelector('.fg-source')?.focus();
  markDirty();
});

$('fixed-global-tbody').addEventListener('click', (e) => {
  const btn = e.target.closest('.glossary-delete-row');
  if (!btn) return;
  const idx = Number(btn.dataset.idx);
  // 先把目前 UI 的值同步回記憶體
  fixedGlossary.global = readGlossaryTableEntries($('fixed-global-tbody'));
  fixedGlossary.global.splice(idx, 1);
  renderGlobalTable();
  markDirty();
});

// 失焦時同步 UI → 記憶體
$('fixed-global-tbody').addEventListener('focusout', () => {
  fixedGlossary.global = readGlossaryTableEntries($('fixed-global-tbody'));
});

// 網域術語表
function updateDomainSelect() {
  const sel = $('fixed-domain-select');
  const domains = Object.keys(fixedGlossary.byDomain).sort();
  sel.innerHTML = '<option value="">选择域名…</option>' +
    domains.map(d => `<option value="${escapeAttr(d)}">${escapeHtml(d)}</option>`).join('');
  if (currentDomain && fixedGlossary.byDomain[currentDomain]) {
    sel.value = currentDomain;
  }
}

function showDomainPanel(domain) {
  currentDomain = domain;
  if (!domain || !fixedGlossary.byDomain[domain]) {
    $('fixed-domain-panel').hidden = true;
    return;
  }
  $('fixed-domain-panel').hidden = false;
  $('fixed-domain-label').textContent = domain;
  renderGlossaryTable($('fixed-domain-tbody'), fixedGlossary.byDomain[domain]);
}

$('fixed-domain-select').addEventListener('change', () => {
  // 切換前先同步當前網域的 UI 值
  if (currentDomain && fixedGlossary.byDomain[currentDomain]) {
    fixedGlossary.byDomain[currentDomain] = readGlossaryTableEntries($('fixed-domain-tbody'));
  }
  showDomainPanel($('fixed-domain-select').value);
});

$('fixed-domain-add-btn').addEventListener('click', () => {
  const input = $('fixed-domain-input');
  const domain = (input.value || '').trim().toLowerCase();
  if (!domain) return;
  if (!fixedGlossary.byDomain[domain]) {
    fixedGlossary.byDomain[domain] = [];
  }
  input.value = '';
  updateDomainSelect();
  $('fixed-domain-select').value = domain;
  showDomainPanel(domain);
  markDirty();
});

$('fixed-domain-delete').addEventListener('click', () => {
  if (!currentDomain) return;
  if (!confirm(`确定要删除“${currentDomain}”的域名术语表吗？`)) return;
  delete fixedGlossary.byDomain[currentDomain];
  currentDomain = '';
  updateDomainSelect();
  showDomainPanel('');
  markDirty();
});

$('fixed-domain-add-row').addEventListener('click', () => {
  if (!currentDomain) return;
  // 先同步 UI → 記憶體
  fixedGlossary.byDomain[currentDomain] = readGlossaryTableEntries($('fixed-domain-tbody'));
  fixedGlossary.byDomain[currentDomain].push({ source: '', target: '' });
  renderGlossaryTable($('fixed-domain-tbody'), fixedGlossary.byDomain[currentDomain]);
  const rows = $('fixed-domain-tbody').querySelectorAll('tr');
  if (rows.length) rows[rows.length - 1].querySelector('.fg-source')?.focus();
  markDirty();
});

$('fixed-domain-tbody').addEventListener('click', (e) => {
  const btn = e.target.closest('.glossary-delete-row');
  if (!btn || !currentDomain) return;
  const idx = Number(btn.dataset.idx);
  fixedGlossary.byDomain[currentDomain] = readGlossaryTableEntries($('fixed-domain-tbody'));
  fixedGlossary.byDomain[currentDomain].splice(idx, 1);
  renderGlossaryTable($('fixed-domain-tbody'), fixedGlossary.byDomain[currentDomain]);
  markDirty();
});

$('fixed-domain-tbody').addEventListener('focusout', () => {
  if (currentDomain && fixedGlossary.byDomain[currentDomain]) {
    fixedGlossary.byDomain[currentDomain] = readGlossaryTableEntries($('fixed-domain-tbody'));
  }
});

// ═══════════════════════════════════════════════════════════
// v0.86: Tab 切換 + 用量紀錄頁面
// ═══════════════════════════════════════════════════════════

// ─── Tab 切換 ────────────────────────────────────────────
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.remove('active'));
    btn.classList.add('active');
    const panel = $('tab-' + btn.dataset.tab);
    if (panel) panel.classList.add('active');
    // 切到用量頁時載入資料
    if (btn.dataset.tab === 'usage') loadUsageData();
    // 切到 Log 頁時開始 polling
    if (btn.dataset.tab === 'log') startLogPolling();
    else stopLogPolling();
  });
});

// ─── 用量頁面狀態 ────────────────────────────────────────
let usageChart = null;
let currentGranularity = 'day';
let allUsageRecords = [];   // v1.2.60: client-side 搜尋用，保留完整記錄

// v1.2.60: 預設日期範圍：近 30 天（datetime-local 格式 YYYY-MM-DDTHH:MM）
function initUsageDateRange() {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - 30);
  from.setHours(0, 0, 0, 0);
  $('usage-from').value = fmtDateTimeInput(from);
  $('usage-to').value = fmtDateTimeInput(to);
}

function fmtDateTimeInput(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getUsageDateRange() {
  const fromStr = $('usage-from').value;
  const toStr = $('usage-to').value;
  // datetime-local 格式已含時間，直接 parse；不含時間（舊存值）加預設時間
  const from = fromStr ? new Date(fromStr.includes('T') ? fromStr : fromStr + 'T00:00').getTime()
                       : Date.now() - 30 * 86400000;
  const to   = toStr   ? new Date(toStr.includes('T')   ? toStr   : toStr   + 'T23:59').getTime()
                       : Date.now();
  return { from, to };
}

// ─── 格式化工具 ──────────────────────────────────────────
function fmtTime(ts) {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}/${dd} ${hh}:${mi}`;
}

// ─── 載入用量資料 ────────────────────────────────────────
async function loadUsageData() {
  const { from, to } = getUsageDateRange();

  // 同時載入彙總、圖表、明細
  const [statsRes, chartRes, recordsRes] = await Promise.all([
    browser.runtime.sendMessage({ type: 'QUERY_USAGE_STATS', payload: { from, to } }),
    browser.runtime.sendMessage({ type: 'QUERY_USAGE_CHART', payload: { from, to, groupBy: currentGranularity } }),
    browser.runtime.sendMessage({ type: 'QUERY_USAGE', payload: { from, to } }),
  ]);

  // 彙總卡片
  if (statsRes?.ok) {
    const s = statsRes.stats;
    $('usage-total-cost').textContent = formatConfiguredMoney(s.totalBilledCostUSD);
    // v0.99: 思考 token 以 output 費率計費，加入總計
    $('usage-total-tokens').textContent = formatTokens(s.totalBilledInputTokens + s.totalOutputTokens);
    $('usage-total-count').textContent = String(s.count);
    // 找最常用模型
    let topModel = '—';
    let topCount = 0;
    for (const [m, info] of Object.entries(s.byModel || {})) {
      if (info.count > topCount) { topCount = info.count; topModel = m; }
    }
    $('usage-top-model').textContent = topModel;
  }

  // 折線圖
  if (chartRes?.ok) renderChart(chartRes.data);

  // 明細表格（v1.2.60: 存入 allUsageRecords 供搜尋過濾用；v1.3.2: 同步重建模型篩選選項）
  if (recordsRes?.ok) {
    allUsageRecords = recordsRes.records || [];
    populateModelFilter();
    applyUsageSearch();
  }
}

// ─── 折線圖 ──────────────────────────────────────────────
function renderChart(data) {
  const ctx = $('usage-chart').getContext('2d');

  if (usageChart) {
    usageChart.destroy();
    usageChart = null;
  }

  const labels = data.map(d => d.period);
  const tokenData = data.map(d => d.totalTokens);
  const costData = data.map(d => d.billedCostUSD);

  // 計算期間合計，顯示在圖表右上角
  const totalTokens = tokenData.reduce((s, v) => s + v, 0);
  const totalCost = costData.reduce((s, v) => s + v, 0);

  usageChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [
        {
          label: 'Tokens',
          data: tokenData,
          borderColor: '#166534',
          backgroundColor: 'rgba(22, 101, 52, 0.08)',
          fill: true,
          tension: 0.3,
          yAxisID: 'y',
          pointRadius: data.length > 60 ? 0 : 3,
          pointHoverRadius: 5,
        },
        {
          label: `费用（${getCurrencyDisplaySetting()}）`,
          data: costData,
          borderColor: '#4d7c0f',
          backgroundColor: 'rgba(77, 124, 15, 0.08)',
          fill: true,
          tension: 0.3,
          yAxisID: 'y1',
          pointRadius: data.length > 60 ? 0 : 3,
          pointHoverRadius: 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'start',
          labels: { font: { size: 11 }, boxWidth: 12, padding: 12 },
        },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              if (ctx.datasetIndex === 0) return `Tokens: ${formatTokens(ctx.parsed.y)}`;
              return `费用: ${formatConfiguredMoney(ctx.parsed.y)}`;
            },
          },
        },
        // Chart.js subtitle 用作期間累計顯示
        subtitle: {
          display: true,
          text: `期间合计：${formatTokens(totalTokens)} tokens / ${formatConfiguredMoney(totalCost)}`,
          align: 'end',
          font: { size: 11, weight: 'normal' },
          color: '#86868b',
          padding: { bottom: 8 },
        },
      },
      scales: {
        x: {
          ticks: {
            font: { size: 10 },
            maxTicksLimit: 12,
            maxRotation: 0,
          },
          grid: { display: false },
        },
        y: {
          type: 'linear',
          position: 'left',
          beginAtZero: true,
          ticks: {
            font: { size: 10 },
            callback: (v) => formatTokens(v),
          },
          title: { display: true, text: 'Tokens', font: { size: 10 }, color: '#166534' },
        },
        y1: {
          type: 'linear',
          position: 'right',
          beginAtZero: true,
          grid: { drawOnChartArea: false },
          ticks: {
            font: { size: 10 },
            callback: (v) => formatConfiguredMoney(Number(v)),
          },
          title: { display: true, text: getCurrencyDisplaySetting(), font: { size: 10 }, color: '#4d7c0f' },
        },
      },
    },
  });
}

// ─── 明細表格 ────────────────────────────────────────────
function renderTable(records) {
  const tbody = $('usage-tbody');
  const emptyMsg = $('usage-empty');

  if (!records || records.length === 0) {
    tbody.innerHTML = '';
    emptyMsg.hidden = false;
    return;
  }
  emptyMsg.hidden = true;

  tbody.innerHTML = records.map(r => {
    const isGoogle = r.engine === 'google';  // v1.4.0
    // v0.99: 思考 token 以 output 費率計費，加入明細計算
    const billedTokens = (r.billedInputTokens || 0) + (r.outputTokens || 0);
    const shortModel = isGoogle
      ? 'Google'
      : (r.model || '').replace('gemini-', '').replace('deepseek-', '').replace('-preview', '');
    const title = escapeHtml(r.title || '(无标题)');
    const urlDisplay = escapeHtml(shortenUrl(r.url || ''));
    const urlFull = escapeHtml(r.url || '');
    // v1.0.30: API context cache hit rate（Google Translate 不適用）
    const inputTk = r.inputTokens || 0;
    const cachedTk = r.cachedTokens || 0;
    const hitRate = (!isGoogle && inputTk > 0) ? Math.round(cachedTk / inputTk * 100) : 0;
    const hitHtml = hitRate > 0
      ? `<span class="usage-cache-hit">(${hitRate}% hit)</span>`
      : '';
    // v1.2.60: URL 改為可點擊連結
    const urlHtml = urlFull
      ? `<a class="site-url" href="${urlFull}" target="_blank" rel="noopener">${urlDisplay}</a>`
      : `<span class="site-url">${urlDisplay}</span>`;
    // v1.4.0: Google Translate 顯示字元數和 $0（免費）
    const tokenCell = isGoogle
      ? `${(r.chars || 0).toLocaleString()} 字符`
      : `${formatTokens(billedTokens)}${hitHtml}`;
    const costCell = isGoogle ? `${formatConfiguredMoney(0)}（免费）` : formatConfiguredMoney(r.billedCostUSD || 0);
    return `<tr>
      <td>${fmtTime(r.timestamp)}</td>
      <td>${title}${urlHtml}</td>
      <td class="col-model">${shortModel}</td>
      <td class="num">${tokenCell}</td>
      <td class="num">${costCell}</td>
    </tr>`;
  }).join('');
}

// v1.2.62: 從記錄陣列重算彙總卡片（讓搜尋/filter 結果同步反映在計費數字上）
function updateSummaryFromRecords(records) {
  let totalCost = 0, totalTokens = 0;
  const modelCount = {};
  for (const r of records) {
    totalCost += r.billedCostUSD || 0;
    totalTokens += (r.billedInputTokens || 0) + (r.outputTokens || 0);
    const m = r.model || '';
    modelCount[m] = (modelCount[m] || 0) + 1;
  }
  let topModel = '—', topCount = 0;
  for (const [m, c] of Object.entries(modelCount)) {
    if (c > topCount) { topCount = c; topModel = m; }
  }
  $('usage-total-cost').textContent   = formatConfiguredMoney(totalCost);
  $('usage-total-tokens').textContent = formatTokens(totalTokens);
  $('usage-total-count').textContent  = String(records.length);
  $('usage-top-model').textContent    = topModel;
}

// v1.3.2: 從 allUsageRecords 動態建立模型篩選下拉選項
function populateModelFilter() {
  const sel = $('usage-model-filter');
  if (!sel) return;
  const currentVal = sel.value;
  const models = [...new Set(allUsageRecords.map(r => r.model || '').filter(Boolean))].sort();
  // 重建選項（保留「全部模型」作為第一個選項）
  sel.innerHTML = '<option value="">全部模型</option>' +
    models.map(m => {
      const short = m.replace('gemini-', '').replace('deepseek-', '').replace('-preview', '');
      return `<option value="${m}"${m === currentVal ? ' selected' : ''}>${short}</option>`;
    }).join('');
}

// v1.2.60: 搜尋過濾，同時比對標題與 URL；v1.3.2: 加入模型篩選
function applyUsageSearch() {
  const q = ($('usage-search')?.value || '').trim().toLowerCase();
  const modelFilter = ($('usage-model-filter')?.value || '');
  let filtered = allUsageRecords;
  if (q) {
    filtered = filtered.filter(r =>
      (r.title || '').toLowerCase().includes(q) ||
      (r.url || '').toLowerCase().includes(q));
  }
  if (modelFilter) {
    filtered = filtered.filter(r => (r.model || '') === modelFilter);
  }
  renderTable(filtered);
  updateSummaryFromRecords(filtered);
}

function shortenUrl(url) {
  try {
    const u = new URL(url);
    // v1.2.60: YouTube watch 頁保留 ?v= 參數，否則顯示沒意義的 /watch
    if ((u.hostname === 'www.youtube.com' || u.hostname === 'youtube.com') &&
        u.pathname === '/watch' && u.searchParams.get('v')) {
      return u.hostname + '/watch?v=' + u.searchParams.get('v');
    }
    const path = u.pathname.length > 40 ? u.pathname.slice(0, 40) + '…' : u.pathname;
    return u.hostname + path;
  } catch { return url; }
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ─── 事件綁定 ────────────────────────────────────────────
$('usage-from').addEventListener('change', loadUsageData);
$('usage-to').addEventListener('change', loadUsageData);
// v1.2.60: 搜尋框即時過濾
$('usage-search')?.addEventListener('input', applyUsageSearch);
$('usage-model-filter')?.addEventListener('change', applyUsageSearch);

// 粒度切換
document.querySelectorAll('.gran-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.gran-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    currentGranularity = btn.dataset.gran;
    loadUsageData();
  });
});

// 匯出 CSV
$('usage-export-csv').addEventListener('click', async () => {
  const { from, to } = getUsageDateRange();
  const res = await browser.runtime.sendMessage({ type: 'EXPORT_USAGE_CSV', payload: { from, to } });
  if (!res?.ok) { alert('导出失败：' + (res?.error || '未知错误')); return; }
  const blob = new Blob([res.csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const fromStr = $('usage-from').value.replace(/-/g, '');
  const toStr = $('usage-to').value.replace(/-/g, '');
  a.href = url;
  a.download = `shinkansen-usage-${fromStr}-${toStr}.csv`;
  a.click();
  URL.revokeObjectURL(url);
});

// 清除紀錄
$('usage-clear').addEventListener('click', async () => {
  if (!confirm('确定要清除所有翻译用量记录吗？\n此操作无法撤销。')) return;
  const res = await browser.runtime.sendMessage({ type: 'CLEAR_USAGE' });
  if (res?.ok) {
    loadUsageData();
  } else {
    alert('清除失败：' + (res?.error || '未知错误'));
  }
});

// ═══════════════════════════════════════════════════════════
// v0.88: Log 分頁
// ═══════════════════════════════════════════════════════════

let logPollingTimer = null;
let logLatestSeq = 0;
let allLogs = [];          // 累積收到的全部 log entries

// ─── Polling ────────────────────────────────────────────
function startLogPolling() {
  if (logPollingTimer) return;
  fetchLogs();  // 立即拉一次
  logPollingTimer = setInterval(fetchLogs, 2000);
}

function stopLogPolling() {
  if (logPollingTimer) {
    clearInterval(logPollingTimer);
    logPollingTimer = null;
  }
}

async function fetchLogs() {
  try {
    const res = await browser.runtime.sendMessage({
      type: 'GET_LOGS',
      payload: { afterSeq: logLatestSeq },
    });
    if (!res?.ok) return;
    if (res.logs && res.logs.length > 0) {
      allLogs = allLogs.concat(res.logs);
      // 前端也限制 buffer 上限，避免記憶體無限成長
      if (allLogs.length > 2000) {
        allLogs = allLogs.slice(allLogs.length - 2000);
      }
    }
    if (res.latestSeq) logLatestSeq = res.latestSeq;
    renderLogTable();
  } catch {
    // extension context invalidated 等情況，靜默
  }
}

// ─── 篩選 ───────────────────────────────────────────────
function getFilteredLogs() {
  const catFilter = $('log-category-filter').value;
  const lvlFilter = $('log-level-filter').value;
  const search = ($('log-search').value || '').trim().toLowerCase();

  return allLogs.filter(entry => {
    if (catFilter && entry.category !== catFilter) return false;
    if (lvlFilter && entry.level !== lvlFilter) return false;
    if (search) {
      const msg = (entry.message || '').toLowerCase();
      const cat = (entry.category || '').toLowerCase();
      const dataStr = entry.data ? JSON.stringify(entry.data).toLowerCase() : '';
      if (!msg.includes(search) && !cat.includes(search) && !dataStr.includes(search)) {
        return false;
      }
    }
    return true;
  });
}

// ─── 渲染 ───────────────────────────────────────────────
const LOG_CAT_LABELS = {
  translate:   'translate',
  api:         'api',
  cache:       'cache',
  'rate-limit':'rate-limit',
  glossary:    'glossary',
  spa:         'spa',
  system:      'system',
};

function renderLogTable() {
  const tbody = $('log-tbody');
  const emptyMsg = $('log-empty');
  const filtered = getFilteredLogs();

  // 更新計數
  $('log-count').textContent = `${allLogs.length} 条`;
  const filteredCountEl = $('log-filtered-count');
  if (filtered.length !== allLogs.length) {
    filteredCountEl.textContent = `（筛选后 ${filtered.length} 条）`;
    filteredCountEl.hidden = false;
  } else {
    filteredCountEl.hidden = true;
  }

  if (filtered.length === 0) {
    tbody.innerHTML = '';
    emptyMsg.hidden = allLogs.length > 0 ? true : false;
    if (allLogs.length > 0 && filtered.length === 0) {
      emptyMsg.textContent = '没有符合筛选条件的 Log';
      emptyMsg.hidden = false;
    } else if (allLogs.length === 0) {
      emptyMsg.textContent = '暂无 Log。翻译一个页面后，Log 会自动出现在这里';
      emptyMsg.hidden = false;
    }
    return;
  }
  emptyMsg.hidden = true;

  // 只渲染最近 500 筆（避免 DOM 太大）
  const visible = filtered.slice(-500);

  // 記住哪些 data detail 是展開的，渲染後還原
  const openSet = new Set();
  for (const el of tbody.querySelectorAll('.log-data-detail.open')) {
    openSet.add(el.id);
  }

  tbody.innerHTML = visible.map(entry => {
    const time = formatLogTime(entry.t);
    const catClass = `log-cat log-cat-${entry.category || 'system'}`;
    const catLabel = LOG_CAT_LABELS[entry.category] || entry.category || 'system';
    const lvlClass = `log-lvl log-lvl-${entry.level || 'info'}`;
    const lvlLabel = (entry.level || 'info').toUpperCase();
    const rowClass = entry.level === 'error' ? 'log-row-error' :
                     entry.level === 'warn'  ? 'log-row-warn'  : '';
    const msg = escapeHtml(entry.message || '');

    // data 展開按鈕
    let dataHtml = '';
    if (entry.data && Object.keys(entry.data).length > 0) {
      const dataJson = JSON.stringify(entry.data, null, 2);
      const dataId = `log-data-${entry.seq}`;
      const isOpen = openSet.has(dataId);
      dataHtml = `<button class="log-data-toggle" data-target="${dataId}">${isOpen ? '收起' : '{…}'}</button>` +
        `<div class="log-data-detail${isOpen ? ' open' : ''}" id="${dataId}">${escapeHtml(dataJson)}</div>`;
    }

    return `<tr class="${rowClass}">` +
      `<td class="log-col-time">${time}</td>` +
      `<td class="log-col-cat"><span class="${catClass}">${catLabel}</span></td>` +
      `<td class="log-col-lvl"><span class="${lvlClass}">${lvlLabel}</span></td>` +
      `<td class="log-col-msg"><span class="log-msg-text">${msg}</span>${dataHtml}</td>` +
      `</tr>`;
  }).join('');

  // 自動捲動到底部
  if ($('log-autoscroll').checked) {
    const wrapper = $('log-table-wrapper');
    wrapper.scrollTop = wrapper.scrollHeight;
  }
}

function formatLogTime(isoStr) {
  try {
    const d = new Date(isoStr);
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${hh}:${mm}:${ss}`;
  } catch {
    return '??:??:??';
  }
}

// ─── 使用者手動捲動時自動關閉 autoscroll ────────────────
// 判斷邏輯：若使用者往上捲（不在底部），取消勾選；捲回底部則重新勾選
$('log-table-wrapper').addEventListener('scroll', () => {
  const w = $('log-table-wrapper');
  // 距離底部 30px 以內視為「在底部」
  const atBottom = w.scrollHeight - w.scrollTop - w.clientHeight < 30;
  $('log-autoscroll').checked = atBottom;
});

// ─── Log 事件綁定 ───────────────────────────────────────
$('log-category-filter').addEventListener('change', renderLogTable);
$('log-level-filter').addEventListener('change', renderLogTable);
$('log-search').addEventListener('input', renderLogTable);

// 清除
$('log-clear').addEventListener('click', async () => {
  try {
    await browser.runtime.sendMessage({ type: 'CLEAR_LOGS' });
  } catch { /* 靜默 */ }
  allLogs = [];
  logLatestSeq = 0;
  renderLogTable();
});

// 匯出 JSON
$('log-export').addEventListener('click', () => {
  const filtered = getFilteredLogs();
  const data = filtered.length !== allLogs.length ? filtered : allLogs;
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const ts = new Date().toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  a.href = url;
  a.download = `shinkansen-log-${ts}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

// Data 展開/收合（event delegation）
$('log-tbody').addEventListener('click', (e) => {
  const toggle = e.target.closest('.log-data-toggle');
  if (!toggle) return;
  const targetId = toggle.dataset.target;
  const detail = document.getElementById(targetId);
  if (detail) {
    detail.classList.toggle('open');
    toggle.textContent = detail.classList.contains('open') ? '收起' : '{…}';
  }
});

// ─── 初始化 ──────────────────────────────────────────────
initUsageDateRange();
refreshCustomDateTimes();
load();
