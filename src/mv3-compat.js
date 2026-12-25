(function () {
  'use strict';

  function findOffscreen() {
    try {
      if (chrome.extension && typeof chrome.extension.getViews === 'function') {
        const views = chrome.extension.getViews();
        for (const w of views) {
          if (w && w.location && w.location.pathname === '/offscreen/offscreen.html') {
            return w;
          }
        }
      }
    } catch (e) {}
    return null;
  }

  // Shim deprecated MV2 APIs for extension pages
  if (!chrome.extension) chrome.extension = {};
  if (!chrome.extension.getURL) {
    chrome.extension.getURL = function (path) {
      return chrome.runtime.getURL(path);
    };
  }
  chrome.extension.getBackgroundPage = function () {
    return findOffscreen();
  };

  if (!chrome.app) chrome.app = {};
  if (!chrome.app.getDetails) {
    chrome.app.getDetails = function () {
      return chrome.runtime.getManifest();
    };
  }

  function registerPopupIfNeeded(bg) {
    if (bg && bg.__mv3Popups && location.pathname === '/popup/popup.html') {
      bg.__mv3Popups.add(window);
      window.addEventListener('unload', () => {
        try {
          bg.__mv3Popups.delete(window);
        } catch (e) {}
      });
    }
  }

  const currentScript = document.currentScript;
  const entry = currentScript && currentScript.getAttribute('data-entry');

  if (!entry) {
    // Synchronous mode (e.g. editor.html where offscreen is already alive)
    registerPopupIfNeeded(findOffscreen());
    return;
  }

  function waitForDom() {
    if (document.readyState !== 'loading') return Promise.resolve();
    return new Promise((resolve) => {
      document.addEventListener('DOMContentLoaded', resolve, { once: true });
    });
  }

  async function waitForOffscreen() {
    let bg = findOffscreen();
    if (bg && bg.__mv3Ready) return bg;

    try {
      await chrome.runtime.sendMessage({ __mv3_ensure_offscreen: true });
    } catch (e) {}

    const deadline = Date.now() + 4000;
    while (Date.now() < deadline) {
      bg = findOffscreen();
      if (bg && bg.__mv3Ready) return bg;
      await new Promise((r) => setTimeout(r, 15));
    }
    return findOffscreen();
  }

  Promise.all([waitForDom(), waitForOffscreen()]).then(([, bg]) => {
    registerPopupIfNeeded(bg);
    const s = document.createElement('script');
    s.src = entry;
    s.onload = () => {
      // If the page already finished loading before the bundle attached window.onload, trigger it once
      if (document.readyState === 'complete' && typeof window.onload === 'function' && !window.__mv3OnloadFired) {
        window.__mv3OnloadFired = true;
        try {
          window.onload(new Event('load'));
        } catch (e) {
          console.error(e);
        }
      }
    };
    document.head.appendChild(s);
  });
})();
