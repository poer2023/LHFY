'use strict';

const fs = require('node:fs');
const path = require('node:path');

describe('all-frame UI routing', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../shinkansen/background.js'),
    'utf8',
  );
  const contentSource = fs.readFileSync(
    path.join(__dirname, '../../shinkansen/content.js'),
    'utf8',
  );

  function extractFunction(startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    return source.slice(start, end);
  }

  test('quick translation is pinned to the top frame', () => {
    expect(source).toMatch(
      /\{ type: 'OPEN_QUICK_TRANSLATION' \},\s*\{ frameId: 0 \}/,
    );
  });

  test('selection translation is pinned to the context-menu frame', () => {
    expect(source).toMatch(
      /type: 'OPEN_SELECTION_TRANSLATION'[\s\S]*?\{ frameId: Number\.isInteger\(info\.frameId\) \? info\.frameId : 0 \}/,
    );
  });

  test('whole-page actions resolve one tab-level intent before broadcasting to mixed frames', async () => {
    const functionSource = extractFunction(
      'async function dispatchWholePageTranslationIntent(tabId, slot)',
      'browser.commands.onCommand.addListener',
    );
    const refreshTabFrameTranslationStates = jest.fn();
    const resetTabTranslationSession = jest.fn().mockResolvedValue(undefined);
    const sendMessage = jest.fn().mockResolvedValue(undefined);
    const factory = new Function(
      'refreshTabFrameTranslationStates',
      'resetTabTranslationSession',
      'browser',
      `${functionSource}; return dispatchWholePageTranslationIntent;`,
    );
    const dispatch = factory(
      refreshTabFrameTranslationStates,
      resetTabTranslationSession,
      { tabs: { sendMessage } },
    );

    // One translated child is enough to make every frame receive RESTORE.
    refreshTabFrameTranslationStates.mockResolvedValueOnce({ translated: true, translating: false });
    await expect(dispatch(17, 3)).resolves.toEqual({ intent: 'stop', slot: 3 });
    expect(sendMessage).toHaveBeenLastCalledWith(17, { type: 'RESTORE' });

    // An in-flight frame also makes RESTORE the tab-wide cancel intent.
    refreshTabFrameTranslationStates.mockResolvedValueOnce({ translated: false, translating: true });
    await expect(dispatch(17, 1)).resolves.toEqual({ intent: 'stop', slot: 1 });
    expect(sendMessage).toHaveBeenLastCalledWith(17, { type: 'RESTORE' });

    refreshTabFrameTranslationStates.mockResolvedValueOnce({ translated: false, translating: false });
    await expect(dispatch(17, 2)).resolves.toEqual({ intent: 'translate', slot: 2 });
    expect(sendMessage).toHaveBeenLastCalledWith(17, {
      type: 'TRANSLATE',
      payload: { slot: 2 },
    });
    expect(resetTabTranslationSession).toHaveBeenCalledTimes(3);
    expect(functionSource).not.toContain("type: 'TRANSLATE_PRESET'");
  });

  test('shortcut and context whole-page routes share the explicit tab intent contract', () => {
    expect(source).toMatch(/dispatchWholePageTranslationIntent\(tab\.id, slot\)/);
    expect(source).toMatch(/dispatchWholePageTranslationIntent\(tab\.id, 2\)/);
    expect(contentSource).toMatch(
      /msg\?\.type === 'TRANSLATE'[\s\S]*?!STATE\.translated && !STATE\.translating[\s\S]*?handleTranslatePreset/,
    );
    expect(contentSource).toMatch(
      /msg\?\.type === 'RESTORE'[\s\S]*?STATE\.translating[\s\S]*?abort[\s\S]*?STATE\.translated[\s\S]*?restorePage/,
    );
  });
});
