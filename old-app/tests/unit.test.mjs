import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadAppUtils() {
  const noop = () => {};
  const makeEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    addEventListener: noop,
    appendChild: noop
  });
  const windowShim = {};
  const ctx = vm.createContext({
    window: windowShim,
    document: {
      getElementById: makeEl,
      querySelectorAll: () => [],
      createElement: makeEl,
      addEventListener: noop
    },
    sessionStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    console,
    setTimeout
  });
  vm.runInContext(fs.readFileSync(path.join(projectRoot, 'js', 'app.js'), 'utf8'), ctx);
  return windowShim.App;
}

test('App.formatINR formats Indian Rupee values accurately', () => {
  const App = loadAppUtils();
  assert.equal(App.formatINR(48500), '₹ 48,500');
  assert.equal(App.formatINR(0), '₹ 0');
});

test('App.formatNum formats decimal quantities accurately', () => {
  const App = loadAppUtils();
  assert.equal(App.formatNum(19.654, 2), '19.65');
  assert.equal(App.formatNum(90, 1), '90.0');
});

test('App.esc escapes HTML special characters', () => {
  const App = loadAppUtils();
  assert.equal(App.esc('<script>"alert"</script>'), '&lt;script&gt;&quot;alert&quot;&lt;/script&gt;');
});
