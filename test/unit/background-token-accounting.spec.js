import { test, expect } from '@playwright/test';
import {
  NAVIGATION_LABEL_TRANSLATION_CONTEXT,
  TRANSLATION_CACHE_PROTOCOL_VERSION,
  applyTranslationContextToConfig,
  createSerialTaskQueue,
  mergePlannedTranslations,
  planColdCacheMisses,
  scopeCacheTagForTranslationContext,
  serializeTranslationCacheContext,
} from '../../shinkansen/lib/batch-plan.js';

test('cold cache misses are deduplicated and mapped back to every original index', () => {
  const texts = ['repeat', 'unique', 'repeat', 'cached', 'repeat'];
  const cached = [null, null, null, '已缓存', null];
  const plan = planColdCacheMisses(texts, cached);

  expect(plan.uniqueTexts).toEqual(['repeat', 'unique']);
  expect(plan.resultIndexes).toEqual([[0, 2, 4], [1]]);
  expect(plan.missingCount).toBe(4);
  expect(plan.deduplicatedCount).toBe(2);
  expect(mergePlannedTranslations(cached, plan, ['重复译文', '唯一译文'])).toEqual([
    '重复译文',
    '唯一译文',
    '重复译文',
    '已缓存',
    '重复译文',
  ]);
});

test('translation cache context is stable but changes with prompt or effective config', () => {
  const base = {
    cacheTag: '_yt',
    engine: 'deepseek',
    targetLanguage: 'zh-CN',
    effectiveConfig: {
      model: 'deepseek-v4-flash',
      temperature: 0.1,
      systemInstruction: '字幕提示词 A',
    },
    glossary: [{ source: 'API', target: '接口' }],
    fixedGlossary: [],
  };
  const reordered = {
    ...base,
    effectiveConfig: {
      systemInstruction: '字幕提示词 A',
      temperature: 0.1,
      model: 'deepseek-v4-flash',
    },
  };

  const serialized = serializeTranslationCacheContext(base);
  expect(serialized).toBe(serializeTranslationCacheContext(reordered));
  expect(serialized).toContain(`"protocolVersion":${TRANSLATION_CACHE_PROTOCOL_VERSION}`);
  expect(serializeTranslationCacheContext({
    ...base,
    effectiveConfig: { ...base.effectiveConfig, systemInstruction: '字幕提示词 B' },
  })).not.toBe(serialized);
  expect(serializeTranslationCacheContext({
    ...base,
    effectiveConfig: { ...base.effectiveConfig, temperature: 0.2 },
  })).not.toBe(serialized);
  expect(serializeTranslationCacheContext({
    ...base,
    targetLanguage: 'en',
  })).not.toBe(serialized);
});

test('navigation labels receive an explicit instruction and isolated cache scope', () => {
  const baseConfig = {
    model: 'deepseek-v4-flash',
    systemInstruction: '只做忠实翻译。',
  };
  const contextual = applyTranslationContextToConfig(
    baseConfig,
    NAVIGATION_LABEL_TRANSLATION_CONTEXT,
  );

  expect(contextual).not.toBe(baseConfig);
  expect(contextual.systemInstruction).toContain('网站主导航标签');
  expect(contextual.systemInstruction).toContain('即使采用全大写');
  expect(scopeCacheTagForTranslationContext('', NAVIGATION_LABEL_TRANSLATION_CONTEXT)).toBe('_nav');
  expect(scopeCacheTagForTranslationContext('_gt', NAVIGATION_LABEL_TRANSLATION_CONTEXT)).toBe('_gt_nav');
  expect(applyTranslationContextToConfig(baseConfig, null)).toBe(baseConfig);
});

test('serialized read-modify-write operations do not lose concurrent usage increments', async () => {
  const enqueue = createSerialTaskQueue();
  let persisted = { input: 0, output: 0, cost: 0 };

  const add = (input, output, cost) => enqueue(async () => {
    const snapshot = { ...persisted };
    await new Promise(resolve => setTimeout(resolve, 1));
    snapshot.input += input;
    snapshot.output += output;
    snapshot.cost += cost;
    persisted = snapshot;
  });

  await Promise.all(Array.from({ length: 10 }, () => add(100, 10, 0.001)));
  expect(persisted.input).toBe(1000);
  expect(persisted.output).toBe(100);
  expect(persisted.cost).toBeCloseTo(0.01, 12);
});

test('reset shares the same serial queue and rejected work does not poison later operations', async () => {
  const enqueue = createSerialTaskQueue();
  let total = 0;

  const first = enqueue(async () => { total += 1; });
  const reset = enqueue(async () => { total = 0; });
  const failed = enqueue(async () => { throw new Error('expected'); });
  const last = enqueue(async () => { total += 2; });

  await first;
  await reset;
  await expect(failed).rejects.toThrow('expected');
  await last;
  expect(total).toBe(2);
});
