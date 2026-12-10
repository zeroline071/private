// jsdom over real HTTP: loads the app from the running server and verifies the
// rendered DOM. Usage: node _test/http-smoke.cjs <baseUrl> <demoPath>
const { JSDOM, VirtualConsole } = require('jsdom');

const baseUrl = process.argv[2] || 'http://127.0.0.1:38999/';
const demoPath = process.argv[3] || 'D:\\dsh\\md_reader\\sample\\demo.md';

const url = baseUrl + '?path=' + encodeURIComponent(demoPath);

const virtualConsole = new VirtualConsole();
const logs = [];
virtualConsole.on('jsdomError', (e) => logs.push('jsdomError: ' + e.message));
virtualConsole.on('error', (...a) => logs.push('console.error: ' + a.join(' ')));
virtualConsole.on('warn', (...a) => logs.push('console.warn: ' + a.join(' ')));

(async () => {
  const dom = await JSDOM.fromURL(url, {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  if (typeof window.structuredClone !== 'function') {
    window.structuredClone = (o) => JSON.parse(JSON.stringify(o));
  }
  // jsdom lacks fetch; provide one using Node's global fetch (Node 18+).
  if (typeof window.fetch !== 'function') {
    window.fetch = (u, opt) => {
      const abs = new URL(u, url).toString();
      return fetch(abs, opt);
    };
  }

  await new Promise((r) => window.addEventListener('load', r, { once: true }));
  await new Promise((r) => setTimeout(r, 2500));

  const doc = window.document;
  const viewer = doc.getElementById('viewer');
  const outline = doc.getElementById('outline');
  const results = [];
  const check = (n, c) => results.push([n, !!c]);

  check('viewer visible', viewer && !viewer.hidden);
  check('has h1', viewer.querySelector('h1'));
  check('has h2[id]', viewer.querySelector('h2[id]'));
  check('has table', viewer.querySelector('table'));
  check('has code block', viewer.querySelector('pre code'));
  check('code highlighted', viewer.querySelector('pre code span'));
  check('has katex', viewer.querySelector('.katex'));
  check('has mermaid svg', viewer.querySelector('.mermaid svg'));
  check('outline links', outline.querySelectorAll('a').length > 0);
  check('file name', doc.getElementById('file-name').textContent.includes('demo.md'));

  console.log('=== md-reader HTTP smoke test ===');
  let pass = 0;
  for (const [n, ok] of results) { console.log((ok ? 'PASS ' : 'FAIL ') + n); if (ok) pass++; }
  console.log(`\n${pass}/${results.length} checks passed`);
  if (logs.length) { console.log('\n--- diagnostics ---'); logs.slice(0, 15).forEach((l) => console.log(l)); }
  window.close();
  process.exit(0);
})().catch((e) => { console.error('TEST ERROR', e); process.exit(1); });
