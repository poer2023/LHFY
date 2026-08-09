'use strict';

const fs = require('node:fs');
const path = require('node:path');

describe('manifest frame coverage', () => {
  test('the general content script runs in matching child and related frames', () => {
    const manifestPath = path.resolve(__dirname, '../../shinkansen/manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const generalScript = manifest.content_scripts.find(entry =>
      Array.isArray(entry.matches) && entry.matches.includes('<all_urls>')
    );

    expect(generalScript).toBeDefined();
    expect(generalScript.all_frames).toBe(true);
    expect(generalScript.match_about_blank).toBe(true);
    expect(generalScript.match_origin_as_fallback).toBe(true);
  });
});
