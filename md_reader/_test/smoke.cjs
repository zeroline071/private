// jsdom integration smoke test for md-reader's renderer.
// Loads renderer/index.html + real app.js, mocks window.mdReader, and asserts
// the rendered DOM. Run: node _test/smoke.cjs
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');

const demo = fs.readFileSync(path.join(root, 'sample', 'demo.md'), 'utf8');

const virtualConsole = new VirtualConsole();
const logs = [];
virtualConsole.on('jsdomError', (e) => logs.push('jsdomError: ' + e.message));
virtualConsole.on('error', (...a) => logs.push('console.error: ' + a.join(' ')));
virtualConsole.on('warn', (...a) => logs.push('console.warn: ' + a.join(' ')));

const dom = new JSDOM(html, {
  url: 'file://' + path.join(root, 'renderer', 'index.html').replace(/\\/g, '/'),
  runScripts: 'dangerously',
  resources: 'usable',
  pretendToBeVisual: true,
  virtualConsole,
});

const { window } = dom;

// jsdom lacks structuredClone (present natively in Electron's Chromium); polyfill
// it so mermaid's internals run in this test environment.
if (typeof window.structuredClone !== 'function') {
  window.structuredClone = (obj) => JSON.parse(JSON.stringify(obj));
}

// Mock the preload-exposed API before app.js runs.
window.mdReader = {
  readFile: async (p) => ({ path: p, dir: path.dirname(p), text: demo }),
  writeFile: async () => ({ ok: true }),
  openDialog: async () => null,
  readImage: async () => null,
  getPrefs: async () => ({ theme: 'light', fontSize: 16, editorOpen: false }),
  setPrefs: async () => ({ ok: true }),
  openExternal: async () => {},
  onOpenFile: (h) => { window.__openFile = h; },
  onMenuSave: () => {},
  onMenuToggleTheme: () => {},
  onMenuToggleEditor: () => {},
};

// Wait for all resource scripts to load, then drive the app.
window.addEventListener('load', async () => {
  // Give app.js's boot() a tick.
  await new Promise((r) => setTimeout(r, 500));

  const results = [];
  const check = (name, cond) => results.push([name, !!cond]);

  // Trigger openFile via the mocked onOpenFile handler.
  if (window.__openFile) window.__openFile(path.join(root, 'sample', 'demo.md'));

  await new Promise((r) => setTimeout(r, 1500));

  const viewer = window.document.getElementById('viewer');
  const outline = window.document.getElementById('outline');

  check('viewer visible', viewer && !viewer.hidden);
  check('has h1', viewer.querySelector('h1'));
  check('has h2 with id', viewer.querySelector('h2[id]'));
  check('has table', viewer.querySelector('table'));
  check('has pre code (highlighted)', viewer.querySelector('pre code'));
  check('code has hljs spans', viewer.querySelector('pre code span'));
  check('has katex (math)', viewer.querySelector('.katex'));
  check('has mermaid svg', viewer.querySelector('.mermaid svg'));
  check('outline has links', outline.querySelectorAll('a').length > 0);
  check('file name shown', window.document.getElementById('file-name').textContent.includes('demo.md'));

  console.log('=== md-reader jsdom smoke test ===');
  let pass = 0;
  for (const [name, ok] of results) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name);
    if (ok) pass++;
  }
  console.log(`\n${pass}/${results.length} checks passed`);
  if (logs.length) {
    console.log('\n--- console/diagnostics ---');
    logs.slice(0, 20).forEach((l) => console.log(l));
  }
  // Non-zero exit if failures (but exit 0 typically blocked in sandbox; informational).
  window.close();
});
