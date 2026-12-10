// md-reader — local server.
// Serves the renderer, provides file read/save APIs over HTTP, and opens the
// page in a borderless Edge/Chrome app window. This avoids Electron entirely.
const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { URL } = require('url');

const ROOT = __dirname;
const RENDERER = path.join(ROOT, 'renderer');
const PORT = Number(process.env.MD_READER_PORT) || 38999; // fixed default port

/** MIME types for static serving. */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
};

/** Send a JSON response. */
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

/** Read a request body to string. */
function readBody(req, limit = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (c) => {
      total += c.length;
      if (total > limit) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Serve a file from the renderer directory (path-traversal safe). */
async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(RENDERER, rel);
  if (!filePath.startsWith(RENDERER)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  try {
    const data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('not found: ' + rel);
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;

    // ---- API ----
    if (p === '/api/open-dialog') {
      // The browser cannot open a native dialog without a file input; the
      // renderer uses <input type=file> instead, so this is a no-op hint.
      sendJson(res, 200, { useFileInput: true });
      return;
    }
    if (p === '/api/read') {
      // GET /api/read?path=...  (used when launched with a file path)
      const filePath = url.searchParams.get('path');
      if (!filePath) { sendJson(res, 400, { error: 'path required' }); return; }
      try {
        const text = await fsp.readFile(filePath, 'utf8');
        sendJson(res, 200, { path: filePath, dir: path.dirname(filePath), text });
      } catch (e) {
        sendJson(res, 404, { error: String(e.message || e) });
      }
      return;
    }
    if (p === '/api/save' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      if (!body.path || typeof body.content !== 'string') { sendJson(res, 400, { error: 'path+content required' }); return; }
      try {
        await fsp.writeFile(body.path, body.content, 'utf8');
        sendJson(res, 200, { ok: true });
      } catch (e) {
        sendJson(res, 500, { error: String(e.message || e) });
      }
      return;
    }
    if (p === '/api/image') {
      const filePath = url.searchParams.get('path');
      if (!filePath) { sendJson(res, 400, { error: 'path required' }); return; }
      try {
        const data = await fsp.readFile(filePath);
        const ext = path.extname(filePath).slice(1).toLowerCase();
        const mime = MIME['.' + ext] || 'application/octet-stream';
        res.writeHead(200, { 'content-type': mime, 'cache-control': 'no-cache' });
        res.end(data);
      } catch {
        res.writeHead(404); res.end();
      }
      return;
    }
    if (p === '/api/initial-file') {
      const filePath = process.env.MD_READER_FILE || '';
      sendJson(res, 200, { path: filePath });
      return;
    }
    if (p === '/api/prefs' && req.method === 'GET') {
      sendJson(res, 200, readPrefs());
      return;
    }
    if (p === '/api/prefs' && req.method === 'POST') {
      const prefs = JSON.parse((await readBody(req)) || '{}');
      writePrefs(prefs);
      sendJson(res, 200, { ok: true });
      return;
    }
    if (p === '/api/shutdown') {
      sendJson(res, 200, { ok: true });
      setTimeout(() => process.exit(0), 100);
      return;
    }

    // ---- static ----
    if (req.method === 'GET' || req.method === 'HEAD') {
      await serveStatic(req, res, p);
      return;
    }
    res.writeHead(405); res.end();
  } catch (e) {
    try { sendJson(res, 500, { error: String(e.message || e) }); } catch { /* ignore */ }
  }
});

// ---- preferences (persisted beside the app) ----
const PREFS_FILE = path.join(os.homedir(), '.md-reader-prefs.json');
function readPrefs() {
  try { return JSON.parse(fs.readFileSync(PREFS_FILE, 'utf8')); }
  catch { return { theme: 'light', fontSize: 16, editorOpen: false }; }
}
function writePrefs(prefs) {
  try { fs.writeFileSync(PREFS_FILE, JSON.stringify(prefs, null, 2), 'utf8'); } catch { /* ignore */ }
}

/** Locate an available Edge/Chrome executable. */
function findBrowser() {
  const candidates = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
  ];
  for (const c of candidates) { if (fs.existsSync(c)) return c; }
  return null;
}

/** Launch the app window in a dedicated browser profile (no address bar). */
function launchAppWindow(port, filePath) {
  const browser = findBrowser();
  const url = `http://127.0.0.1:${port}/` + (filePath ? '?path=' + encodeURIComponent(filePath) : '');
  if (!browser) {
    // Fall back to the default browser.
    console.log('未找到 Edge/Chrome，请手动打开：' + url);
    return false;
  }
  const profileDir = path.join(os.tmpdir(), 'md-reader-edge-profile');
  const args = [
    `--app=${url}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1200,900',
    '--no-first-run',
    '--no-default-browser-check',
  ];
  // Detached: the app window lives independently of this server process.
  const child = spawn(browser, args, { detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

// ---- start ----
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    // A server is already running on this port: just open a window to it,
    // passing the requested file (if any) via the query string.
    const filePath = process.argv[2] ? path.resolve(process.argv[2]) : '';
    console.log('md-reader already running; opening window.');
    launchAppWindow(PORT, filePath);
    setTimeout(() => process.exit(0), 500);
  } else {
    console.error('md-reader server error:', err);
    process.exit(1);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  const port = server.address().port;
  const filePath = process.argv[2] ? path.resolve(process.argv[2]) : '';
  // Expose the initial file to the renderer.
  process.env.MD_READER_FILE = filePath;
  console.log(`md-reader server on http://127.0.0.1:${port}/`);
  if (process.env.MD_READER_NO_BROWSER === '1') return;
  const ok = launchAppWindow(port, filePath);
  if (!ok) console.log(`请用浏览器打开: http://127.0.0.1:${port}/`);
});
