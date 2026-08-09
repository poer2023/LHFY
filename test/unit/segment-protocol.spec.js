import { test, expect } from '@playwright/test';
import { parseSequencedTranslation } from '../../shinkansen/lib/segment-protocol.js';

const DELIMITER = '\n<<<SHINKANSEN_SEP>>>\n';

test('sequence markers reorder a valid delimited response', () => {
  const parsed = parseSequencedTranslation(
    `«2» 第二段${DELIMITER}«1» 第一段`,
    2,
    DELIMITER,
  );

  expect(parsed.ok).toBe(true);
  expect(parsed.reordered).toBe(true);
  expect(parsed.recoveredDelimiter).toBe(false);
  expect(parsed.parts).toEqual(['第一段', '第二段']);
});

test('complete markers recover a response that dropped every delimiter', () => {
  const parsed = parseSequencedTranslation('«1» 甲«2» 乙«3» 丙', 3, DELIMITER);

  expect(parsed.ok).toBe(true);
  expect(parsed.recoveredDelimiter).toBe(true);
  expect(parsed.parts).toEqual(['甲', '乙', '丙']);
});

test('duplicate sequence markers are rejected', () => {
  const parsed = parseSequencedTranslation(`«1» 甲${DELIMITER}«1» 乙`, 2, DELIMITER);

  expect(parsed.ok).toBe(false);
  expect(parsed.reason).toBe('duplicate_sequence_marker');
});

test('mixed marked and unmarked segments are rejected', () => {
  const parsed = parseSequencedTranslation(`«1» 甲${DELIMITER}乙`, 2, DELIMITER);

  expect(parsed.ok).toBe(false);
  expect(parsed.reason).toBe('missing_sequence_marker');
});

test('partial delimiter layouts are rejected even when markers are complete', () => {
  const parsed = parseSequencedTranslation(`«1» 甲${DELIMITER}«2» 乙«3» 丙`, 3, DELIMITER);

  expect(parsed.ok).toBe(false);
  expect(parsed.reason).toBe('delimiter_count_mismatch');
});

test('missing sequence markers are rejected instead of trusting segment position', () => {
  const parsed = parseSequencedTranslation(`甲${DELIMITER}乙`, 2, DELIMITER);

  expect(parsed.ok).toBe(false);
  expect(parsed.reason).toBe('missing_sequence_marker');
});

test('single-segment fallback strips boundary protocol artifacts', () => {
  const parsed = parseSequencedTranslation(
    '«1» 介绍 Grok 4.5  <<<SHINKANSEN_SEP>>>',
    1,
    DELIMITER,
  );
  expect(parsed).toMatchObject({
    ok: true,
    parts: ['介绍 Grok 4.5'],
    normalizedProtocolArtifacts: true,
  });
});

test('single-segment fallback rejects an internal protocol delimiter', () => {
  const parsed = parseSequencedTranslation(
    '前半段 <<<SHINKANSEN_SEP>>> 后半段',
    1,
    DELIMITER,
  );
  expect(parsed.ok).toBe(false);
  expect(parsed.reason).toBe('unexpected_internal_delimiter');
});
