import { test, expect } from '@playwright/test';

let syncStore = {};
let localStore = {};
let syncWrites = [];

function readKeys(store, keys) {
  if (keys == null) return { ...store };
  const list = Array.isArray(keys) ? keys : [keys];
  return Object.fromEntries(list.filter(key => key in store).map(key => [key, store[key]]));
}

globalThis.chrome = {
  storage: {
    sync: {
      get: async keys => readKeys(syncStore, keys),
      set: async values => {
        syncWrites.push(values);
        Object.assign(syncStore, values);
      },
      remove: async keys => {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete syncStore[key];
      },
    },
    local: {
      get: async keys => readKeys(localStore, keys),
      set: async values => Object.assign(localStore, values),
      remove: async keys => {
        for (const key of Array.isArray(keys) ? keys : [keys]) delete localStore[key];
      },
    },
  },
};

const {
  DEFAULT_SETTINGS,
  DEFAULT_SYSTEM_PROMPT,
  LEGACY_DEFAULT_SYSTEM_PROMPT,
  getSettings,
} = await import('../../shinkansen/lib/storage.js');

test.beforeEach(() => {
  syncStore = {};
  localStore = {};
  syncWrites = [];
});

test('only exact legacy built-in system prompts migrate for existing users', async () => {
  syncStore = {
    deepseekConfig: {
      ...DEFAULT_SETTINGS.deepseekConfig,
      systemInstruction: LEGACY_DEFAULT_SYSTEM_PROMPT,
    },
    sensenovaConfig: {
      ...DEFAULT_SETTINGS.sensenovaConfig,
      systemInstruction: '我的自定义可信翻译规则',
    },
    geminiConfig: {
      ...DEFAULT_SETTINGS.geminiConfig,
      systemInstruction: LEGACY_DEFAULT_SYSTEM_PROMPT,
    },
  };

  const settings = await getSettings();

  expect(settings.deepseekConfig.systemInstruction).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(settings.geminiConfig.systemInstruction).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(settings.sensenovaConfig.systemInstruction).toBe('我的自定义可信翻译规则');
  expect(syncStore.deepseekConfig.systemInstruction).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(syncStore.geminiConfig.systemInstruction).toBe(DEFAULT_SYSTEM_PROMPT);
  expect(syncStore.sensenovaConfig.systemInstruction).toBe('我的自定义可信翻译规则');
  expect(syncWrites).toHaveLength(1);
});
