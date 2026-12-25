const OFFSCREEN_URL = 'offscreen/offscreen.html';
let creatingOffscreen = null;
let cachedTabStream = null;

async function hasOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)]
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreen() {
  if (await hasOffscreenDocument()) return;
  if (creatingOffscreen) {
    await creatingOffscreen;
    return;
  }
  creatingOffscreen = chrome.offscreen.createDocument({
    url: OFFSCREEN_URL,
    reasons: ['USER_MEDIA', 'DISPLAY_MEDIA', 'DOM_SCRAPING'],
    justification: 'Screen, tab, and camera recording plus screenshot stitching'
  }).catch((err) => {
    if (!String(err).includes('Only a single offscreen document')) {
      console.error('Failed to create offscreen document:', err);
    }
  }).finally(() => {
    creatingOffscreen = null;
  });
  await creatingOffscreen;
}

async function injectContentScriptsIntoOpenTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id || !tab.url || !/^https?:\/\//.test(tab.url)) continue;
      chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: [
          'content/content.bundle.js',
          'shortScreenContent/shortScreenContent.bundle.js'
        ]
      }).catch(() => {});
    }
  } catch (e) {
    console.warn('injectContentScriptsIntoOpenTabs error:', e);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  ensureOffscreen();
  injectContentScriptsIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  ensureOffscreen();
});

ensureOffscreen();

chrome.tabs.onActivated.addListener((activeInfo) => {
  chrome.runtime.sendMessage({
    __mv3_event: 'tabs.onActivated',
    activeInfo
  }).catch(() => {});
});

async function handleRpc(method, args) {
  switch (method) {
    case 'runtime.getManifest':
      return chrome.runtime.getManifest();

    case 'action.setBadgeText':
      await chrome.action.setBadgeText(args[0]);
      return null;

    case 'tabs.query':
      return await chrome.tabs.query(args[0]);

    case 'tabs.getSelected': {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs[0] || null;
    }

    case 'tabs.sendMessage':
      return await chrome.tabs.sendMessage(args[0], args[1]);

    case 'tabs.update':
      return await chrome.tabs.update(args[0], args[1]);

    case 'tabs.create':
      return await chrome.tabs.create(args[0]);

    case 'tabs.captureVisibleTab':
      return await chrome.tabs.captureVisibleTab(args[0], args[1]);

    case 'tabs.executeScript': {
      const [tabId, details] = args;
      if (details && details.file) {
        return await chrome.scripting.executeScript({
          target: { tabId },
          files: [details.file]
        });
      }
      return null;
    }

    case 'windows.update':
      return await chrome.windows.update(args[0], args[1]);

    case 'windows.create':
      return await chrome.windows.create(args[0]);

    case 'storage.local.get':
      return await chrome.storage.local.get(args[0]);

    case 'storage.local.set':
      await chrome.storage.local.set(args[0]);
      return null;

    case 'storage.sync.get':
      return await chrome.storage.sync.get(args[0]);

    case 'storage.sync.set':
      await chrome.storage.sync.set(args[0]);
      return null;

    case 'i18n.getAcceptLanguages':
      return await chrome.i18n.getAcceptLanguages();

    case 'downloads.download':
      return await chrome.downloads.download(args[0]);

    case 'tabCapture.getMediaStreamId': {
      const targetTabId = args[0];
      if (
        cachedTabStream &&
        Date.now() - cachedTabStream.ts < 30000 &&
        (!targetTabId || cachedTabStream.tabId === targetTabId)
      ) {
        const sid = cachedTabStream.streamId;
        cachedTabStream = null;
        return sid;
      }
      const opts = targetTabId ? { targetTabId } : {};
      return await chrome.tabCapture.getMediaStreamId(opts);
    }

    default:
      throw new Error('Unknown RPC method: ' + method);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;

  if (msg.__mv3_ensure_offscreen) {
    ensureOffscreen()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, err: String(err) }));
    return true;
  }

  if (msg.__mv3_rpc) {
    handleRpc(msg.__mv3_rpc, msg.args || [])
      .then((result) => sendResponse({ ok: true, result }))
      .catch((err) => sendResponse({ ok: false, err: err && err.message ? err.message : String(err) }));
    return true;
  }

  // Pre-acquire tabCapture streamId while activeTab permission is fresh from popup click
  if (msg.type === 'record_start' && msg.mode === 'tags') {
    chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
      const tab = tabs[0];
      if (!tab || !tab.id) return;
      return chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }).then((streamId) => {
        cachedTabStream = { tabId: tab.id, streamId, ts: Date.now() };
      });
    }).catch((err) => {
      console.warn('Pre-acquire tabCapture streamId failed:', err);
    });
    // Do NOT return true: let offscreen document handle record_start
  }

  // Wake offscreen if a content script or shortcut sends a message while offscreen was closed
  if (
    msg.type === 'shortcut_key' ||
    msg.type === 'capture-visible' ||
    msg.type === 'capture-all' ||
    msg.type === 'record_start'
  ) {
    ensureOffscreen();
  }
});
