// md-reader — renderer logic.
// Renders Markdown (marked), sanitizes (DOMPurify), highlights code (highlight.js
// via ESM import with graceful fallback), renders math (KaTeX) and Mermaid
// diagrams, builds an outline, and manages theme / font size / editor+preview.
/* global marked, DOMPurify, katex, mermaid */

(() => {
  'use strict';

  const api = window.mdReader;

  /** Cached highlight.js instance (ESM), or null if unavailable. */
  let hljs = null;

  /** Current state. */
  const state = {
    filePath: null,
    dir: null,
    originalText: '',
    prefs: { theme: 'light', fontSize: 16, layout: 'render', ratio: 0.5 },
    layout: 'render',     // render | source | split-vertical | split-horizontal
    ratio: 0.5,           // source-pane share in split modes
    dirty: false,
    renderTimer: null,
    // file browser
    rootPath: null,       // tree root directory
    dirPath: null,        // currently browsed directory
    parentPath: null,     // its parent (or null)
    dirs: [],             // subdirectories
    files: [],            // files in current dir
    filter: 'md',         // md | all | custom
    customExts: [],       // for custom filter
    sidebarRatio: 0.55,   // file-browser share of sidebar height
  };

  // ---- element refs -------------------------------------------------------
  const el = {
    body: document.body,
    fileName: document.getElementById('file-name'),
    viewer: document.getElementById('viewer'),
    viewerPane: document.getElementById('viewer-pane'),
    welcome: document.getElementById('welcome'),
    split: document.getElementById('split'),
    editorPane: document.getElementById('editor-pane'),
    sidebar: document.getElementById('sidebar'),
    divider: document.getElementById('divider'),
    editor: document.getElementById('editor'),
    outline: document.getElementById('outline'),
    btnOpen: document.getElementById('btn-open'),
    btnSave: document.getElementById('btn-save'),
    btnLayout: document.getElementById('btn-layout'),
    layoutDropdown: document.getElementById('layout-dropdown'),
    btnTheme: document.getElementById('btn-theme'),
    btnFontUp: document.getElementById('btn-font-up'),
    btnFontDown: document.getElementById('btn-font-down'),
    fontSizeLabel: document.getElementById('font-size-label'),
    welcomeOpen: document.getElementById('welcome-open'),
    hljsLight: document.getElementById('hljs-light'),
    hljsDark: document.getElementById('hljs-dark'),
    // file browser
    fbOpen: document.getElementById('fb-open'),
    fbUp: document.getElementById('fb-up'),
    fbPath: document.getElementById('fb-path'),
    fbFilter: document.getElementById('fb-filter'),
    fbCustom: document.getElementById('fb-custom'),
    fbList: document.getElementById('fb-list'),
    sidebarDivider: document.getElementById('sidebar-divider'),
  };

  // ---- markdown setup -----------------------------------------------------
  const slugCounts = new Map();
  function slugify(text) {
    let base = String(text)
      .trim()
      .toLowerCase()
      .replace(/[\s]+/g, '-')
      .replace(/[^\w\u4e00-\u9fa5-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'section';
    const count = slugCounts.get(base) || 0;
    slugCounts.set(base, count + 1);
    return count === 0 ? base : `${base}-${count}`;
  }

  // Configure marked.
  marked.setOptions({
    gfm: true,
    breaks: false,
    pedantic: false,
  });

  // Use renderer hooks for heading anchors + code blocks. marked v12 exposes
  // `marked.use({ renderer })`; we override heading and code.
  const renderer = {
    heading(text, level) {
      const raw = text.replace(/<[^>]+>/g, '');
      const id = slugify(raw);
      return `<h${level} id="${id}">${text}</h${level}>`;
    },
    code(code, infostring) {
      const lang = (infostring || '').match(/\S*/)[0];
      if (lang === 'mermaid') {
        return `<div class="mermaid">${escapeHtml(code)}</div>`;
      }
      let highlighted;
      if (hljs && lang && hljs.getLanguage(lang)) {
        try {
          highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        } catch { highlighted = escapeHtml(code); }
      } else if (hljs) {
        try {
          highlighted = hljs.highlightAuto(code).value;
        } catch { highlighted = escapeHtml(code); }
      } else {
        highlighted = escapeHtml(code);
      }
      // Split into lines so we can render a gutter with line numbers.
      const lines = highlighted.replace(/\n$/, '').split('\n');
      const gutter = lines.map((_, i) => i + 1).join('\n');
      const label = escapeHtml(lang || 'text');
      const cls = lang ? `language-${lang}` : '';
      // DSH-style code block: banner (language + copy) + numbered body.
      return (
        `<div class="md-code-block" data-code-lang="${label}">` +
          `<div class="md-code-banner">` +
            `<span class="md-code-lang">${label}</span>` +
            `<button type="button" class="md-code-copy" data-copy>复制</button>` +
          `</div>` +
          `<div class="md-code-body">` +
            `<pre class="md-code-gutter" aria-hidden="true">${escapeHtml(gutter)}</pre>` +
            `<pre class="md-code-code"><code class="${cls}">${highlighted.replace(/\n$/, '')}</code></pre>` +
          `</div>` +
        `</div>`
      );
    },
  };
  marked.use({ renderer });

  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  // ---- math placeholder handling -----------------------------------------
  // Protect $$...$$ and $...$ from marked by replacing with tokens, then render
  // with KaTeX after HTML is in the DOM.
  const mathStore = [];
  function protectMath(src) {
    mathStore.length = 0;
    // Block math $$...$$
    let out = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
      const i = mathStore.push({ expr, display: true }) - 1;
      return `@@MATH${i}@@`;
    });
    // Inline math $...$ (avoid currency false-positives: no space right after $)
    out = out.replace(/(^|[^$\\])\$([^\n$]+?)\$(?!\$)/g, (m, pre, expr) => {
      const i = mathStore.push({ expr, display: false }) - 1;
      return `${pre}@@MATH${i}@@`;
    });
    return out;
  }
  function restoreMath(root) {
    if (mathStore.length === 0) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const re = /@@MATH(\d+)@@/g;
      if (!re.test(node.nodeValue)) continue;
      re.lastIndex = 0;
      const frag = document.createDocumentFragment();
      let last = 0;
      let m;
      while ((m = re.exec(node.nodeValue)) !== null) {
        if (m.index > last) frag.appendChild(document.createTextNode(node.nodeValue.slice(last, m.index)));
        const item = mathStore[Number(m[1])];
        const span = document.createElement('span');
        try {
          katex.render(item.expr, span, { displayMode: item.display, throwOnError: false });
        } catch {
          span.textContent = item.expr;
        }
        frag.appendChild(span);
        last = m.index + m[0].length;
      }
      if (last < node.nodeValue.length) frag.appendChild(document.createTextNode(node.nodeValue.slice(last)));
      node.parentNode.replaceChild(frag, node);
    }
  }

  // ---- rendering ----------------------------------------------------------
  async function render() {
    if (!state.filePath) return;
    slugCounts.clear();
    const src = state.dirty ? el.editor.value : state.originalText;
    const protectedSrc = protectMath(src);
    const rawHtml = marked.parse(protectedSrc);
    const clean = DOMPurify.sanitize(rawHtml, {
      ADD_ATTR: ['id', 'class', 'target'],
      // Allow local file: and data: resource URLs (for images), but block
      // javascript: and other active protocols to avoid injection.
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i,
    });
    el.viewer.innerHTML = clean;
    restoreMath(el.viewer);
    await renderMermaid();
    buildOutline();
    attachLinkHandlers();
    rewriteLocalImages();
  }

  async function renderMermaid() {
    if (!window.mermaid) return;
    const blocks = el.viewer.querySelectorAll('.mermaid');
    if (blocks.length === 0) return;
    mermaid.initialize({
      startOnLoad: false,
      theme: state.prefs.theme === 'dark' ? 'dark' : 'default',
      securityLevel: 'loose',
    });
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const code = block.textContent;
      try {
        const { svg } = await mermaid.render(`mmd-${Date.now()}-${i}`, code);
        block.innerHTML = svg;
      } catch (err) {
        block.innerHTML = `<pre class="mermaid-error">Mermaid 渲染失败：${escapeHtml(String(err.message || err))}</pre>`;
      }
    }
  }

  function attachLinkHandlers() {
    el.viewer.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (/^https?:\/\//i.test(href)) {
        a.addEventListener('click', (e) => {
          e.preventDefault();
          api.openExternal(href);
        });
      }
    });
    // Copy buttons on code blocks.
    el.viewer.querySelectorAll('.md-code-copy').forEach((btn) => {
      btn.addEventListener('click', () => {
        const block = btn.closest('.md-code-block');
        const codeEl = block && block.querySelector('.md-code-code code');
        if (!codeEl) return;
        const text = codeEl.textContent;
        const done = () => { btn.textContent = '已复制'; setTimeout(() => { btn.textContent = '复制'; }, 1200); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(done);
        } else {
          const ta = document.createElement('textarea');
          ta.value = text; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); } catch { /* ignore */ }
          document.body.removeChild(ta); done();
        }
      });
    });
  }

  function rewriteLocalImages() {
    if (!state.dir) return;
    el.viewer.querySelectorAll('img[src]').forEach(async (img) => {
      const src = img.getAttribute('src');
      if (/^(https?:|data:|file:)/i.test(src)) return;
      // Resolve a relative image path against the document directory.
      const rel = decodeURI(src).replace(/^\.\//, '');
      const abs = joinPath(state.dir, rel);
      const result = await api.readImage(abs);
      if (result && result.dataUrl) img.src = result.dataUrl;
    });
  }

  function joinPath(dir, rel) {
    const sep = dir.includes('\\') ? '\\' : '/';
    const parts = rel.replace(/\//g, sep);
    return dir.replace(/[\\/]$/, '') + sep + parts;
  }

  // ---- outline ------------------------------------------------------------
  function buildOutline() {
    const headings = el.viewer.querySelectorAll('h1, h2, h3, h4, h5, h6');
    el.outline.innerHTML = '';
    if (headings.length === 0) {
      el.outline.innerHTML = '<div class="empty">（无标题）</div>';
      return;
    }
    headings.forEach((h) => {
      const level = Number(h.tagName[1]);
      const a = document.createElement('a');
      a.href = '#' + h.id;
      a.className = `lvl-${level}`;
      a.textContent = h.textContent;
      a.title = h.textContent;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        h.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setActiveOutline(h.id);
      });
      el.outline.appendChild(a);
    });
    setupScrollSpy();
  }

  let spyObserver = null;
  function setupScrollSpy() {
    if (spyObserver) spyObserver.disconnect();
    if (typeof IntersectionObserver !== 'function') return; // unsupported env
    const headings = Array.from(el.viewer.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    if (headings.length === 0) return;
    // The scroll container is the viewer pane (not #viewer itself).
    spyObserver = new IntersectionObserver((entries) => {
      const visible = entries
        .filter((e) => e.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActiveOutline(visible[0].target.id);
    }, { root: el.viewerPane || null, rootMargin: '0px 0px -75% 0px', threshold: 0 });
    headings.forEach((h) => spyObserver.observe(h));
  }

  function setActiveOutline(id) {
    el.outline.querySelectorAll('a').forEach((a) => {
      a.classList.toggle('active', a.getAttribute('href') === '#' + id);
    });
  }

  // ---- file browser (left panel) -----------------------------------------
  const MD_EXTS = ['md', 'markdown'];

  /** Does a file pass the current filter? */
  function passesFilter(file) {
    if (state.filter === 'all') return true;
    if (state.filter === 'md') return MD_EXTS.includes(file.ext);
    if (state.filter === 'custom') {
      if (state.customExts.length === 0) return true;
      return state.customExts.includes(file.ext);
    }
    return true;
  }

  // ---- tree state: expanded folders -> their loaded children --------------
  // dirCache: absolute path -> { dirs:[], files:[], loaded:true }
  const dirCache = new Map();
  // expandedSet: absolute paths currently expanded
  const expandedSet = new Set();

  /** Load (and cache) a directory's children. */
  async function loadDirChildren(dirPath) {
    if (dirCache.has(dirPath)) return dirCache.get(dirPath);
    try {
      const data = await api.listDir(dirPath);
      const entry = { dirs: data.dirs || [], files: data.files || [], parent: data.parent };
      dirCache.set(dirPath, entry);
      return entry;
    } catch (e) {
      // Cache an empty entry with an error so we don't retry in a loop.
      const entry = { dirs: [], files: [], parent: null, error: String(e.message || e) };
      dirCache.set(dirPath, entry);
      return entry;
    }
  }

  /** Read the current path from the path box and open it as the tree root. */
  async function openRoot(dirPath) {
    try {
      const data = await api.listDir(dirPath);
      el.fbPath.value = data.path || dirPath;
      state.rootPath = data.path || dirPath;
      state.dirPath = state.rootPath;
      dirCache.set(state.rootPath, { dirs: data.dirs || [], files: data.files || [], parent: data.parent });
      expandedSet.clear();
      expandedSet.add(state.rootPath);
      renderTree();
      state.prefs.folder = state.rootPath;
      persistPrefs();
    } catch (error) {
      // Show the error inline in the browser instead of a modal.
      el.fbList.innerHTML = '';
      const err = document.createElement('div');
      err.className = 'fb-empty';
      err.style.color = 'var(--dsw-alias-state-error-primary, #e5484d)';
      err.textContent = error.message || String(error);
      el.fbList.appendChild(err);
    }
  }

  /** Backwards-compatible alias used elsewhere. */
  function browseDir(dirPath) { return openRoot(dirPath); }

  /** Build one row (folder or file) at a given depth. */
  function buildRow(node, kind, depth) {
    const row = document.createElement('div');
    row.className = 'fb-item ' + kind + (kind === 'file' && state.filePath === node.path ? ' active' : '') + (node.hidden ? ' fb-hidden' : '');
    row.style.paddingLeft = (8 + depth * 16) + 'px';
    row.title = node.path;

    let arrow;
    if (kind === 'dir') {
      arrow = document.createElement('span');
      arrow.className = 'fb-arrow';
      arrow.textContent = expandedSet.has(node.path) ? '▾' : '▸';
    } else {
      arrow = document.createElement('span');
      arrow.className = 'fb-arrow fb-arrow-spacer';
    }
    const ico = document.createElement('span');
    ico.className = 'fb-ico';
    const isMd = kind === 'file' && MD_EXTS.includes(node.ext);
    ico.textContent = kind === 'dir' ? (expandedSet.has(node.path) ? '📂' : '📁') : (isMd ? '📝' : '📄');
    const name = document.createElement('span');
    name.className = 'fb-name';
    name.textContent = node.name;

    row.appendChild(arrow);
    row.appendChild(ico);
    row.appendChild(name);

    if (kind === 'dir') {
      row.addEventListener('click', (e) => {
        // Arrow click only toggles; row click toggles too (like Explorer).
        toggleFolder(node.path);
      });
    } else {
      row.addEventListener('click', () => {
        el.fbList.querySelectorAll('.fb-item.file').forEach((n) => n.classList.remove('active'));
        row.classList.add('active');
        openFile(node.path);
      });
    }
    return row;
  }

  /** Toggle a folder's expanded state and (re)render. */
  async function toggleFolder(dirPath) {
    if (expandedSet.has(dirPath)) {
      expandedSet.delete(dirPath);
      renderTree();
    } else {
      expandedSet.add(dirPath);
      renderTree();
      // load lazily then re-render
      try { await loadDirChildren(dirPath); } catch (e) { /* show error inline */ }
      renderTree();
    }
  }

  /** Recursively append children rows for an expanded folder. */
  function appendChildren(container, dirPath, depth) {
    const data = dirCache.get(dirPath);
    if (!data) return;
    if (data.error) {
      const err = document.createElement('div');
      err.className = 'fb-empty';
      err.style.paddingLeft = (8 + depth * 16) + 'px';
      err.style.color = 'var(--dsw-alias-state-error-primary, #e5484d)';
      err.textContent = data.error;
      container.appendChild(err);
      return;
    }
    const visibleFiles = data.files.filter(passesFilter);
    for (const d of data.dirs) {
      container.appendChild(buildRow(d, 'dir', depth));
      if (expandedSet.has(d.path)) {
        appendChildren(container, d.path, depth + 1);
      }
    }
    for (const f of visibleFiles) {
      container.appendChild(buildRow(f, 'file', depth));
    }
    if (data.dirs.length === 0 && visibleFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'fb-empty';
      empty.style.paddingLeft = (8 + depth * 16) + 'px';
      empty.textContent = data.files.length > 0 ? '（当前筛选下无匹配文件）' : '（空文件夹）';
      container.appendChild(empty);
    }
  }

  /** Render the whole tree from the current root. */
  function renderTree() {
    const list = el.fbList;
    list.innerHTML = '';
    if (!state.rootPath) {
      list.innerHTML = '<div class="fb-empty">点右上角 📂 选择文件夹，或粘贴路径回车</div>';
      return;
    }
    const rootData = dirCache.get(state.rootPath);
    if (!rootData) return;
    // Root itself is always expanded; render its children at depth 0.
    appendChildren(list, state.rootPath, 0);
    if (rootData.dirs.length === 0 && rootData.files.filter(passesFilter).length === 0) {
      const empty = document.createElement('div');
      empty.className = 'fb-empty';
      empty.textContent = '（空文件夹）';
      list.appendChild(empty);
    }
  }

  /** Show quick-start roots (drives + common folders) as a flat tree. */
  async function showRoots() {
    const data = await api.getRoots();
    const roots = data.roots || [];
    el.fbList.innerHTML = '';
    state.rootPath = null;
    state.dirPath = null;
    el.fbPath.value = '';
    const label = document.createElement('div');
    label.className = 'fb-empty';
    label.textContent = '选择一个位置打开：';
    el.fbList.appendChild(label);
    for (const r of roots) {
      const item = document.createElement('div');
      item.className = 'fb-item dir';
      item.innerHTML = '<span class="fb-arrow">▸</span><span class="fb-ico"></span><span class="fb-name"></span>';
      item.querySelector('.fb-ico').textContent = (r.name.split(' ')[0] || '📁');
      item.querySelector('.fb-name').textContent = r.name.replace(/^\S+\s*/, '');
      item.title = r.path;
      item.addEventListener('click', () => openRoot(r.path));
      el.fbList.appendChild(item);
    }
  }

  /** Open a native folder picker on the host; fall back to a roots list. */
  async function openFolderPicker() {
    try {
      const picked = await api.pickFolder();
      if (picked) {
        await browseDir(picked);
        return;
      }
      // Cancelled: leave the current listing as-is.
      if (picked === null && api.pickFolder !== undefined) return;
    } catch (e) {
      // ignore, fall through to roots
    }
    await showRoots();
  }

  /** Parse a custom extension list like "c, cpp, .py" -> ['c','cpp','py']. */
  function parseCustomExts(text) {
    return String(text || '')
      .split(/[\s,;]+/)
      .map((s) => s.trim().replace(/^\./, '').toLowerCase())
      .filter(Boolean);
  }

  // ---- file operations ----------------------------------------------------
  /** Apply an already-read { path, dir, text } result to the UI. */
  function applyLoaded(result) {
    state.filePath = result.path;
    state.dir = result.dir;
    state.originalText = result.text;
    state.dirty = false;
    el.editor.value = result.text;
    el.fileName.textContent = result.path || '未命名';
    el.welcome.hidden = true;
    el.split.hidden = false;
    el.btnSave.disabled = false;
    applyLayout();
    render();
    if (el.viewerPane) el.viewerPane.scrollTop = 0;
    // Keep the file browser in sync with the opened file's folder.
    if (result.dir) {
      if (state.rootPath !== result.dir && !dirCache.has(result.dir)) {
        // Open that folder as the new tree root.
        openRoot(result.dir).catch(() => {});
      } else {
        // Folder already known: make sure it's expanded and refresh.
        if (state.rootPath !== result.dir) {
          // Reveal within the current tree if it's a descendant.
          expandAncestors(result.dir);
        }
        renderTree();
      }
    }
  }

  /** Expand every ancestor directory between root and target in the tree. */
  function expandAncestors(targetDir) {
    if (!state.rootPath) return;
    const root = state.rootPath.replace(/[\\/]+$/, '');
    const target = targetDir.replace(/[\\/]+$/, '');
    if (target === root) { expandedSet.add(root); return; }
    if (!target.toLowerCase().startsWith(root.toLowerCase())) return;
    const rel = target.slice(root.length).replace(/^[\\/]+/, '');
    if (!rel) return;
    const parts = rel.split(/[\\/]/);
    let cur = root;
    expandedSet.add(cur);
    let acc = root;
    for (const part of parts) {
      acc = acc + '\\' + part;
      expandedSet.add(acc);
    }
    // Ensure children are loaded for each expanded node.
    let acc2 = root;
    for (const part of parts) {
      loadDirChildren(acc2).catch(() => {});
      acc2 = acc2 + '\\' + part;
    }
    loadDirChildren(acc2).catch(() => {});
  }

  /** Open a file by absolute path, or accept a pre-read { path, dir, text }. */
  async function openFile(target) {
    if (target && typeof target === 'object') {
      applyLoaded(target);
      return;
    }
    try {
      const result = await api.readFile(target);
      applyLoaded(result);
    } catch (error) {
      alert('无法打开文件：\n' + target + '\n\n' + (error.message || error));
    }
  }

  async function saveFile() {
    if (!state.filePath) return;
    try {
      await api.writeFile(state.filePath, el.editor.value);
      state.originalText = el.editor.value;
      state.dirty = false;
      el.fileName.textContent = state.filePath;
      setDirtyIndicator(false);
      await render();
    } catch (error) {
      alert('保存失败：' + (error.message || error));
    }
  }

  // ---- layout (render / source / split) -----------------------------------
  /** Apply the current layout mode + ratio to the split container. */
  function applyLayout() {
    const mode = state.layout;
    el.split.setAttribute('data-mode', mode);
    // Drive pane geometry via a CSS variable consumed by styles.css.
    const pct = (state.ratio * 100).toFixed(2) + '%';
    el.split.style.setProperty('--editor-w', pct);
  }

  /** Set the layout mode and persist it. */
  function setLayout(mode) {
    state.layout = mode;
    state.prefs.layout = mode;
    persistPrefs();
    el.layoutDropdown.hidden = true;
    applyLayout();
    // Re-measure after a layout change.
    if (state.filePath) setTimeout(render, 0);
  }

  /** Set the source-pane ratio in split modes. */
  function setRatio(ratio) {
    state.ratio = Math.max(0.15, Math.min(0.85, ratio));
    state.prefs.ratio = state.ratio;
    persistPrefs();
    if (!state.layout.startsWith('split')) {
      // Choosing a ratio implies side-by-side if currently single.
      state.layout = 'split-vertical';
      state.prefs.layout = state.layout;
      persistPrefs();
    }
    applyLayout();
    el.layoutDropdown.hidden = true;
  }

  // Drag-to-resize divider.
  (function setupDivider() {
    let dragging = false;
    const onDown = (e) => {
      dragging = true;
      e.preventDefault();
      document.body.style.cursor = state.layout === 'split-horizontal' ? 'row-resize' : 'col-resize';
      document.body.style.userSelect = 'none';
    };
    const onMove = (e) => {
      if (!dragging) return;
      const rect = el.split.getBoundingClientRect();
      let r;
      if (state.layout === 'split-horizontal') {
        r = (e.clientY - rect.top) / rect.height;
      } else {
        r = (e.clientX - rect.left) / rect.width;
      }
      state.ratio = Math.max(0.15, Math.min(0.85, r));
      applyLayout();
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      state.prefs.ratio = state.ratio;
      persistPrefs();
      if (state.filePath) render();
    };
    el.divider.addEventListener('mousedown', onDown);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  })();

  // ---- sidebar split (file browser over outline) --------------------------
  function applySidebarRatio() {
    const pct = (state.sidebarRatio * 100).toFixed(2) + '%';
    el.sidebar.style.setProperty('--fb-h', pct);
  }

  (function setupSidebarDivider() {
    let dragging = false;
    const onDown = (e) => {
      dragging = true;
      e.preventDefault();
      document.body.style.cursor = 'row-resize';
      document.body.style.userSelect = 'none';
    };
    const onMove = (e) => {
      if (!dragging) return;
      const sideRect = el.sidebar.getBoundingClientRect();
      const r = (e.clientY - sideRect.top) / sideRect.height;
      state.sidebarRatio = Math.max(0.15, Math.min(0.85, r));
      applySidebarRatio();
    };
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      state.prefs.sidebarRatio = state.sidebarRatio;
      persistPrefs();
    };
    if (el.sidebarDivider) {
      el.sidebarDivider.addEventListener('mousedown', onDown);
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    }
  })();

  function setDirtyIndicator(dirty) {
    state.dirty = dirty;
    if (!state.filePath) return;
    const base = state.filePath;
    el.fileName.textContent = dirty ? base + '  ●' : base;
  }

  function scheduleRender() {
    clearTimeout(state.renderTimer);
    state.renderTimer = setTimeout(() => render(), 220);
  }

  // ---- theme + font size --------------------------------------------------
  function applyTheme(theme) {
    state.prefs.theme = theme;
    const dark = theme === 'dark';
    // DSH switches dark mode via body[data-ds-dark-theme]; our dsh-vars.css
    // defines the dark token overrides under that attribute.
    if (dark) {
      el.body.setAttribute('data-ds-dark-theme', '');
      el.body.style.colorScheme = 'dark';
    } else {
      el.body.removeAttribute('data-ds-dark-theme');
      el.body.style.colorScheme = 'light';
    }
    el.btnTheme.textContent = dark ? '☀️' : '🌙';
    el.hljsLight.disabled = dark;
    el.hljsDark.disabled = !dark;
    if (state.filePath) render();
  }

  function applyFontSize(size) {
    state.prefs.fontSize = size;
    // Drive both our local var and the DSH content font size so the DSH
    // typography scales with the user's choice.
    document.documentElement.style.setProperty('--reading-size', size + 'px');
    const viewer = el.viewer;
    if (viewer) {
      viewer.style.setProperty('--dsh-content-font-size', size + 'px');
    }
    el.fontSizeLabel.textContent = String(size);
  }

  function persistPrefs() {
    api.setPrefs(state.prefs);
  }

  // ---- event wiring -------------------------------------------------------
  el.btnOpen.addEventListener('click', () => api.openDialog().then((r) => r && openFile(r)));
  el.welcomeOpen.addEventListener('click', () => api.openDialog().then((r) => r && openFile(r)));
  el.btnSave.addEventListener('click', saveFile);

  // File browser controls
  el.fbOpen.addEventListener('click', () => openFolderPicker());
  el.fbUp.addEventListener('click', () => {
    // Go to the parent of the current root.
    if (!state.rootPath) return;
    const rootData = dirCache.get(state.rootPath);
    const parent = rootData && rootData.parent;
    if (parent && parent !== state.rootPath) openRoot(parent);
  });
  el.fbPath.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const v = el.fbPath.value.trim();
      if (v) openRoot(v);
    }
  });
  el.fbFilter.addEventListener('change', () => {
    state.filter = el.fbFilter.value;
    el.fbCustom.hidden = state.filter !== 'custom';
    state.prefs.filter = state.filter;
    persistPrefs();
    renderTree();
  });
  el.fbCustom.addEventListener('input', () => {
    state.customExts = parseCustomExts(el.fbCustom.value);
    state.prefs.customExts = el.fbCustom.value;
    persistPrefs();
    renderTree();
  });

  el.btnTheme.addEventListener('click', () => {
    applyTheme(state.prefs.theme === 'dark' ? 'light' : 'dark');
    persistPrefs();
  });
  el.btnFontUp.addEventListener('click', () => {
    applyFontSize(Math.min(28, state.prefs.fontSize + 1));
    persistPrefs();
  });
  el.btnFontDown.addEventListener('click', () => {
    applyFontSize(Math.max(12, state.prefs.fontSize - 1));
    persistPrefs();
  });

  // Layout dropdown.
  el.btnLayout.addEventListener('click', (e) => {
    e.stopPropagation();
    el.layoutDropdown.hidden = !el.layoutDropdown.hidden;
  });
  document.addEventListener('click', (e) => {
    if (!el.layoutDropdown.hidden && !el.layoutDropdown.contains(e.target) && e.target !== el.btnLayout) {
      el.layoutDropdown.hidden = true;
    }
  });
  el.layoutDropdown.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.layout) setLayout(btn.dataset.layout);
    else if (btn.dataset.ratio) setRatio(parseFloat(btn.dataset.ratio));
  });

  // Live-edit → re-render (only meaningful in a split mode, but harmless).
  el.editor.addEventListener('input', () => {
    setDirtyIndicator(true);
    scheduleRender();
  });

  // keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); }
    if (mod && e.key.toLowerCase() === 'e') {
      e.preventDefault();
      // Cycle: render -> split-vertical -> source -> render
      const order = ['render', 'split-vertical', 'source'];
      const idx = order.indexOf(state.layout);
      setLayout(order[(idx + 1) % order.length]);
    }
    if (mod && e.key.toLowerCase() === 't') { e.preventDefault(); applyTheme(state.prefs.theme === 'dark' ? 'light' : 'dark'); persistPrefs(); }
  });

  api.onOpenFile((p) => openFile(p));
  api.onMenuSave(() => saveFile());
  api.onMenuToggleTheme(() => { applyTheme(state.prefs.theme === 'dark' ? 'light' : 'dark'); persistPrefs(); });
  api.onMenuToggleEditor(() => {
    const order = ['render', 'split-vertical', 'source'];
    const idx = order.indexOf(state.layout);
    setLayout(order[(idx + 1) % order.length]);
  });

  // Drag-and-drop a markdown file onto the window to open it.
  (function setupDropZone() {
    const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((evt) => {
      window.addEventListener(evt, stop, false);
    });
    window.addEventListener('dragover', () => { document.body.classList.add('dropping'); });
    window.addEventListener('dragleave', (e) => {
      if (e.relatedTarget === null) document.body.classList.remove('dropping');
    });
    window.addEventListener('drop', (e) => {
      document.body.classList.remove('dropping');
      const dt = e.dataTransfer;
      if (!dt) return;
      const file = dt.files && dt.files[0];
      if (file) {
        if (!/\.(md|markdown|txt)$/i.test(file.name)) {
          alert('请拖入 .md / .markdown 文件');
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const absPath = file.path || file.name;
          let dir = '';
          if (absPath && absPath.includes('\\')) dir = absPath.slice(0, absPath.lastIndexOf('\\'));
          else if (absPath && absPath.includes('/')) dir = absPath.slice(0, absPath.lastIndexOf('/'));
          applyLoaded({ path: absPath, dir: dir, text: String(reader.result) });
        };
        reader.readAsText(file, 'utf-8');
        return;
      }
      // Maybe a dragged path text.
      const text = dt.getData('text/plain');
      if (text && /\.(md|markdown)$/i.test(text.trim())) {
        openFile(text.trim());
      }
    });
  })();

  // ---- boot ---------------------------------------------------------------
  async function boot() {
    // highlight.js is loaded as a global IIFE bundle (vendor/hljs.bundle.js)
    // exposing window.hljs; fall back to no highlighting if it is missing.
    if (window.hljs) {
      hljs = window.hljs;
    } else {
      console.warn('md-reader: highlight.js unavailable, code blocks render unhighlighted');
      hljs = null;
    }

    const prefs = await api.getPrefs();
    state.prefs = Object.assign({ theme: 'light', fontSize: 16, layout: 'render', ratio: 0.5, filter: 'md', folder: '' }, prefs || {});
    state.layout = state.prefs.layout || 'render';
    state.ratio = typeof state.prefs.ratio === 'number' ? state.prefs.ratio : 0.5;
    state.sidebarRatio = typeof state.prefs.sidebarRatio === 'number' ? state.prefs.sidebarRatio : 0.55;
    applyTheme(state.prefs.theme);
    applyFontSize(state.prefs.fontSize);
    applyLayout();
    applySidebarRatio();

    // Restore file-browser filter + last folder.
    state.filter = state.prefs.filter || 'md';
    el.fbFilter.value = state.filter;
    if (state.filter === 'custom') {
      el.fbCustom.hidden = false;
      el.fbCustom.value = state.prefs.customExts || '';
      state.customExts = parseCustomExts(el.fbCustom.value);
    }

    // Open the file passed on the command line / launcher, if any.
    let openedInitial = false;
    try {
      // 1) ?path=... in the URL (from launch: double-click or launcher).
      const params = new URLSearchParams(location.search);
      let initialPath = params.get('path');
      // 2) server-side initial file (fallback).
      if (!initialPath) {
        const info = await fetch('/api/initial-file').then((r) => r.json()).catch(() => ({}));
        initialPath = info && info.path;
      }
      if (initialPath) {
        await openFile(initialPath);
        openedInitial = true;
      }
    } catch (e) {
      console.warn('md-reader: initial file open failed', e);
    }

    // If no file was opened, restore the last browsed folder (or show roots).
    if (!openedInitial) {
      if (state.prefs.folder) {
        try { await browseDir(state.prefs.folder); }
        catch { await showRoots(); }
      } else {
        await showRoots();
      }
    }
  }

  boot();
})();
