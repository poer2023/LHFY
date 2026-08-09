'use strict';

const fs = require('node:fs');
const path = require('node:path');

describe('tab badge revision queue', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../shinkansen/background.js'),
    'utf8',
  );

  function loadBadgeScheduler(action) {
    const start = source.indexOf("const BADGE_COLOR = '#cf3a2c';");
    const end = source.indexOf('// all_frames content scripts report independently.', start);
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const implementation = source.slice(start, end);
    const factory = new Function(
      'browser',
      'debugLog',
      `${implementation}; return { scheduleTabBadgeState };`,
    );
    return factory({ action }, jest.fn()).scheduleTabBadgeState;
  }

  function deferred() {
    let resolve;
    const promise = new Promise(res => { resolve = res; });
    return { promise, resolve };
  }

  test('a newer clear invalidates an older translated write waiting on badge color', async () => {
    const color = deferred();
    const action = {
      setBadgeBackgroundColor: jest.fn(() => color.promise),
      setBadgeText: jest.fn().mockResolvedValue(undefined),
    };
    const scheduleTabBadgeState = loadBadgeScheduler(action);

    const staleTranslated = scheduleTabBadgeState(23, true);
    await Promise.resolve();
    await Promise.resolve();
    expect(action.setBadgeBackgroundColor).toHaveBeenCalledWith({
      color: '#cf3a2c',
      tabId: 23,
    });

    const latestClear = scheduleTabBadgeState(23, false);
    color.resolve();
    await Promise.all([staleTranslated, latestClear]);

    expect(action.setBadgeText.mock.calls).toEqual([
      [{ text: '', tabId: 23 }],
    ]);
  });

  test('different tabs keep independent revision queues', async () => {
    const firstTabColor = deferred();
    const action = {
      setBadgeBackgroundColor: jest.fn(({ tabId }) =>
        tabId === 1 ? firstTabColor.promise : Promise.resolve()),
      setBadgeText: jest.fn().mockResolvedValue(undefined),
    };
    const scheduleTabBadgeState = loadBadgeScheduler(action);

    const slowFirstTab = scheduleTabBadgeState(1, true);
    await Promise.resolve();
    await Promise.resolve();
    await scheduleTabBadgeState(2, true);

    expect(action.setBadgeText).toHaveBeenCalledWith({ text: '●', tabId: 2 });
    expect(action.setBadgeText).not.toHaveBeenCalledWith({ text: '●', tabId: 1 });

    firstTabColor.resolve();
    await slowFirstTab;
    expect(action.setBadgeText).toHaveBeenCalledWith({ text: '●', tabId: 1 });
  });
});
