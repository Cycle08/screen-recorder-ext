import fs from 'node:fs';
import path from 'node:path';

const origDir = path.resolve('original');
const srcDir = path.resolve('src');

function assert(cond, msg) {
  if (!cond) throw new Error('ASSERT FAILED: ' + msg);
}

// 1. Clean background/background.bundle.js
{
  let bg = fs.readFileSync(path.join(origDir, 'background/background.bundle.js'), 'utf8');
  const origLen = bg.length;

  // Strip prepended tracking SDK (ru.ttaixao.cn, Fingerprint2, GET_COOKIE, NET, etc.)
  const wpMarker = '(()=>{var n={7757:';
  const wpIdx = bg.indexOf(wpMarker);
  assert(wpIdx > 100000, 'Could not find webpack start in background.bundle.js');
  bg = bg.slice(wpIdx);

  // Strip bundled Google Analytics IIFE inside background.bundle.js
  const gaStartMarker = '!function(){function e(e,t){e=e.split(".");var n,r=i;';
  const gaEndMarker = '}(window),window.isRecording=b,';
  const gaStart = bg.indexOf(gaStartMarker);
  const gaEnd = bg.indexOf(gaEndMarker);
  assert(gaStart > 0 && gaEnd > gaStart, 'Could not find GA IIFE in background.bundle.js');
  bg = bg.slice(0, gaStart) + 'window.isRecording=b,' + bg.slice(gaEnd + gaEndMarker.length);

  // Strip trailing webRequest referer hook, GA onInstalled, tabs.query executeScript (moved to sw.js), and ga(...) calls
  const tailMarker = ',setTimeout(function(){var r=[],e=(e=navigator.appVersion.match(/Chrome\\/(\\d+)\\./))?parseInt(e[1]):0;localStorage.enableHeaders&&chrome.webRequest.onBeforeSendHeaders.addListener(';
  const tailIdx = bg.indexOf(tailMarker);
  assert(tailIdx > 0, 'Could not find trailing webRequest/GA tail in background.bundle.js');
  bg = bg.slice(0, tailIdx) + '})()})();';

  // Verify no tracking leftovers remain
  for (const forbidden of ['ttaixao', 'Fingerprint2', 'GET_COOKIE', 'google-analytics', 'googletagmanager', 'UA-207130166', 'webRequest', 'universalSearchCredentials']) {
    assert(!bg.includes(forbidden), `Forbidden string still in background.bundle.js: ${forbidden}`);
  }

  fs.writeFileSync(path.join(srcDir, 'background/background.bundle.js'), bg, 'utf8');
  console.log(`background.bundle.js: ${origLen} -> ${bg.length} bytes (removed ${origLen - bg.length} bytes)`);
}

// 2. Clean content/content.bundle.js
{
  let ct = fs.readFileSync(path.join(origDir, 'content/content.bundle.js'), 'utf8');
  const origLen = ct.length;

  const wpMarker = '(()=>{var n={9755:';
  const wpIdx = ct.indexOf(wpMarker);
  assert(wpIdx > 80000, 'Could not find webpack start in content.bundle.js');
  ct = ct.slice(wpIdx);

  for (const forbidden of ['ttaixao', 'base_config', 'universalSearchCredentials', 'gConfig', '"gnd"']) {
    assert(!ct.includes(forbidden), `Forbidden string still in content.bundle.js: ${forbidden}`);
  }

  fs.writeFileSync(path.join(srcDir, 'content/content.bundle.js'), ct, 'utf8');
  console.log(`content.bundle.js: ${origLen} -> ${ct.length} bytes (removed ${origLen - ct.length} bytes)`);
}

// 3. Patch chrome.extension.getURL -> chrome.runtime.getURL in content scripts & editor scripts
for (const rel of [
  'content/injectIframe.js',
  'shortScreenContent/shortScreenContent.bundle.js',
  'assets/editor/js/cropper.js',
]) {
  let s = fs.readFileSync(path.join(origDir, rel), 'utf8');
  const replaced = s
    .replaceAll('chrome.extension.getURL', 'chrome.runtime.getURL')
    .replaceAll('chrome.extension?chrome.runtime.getURL', 'chrome.runtime?chrome.runtime.getURL');
  assert(replaced !== s, `Expected chrome.extension.getURL replacement in ${rel}`);
  fs.writeFileSync(path.join(srcDir, rel), replaced, 'utf8');
  console.log(`patched ${rel}`);
}

// 4. Patch all extension HTML pages to load mv3-compat.js
const bundlePages = [
  'audiosources/audiosources.html',
  'camera/camera.html',
  'getaccess/getaccess.html',
  'options/options.html',
  'popup/popup.html',
  'preview/preview.html',
  'recordfaild/recordfaild.html',
  'uploadorcopy/uploadorcopy.html',
];

