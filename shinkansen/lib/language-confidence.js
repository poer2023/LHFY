// 保守的拉丁字母语言判定。只在有足够功能词证据且目标语言明显领先时跳过翻译，
// 避免过去“拉丁字母占比高 = 英文”导致法文或西语转英文直接原样返回。

const SIGNALS = {
  en: new Set('the and is are was were be been this that these those with from for into have has had not you your we our they their of to in on as at by'.split(' ')),
  fr: new Set('le la les un une des du de et est sont ce cette ces avec pour dans que qui pas vous nous ils elles sur au aux'.split(' ')),
  es: new Set('el la los las un una unos unas de del y es son este esta estos estas con para por en que como no usted ustedes nosotros ellos ellas'.split(' ')),
};

export function isConfidentLatinLanguage(text, targetLanguage) {
  if (!SIGNALS[targetLanguage]) return false;
  const raw = String(text || '').toLocaleLowerCase();
  if (/[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/u.test(raw)) return false;

  const words = raw.match(/\p{L}+/gu) || [];
  if (words.length < 3) return false;

  const scores = { en: 0, fr: 0, es: 0 };
  for (const word of words) {
    for (const [language, signals] of Object.entries(SIGNALS)) {
      if (signals.has(word)) scores[language] += 1;
    }
  }
  if (/[àâçéèêëîïôùûüÿœ]/u.test(raw)) scores.fr += 2;
  if (/[áíóúñ¿¡]/u.test(raw)) scores.es += 2;

  const targetScore = scores[targetLanguage];
  const competingScore = Math.max(...Object.entries(scores)
    .filter(([language]) => language !== targetLanguage)
    .map(([, score]) => score));
  return targetScore >= 3 && targetScore >= competingScore + 1;
}
