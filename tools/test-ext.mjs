import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';

const exe = process.argv[2] || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const browserName = path.basename(exe, '.exe');
const extDir = path.resolve('src');
const udd = fs.mkdtempSync(path.join(os.tmpdir(), `ext-test-${browserName}-`));

const srv = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(`<!doctype html><html><head><title>Test Page</title></head>
    <body style="margin:0;background:linear-gradient(#2563eb,#10b981);height:2400px;color:#fff;font:32px sans-serif;padding:40px;">
      <h1>MV3 Extension Test Page</h1>
      <p style="margin-top:1800px;">Bottom section</p>
    </body></html>`);
}).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
const port = srv.address().port;
const testUrl = `http://127.0.0.1:${port}/`;

const blockedRequests = [];
const pageErrors = [];

const headless = process.argv[3] !== '--headed';
const ctx = await chromium.launchPersistentContext(udd, {
  executablePath: exe,
  headless,
  ignoreDefaultArgs: ['--disable-extensions', '--disable-component-extensions-with-background-pages'],
  args: [
    '--enable-unsafe-extension-debugging',
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    '--auto-select-desktop-capture-source=Entire screen',
    '--auto-accept-this-tab-capture',
  ],
});

ctx.on('page', (p) => {
  p.on('pageerror', (err) => pageErrors.push(`${p.url()}: ${err.message}`));
  p.on('request', (req) => {
    const u = req.url();
    if (/ttaixao|google-analytics|googletagmanager|doubleclick|fonts\.googleapis/.test(u)) {
      blockedRequests.push(u);
    }
  });
});

function waitForNewPage(urlPred, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const existing = ctx.pages().find((p) => urlPred(p.url()));
    if (existing) return resolve(existing);
    const timer = setTimeout(() => {
      ctx.off('page', onPage);
      reject(new Error(`Timed out waiting for page matching predicate. Open pages: ${ctx.pages().map((p) => p.url()).join(', ')}`));
    }, timeoutMs);
    function onPage(p) {
      const check = () => {
        if (urlPred(p.url())) {
          clearTimeout(timer);
          ctx.off('page', onPage);
          resolve(p);
        }
      };
      p.on('framenavigated', check);
      check();
    }
    ctx.on('page', onPage);
  });
}

