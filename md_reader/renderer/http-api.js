// md-reader — HTTP API shim.
// Defines window.mdReader with the same shape the app expects, but backed by
// HTTP calls to the local server (no Electron/preload needed). This lets the
// renderer run unchanged in a normal browser window.
(() => {
  'use strict';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = '.md,.markdown,text/markdown';
  fileInput.style.display = 'none';
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(fileInput));

  /** Resolve a File object to { name, path?, text } via the File System API. */
  function fileToResult(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        // Some Chromium builds expose file.path (absolute). Fall back to name.
        const absPath = file.path || file.name;
        const dir = absPath && absPath.includes('\\') ? absPath.slice(0, absPath.lastIndexOf('\\'))
          : absPath && absPath.includes('/') ? absPath.slice(0, absPath.lastIndexOf('/')) : '';
        resolve({ path: absPath, dir: dir, text: String(reader.result) });
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file, 'utf-8');
    });
  }

  let pendingResolve = null;
  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (pendingResolve && file) {
      fileToResult(file).then((r) => { pendingResolve(r); pendingResolve = null; });
      fileInput.value = '';
    }
  });

  window.mdReader = {
    _lastDir: '',

    async readFile(filePath) {
      const resp = await fetch('/api/read?path=' + encodeURIComponent(filePath));
      if (!resp.ok) { const e = await resp.json().catch(() => ({})); throw new Error(e.error || ('HTTP ' + resp.status)); }
      const data = await resp.json();
      this._lastDir = data.dir || '';
      return data;
    },

    async writeFile(filePath, content) {
      const resp = await fetch('/api/save', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ path: filePath, content }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || data.error) throw new Error(data.error || ('HTTP ' + resp.status));
      return data;
    },

    // Open a file via <input type=file>; resolves { path, dir } or null.
    openDialog() {
      return new Promise((resolve) => {
        pendingResolve = (result) => resolve({ path: result.path, dir: result.dir, text: result.text });
        fileInput.value = '';
        fileInput.click();
      });
    },

    async readImage(filePath) {
      // Return a URL the <img> can load directly through the server.
      if (!filePath) return null;
      return { dataUrl: '/api/image?path=' + encodeURIComponent(filePath) };
    },

    async listDir(dirPath) {
      const resp = await fetch('/api/list?path=' + encodeURIComponent(dirPath));
      const data = await resp.json().catch(() => ({}));
      if (data.error) throw new Error(data.error);
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      return data;
    },

    async getRoots() {
      try {
        const r = await fetch('/api/roots');
        return await r.json();
      } catch { return { roots: [] }; }
    },

    async pickFolder() {
      try {
        const r = await fetch('/api/pick-folder');
        const data = await r.json();
        return data.path || null;
      } catch { return null; }
    },

    async getPrefs() {
      try {
        const r = await fetch('/api/prefs');
        return await r.json();
      } catch { return { theme: 'light', fontSize: 16, editorOpen: false }; }
    },

    async setPrefs(prefs) {
      try {
        await fetch('/api/prefs', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(prefs) });
      } catch { /* ignore */ }
      return { ok: true };
    },

    openExternal(url) { window.open(url, '_blank', 'noopener'); },

    onOpenFile() { /* server pushes initial file via query; unused here */ },
    onMenuSave() {},
    onMenuToggleTheme() {},
    onMenuToggleEditor() {},
  };
})();
