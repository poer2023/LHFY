// Provider constants whose values are intentionally not user-configurable.
// GLM-5.3-Flash source: https://docs.bigmodel.cn/cn/guide/models/vlm/glm-5.3-flash
export const ZHIPU_MODEL = 'glm-5.3-flash';
export const ZHIPU_BASE_URL = 'https://open.bigmodel.cn/api/paas/v4';
export const ZHIPU_CHAT_COMPLETIONS_URL = `${ZHIPU_BASE_URL}/chat/completions`;

export const ZHIPU_MODEL_CONFIG = Object.freeze({
  model: ZHIPU_MODEL,
  thinking: 'enabled',
  reasoningEffort: 'max',
  temperature: 1,
  topP: 0.95,
  maxOutputTokens: 8192,
});
