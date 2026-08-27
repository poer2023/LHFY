'use strict';

const fs = require('fs');
const path = require('path');

describe('YouTube usage provider attribution', () => {
  test('usage records prefer the provider and model returned by the actual subtitle request', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../shinkansen/content-youtube.js'),
      'utf8',
    );

    expect(source).toMatch(/const engine = u\.engine/);
    expect(source).toMatch(/const model = u\.model/);
    expect(source).not.toMatch(/const engine = YT\.config\?\.engine \|\| 'deepseek'/);
  });
});