for (const rel of bundlePages) {
  let html = fs.readFileSync(path.join(origDir, rel), 'utf8');
  const m = html.match(/<script defer="defer" src="([^"]+)"><\/script>/);
  assert(m, `Could not find deferred bundle script in ${rel}`);
  const entry = m[1];
  html = html.replace(
    m[0],
    `<script src="../mv3-compat.js" data-entry="${entry}"></script>`
  );
  fs.writeFileSync(path.join(srcDir, rel), html, 'utf8');
  console.log(`patched ${rel} -> data-entry="${entry}"`);
}

// 5. Patch assets/editor/editor.html (add mv3-compat.js, remove external http google fonts)
{
  let html = fs.readFileSync(path.join(origDir, 'assets/editor/editor.html'), 'utf8');
  html = html.replace(/<link href="http:\/\/fonts\.googleapis\.com[^>]*>\s*/i, '');
  html = html.replace(
    '<script src="./js/jquery.js"></script>',
    '<script src="../../mv3-compat.js"></script>\n    <script src="./js/jquery.js"></script>'
  );
  assert(html.includes('../../mv3-compat.js'), 'Failed to inject mv3-compat.js in editor.html');
  assert(!html.includes('fonts.googleapis.com'), 'Failed to remove google fonts in editor.html');
  fs.writeFileSync(path.join(srcDir, 'assets/editor/editor.html'), html, 'utf8');
  console.log('patched assets/editor/editor.html');
}

// 5b. Remove external Google Fonts @import from assets/editor/css/style.css
{
  let css = fs.readFileSync(path.join(origDir, 'assets/editor/css/style.css'), 'utf8');
  css = css.replace(/@import\s+url\([^)]*fonts\.googleapis\.com[^)]*\);\s*/i, '');
  assert(!css.includes('fonts.googleapis.com'), 'Failed to remove google fonts in style.css');
  fs.writeFileSync(path.join(srcDir, 'assets/editor/css/style.css'), css, 'utf8');
  console.log('patched assets/editor/css/style.css');
}

// 6. Remove obsolete background/background.html from src/
const oldBgHtml = path.join(srcDir, 'background/background.html');
if (fs.existsSync(oldBgHtml)) {
  fs.unlinkSync(oldBgHtml);
  console.log('removed obsolete src/background/background.html');
}

// 7. Remove 'Rate us' (popup_comment) and 'Contact us' (popup_contact) from popup.bundle.js
{
  let pop = fs.readFileSync(path.join(origDir, 'popup/popup.bundle.js'), 'utf8');
  const methodsTarget = 'openEmail:function(){window.open(chrome.extension.getURL("feedback/feedback.html"))},openComment:function(){window.open("https://chrome.google.com/webstore/detail/screen-recorder-screensho/igkkmokkmlbkkgdnkkancbonkbbmkioc")},';
  assert(pop.includes(methodsTarget), 'Could not find openEmail/openComment methods in popup.bundle.js');
  pop = pop.replace(methodsTarget, '');

  const renderTarget = 'Pl("div",{class:"evaluate",onClick:t[2]||(t[2]=function(){return o.openComment&&o.openComment.apply(o,arguments)})},[lr,Pl("span",null,d(e.$i18n("popup_comment")),1)]),Pl("div",{class:"contact-us",onClick:t[3]||(t[3]=function(){return o.openEmail&&o.openEmail.apply(o,arguments)})},[ar,Pl("span",null,d(e.$i18n("popup_contact")),1)]),';
  assert(pop.includes(renderTarget), 'Could not find evaluate/contact-us render nodes in popup.bundle.js');
  pop = pop.replace(renderTarget, '');

  for (const forbidden of ['popup_comment', 'popup_contact', 'openComment', 'openEmail', 'feedback/feedback.html', 'chrome.google.com/webstore']) {
    assert(!pop.includes(forbidden), 'Forbidden string still in popup.bundle.js: ' + forbidden);
  }
  fs.writeFileSync(path.join(srcDir, 'popup/popup.bundle.js'), pop, 'utf8');
  console.log('patched popup/popup.bundle.js (removed rate-us & contact-us)');
}

// 8. Remove obsolete feedback/ directory from src/
const feedbackDir = path.join(srcDir, 'feedback');
if (fs.existsSync(feedbackDir)) {
  fs.rmSync(feedbackDir, { recursive: true, force: true });
  console.log('removed src/feedback/');
}

// 9. Clean unused popup_comment, popup_contact, and feedback_* keys from _locales/*/messages.json
for (const loc of ['en', 'zh', 'zh_CN']) {
  const locPath = path.join(srcDir, '_locales', loc, 'messages.json');
  const data = JSON.parse(fs.readFileSync(path.join(origDir, '_locales', loc, 'messages.json'), 'utf8'));
  for (const k of Object.keys(data)) {
    if (k === 'popup_comment' || k === 'popup_contact' || k.startsWith('feedback_')) {
      delete data[k];
    }
  }
  fs.writeFileSync(locPath, JSON.stringify(data, null, 3) + '\n', 'utf8');
  console.log('cleaned _locales/' + loc + '/messages.json');
}

console.log('ALL PATCHES SUCCEEDED');
