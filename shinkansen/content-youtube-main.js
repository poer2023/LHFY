// content-youtube-main.js — LHFY YouTube XHR 字幕攔截（MAIN world）
// v1.3.12（從 v1.3.8 恢復）
//
// 執行環境：MAIN world，run_at: document_start（manifest 獨立宣告）
// 職責：monkey-patch XMLHttpRequest 與 fetch，攔截 YouTube 播放器
//       自己發出的 /api/timedtext 請求，把字幕原文透過 CustomEvent
//       傳給 isolated world（content-youtube.js）。
//
// 為什麼這樣做：YouTube 的 /api/timedtext 對所有主動的 fetch() 呼叫
// 一律回傳空 body（包含 main world / isolated world / service worker），
// 即使是 same-origin 的請求也一樣（只要 URL 含 exp=xpv/xpe 就需要 POT）。
// 唯一能拿到資料的方式，是等 YouTube 播放器自己發出請求，再擷取 response。
//
// 參考：沉浸式翻譯 dist/chrome/video-subtitle/inject.js 的同概念做法。

(function () {
  const TIMEDTEXT_RE = /\/api\/timedtext/;
  const CAPTION_EVENT = 'shinkansen-yt-captions';
  const CAPTION_REPLAY_REQUEST = 'shinkansen-yt-request-captions';
  let latestCaptionPayload = null;

  function getVideoId(url) {
    try {
      return new URL(url, location.href).searchParams.get('v') || null;
    } catch (_) {
      return null;
    }
  }

  function emitCaptions(url, responseText, replayed = false) {
    if (!responseText) return;
    const payload = {
      url,
      responseText,
      videoId: getVideoId(url),
      replayed,
    };
    if (!replayed) latestCaptionPayload = payload;
    window.dispatchEvent(new CustomEvent(CAPTION_EVENT, { detail: payload }));
  }

  // MAIN world 在 document_start 就能攔到字幕，但 isolated world 要到
  // document_idle 才開始監聽。保留最近一條完整字幕回應，讓字幕模組啟動時
  // 主動重播；否則首個 timedtext 請求若太早完成，翻譯只能等下一次 CC 重載。
  window.addEventListener(CAPTION_REPLAY_REQUEST, (event) => {
    if (!latestCaptionPayload) return;
    const requestedVideoId = event.detail?.videoId || getVideoId(location.href);
    if (requestedVideoId && latestCaptionPayload.videoId
        && requestedVideoId !== latestCaptionPayload.videoId) return;
    emitCaptions(latestCaptionPayload.url, latestCaptionPayload.responseText, true);
  });

  // ─── XMLHttpRequest monkey-patch ──────────────────────────
  // YouTube 播放器用 XHR 抓字幕，攔截 open() 記錄 URL，
  // 在 readystatechange 等到完成時把 responseText 丟出去。

  const _open = XMLHttpRequest.prototype.open;
  const _send = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (...args) {
    this.__shinkansenUrl =
      typeof args[1] === 'string' ? args[1] : (args[1]?.href || '');
    return _open.apply(this, args);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    const url = this.__shinkansenUrl || '';
    if (TIMEDTEXT_RE.test(url)) {
      this.addEventListener('readystatechange', function () {
        if (this.readyState === 4 && this.status === 200 && this.responseText) {
          emitCaptions(url, this.responseText);
        }
      });
    }
    return _send.apply(this, args);
  };

  // ─── fetch monkey-patch ───────────────────────────────────
  // 部分情境 YouTube 可能改用 fetch；攔截並克隆 response 讀取內容。

  const _fetch = window.fetch;
  window.fetch = async function (...args) {
    const url = typeof args[0] === 'string'
      ? args[0]
      : (args[0]?.url || args[0]?.href || '');
    const response = await _fetch.apply(this, args);
    if (TIMEDTEXT_RE.test(url)) {
      try {
        response.clone().text().then(text => {
          if (text) {
            emitCaptions(url, text);
          }
        }).catch(() => {});
      } catch (_) {}
    }
    return response;
  };

})();
