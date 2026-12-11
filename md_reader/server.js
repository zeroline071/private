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
/** Unique per server start; used to bust the browser cache for assets. */
const BUILD_ID = String(Date.now());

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
    let data = await fsp.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    // Inject a per-start build id into the HTML so every asset URL busts cache.
    if (ext === '.html') {
      data = data.toString('utf8')
        .replace(/(href|src)="([^"?]+\.(?:css|js))"/g, (m, attr, url2) => attr + '="' + url2 + '?v=' + BUILD_ID + '"');
      data = Buffer.from(data, 'utf8');
    }
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store, no-cache, must-revalidate',
      'pragma': 'no-cache',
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
    if (p === '/api/roots') {
      // Quick-start roots: drives + common folders.
      const roots = [];
      try {
        const home = os.homedir();
        roots.push({ name: '🏠 主目录', path: home });
        const desktop = path.join(home, 'Desktop');
        if (fs.existsSync(desktop)) roots.push({ name: '🖥️ 桌面', path: desktop });
        const docs = path.join(home, 'Documents');
        if (fs.existsSync(docs)) roots.push({ name: '📄 文档', path: docs });
        const downloads = path.join(home, 'Downloads');
        if (fs.existsSync(downloads)) roots.push({ name: '⬇️ 下载', path: downloads });
      } catch { /* ignore */ }
      // Drive letters A-Z that exist.
      for (let c = 65; c <= 90; c++) {
        const drive = String.fromCharCode(c) + ':\\';
        try { if (fs.existsSync(drive)) roots.push({ name: '💽 ' + drive, path: drive }); } catch { /* ignore */ }
      }
      sendJson(res, 200, { roots });
      return;
    }
    if (p === '/api/pick-folder') {
      // Show a native folder picker on the host via PowerShell and return the
      // chosen absolute path. Blocks until the user picks or cancels.
      const folderPath = await pickFolderNative();
      sendJson(res, 200, { path: folderPath || null });
      return;
    }
    if (p === '/api/list') {
      // GET /api/list?path=...  -> directory listing (dirs + files, names only)
      const dirPath = url.searchParams.get('path') || '';
      if (!dirPath) { sendJson(res, 400, { error: 'path required' }); return; }
      try {
        const entries = await fsp.readdir(dirPath, { withFileTypes: true });
        const dirs = [];
        const files = [];
        for (const ent of entries) {
          const full = path.join(dirPath, ent.name);
          // Hide a few noisy system entries, but keep dot-folders like .ic_all
          // (Explorer-style hidden files are shown, just dimmed in the UI).
          if (ent.name === '$RECYCLE.BIN' || ent.name === 'System Volume Information') continue;
          if (ent.isDirectory()) dirs.push({ name: ent.name, path: full, hidden: ent.name.startsWith('.') });
          else if (ent.isFile()) {
            let size = 0;
            try { size = (await fsp.stat(full)).size; } catch { /* ignore */ }
            files.push({ name: ent.name, path: full, size, ext: path.extname(ent.name).slice(1).toLowerCase(), hidden: ent.name.startsWith('.') });
          }
        }
        dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
        files.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
        const parent = path.dirname(dirPath);
        sendJson(res, 200, {
          path: dirPath,
          parent: parent && parent !== dirPath ? parent : null,
          dirs,
          files,
        });
      } catch (e) {
        const code = e && e.code;
        let msg = String((e && e.message) || e);
        if (code === 'ENOENT') msg = '文件夹不存在或无法访问：' + dirPath;
        else if (code === 'EACCES' || code === 'EPERM') msg = '没有权限访问该文件夹：' + dirPath;
        sendJson(res, 200, { error: msg, path: dirPath, dirs: [], files: [], parent: null });
      }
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

/**
 * Show a native folder-selection dialog on the host machine and resolve with
 * the chosen absolute path (or null if cancelled). Uses PowerShell + WinForms
 * on Windows; returns null on other platforms.
 * @returns {Promise<string | null>}
 */
function pickFolderNative() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    const ps = [
      'Add-Type -AssemblyName System.Windows.Forms | Out-Null;',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog;',
      "$d.Description = '选择要浏览的文件夹';",
      "$d.ShowNewFolderButton = $true;",
      'if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }',
    ].join(' ');
    let out = '';
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => resolve(null));
    child.on('close', () => {
      const trimmed = out.trim();
      resolve(trimmed || null);
    });
  });
}

/** Locate an available Edge/Chrome executable. */
function findBrowser() {  const candidates = [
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
const PID_FILE = path.join(os.tmpdir(), 'md-reader-server.pid');

/** Kill a previous md-reader server recorded in the PID file (if any). */
function killPreviousServer() {
  try {
    if (!fs.existsSync(PID_FILE)) return;
    const oldPid = parseInt(fs.readFileSync(PID_FILE, 'utf8').trim(), 10);
    if (oldPid && oldPid !== process.pid) {
      try { process.kill(oldPid, 'SIGTERM'); } catch { /* already gone */ }
    }
  } catch { /* ignore */ }
}

/** Record our PID so the next launch can replace us. */
function writePidFile(port) {
  try { fs.writeFileSync(PID_FILE, String(process.pid), 'utf8'); } catch { /* ignore */ }
}

/**
 * Try to listen on a port; resolves true on success, false on EADDRINUSE.
 * Rejects on other errors.
 */
function tryListen(port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      if (err && err.code === 'EADDRINUSE') resolve(false);
      else reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(true);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });
}

/** Pick the first free port starting at `base`. */
async function listenOnFreePort(base) {
  for (let i = 0; i < 30; i++) {
    const port = base + i;
    try {
      const ok = await tryListen(port);
      if (ok) return port;
    } catch (e) {
      // unexpected error, keep trying next port
    }
  }
  throw new Error('no free port found');
}

(async () => {
  killPreviousServer();
  // Small wait to let a killed previous process release the port.
  await new Promise((r) => setTimeout(r, 350));

  let port;
  try {
    port = await listenOnFreePort(PORT);
  } catch (e) {
    console.error('md-reader: failed to start server:', e.message);
    process.exit(1);
  }

  writePidFile(port);
  const filePath = process.argv[2] ? path.resolve(process.argv[2]) : '';
  process.env.MD_READER_FILE = filePath;
  console.log(`md-reader server on http://127.0.0.1:${port}/ (build ${BUILD_ID})`);
  if (process.env.MD_READER_NO_BROWSER === '1') return;
  const ok = launchAppWindow(port, filePath);
  if (!ok) console.log(`请用浏览器打开: http://127.0.0.1:${port}/`);
})();
