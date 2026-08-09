// Shared validation for the LLM multi-segment response protocol.
//
// Every multi-segment request prefixes its source units with «N». Providers
// are expected to return the same markers, normally separated by DELIMITER.
// Markers are the authoritative alignment signal: they let us reorder a valid
// response and recover when a model preserves every marker but drops delimiters.

const SEQUENCE_MARKER_RE = /«(\d+)»/g;

function failure(reason, details = {}) {
  return { ok: false, reason, ...details };
}

function countOccurrences(text, needle) {
  if (!needle) return 0;
  let count = 0;
  let cursor = 0;
  while (true) {
    const found = text.indexOf(needle, cursor);
    if (found === -1) return count;
    count += 1;
    cursor = found + needle.length;
  }
}

function parseSingleTranslation(raw, delimiter) {
  const protocolToken = String(delimiter || '').trim();
  let content = raw.trim();
  let normalizedProtocolArtifacts = false;

  // Some providers echo the batch control token during per-segment fallback,
  // usually at the end of an otherwise valid translation. Boundary tokens are
  // unambiguous protocol artifacts and can be removed safely. An internal token
  // is ambiguous and must never reach the page or translation cache.
  if (protocolToken) {
    let changed = true;
    while (changed && content) {
      changed = false;
      if (content.startsWith(protocolToken)) {
        content = content.slice(protocolToken.length).trim();
        changed = true;
        normalizedProtocolArtifacts = true;
      }
      if (content.endsWith(protocolToken)) {
        content = content.slice(0, -protocolToken.length).trim();
        changed = true;
        normalizedProtocolArtifacts = true;
      }
    }
    if (content.includes(protocolToken)) {
      return failure('unexpected_internal_delimiter');
    }
  }

  const leadingMarker = content.match(/^\s*«1»[ \t]*/);
  if (leadingMarker) {
    content = content.slice(leadingMarker[0].length).trim();
    normalizedProtocolArtifacts = true;
  }
  SEQUENCE_MARKER_RE.lastIndex = 0;
  if (SEQUENCE_MARKER_RE.test(content)) {
    SEQUENCE_MARKER_RE.lastIndex = 0;
    return failure('unexpected_sequence_marker');
  }
  SEQUENCE_MARKER_RE.lastIndex = 0;

  if (!content) return failure('empty_segment');
  return {
    ok: true,
    parts: [content],
    reordered: false,
    recoveredDelimiter: false,
    normalizedProtocolArtifacts,
  };
}

function validateMarkedChunks(chunks, expectedCount) {
  const ordered = new Array(expectedCount);
  const markerOrder = [];

  for (const chunk of chunks) {
    const match = String(chunk || '').match(/^\s*«(\d+)»[ \t]*/);
    if (!match) {
      return failure('missing_sequence_marker');
    }

    const number = Number(match[1]);
    if (!Number.isInteger(number) || number < 1 || number > expectedCount) {
      return failure('out_of_range_sequence_marker', { marker: number });
    }
    if (ordered[number - 1] !== undefined) {
      return failure('duplicate_sequence_marker', { marker: number });
    }

    const content = chunk.slice(match[0].length).trim();
    if (!content) {
      return failure('empty_segment', { marker: number });
    }
    // Any additional sequence marker inside a chunk makes the response
    // ambiguous. This also catches mixed delimiter/marker layouts.
    if (SEQUENCE_MARKER_RE.test(content)) {
      SEQUENCE_MARKER_RE.lastIndex = 0;
      return failure('unexpected_sequence_marker', { marker: number });
    }
    SEQUENCE_MARKER_RE.lastIndex = 0;

    ordered[number - 1] = content;
    markerOrder.push(number);
  }

  const missing = [];
  for (let i = 0; i < ordered.length; i++) {
    if (ordered[i] === undefined) missing.push(i + 1);
  }
  if (missing.length > 0) {
    return failure('missing_sequence_marker', { missing });
  }

  return {
    ok: true,
    parts: ordered,
    reordered: markerOrder.some((number, index) => number !== index + 1),
  };
}

/**
 * Parse and validate a provider response.
 *
 * Multi-segment responses must contain every «N» marker exactly once. A
 * response with all delimiters is split normally; a response with no delimiter
 * can be recovered from marker boundaries without another provider call. Partial
 * delimiter layouts, duplicate/missing markers, or empty segments are rejected
 * so the caller can fall back to isolated per-segment requests.
 */
export function parseSequencedTranslation(text, expectedCount, delimiter) {
  const raw = String(text || '').trim();
  if (!raw) return failure('empty_response');

  if (expectedCount <= 1) {
    return parseSingleTranslation(raw, delimiter);
  }

  const delimiterCount = countOccurrences(raw, delimiter);
  let chunks;
  let recoveredDelimiter = false;

  if (delimiterCount === expectedCount - 1) {
    chunks = raw.split(delimiter);
  } else if (delimiterCount === 0) {
    const markers = Array.from(raw.matchAll(SEQUENCE_MARKER_RE));
    SEQUENCE_MARKER_RE.lastIndex = 0;
    if (markers.length !== expectedCount) {
      return failure('sequence_marker_count_mismatch', {
        expected: expectedCount,
        got: markers.length,
        delimiterCount,
      });
    }
    if (raw.slice(0, markers[0].index).trim()) {
      return failure('content_before_first_sequence_marker');
    }
    chunks = markers.map((marker, index) => {
      const end = index + 1 < markers.length ? markers[index + 1].index : raw.length;
      return raw.slice(marker.index, end);
    });
    recoveredDelimiter = true;
  } else {
    return failure('delimiter_count_mismatch', {
      expected: expectedCount - 1,
      got: delimiterCount,
    });
  }

  if (chunks.length !== expectedCount) {
    return failure('segment_count_mismatch', { expected: expectedCount, got: chunks.length });
  }

  const validated = validateMarkedChunks(chunks, expectedCount);
  if (!validated.ok) return { ...validated, delimiterCount };
  const protocolToken = String(delimiter || '').trim();
  if (protocolToken) {
    const dirtyPart = validated.parts.findIndex(part => part.includes(protocolToken));
    if (dirtyPart !== -1) {
      return failure('unexpected_internal_delimiter', { segment: dirtyPart + 1, delimiterCount });
    }
  }
  return { ...validated, recoveredDelimiter };
}
