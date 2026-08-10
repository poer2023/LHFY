'use strict';

const fs = require('node:fs');
const path = require('node:path');

describe('all-frame state rebuild and shared budget source contracts', () => {
  const backgroundSource = fs.readFileSync(
    path.join(__dirname, '../../shinkansen/background.js'),
    'utf8',
  );
  const contentSource = fs.readFileSync(
    path.join(__dirname, '../../shinkansen/content.js'),
    'utf8',
  );

  function functionBody(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  }

  test('GET_TAB_TRANSLATION_STATE actively clears and rebuilds frame reports', () => {
    const refreshBody = functionBody(
      backgroundSource,
      'async function refreshTabFrameTranslationStates(tabId)',
      'async function claimTabTranslationBudget',
    );

    expect(refreshBody).toMatch(/tabFrameTranslationStates\.delete\(tabId\)/);
    expect(refreshBody).toMatch(
      /browser\.tabs\.sendMessage\(tabId, \{ type: 'REQUEST_FRAME_STATE' \}\)/,
    );
    expect(refreshBody).toMatch(/return aggregateTabTranslationState\(tabId\)/);
    expect(backgroundSource).toMatch(
      /GET_TAB_TRANSLATION_STATE:\s*\{[\s\S]*?refreshTabFrameTranslationStates\(Number\(payload\?\.tabId\)\)/,
    );
    expect(contentSource).toMatch(
      /msg\?\.type === 'REQUEST_FRAME_STATE'[\s\S]*?reportFrameState\(\)[\s\S]*?frameStateReported: true/,
    );
  });

  test('tab budgets survive service-worker suspension in storage.session and reset cleanly', () => {
    expect(backgroundSource).toContain('return `lhfyTabUnitBudget:${tabId}`;');
    expect(backgroundSource).toMatch(
      /browser\.storage\.session\.get\(key\)[\s\S]*?tabTranslationBudgets\.set\(tabId, budget\)/,
    );
    expect(backgroundSource).toMatch(
      /browser\.storage\.session\.set\(\{[\s\S]*?\[tabBudgetStorageKey\(tabId\)\]/,
    );
    expect(backgroundSource).toMatch(
      /resetTabTranslationSession[\s\S]*?browser\.storage\.session\.remove\(tabBudgetStorageKey\(tabId\)\)/,
    );
    expect(backgroundSource).toMatch(
      /CLAIM_TAB_UNIT_BUDGET:\s*\{[\s\S]*?claimTabTranslationBudget\(payload, sender\)/,
    );
  });

  test('dynamic translation claims the shared tab budget before choosing or calling a provider', () => {
    const dynamicBody = functionBody(
      contentSource,
      'SK.translateDynamicUnits = async function translateDynamicUnits',
      '// ─── v1.4.0: Google Translate 翻譯整頁',
    );
    const claimIndex = dynamicBody.indexOf('await claimTabUnitBudget(unreservedEntries.length, null)');
    const reserveIndex = dynamicBody.indexOf('reserveDynamicBudget(entry.unit, entry.signature)');
    const sliceIndex = dynamicBody.indexOf('const effectiveUnits = attemptedEntries.map(entry => entry.unit)');
    const routeIndex = dynamicBody.indexOf('const route = STATE.translationRoute');
    const googleIndex = dynamicBody.indexOf('await SK.translateUnitsGoogle');
    const llmIndex = dynamicBody.indexOf('await SK.translateUnits(effectiveUnits');

    expect(claimIndex).toBeGreaterThanOrEqual(0);
    expect(reserveIndex).toBeGreaterThan(claimIndex);
    expect(sliceIndex).toBeGreaterThan(claimIndex);
    expect(routeIndex).toBeGreaterThan(sliceIndex);
    expect(googleIndex).toBeGreaterThan(routeIndex);
    expect(llmIndex).toBeGreaterThan(routeIndex);
    expect(dynamicBody).toMatch(
      /if \(effectiveUnits\.length === 0\) \{\s*return \{ done: 0, total: 0, failures: \[\], skippedByBudget, attemptedIndexes \};\s*\}/,
    );
  });
});
