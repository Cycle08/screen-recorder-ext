(function () {
  'use strict';

  // Track lastError cleanly so legacy callback code sees chrome.runtime.lastError
  let currentLastError = undefined;
  try {
    Object.defineProperty(chrome.runtime, 'lastError', {
      configurable: true,
      get() {
        return currentLastError;
      }
    });
  } catch (e) {
    // Ignore if non-configurable
  }

  function invokeCallback(cb, result, errMsg) {
    if (typeof cb !== 'function') return;
    const prev = currentLastError;
    currentLastError = errMsg ? { message: errMsg } : undefined;
    try {
      cb(result);
    } finally {
      currentLastError = prev;
    }
  }

  function rpc(method, args, cb) {
    chrome.runtime.sendMessage({ __mv3_rpc: method, args: args || [] }, (resp) => {
      const runtimeErr = chrome.runtime.lastError;
      if (runtimeErr) {
        invokeCallback(cb, undefined, runtimeErr.message || String(runtimeErr));
        return;
      }
      if (!resp || !resp.ok) {
        invokeCallback(cb, undefined, resp ? resp.err : 'No response from service worker');
        return;
      }
      invokeCallback(cb, resp.result, undefined);
    });
  }

  // Track open popup windows registered by mv3-compat.js
  window.__mv3Popups = new Set();

  // Manifest shim (offscreen documents don't expose chrome.runtime.getManifest)
  const manifestCache = { version: '1.0.0', manifest_version: 3 };
  chrome.runtime.getManifest = function () {
    return manifestCache;
  };
  rpc('runtime.getManifest', [], (m) => {
    if (m && typeof m === 'object') Object.assign(manifestCache, m);
  });

  // No-op onInstalled (install tasks run in sw.js)
  if (!chrome.runtime.onInstalled) {
    chrome.runtime.onInstalled = { addListener() {} };
  }

  // chrome.extension shim
  chrome.extension = {
    getURL(path) {
      return chrome.runtime.getURL(path);
    },
    getBackgroundPage() {
      return window;
    },
    getViews(opts) {
      const list = [];
      for (const w of Array.from(window.__mv3Popups)) {
        try {
          if (w && !w.closed) {
            list.push(w);
          } else {
            window.__mv3Popups.delete(w);
          }
        } catch (e) {
          window.__mv3Popups.delete(w);
        }
      }
      if (opts && opts.type === 'popup') return list;
      return [window, ...list];
    }
  };

  // chrome.browserAction -> chrome.action
  chrome.browserAction = {
    setBadgeText(details, cb) {
      rpc('action.setBadgeText', [details], cb);
    }
  };

  // chrome.tabs shim
  const onActivatedListeners = [];
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.__mv3_event === 'tabs.onActivated') {
      for (const fn of onActivatedListeners) {
        try {
          fn(msg.activeInfo);
        } catch (e) {
          console.error(e);
        }
      }
    }
  });

  chrome.tabs = {
    query(queryInfo, cb) {
      rpc('tabs.query', [queryInfo], (res) => {
        if (typeof cb === 'function') cb(res || []);
      });
    },
    getSelected(winId, cb) {
      if (typeof winId === 'function') {
        cb = winId;
        winId = null;
      }
      rpc('tabs.getSelected', [winId], cb);
    },
    sendMessage(tabId, message, optionsOrCb, maybeCb) {
      const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
      rpc('tabs.sendMessage', [tabId, message], cb);
    },
    update(tabId, updateProps, cb) {
      rpc('tabs.update', [tabId, updateProps], cb);
    },
    create(createProps, cb) {
      rpc('tabs.create', [createProps], cb);
    },
    captureVisibleTab(winId, options, cb) {
      if (typeof winId === 'function') {
        cb = winId;
        winId = null;
        options = {};
      } else if (typeof options === 'function') {
        cb = options;
        options = {};
      }
      rpc('tabs.captureVisibleTab', [winId, options], cb);
    },
    executeScript(tabId, details, cb) {
      if (typeof tabId === 'object') {
        cb = details;
        details = tabId;
        tabId = null;
      }
      rpc('tabs.executeScript', [tabId, details], cb);
    },
    onActivated: {
      addListener(fn) {
        onActivatedListeners.push(fn);
      }
    }
  };

  // chrome.windows shim
  chrome.windows = {
    update(windowId, updateInfo, cb) {
      rpc('windows.update', [windowId, updateInfo], cb);
    },
    create(createData, cb) {
      rpc('windows.create', [createData], cb);
    }
  };

  // chrome.storage shim
  chrome.storage = {
    local: {
      get(keys, cb) {
        if (typeof keys === 'function') {
          cb = keys;
          keys = null;
        }
        rpc('storage.local.get', [keys], (res) => {
          if (typeof cb === 'function') cb(res || {});
        });
      },
      set(items, cb) {
        rpc('storage.local.set', [items], cb);
      }
    },
    sync: {
      get(keys, cb) {
        if (typeof keys === 'function') {
          cb = keys;
          keys = null;
        }
        rpc('storage.sync.get', [keys], (res) => {
          if (typeof cb === 'function') cb(res || {});
        });
      },
      set(items, cb) {
        rpc('storage.sync.set', [items], cb);
      }
    }
  };

  // chrome.i18n shim
  chrome.i18n = {
    getAcceptLanguages(cb) {
      rpc('i18n.getAcceptLanguages', [], (res) => {
        if (typeof cb === 'function') cb(res || []);
      });
    },
    getMessage() {
      return '';
    }
  };

  // chrome.downloads shim
  chrome.downloads = {
    download(options, cb) {
      rpc('downloads.download', [options], cb);
    }
  };

  // chrome.tabCapture shim using MV3 getMediaStreamId + getUserMedia
  chrome.tabCapture = {
    capture(constraints, cb) {
      rpc('tabs.getSelected', [null], (tab) => {
        const targetTabId = tab && tab.id ? tab.id : undefined;
        rpc('tabCapture.getMediaStreamId', [targetTabId], (streamId) => {
          if (!streamId) {
            console.error('tabCapture.getMediaStreamId failed:', currentLastError);
            invokeCallback(cb, null, currentLastError ? currentLastError.message : 'Failed to get tab stream ID');
            return;
          }
          const mediaConstraints = {};
          if (constraints && constraints.audio) {
            mediaConstraints.audio = {
              mandatory: {
                chromeMediaSource: 'tab',
                chromeMediaSourceId: streamId
              }
            };
          } else {
            mediaConstraints.audio = false;
          }
          if (constraints && constraints.video) {
            const vc = (constraints.videoConstraints && constraints.videoConstraints.mandatory) || {};
            mediaConstraints.video = {
              mandatory: {
                chromeMediaSource: 'tab',
                chromeMediaSourceId: streamId,
                minWidth: vc.minWidth || window.screen.width,
                minHeight: vc.minHeight || window.screen.height,
                maxWidth: vc.maxWidth || window.screen.width,
                maxHeight: vc.maxHeight || window.screen.height,
                maxFrameRate: vc.maxFrameRate || 60
              }
            };
          } else {
            mediaConstraints.video = false;
          }
          navigator.mediaDevices.getUserMedia(mediaConstraints).then(
            (stream) => invokeCallback(cb, stream, undefined),
            (err) => {
              console.error('tabCapture getUserMedia failed:', err);
              invokeCallback(cb, null, err && err.message ? err.message : String(err));
            }
          );
        });
      });
    }
  };

  // Route window.open through chrome.tabs.create / chrome.windows.create so tabs/popups visibly open
  window.open = function (url, target, features) {
    if (!url) return null;
    const absUrl = new URL(url, location.href).href;
    if (features && (/width\s*=/i.test(features) || /height\s*=/i.test(features))) {
      const parseNum = (name, def) => {
        const m = features.match(new RegExp(name + '\\s*=\\s*(\\d+)', 'i'));
        return m ? parseInt(m[1], 10) : def;
      };
      rpc('windows.create', [{
        url: absUrl,
        type: 'popup',
        width: parseNum('width', 800),
        height: parseNum('height', 680),
        left: parseNum('left', 200),
        top: parseNum('top', 150)
      }]);
    } else {
      rpc('tabs.create', [{ url: absUrl }]);
    }
    return {};
  };

  // Mark offscreen ready once background.bundle.js has attached its globals
  const readyCheck = setInterval(() => {
    if (typeof window.isOpenDevicesPower === 'function' && window.screenshot) {
      window.__mv3Ready = true;
      clearInterval(readyCheck);
    }
  }, 10);
})();
