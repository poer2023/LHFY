'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createMainWorld(videoId = 'video-a') {
  const listeners = new Map();

  class FakeCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const window = {
    addEventListener(type, listener) {
      const list = listeners.get(type) || [];
      list.push(listener);
      listeners.set(type, list);
    },
    dispatchEvent(event) {
      for (const listener of listeners.get(event.type) || []) listener.call(window, event);
      return true;
    },
    fetch: async () => ({ clone: () => ({ text: async () => '' }) }),
  };

  class FakeXHR {
    constructor() {
      this._listeners = new Map();
      this.readyState = 0;
      this.status = 0;
      this.responseText = '';
    }
    addEventListener(type, listener) {
      const list = this._listeners.get(type) || [];
      list.push(listener);
      this._listeners.set(type, list);
    }
    open() {}
    send() {
      this.readyState = 4;
      this.status = 200;
      for (const listener of this._listeners.get('readystatechange') || []) listener.call(this);
    }
  }

  const location = { href: `https://www.youtube.com/watch?v=${videoId}` };
  const context = vm.createContext({ window, XMLHttpRequest: FakeXHR, CustomEvent: FakeCustomEvent, URL, location });
  const source = fs.readFileSync(
    path.resolve(__dirname, '../../shinkansen/content-youtube-main.js'),
    'utf8',
  );
  vm.runInContext(source, context);
  return { window, FakeXHR, FakeCustomEvent };
}

describe('YouTube MAIN-world 字幕缓存重播', () => {
  test('isolated world 晚启动时可重播同一影片最近整轨字幕', () => {
    const { window, FakeXHR, FakeCustomEvent } = createMainWorld('video-a');
    const received = [];
    window.addEventListener('shinkansen-yt-captions', (event) => received.push(event.detail));

    const xhr = new FakeXHR();
    xhr.responseText = '{"events":[]}';
    xhr.open('GET', 'https://www.youtube.com/api/timedtext?v=video-a');
    xhr.send();

    window.dispatchEvent(new FakeCustomEvent('shinkansen-yt-request-captions', {
      detail: { videoId: 'video-a' },
    }));

    expect(received).toHaveLength(2);
    expect(received[0]).toMatchObject({ videoId: 'video-a', replayed: false });
    expect(received[1]).toMatchObject({ videoId: 'video-a', replayed: true });
    expect(received[1].responseText).toBe(received[0].responseText);
  });

  test('切换影片后不会重播上一影片的字幕', () => {
    const { window, FakeXHR, FakeCustomEvent } = createMainWorld('video-a');
    const received = [];
    window.addEventListener('shinkansen-yt-captions', (event) => received.push(event.detail));

    const xhr = new FakeXHR();
    xhr.responseText = '{"events":[]}';
    xhr.open('GET', 'https://www.youtube.com/api/timedtext?v=video-a');
    xhr.send();
    window.dispatchEvent(new FakeCustomEvent('shinkansen-yt-request-captions', {
      detail: { videoId: 'video-b' },
    }));

    expect(received).toHaveLength(1);
  });
});
