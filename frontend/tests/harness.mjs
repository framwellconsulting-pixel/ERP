// Starts the real server with its own temporary demo database, and opens it in a headless Chrome of its own,
// without any npm package. Used by check.mjs. Build the screens first: npm run build
//   const b = await launch();
//   const p = await b.login('Manager');      // a role from ROLE_NAMES in shared/plant.js; each has its own cookies, all share one server
//   await p.go('/purchases/bom')             // opens a page inside the app and waits until it has loaded
//   await p.ev(`expression`)                 // runs in the page and returns the value
//   await p.until(`expression`)              // waits until it is true
//   await p.api('/qc'); await p.api('/receipts', {...})   // asks the server (or posts to it) as this login
//   await p.press('Save as draft', '#doc-form', 2)        // real mouse click on the button with this text
//   await p.drag(selector, 200, 80)          // presses, moves by that many pixels, lets go
//   await p.mouse(selector, 2)               // real mouse click; 2 = double-click.  p.click(selector) = plain click
//   await p.enter(selector)                  // the Enter key in that field
//   await p.fill(selector, value); await p.upload(selector, file); await p.size(390, 844); await p.shot('file.png')
//   await p.network('off'); await p.reload(); await b.restart()   // broken connections, see below
//   await p.printedPages()                   // how many sheets the page prints on
//   p.errors = console errors, p.dialogs = confirm/alert texts (always accepted)
//   await b.close();                         // always, in a finally block
// Chrome elsewhere than the default folder: set CHROME to its full path.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '../..');
const CHROME = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ timeoutMs = 150000 } = {}) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'erp-check-'));
  const startServer = (port) => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'backend/server.js')],
    { env: { ...process.env, PORT: port, HOST: '127.0.0.1', ERP_DEMO: '1', ERP_DATA_DIR: path.join(work, 'data') }, stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = (started) => new Promise((resolve, reject) => {
    started.stdout.on('data', (d) => { const m = String(d).match(/http:\/\/\S+/); if (m) resolve(m[0]); });
    started.once('exit', () => reject(new Error('The server stopped')));
  });
  let server = startServer('0');
  const url = await ready(server);
  const profile = path.join(work, 'chrome');
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-gpu', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = setTimeout(() => { console.log(`Stopped: took longer than ${timeoutMs / 1000} s`); process.exit(1); }, timeoutMs);
  process.on('exit', () => { chrome.kill(); server.kill(); });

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

  async function page() {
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
    // React listens to the browser's own setter, so the value is set the way typing does it.
    p.fill = (sel, value) => p.ev(`{ const e = ${el(sel)}; const proto = { SELECT: HTMLSelectElement, TEXTAREA: HTMLTextAreaElement }[e.tagName] || HTMLInputElement;
      Object.getOwnPropertyDescriptor(proto.prototype, 'value').set.call(e, ${JSON.stringify(String(value))});
      e.dispatchEvent(new Event(e.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); }`);
    p.api = (address, body) => p.ev(`fetch('/api${address}', ${body ? `{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: ${JSON.stringify(JSON.stringify(body))} }` : '{}'})
      .then(async (r) => { const data = await r.json(); if (!r.ok) throw new Error(data.error); return data; })`);
    // Settled: nothing is loading and the page has not changed for a moment.
    p.settled = async () => {
      for (let last = null, same = 0, end = Date.now() + 15000; Date.now() < end; await sleep(60)) {
        const now = await p.ev(`window.requestsRunning || document.querySelector('#main-content')?.dataset.path !== location.pathname ? '' : (document.querySelector('#main-content')?.innerHTML || '') + (document.querySelector('#modal-body')?.innerHTML || '')`);
        same = now && now === last && !now.includes('role="status">Loading') ? same + 1 : 0;
        if (same === 3) return;
        last = now;
      }
      throw new Error('The page never finished loading');
    };
    p.go = async (address) => {
      await p.ev(`history.pushState({ key: String(Math.random()) }, '', ${JSON.stringify(address)}); window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }))`);
      await p.settled();
    };
    p.mouse = async (sel, clicks = 1) => {
      const { x, y } = await p.ev(`(() => { const e = ${el(sel)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (let n = 1; n <= clicks; n += 1) {
        if (n > 1) await sleep(120); // a person's double-click: by then the first click may have saved and closed the window
        for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: n });
      }
    };
    p.press = async (text, scope = 'body', clicks = 1) => {
      await p.ev(`{ document.querySelectorAll('[data-press]').forEach((e) => e.removeAttribute('data-press'));
        const found = [...${el(scope)}.querySelectorAll('button')].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}) && !e.disabled);
        if (!found) throw new Error('No button "' + ${JSON.stringify(text)} + '" in ' + ${JSON.stringify(scope)});
        found.setAttribute('data-press', ''); }`);
      await p.mouse('[data-press]', clicks);
    };
    // Enter in a field, the way a keyboard sends it.
    p.enter = async (sel) => {
      await p.ev(`${el(sel)}.focus()`);
      for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' && { text: '\r' }) });
    };
    p.drag = async (sel, dx, dy) => {
      const { x, y } = await p.ev(`(() => { const e = ${el(sel)}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      const at = (type, f) => cdp('Input.dispatchMouseEvent', { type, x: x + dx * f, y: y + dy * f, button: 'left', buttons: 1, clickCount: 1 });
      await at('mousePressed', 0);
      for (const f of [0.3, 0.7, 1]) await at('mouseMoved', f);
      await at('mouseReleased', 1);
    };
    p.upload = async (sel, file) => {
      const { root } = await cdp('DOM.getDocument');
      const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector: sel });
      await cdp('DOM.setFileInputFiles', { nodeId, files: [path.resolve(file)] });
    };
    // 'ok' | 'off' no connection | 'unanswered' the server gets a save, but its answer never arrives | a number: every save takes that many ms longer
    p.network = (kind) => p.ev(`{ window.realFetch ||= window.fetch; const real = window.realFetch; const kind = ${JSON.stringify(kind)};
      window.fetch = kind === 'ok' ? real : async (address, options) => {
        const isSave = options?.method === 'POST';
        if (kind === 'off') throw new TypeError('Failed to fetch');
        if (isSave && typeof kind === 'number') await new Promise((r) => { setTimeout(r, kind); });
        const res = await real(address, options);
        if (kind === 'unanswered') { if (isSave) window.lostAnswers = (window.lostAnswers || 0) + 1; throw new TypeError('Failed to fetch'); }
        return res;
      }; }`);
    p.reload = async () => { await cdp('Page.reload'); await sleep(300); await p.until(`document.querySelector('#main-content h2, #login-form')`); await p.settled(); };
    p.size = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 700 });
    p.pdf = async (file) => fs.writeFileSync(file, Buffer.from((await cdp('Page.printToPDF')).data, 'base64'));
    p.printedPages = async () => {
      const pdf = Buffer.from((await cdp('Page.printToPDF')).data, 'base64').toString('latin1');
      return pdf.match(/\/Type\s*\/Page[^s]/g).length;
    };
    p.shot = async (file) => fs.writeFileSync(file, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'));

    await p.size(1360, 900);
    await cdp('Page.navigate', { url });
    return p;
  }

  return {
    page,
    dataDir: path.join(work, 'data'),
    /** Kills the server the hard way, waits, and starts it again at the same address. */
    async restart(downMs = 0) {
      const gone = new Promise((r) => { server.once('exit', r); });
      server.kill('SIGKILL');
      await gone;
      await sleep(downMs);
      server = startServer(new URL(url).port);
      await ready(server);
    },
    async login(role) {
      const p = await page();
      await p.until(`document.querySelector('[data-demo-role]')`);
      await p.ev(`{ const send = window.fetch; window.requestsRunning = 0;
        window.fetch = (...a) => { window.requestsRunning += 1; return send(...a).finally(() => { window.requestsRunning -= 1; }); }; }`);
      await p.click(`[data-demo-role="${role}"]`);
      await p.click('#login-form button[type=submit]');
      await p.until(`document.querySelector('#main-content h2')`);
      await p.settled();
      return p;
    },
    async close() {
      clearTimeout(watchdog);
      await send('Browser.close').catch(() => {});
      server.kill();
      await sleep(300);
      try { fs.rmSync(work, { recursive: true, force: true }); } catch (_) { /* Chrome may still hold a file */ }
    }
  };
}
