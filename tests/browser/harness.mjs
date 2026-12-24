// Opens the built app (dist/) in a headless Chrome of its own, without any npm package. Used by check.mjs.
//   const b = await launch();
//   const p = await b.login('Manager');      // 'Manager' | 'QC' | 'Operator'; every login has its own empty storage and fresh demo
//   await p.ev(`expression`)                 // runs in the page (window.DB and window.App are there) and returns the value
//   await p.until(`expression`)              // waits until it is true
//   await p.mouse(selector, 2)               // real mouse click; 2 = double-click.  p.click(selector) = plain click
//   await p.fill(selector, value); await p.upload(selector, file); await p.size(390, 844); await p.shot('file.png')
//   p.errors = console errors, p.dialogs = confirm/alert texts (always accepted)
//   await b.close();                         // always, in a finally block
// Chrome elsewhere than the default folder: set CHROME to its full path. Needs internet once per run, for sql.js.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const DB_KEY = 'petrochem_erp_db_v2';
const ROOT = path.resolve(import.meta.dirname, '../../dist');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ timeoutMs = 90000 } = {}) {
  const server = http.createServer((req, res) => {
    const file = path.join(ROOT, req.url === '/' ? 'index.html' : req.url.split('?')[0]);
    fs.readFile(file, (err, data) => {
      res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(file)] || 'text/plain' });
      res.end(err ? '' : data);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = setTimeout(() => { console.log(`Stopped: took longer than ${timeoutMs / 1000} s`); process.exit(1); }, timeoutMs);
  process.on('exit', () => chrome.kill());

  const wsUrl = await new Promise((resolve) => {
    let out = '';
    chrome.stderr.on('data', (d) => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0;
  const waiting = new Map();
  const pages = new Map();
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    id += 1;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      const w = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) w.reject(new Error(msg.error.message)); else w.resolve(msg.result);
      return;
    }
    const p = pages.get(msg.sessionId);
    if (!p) return;
    if (msg.method === 'Runtime.exceptionThrown') p.errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') p.errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    if (msg.method === 'Page.javascriptDialogOpening') {
      p.dialogs.push(msg.params.message);
      send('Page.handleJavaScriptDialog', { accept: true }, msg.sessionId).catch(() => {});
    }
  };

  // saved: text to put in the browser's storage before the app starts (null = nothing, so the app builds its demo)
  async function page(saved = null) {
    const { browserContextId } = await send('Target.createBrowserContext');
    const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const cdp = (method, params) => send(method, params, sessionId);
    const p = { errors: [], dialogs: [] };
    pages.set(sessionId, p);
    await Promise.all(['Page.enable', 'Runtime.enable', 'DOM.enable'].map((m) => cdp(m)));

    p.ev = async (expression) => {
      const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    p.until = async (expression, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
        try { if (await p.ev(`Boolean(${expression})`)) return; } catch (_) { /* page is still loading */ }
      }
      throw new Error(`Never true: ${expression}`);
    };
    const el = (sel) => `(document.querySelector(${JSON.stringify(sel)}) || (() => { throw new Error('Not on the page: ' + ${JSON.stringify(sel)}); })())`;
    p.click = (sel) => p.ev(`${el(sel)}.click()`);
    p.text = (sel) => p.ev(`${el(sel)}.innerText`);
    p.fill = (sel, value) => p.ev(`{ const e = ${el(sel)}; e.value = ${JSON.stringify(String(value))};
      e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }`);
    p.mouse = async (sel, clicks = 1) => {
      const { x, y } = await p.ev(`(() => { const e = ${el(sel)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (let n = 1; n <= clicks; n += 1) {
        for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n });
      }
    };
    p.upload = async (sel, file) => {
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
      await cdp('DOM.setFileInputFiles', { nodeId, files: [path.resolve(file)] });
    };
    p.size = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    p.shot = async (file) => fs.writeFileSync(file, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    await p.size(1360, 900);
    if (saved !== null) {
      await cdp('Page.addScriptToEvaluateOnNewDocument', {
        source: `if (location.href !== 'about:blank' && !sessionStorage.seeded) { sessionStorage.seeded = 1; localStorage.setItem('${DB_KEY}', ${JSON.stringify(saved)}); }`
      });
    }
    await cdp('Page.navigate', { url });
    return p;
  }

  return {
    page,
    async login(role) {
      const p = await page();
      await p.until(`window.DB && document.querySelector('#app-loading').classList.contains('hidden')`, 45000);
      await p.click(`[data-demo-role="${role}"]`);
      await p.click('#login-form button[type=submit]');
      await p.until(`document.querySelector('#main-content h2')`);
      return p;
    },
    async close() {
      clearTimeout(watchdog);
      await send('Browser.close').catch(() => {});
      server.close();
      await sleep(300);
      try { fs.rmSync(profile, { recursive: true, force: true }); } catch (_) { /* Chrome may still hold a file */ }
    }
  };
}
