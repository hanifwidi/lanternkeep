// capture.mjs — real-browser screenshots for LANTERNKEEP.
// Serves game/ locally, opens ?shot=1..4 in headless Chrome at
// 1280x800, waits for the demo driver to stage each scene
// (window.__shotReady), asserts the DOM text each scene must show,
// and writes JPEGs into screenshots/. Oversized frames are
// re-captured at lower JPEG quality until they fit 256 KiB.
//
// Usage: node tests/capture.mjs [1 2 3 4]

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const repoRoot = new URL('../', import.meta.url).pathname;
const gameRoot = join(repoRoot, 'game');
const shotsDir = join(repoRoot, 'screenshots');
const PORT = 8798;
const CDP_PORT = 9342;
const MAX_BYTES = 256 * 1024;

const ALL = [
  { n: 1, file: '1-cover.jpg', expect: ['90% · 9 DMG', '14 → 5', 'STAY C4', '80% · 7', 'HIGH D4', '90% · 9', 'LIGHT 40/40', 'Round 1/7', 'Wave 1/2', 'Defeated 1/6', 'ARCHER · MOVE 4 · RANGE 2–4', 'CHOOSE NEXT', 'ENEMY', '#01', '#03', '✓ Knight', 'ARCHER', 'Mage', 'Cleric', 'HIGH GROUND', 'CRATE COVER', 'FLANK'] },
  { n: 2, file: '2-shove.jpg', expect: ['SHOVE', 'DROWN', '10 → 0', '2/4 move cost', 'Defeated 0/6', 'KNIGHT · MOVE 4 · RANGE 1', 'LIGHT 40/40', 'Round 1/7'] },
  { n: 3, file: '3-nova.jpg', expect: ['3 HIT', '15 DMG', '32/40', 'Defeated 3/6', 'Wave 2/2', 'MAGE · MOVE 3', '14 → 9', '10 → 5', '12 → 7'] },
  { n: 4, file: '4-victory.jpg', expect: ['VICTORY', '1,195', '6/6 DEFEATED', '32/40 LIGHT · 4/4 HEROES', 'Round 4/7', 'Waves 2/2', 'Kills +600', 'Light +320', 'Heroes +200', 'Unused rounds +75', 'MISS · EVASION · 99 > 90%', 'Next Mission'] },
];
const wanted = process.argv.slice(2).map(Number);
const shots = wanted.length ? ALL.filter((s) => wanted.includes(s.n)) : ALL;
if (!shots.length) { console.error('no matching shots (choose 1 2 3 4)'); process.exit(1); }

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/.]+/, '');
  const full = join(gameRoot, rel === '' ? 'index.html' : rel);
  try {
    if (!statSync(full).isFile()) throw new Error('not found');
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(readFileSync(full));
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));

const chrome = spawn(process.env.CHROME_BIN || '/home/hatch/.cache/puppeteer/chrome/linux-158.0.8127.88/chrome-linux64/chrome', [
  '--headless=new', '--disable-gpu', '--no-sandbox',
  '--remote-debugging-port=' + CDP_PORT,
  '--window-size=1280,800', '--hide-scrollbars', 'about:blank',
], { stdio: ['ignore', 'pipe', 'pipe'] });

async function fetchJson(path, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch('http://127.0.0.1:' + CDP_PORT + path);
      if (r.ok) return await r.json();
    } catch { /* chrome still starting */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('chrome CDP did not come up');
}

const targets = await fetchJson('/json/list');
const wsUrl = targets.find((t) => t.type === 'page').webSocketDebuggerUrl;
const ws = new WebSocket(wsUrl);
await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
};
function cdp(method, params = {}) {
  return new Promise((resolve) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params }));
  });
}

await cdp('Page.enable');
await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

mkdirSync(shotsDir, { recursive: true });
let failures = 0;

for (const shot of shots) {
  const url = 'http://127.0.0.1:' + PORT + '/index.html?shot=' + shot.n + '&seed=20261213';
  await cdp('Page.navigate', { url });
  // Wait for the demo driver to finish staging.
  let ready = false;
  for (let i = 0; i < 100 && !ready; i++) {
    const r = await cdp('Runtime.evaluate', { expression: 'window.__shotReady === true', returnByValue: true });
    ready = !!(r.result && r.result.result && r.result.result.value);
    if (!ready) await new Promise((r2) => setTimeout(r2, 200));
  }
  if (!ready) { console.log('FAIL shot ' + shot.n + ': __shotReady never set'); failures++; continue; }
  await new Promise((r) => setTimeout(r, 350)); // let a frame paint

  const textRes = await cdp('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true });
  const text = (textRes.result && textRes.result.result && textRes.result.result.value) || '';
  for (const needle of shot.expect) {
    if (text.includes(needle)) console.log('  ok  shot ' + shot.n + ' shows "' + needle + '"');
    else { console.log('FAIL  shot ' + shot.n + ' missing "' + needle + '"'); failures++; }
  }

  let quality = 88, buf = null;
  for (;;) {
    const cap = await cdp('Page.captureScreenshot', { format: 'jpeg', quality, captureBeyondViewport: false });
    buf = Buffer.from(cap.result.data, 'base64');
    if (buf.length <= MAX_BYTES || quality <= 40) break;
    quality -= 12;
  }
  writeFileSync(join(shotsDir, shot.file), buf);
  console.log('shot ' + shot.n + ' -> screenshots/' + shot.file + ' (' + buf.length + ' bytes, q' + quality + ')');
  if (buf.length > MAX_BYTES) { console.log('FAIL shot ' + shot.n + ' over 256 KiB'); failures++; }
}

ws.close();
chrome.kill();
server.close();
console.log(failures ? failures + ' CAPTURE FAILURES' : 'ALL CAPTURES OK');
process.exit(failures ? 1 : 0);
