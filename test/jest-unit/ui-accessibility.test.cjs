'use strict';

const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '../..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');

describe('UI accessibility contracts', () => {
  test('popup keeps conditional rows hidden and exposes a polite status region', () => {
    const html = read('shinkansen/popup/popup.html');
    const css = read('shinkansen/popup/popup.css');
    const dom = new JSDOM(html, { pretendToBeVisual: true });
    const style = dom.window.document.createElement('style');
    style.textContent = css;
    dom.window.document.head.appendChild(style);

    const subtitleRow = dom.window.document.getElementById('yt-subtitle-row');
    const status = dom.window.document.getElementById('status');

    expect(subtitleRow.hidden).toBe(true);
    expect(dom.window.getComputedStyle(subtitleRow).display).toBe('none');
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.getAttribute('aria-atomic')).toBe('true');
    expect(dom.window.document.getElementById('auto').getAttribute('aria-describedby')).toBe('auto-help');

    dom.window.close();
  });

  test('options tabs have complete relationships and one active tab', () => {
    const dom = new JSDOM(read('shinkansen/options/options.html'));
    const document = dom.window.document;
    const tabList = document.querySelector('[role="tablist"]');
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const panels = [...document.querySelectorAll('[role="tabpanel"]')];

    expect(tabList).not.toBeNull();
    expect(tabs).toHaveLength(8);
    expect(panels).toHaveLength(8);
    expect(tabs.filter(tab => tab.getAttribute('aria-selected') === 'true')).toHaveLength(1);

    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      expect(panel).not.toBeNull();
      expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
      expect(panel.hidden).toBe(tab.getAttribute('aria-selected') !== 'true');
      expect(tab.tabIndex).toBe(tab.getAttribute('aria-selected') === 'true' ? 0 : -1);
    }

    dom.window.close();
  });

  test('production tab handler supports arrow-key activation', () => {
    const html = read('shinkansen/options/options.html');
    const source = read('shinkansen/options/options.js');
    const activateStart = source.indexOf('function activateTab(');
    const activateEnd = source.indexOf('\nfunction focusDirtyField', activateStart);
    const bindingStart = source.indexOf('// ─── Tab 切換');
    const bindingEnd = source.indexOf('// ─── 用量頁面狀態', bindingStart);
    expect(activateStart).toBeGreaterThan(-1);
    expect(activateEnd).toBeGreaterThan(activateStart);
    expect(bindingStart).toBeGreaterThan(-1);
    expect(bindingEnd).toBeGreaterThan(bindingStart);

    const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true });
    const { window } = dom;
    window.matchMedia = jest.fn().mockReturnValue({
      matches: false,
      addEventListener: jest.fn(),
    });
    window.loadUsageData = jest.fn();
    window.startLogPolling = jest.fn();
    window.stopLogPolling = jest.fn();
    window.renderDirtyFieldMarkers = jest.fn();
    window.eval(`var currentDirtyFields = [];\n${source.slice(activateStart, activateEnd)}\n${source.slice(bindingStart, bindingEnd)}`);

    const tabs = [...window.document.querySelectorAll('[role="tab"]')];
    tabs[0].focus();
    tabs[0].dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(tabs[1].tabIndex).toBe(0);
    expect(tabs[0].getAttribute('aria-selected')).toBe('false');
    expect(window.document.getElementById('tab-gemini').hidden).toBe(false);
    expect(window.document.getElementById('tab-settings').hidden).toBe(true);
    expect(window.document.activeElement).toBe(tabs[1]);

    dom.window.close();
  });

  test('narrow layout uses a compact logo and a single scrolling tab row', () => {
    const css = read('shinkansen/options/options.css');
    expect(css).toMatch(/@media \(max-width: 980px\)[\s\S]*?\.brand-logo\s*\{[\s\S]*?width:\s*72px/);
    expect(css).toMatch(/@media \(max-width: 980px\)[\s\S]*?\.tab-bar\s*\{[\s\S]*?flex-wrap:\s*nowrap/);
  });

  test('critical trust and cost guidance remains visible', () => {
    const dom = new JSDOM(read('shinkansen/options/options.html'), { pretendToBeVisual: true });
    const style = dom.window.document.createElement('style');
    style.textContent = read('shinkansen/options/options.css');
    dom.window.document.head.appendChild(style);
    dom.window.document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.hidden = false;
      panel.classList.add('active');
    });

    const criticalHelp = [...dom.window.document.querySelectorAll('.critical-help')];
    expect(criticalHelp.length).toBeGreaterThanOrEqual(6);
    criticalHelp.forEach((element) => {
      expect(dom.window.getComputedStyle(element).display).not.toBe('none');
    });

    dom.window.close();
  });

  test('popup coverage uses the current DOM generation instead of historical successes', () => {
    const source = read('shinkansen/popup/popup.js');
    const start = source.indexOf('function renderCoverage(stats)');
    const end = source.indexOf('\nfunction normalizeWhitelist', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);

    const dom = new JSDOM(read('shinkansen/popup/popup.html'), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
    });
    dom.window.eval(`
      const $ = id => document.getElementById(id);
      ${source.slice(start, end)}
      window.__renderCoverage = renderCoverage;
    `);

    // A virtualized feed removed 100 historical successes and currently
    // exposes one fresh untranslated card. The visible score must be 0/1,
    // never 100/101 or 99%.
    dom.window.__renderCoverage({
      total: 100,
      done: 100,
      translatedEligible: 0,
      residualEligible: 1,
      failed: 0,
      truncated: 0,
      integrityWarnings: 0,
      inaccessibleFrameCount: 0,
    });
    expect(dom.window.document.getElementById('coverage-value').textContent)
      .toBe('0 / 1 段 · 0%');

    dom.window.close();
  });
});