try {
  const cdp = await ctx.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path: extDir });
  console.log(`[${browserName}] Loaded MV3 extension: ${id}`);

  // Wait for offscreen to initialize
  const testTab = ctx.pages()[0] || await ctx.newPage();
  await testTab.goto(testUrl, { waitUntil: 'load' });
  await new Promise((r) => setTimeout(r, 1500));

  // 1. Test popup.html
  const popup = await ctx.newPage();
  await popup.goto(`chrome-extension://${id}/popup/popup.html`, { waitUntil: 'load' });
  await popup.waitForSelector('#app > *', { timeout: 8000 });
  await new Promise((r) => setTimeout(r, 500));
  const popupState = await popup.evaluate(() => {
    const bg = chrome.extension.getBackgroundPage();
    return {
      hasBg: !!bg,
      mv3Ready: !!(bg && bg.__mv3Ready),
      firstInstall: localStorage.getItem('firstInstall'),
      isRecording: bg ? bg.isRecording : null,
      hasRefreshFn: typeof window.refreshOperateBtns === 'function',
      hasGetAllDevicesFn: typeof window.getAllDevices === 'function',
      textLen: document.body.innerText.trim().length,
      hasEvaluate: !!document.querySelector('.evaluate'),
      hasContact: !!document.querySelector('.contact-us'),
    };
  });
  console.log(`[${browserName}] Popup:`, JSON.stringify(popupState));
  if (!popupState.hasBg || !popupState.mv3Ready || popupState.textLen < 10) {
    throw new Error('Popup failed to initialize properly');
  }
  if (popupState.hasEvaluate || popupState.hasContact) {
    throw new Error('Popup still contains evaluate/contact-us elements');
  }

  // 2. Test options, uploadorcopy, feedback, getaccess pages
  for (const rel of ['options/options.html', 'uploadorcopy/uploadorcopy.html', 'getaccess/getaccess.html']) {
    const p = await ctx.newPage();
    await p.goto(`chrome-extension://${id}/${rel}`, { waitUntil: 'load' });
    await p.waitForSelector('#app > *', { timeout: 8000 });
    await new Promise((r) => setTimeout(r, 300));
    const len = await p.evaluate(() => document.body.innerText.trim().length);
    console.log(`[${browserName}] Page ${rel}: textLen=${len}`);
    if (len < 5) throw new Error(`Page ${rel} rendered empty`);
    await p.close();
  }

  // 3. Test Visible Area Screenshot
  await testTab.bringToFront();
  await new Promise((r) => setTimeout(r, 300));
  const editorPromise1 = waitForNewPage((u) => u.includes('assets/editor/editor.html'), 15000);
  await popup.evaluate(() => {
    chrome.runtime.sendMessage({ type: 'capture-visible' });
  });
  const editor1 = await editorPromise1;
  await editor1.waitForLoadState('load');
  await new Promise((r) => setTimeout(r, 800));
  const ed1Info = await editor1.evaluate(() => {
    const c = document.getElementById('canvasId');
    const bg = chrome.extension.getBackgroundPage();
    return {
      canvasW: c ? c.width : 0,
      canvasH: c ? c.height : 0,
      bgCanvasW: bg && bg.screenshot && bg.screenshot.canvas ? bg.screenshot.canvas.width : 0,
      bgCanvasH: bg && bg.screenshot && bg.screenshot.canvas ? bg.screenshot.canvas.height : 0,
    };
  });
  console.log(`[${browserName}] Visible screenshot editor:`, JSON.stringify(ed1Info));
  if (ed1Info.bgCanvasW <= 0 || ed1Info.bgCanvasH <= 0) {
    throw new Error('Visible screenshot produced empty canvas');
  }
  await editor1.close();

  // 4. Test Full Page Screenshot
  await testTab.bringToFront();
  await new Promise((r) => setTimeout(r, 300));
  const editorPromise2 = waitForNewPage((u) => u.includes('assets/editor/editor.html'), 20000);
  await popup.evaluate(() => {
    chrome.runtime.sendMessage({ type: 'capture-all', isContentSupportedChrome: true });
  });
  const editor2 = await editorPromise2;
  await editor2.waitForLoadState('load');
  await new Promise((r) => setTimeout(r, 800));
  const ed2Info = await editor2.evaluate(() => {
    const c = document.getElementById('canvasId');
    return {
      canvasW: c ? c.width : 0,
      canvasH: c ? c.height : 0,
    };
  });
  console.log(`[${browserName}] Full-page screenshot editor:`, JSON.stringify(ed2Info));
  if (ed2Info.canvasH <= ed1Info.canvasH) {
    throw new Error(`Expected full-page height (${ed2Info.canvasH}) > visible height (${ed1Info.canvasH})`);
  }
  await editor2.close();

  // 5. Test Desktop Screen Recording -> Preview
  await testTab.bringToFront();
  const previewPromise1 = waitForNewPage((u) => u.includes('preview/preview.html?id='), 15000);
  const helper = await ctx.newPage();
  await helper.goto(`chrome-extension://${id}/options/options.html`, { waitUntil: 'load' });
  await helper.waitForSelector('#app > *', { timeout: 8000 });
  await helper.evaluate(() => {
    chrome.runtime.sendMessage({
      type: 'record_start',
      mode: 'desktop',
      option: {
        audioDeviceId: 0,
        cameraDevicesId: 0,
        count: 0,
        isCountDown: false,
        isToolBar: false,
        systemSound: true,
      },
    });
  });
  await new Promise((r) => setTimeout(r, 1800));
  const recState = await helper.evaluate(() => chrome.extension.getBackgroundPage().isRecording);
  console.log(`[${browserName}] Desktop recording state:`, recState);
  await helper.evaluate(() => {
    chrome.runtime.sendMessage({ type: 'record_stop' });
  });
  const preview1 = await previewPromise1;
  await preview1.waitForLoadState('load');
  await preview1.waitForSelector('video', { timeout: 8000 });
  await new Promise((r) => setTimeout(r, 500));
  const prev1Info = await preview1.evaluate(() => {
    const v = document.querySelector('video');
    const idParam = new URLSearchParams(location.search).get('id');
    const data = chrome.extension.getBackgroundPage().getCurrentWebmData(idParam);
    return {
      src: v ? v.src : '',
      size: data ? data.size : 0,
      timeLength: data ? data.timeLength : 0,
    };
  });
  console.log(`[${browserName}] Desktop preview:`, JSON.stringify(prev1Info));
  if (!prev1Info.src.startsWith('blob:') || prev1Info.size <= 0) {
    throw new Error('Desktop recording preview missing video blob');
  }
  await preview1.close();
  await helper.close();

  console.log(`[${browserName}] Tracking requests blocked/seen:`, blockedRequests.length);
  console.log(`[${browserName}] Page errors:`, pageErrors.length, pageErrors);
  if (blockedRequests.length > 0) {
    throw new Error('Unexpected tracking requests: ' + blockedRequests.join(', '));
  }
  if (pageErrors.length > 0) {
    throw new Error('Page errors detected: ' + pageErrors.join('; '));
  }
  console.log(`[${browserName}] ALL TESTS PASSED!`);
} finally {
  await ctx.close();
  srv.close();
  try { fs.rmSync(udd, { recursive: true, force: true }); } catch {}
}
