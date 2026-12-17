/* =====================================================================
 *  KAM Sheets - Reports: a Drive-like browser of the folders and files
 *  (table or grid).  It only views and manages: open, duplicate, rename,
 *  delete, import.  Everything shares the tree and the file store with the
 *  sidebar, so there is a single source of truth.
 *    KS.reports.open() / close() / toggle() / showFolder(id) / currentFolderId()
 * ===================================================================== */
(function () {
    'use strict';
    const KS = window.KS;
    const Fi = window.KSFiles;
    const ws = KS.workspace;
    const main = document.querySelector('main.main');
    const menuItem = document.querySelector('[data-action="reports"]');
    if (!ws || !main) return;

    const PREF_KEY = 'kam_reports';
    const prefs = { view: 'table', sort: 'name', dir: 'asc', folderId: null };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) { /* defaults */ }
    if (prefs.view !== 'grid') prefs.view = 'table';
    if (!['name', 'size', 'format'].includes(prefs.sort)) prefs.sort = 'name';
    if (prefs.dir !== 'desc') prefs.dir = 'asc';
    const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } };

    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const I = ws.ICONS;
    const SVG = (inner, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" ${extra}>${inner}</svg>`;
    const ICON = {
        table: SVG('<path d="M3 5h18M3 12h18M3 19h18"/>'),
        grid: SVG('<rect x="3" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5"/>'),
        search: SVG('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-3.6-3.6"/>'),
        import: SVG('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>'),
        up: SVG('<path d="m6 15 6-6 6 6"/>'),
        down: SVG('<path d="m6 9 6 6 6-6"/>'),
        sep: SVG('<path d="m9 6 6 6-6 6"/>'),
        close: SVG('<path d="M18 6 6 18M6 6l12 12"/>'),
        prev: SVG('<path d="m15 6-6 6 6 6"/>'),
        next: SVG('<path d="m9 6 6 6-6 6"/>'),
        download: SVG('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
        folderBig: SVG('<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.2a2 2 0 0 1-1.6-.8l-.9-1.2A2 2 0 0 0 8.7 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', 'stroke-width="1.2"')
    };

    // ---- state --------------------------------------------------------------------------------------------
    let isOpen = false;
    let folderId = null;                 // null = top level
    let query = '';
    let list = [];                       // nodes in display order
    let pathOf = new Map();              // search results: id -> "A / B"
    const sel = new Set();
    let anchorId = null, curId = null;
    let root = null, bodyEl = null, footEl = null, crumbsEl = null, searchEl = null, sortSel = null, dirBtn = null, segEl = null;
    let renderQueued = false;
    let statCache = new Map();

    // ---- data helpers ---------------------------------------------------------------------------------------
    const nodeById = (id) => { const e = ws.index.get(id); return e ? e.node : null; };
    const children = (id) => (id ? ((nodeById(id) || {}).children || []) : ws.data);
    const folderExists = (id) => !id || (nodeById(id) && nodeById(id).type === 'folder');

    function statsOf(node) {
        let s = statCache.get(node.id);
        if (!s) {
            s = node.type === 'folder' ? ws.folderStats(node) : { bytes: ws.fileSize(node), files: 1, folders: 0 };
            statCache.set(node.id, s);
        }
        return s;
    }
    const sizeOf = (node) => statsOf(node).bytes;

    function ancestors(id) {
        const out = [];
        let p = id ? ws.findParent(id) : null;
        while (p) { out.unshift(p); p = ws.findParent(p.id); }
        return out;
    }

    function collectAll(query) {
        const q = query.toLowerCase(), out = [];
        pathOf = new Map();
        (function walk(items, trail) {
            for (const n of items || []) {
                if (n.name.toLowerCase().includes(q)) { out.push(n); pathOf.set(n.id, trail.join(' / ')); }
                if (n.type === 'folder') walk(n.children, trail.concat(n.name));
            }
        })(ws.data, []);
        return out;
    }

    function computeList() {
        statCache = new Map();
        const base = query.trim() ? collectAll(query.trim()) : (pathOf = new Map(), children(folderId).slice());
        base.sort((a, b) => Fi.compareNodes(a, b, prefs.sort, prefs.dir, sizeOf));
        list = base;
    }

    // ---- DOM ----------------------------------------------------------------------------------------------
    function ensureDom() {
        if (root) return;
        root = document.createElement('section');
        root.className = 'reports';
        root.id = 'reports-view';
        root.hidden = true;
        root.setAttribute('aria-label', 'Reports');
        root.innerHTML = `
            <header class="rp-head">
                <nav class="rp-crumbs" aria-label="Location"></nav>
                <div class="rp-tools">
                    <label class="rp-search">${ICON.search}<input type="search" placeholder="Search all files…" autocomplete="off" spellcheck="false" aria-label="Search all files"></label>
                    <span class="rp-sortbox"><select class="rp-sort" aria-label="Sort by"><option value="name">Name</option><option value="size">Size</option><option value="format">Format</option></select><button class="rp-iconbtn rp-dir" type="button" aria-label="Sort direction"></button></span>
                    <div class="rp-seg" role="group" aria-label="View">
                        <button type="button" data-view="table" title="Table view" aria-label="Table view">${ICON.table}</button>
                        <button type="button" data-view="grid" title="Grid view" aria-label="Grid view">${ICON.grid}</button>
                    </div>
                    <button class="rp-btn" type="button" data-rp="import">${ICON.import}<span>Import</span></button>
                </div>
            </header>
            <div class="rp-body" tabindex="0"></div>
            <footer class="rp-foot"><span class="rp-count"></span><span class="rp-hint">Double-click to open · Delete removes the selection</span></footer>`;
        main.appendChild(root);
        bodyEl = root.querySelector('.rp-body');
        footEl = root.querySelector('.rp-count');
        crumbsEl = root.querySelector('.rp-crumbs');
        searchEl = root.querySelector('.rp-search input');
        sortSel = root.querySelector('.rp-sort');
        dirBtn = root.querySelector('.rp-dir');
        segEl = root.querySelector('.rp-seg');

        searchEl.addEventListener('input', () => { query = searchEl.value; sel.clear(); render(); });
        searchEl.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') { e.stopPropagation(); if (query) { searchEl.value = ''; query = ''; render(); } else bodyEl.focus(); }
            else if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); bodyEl.focus(); if (list.length && !curId) setCurrent(list[0].id, true); }
        });
        sortSel.addEventListener('change', () => { prefs.sort = sortSel.value; savePrefs(); render(); });
        dirBtn.addEventListener('click', () => { prefs.dir = prefs.dir === 'asc' ? 'desc' : 'asc'; savePrefs(); render(); });
        segEl.addEventListener('click', (e) => {
            const b = e.target.closest('[data-view]');
            if (!b) return;
            prefs.view = b.dataset.view; savePrefs(); render();
        });
        root.querySelector('[data-rp="import"]').addEventListener('click', (e) => ws.openImportMenu(e.currentTarget, () => folderId));
        crumbsEl.addEventListener('click', (e) => {
            const b = e.target.closest('[data-go]');
            if (b) go(b.dataset.go || null);
        });

        bodyEl.addEventListener('click', onBodyClick);
        bodyEl.addEventListener('dblclick', (e) => {
            if (e.target.closest('[data-act]')) return;
            const row = e.target.closest('[data-id]');
            if (row) openNode(row.dataset.id);
        });
        bodyEl.addEventListener('keydown', onKey);
        bodyEl.addEventListener('mousedown', (e) => { if (e.target === bodyEl || e.target.classList.contains('rp-grid')) { sel.clear(); anchorId = null; applySel(); } });
    }

    function scheduleRender() {
        if (!isOpen || renderQueued) return;
        renderQueued = true;
        requestAnimationFrame(() => { renderQueued = false; if (isOpen) render(); });
    }

    // ---- rendering ----------------------------------------------------------------------------------------
    function renderCrumbs() {
        const parts = [];
        if (query.trim()) {
            parts.push(`<button class="rp-crumb" type="button" data-go="">All files</button>`, `<span class="rp-sep">${ICON.sep}</span>`,
                `<span class="rp-crumb is-current">Search results for “${esc(query.trim())}”</span>`);
        } else {
            const chain = ancestors(folderId);
            const cur = folderId ? nodeById(folderId) : null;
            if (!cur) parts.push(`<span class="rp-crumb is-current">All files</span>`);
            else {
                parts.push(`<button class="rp-crumb" type="button" data-go="">All files</button>`);
                for (const a of chain) parts.push(`<span class="rp-sep">${ICON.sep}</span>`, `<button class="rp-crumb" type="button" data-go="${esc(a.id)}">${esc(a.name)}</button>`);
                parts.push(`<span class="rp-sep">${ICON.sep}</span>`, `<span class="rp-crumb is-current">${esc(cur.name)}</span>`);
            }
        }
        crumbsEl.innerHTML = parts.join('');
    }

    function actionButtons(node) {
        const n = esc(node.name);
        return `<button type="button" class="rp-act" data-act="duplicate" title="Duplicate" aria-label="Duplicate ${n}">${I.duplicate}</button>` +
            `<button type="button" class="rp-act" data-act="rename" title="Rename" aria-label="Rename ${n}">${I.rename}</button>` +
            `<button type="button" class="rp-act rp-act-del" data-act="delete" title="Delete" aria-label="Delete ${n}">${I.del}</button>`;
    }

    function iconHtml(node) {
        const ic = ws.icon(node);
        return `<span class="rp-ico"${ic.color ? ` style="color:${ic.color}"` : ''}>${ic.svg}</span>`;
    }

    function metaOf(node) {
        const st = statsOf(node);
        if (node.type === 'folder') {
            const n = st.files + st.folders;
            return `${n} ${n === 1 ? 'item' : 'items'}`;
        }
        return `${Fi.formatLabel(node)} · ${Fi.humanSize(st.bytes)}`;
    }

    function tableHtml() {
        const arrow = (k) => prefs.sort === k ? `<span class="rp-arrow">${prefs.dir === 'asc' ? ICON.up : ICON.down}</span>` : '';
        const th = (k, label, cls) => `<th class="${cls}" aria-sort="${prefs.sort === k ? (prefs.dir === 'asc' ? 'ascending' : 'descending') : 'none'}"><button type="button" class="rp-th" data-sort="${k}">${label}${arrow(k)}</button></th>`;
        let rows = '';
        for (const n of list) {
            const st = statsOf(n);
            const where = pathOf.has(n.id) ? `<span class="rp-path">${pathOf.get(n.id) ? 'in ' + esc(pathOf.get(n.id)) : 'at the top level'}</span>` : '';
            rows += `<tr class="rp-row" data-id="${esc(n.id)}" aria-selected="false">
                <td class="c-title">${iconHtml(n)}<span class="rp-titlebox"><span class="rp-name">${esc(n.name)}</span>${where}</span></td>
                <td class="c-size">${n.type === 'folder' && !st.files && !st.folders ? '—' : Fi.humanSize(st.bytes)}</td>
                <td class="c-format">${esc(Fi.formatLabel(n))}</td>
                <td class="c-actions"><span class="rp-actions">${actionButtons(n)}</span></td></tr>`;
        }
        return `<table class="rp-table"><thead><tr>${th('name', 'Title', 'c-title')}${th('size', 'Size', 'c-size')}${th('format', 'Format', 'c-format')}<th class="c-actions"><span class="rp-th rp-th-static">Actions</span></th></tr></thead><tbody>${rows}</tbody></table>`;
    }

    const colLabel = (c) => { let s = ''; c++; while (c > 0) { const r = (c - 1) % 26; s = String.fromCharCode(65 + r) + s; c = Math.floor((c - 1) / 26); } return s; };

    function miniSheet(entry) {
        const sh = entry && entry.sheets && (entry.sheets[entry.activeSheetIndex || 0] || entry.sheets[0]);
        const data = (sh && sh.data) || {};
        let html = '<div class="rp-mini">';
        for (let r = 0; r < 6; r++) {
            html += '<div class="rp-mini-row">';
            for (let c = 0; c < 4; c++) {
                const v = data[colLabel(c) + (r + 1)];
                let t = v == null ? '' : String(v);
                if (t.startsWith('=')) t = 'ƒx';
                if (t.length > 12) t = t.slice(0, 11) + '…';
                html += `<span class="${r === 0 ? 'is-head' : ''}">${esc(t)}</span>`;
            }
            html += '</div>';
        }
        return html + '</div>';
    }

    function thumbHtml(n) {
        if (n.type === 'folder') {
            const st = statsOf(n), cnt = st.files + st.folders;
            return `<div class="rp-thumb rp-thumb-folder">${ICON.folderBig}<span class="rp-badge">${cnt}</span></div>`;
        }
        if (ws.isImage(n.id)) return `<div class="rp-thumb rp-thumb-img"><img alt="" data-lazy="${esc(n.id)}" draggable="false"></div>`;
        if (ws.isDash(n.id)) {
            const shot = (ws.entry(n.id) || {}).thumb;
            if (shot && /^data:image\/(jpeg|png);base64,/.test(shot)) return `<div class="rp-thumb rp-thumb-dash has-shot"><img alt="" src="${shot}" draggable="false"></div>`;
        }
        if (ws.isDash(n.id)) return `<div class="rp-thumb rp-thumb-dash"><span class="rp-dash-glyph">&lt;/&gt;</span><span class="rp-dash-tabs"><i>HTML</i><i>CSS</i><i>JS</i></span></div>`;
        return `<div class="rp-thumb rp-thumb-sheet">${miniSheet(ws.entry(n.id))}</div>`;
    }

    function gridHtml() {
        let cards = '';
        for (const n of list) {
            const where = pathOf.has(n.id) ? ` title="${esc((pathOf.get(n.id) ? pathOf.get(n.id) + ' / ' : '') + n.name)}"` : '';
            cards += `<div class="rp-card" data-id="${esc(n.id)}" aria-selected="false"${where}>
                ${thumbHtml(n)}
                <div class="rp-card-foot">${iconHtml(n)}<span class="rp-titlebox"><span class="rp-name">${esc(n.name)}</span><span class="rp-meta">${esc(metaOf(n))}</span></span></div>
                <span class="rp-actions rp-card-actions">${actionButtons(n)}</span></div>`;
        }
        return `<div class="rp-grid">${cards}</div>`;
    }

    function emptyHtml() {
        if (query.trim()) return `<div class="rp-empty"><div class="rp-empty-t">No matches</div><div>Nothing is called “${esc(query.trim())}”.</div></div>`;
        return `<div class="rp-empty"><div class="rp-empty-t">${folderId ? 'This folder is empty' : 'No files yet'}</div><div>Drop files or folders here, or use Import. CSV, XLSX and images (PNG, JPG, SVG, WEBP) are supported.</div></div>`;
    }

    let io = null;
    function observeThumbs() {
        if (io) io.disconnect();
        const imgs = bodyEl.querySelectorAll('img[data-lazy]');
        if (!imgs.length) return;
        if (typeof IntersectionObserver === 'undefined') { imgs.forEach(loadThumb); return; }
        io = new IntersectionObserver((entries) => {
            for (const en of entries) if (en.isIntersecting) { io.unobserve(en.target); loadThumb(en.target); }
        }, { root: bodyEl, rootMargin: '300px' });
        imgs.forEach(im => io.observe(im));
    }

    const thumbs = new Map();       // id -> { key, url }
    function loadThumb(img) {
        const id = img.dataset.lazy, entry = ws.entry(id);
        if (!entry || !entry.dataUrl) return;
        if (entry.mime === 'image/svg+xml' || (entry.bytes || 0) <= 250 * 1024) { img.src = entry.dataUrl; return; }
        const key = entry.bytes + ':' + entry.w + ':' + entry.h;
        const hit = thumbs.get(id);
        if (hit && hit.key === key) { img.src = hit.url; return; }
        const im = new Image();
        im.onload = () => {
            const sc = Math.min(1, 360 / Math.max(im.naturalWidth, im.naturalHeight, 1));
            const cv = document.createElement('canvas');
            cv.width = Math.max(1, Math.round(im.naturalWidth * sc));
            cv.height = Math.max(1, Math.round(im.naturalHeight * sc));
            cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
            cv.toBlob((b) => {
                if (!b) { img.src = entry.dataUrl; return; }
                const url = URL.createObjectURL(b);
                if (hit) URL.revokeObjectURL(hit.url);
                thumbs.set(id, { key, url });
                img.src = url;
            }, 'image/webp', 0.82);
        };
        im.onerror = () => { img.src = entry.dataUrl; };
        im.src = entry.dataUrl;
    }

    function render() {
        if (!root) return;
        if (!folderExists(folderId)) folderId = null;
        computeList();
        const keep = bodyEl.scrollTop;
        const ids = new Set(list.map(n => n.id));
        for (const id of [...sel]) if (!ids.has(id)) sel.delete(id);
        if (curId && !ids.has(curId)) curId = null;
        if (anchorId && !ids.has(anchorId)) anchorId = null;

        root.dataset.view = prefs.view;
        sortSel.value = prefs.sort;
        dirBtn.innerHTML = prefs.dir === 'asc' ? ICON.up : ICON.down;
        dirBtn.title = prefs.dir === 'asc' ? 'Ascending' : 'Descending';
        segEl.querySelectorAll('[data-view]').forEach(b => { const on = b.dataset.view === prefs.view; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
        renderCrumbs();
        bodyEl.innerHTML = list.length ? (prefs.view === 'grid' ? gridHtml() : tableHtml()) : emptyHtml();
        bodyEl.scrollTop = keep;
        observeThumbs();
        applySel();
    }

    function applySel() {
        bodyEl.querySelectorAll('[data-id]').forEach((el) => {
            const on = sel.has(el.dataset.id);
            el.classList.toggle('is-sel', on);
            el.classList.toggle('is-cur', el.dataset.id === curId);
            el.setAttribute('aria-selected', String(on));
        });
        const total = list.reduce((a, n) => a + sizeOf(n), 0);
        if (sel.size) {
            const bytes = list.filter(n => sel.has(n.id)).reduce((a, n) => a + sizeOf(n), 0);
            footEl.textContent = `${sel.size} selected · ${Fi.humanSize(bytes)}`;
        } else {
            footEl.textContent = `${list.length} ${list.length === 1 ? 'item' : 'items'} · ${Fi.humanSize(total)}`;
        }
    }

    // ---- selection + keyboard ---------------------------------------------------------------------------------
    function setCurrent(id, select) {
        curId = id;
        if (select) { sel.clear(); sel.add(id); anchorId = id; }
        applySel();
        const el = bodyEl.querySelector(`[data-id="${CSS.escape(id)}"]`);
        if (el) el.scrollIntoView({ block: 'nearest' });
    }

    function clickItem(id, e) {
        if (e.shiftKey && anchorId && list.some(n => n.id === anchorId)) {
            const a = list.findIndex(n => n.id === anchorId), b = list.findIndex(n => n.id === id);
            const [lo, hi] = a < b ? [a, b] : [b, a];
            if (!(e.ctrlKey || e.metaKey)) sel.clear();
            for (let i = lo; i <= hi; i++) sel.add(list[i].id);
        } else if (e.ctrlKey || e.metaKey) {
            if (sel.has(id)) sel.delete(id); else sel.add(id);
            anchorId = id;
        } else {
            sel.clear(); sel.add(id); anchorId = id;
        }
        curId = id;
        applySel();
    }

    function onBodyClick(e) {
        const th = e.target.closest('[data-sort]');
        if (th) {
            const k = th.dataset.sort;
            if (prefs.sort === k) prefs.dir = prefs.dir === 'asc' ? 'desc' : 'asc'; else { prefs.sort = k; prefs.dir = 'asc'; }
            savePrefs(); render();
            return;
        }
        const row = e.target.closest('[data-id]');
        if (!row) return;
        const act = e.target.closest('[data-act]');
        if (act) {
            e.stopPropagation();
            const id = row.dataset.id;
            if (act.dataset.act === 'duplicate') duplicate(id);
            else if (act.dataset.act === 'rename') rename(id);
            else if (act.dataset.act === 'delete') remove(sel.has(id) && sel.size > 1 ? [...sel] : [id]);
            return;
        }
        clickItem(row.dataset.id, e);
    }

    function columns() {
        if (prefs.view !== 'grid') return 1;
        const cards = bodyEl.querySelectorAll('.rp-card');
        if (!cards.length) return 1;
        const top = cards[0].offsetTop;
        let n = 0;
        for (const c of cards) { if (c.offsetTop === top) n++; else break; }
        return Math.max(1, n);
    }

    function onKey(e) {
        if (e.target !== bodyEl && e.target.closest('[data-act]') && (e.key === 'Enter' || e.key === ' ')) return;     // let the button work
        const mod = e.ctrlKey || e.metaKey;
        const idx = list.findIndex(n => n.id === curId);
        const move = (delta) => {
            if (!list.length) return;
            const next = Math.max(0, Math.min(list.length - 1, (idx < 0 ? (delta > 0 ? -1 : list.length) : idx) + delta));
            const id = list[next].id;
            if (e.shiftKey && anchorId) {
                const a = list.findIndex(n => n.id === anchorId);
                const [lo, hi] = a < next ? [a, next] : [next, a];
                sel.clear();
                for (let i = lo; i <= hi; i++) sel.add(list[i].id);
                curId = id; applySel();
                bodyEl.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
            } else setCurrent(id, true);
        };
        switch (e.key) {
            case 'ArrowDown': e.preventDefault(); move(columns()); break;
            case 'ArrowUp': e.preventDefault(); move(-columns()); break;
            case 'ArrowRight': if (prefs.view === 'grid') { e.preventDefault(); move(1); } break;
            case 'ArrowLeft': if (prefs.view === 'grid') { e.preventDefault(); move(-1); } break;
            case 'Home': e.preventDefault(); if (list.length) setCurrent(list[0].id, true); break;
            case 'End': e.preventDefault(); if (list.length) setCurrent(list[list.length - 1].id, true); break;
            case 'Enter': if (curId) { e.preventDefault(); openNode(curId); } break;
            case 'F2': if (curId) { e.preventDefault(); rename(curId); } break;
            case 'Delete': if (sel.size) { e.preventDefault(); remove([...sel]); } break;
            case 'Backspace': e.preventDefault(); if (query.trim()) { searchEl.value = ''; query = ''; render(); } else upOne(); break;
            case 'Escape': if (sel.size) { sel.clear(); applySel(); } else if (query) { searchEl.value = ''; query = ''; render(); } break;
            default:
                if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); list.forEach(n => sel.add(n.id)); applySel(); }
                else if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); if (curId) duplicate(curId); }
                else if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); ws.history.undo(); }
                else if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) { e.preventDefault(); ws.history.redo(); }
                else if (e.key === '/' || (mod && e.key.toLowerCase() === 'f')) { e.preventDefault(); searchEl.focus(); searchEl.select(); }
        }
    }

    // ---- navigation / actions ----------------------------------------------------------------------------------
    function go(id) {
        folderId = id && folderExists(id) ? id : null;
        query = ''; if (searchEl) searchEl.value = '';
        sel.clear(); anchorId = curId = null;
        prefs.folderId = folderId; savePrefs();
        render();
        bodyEl.scrollTop = 0;
    }
    function upOne() {
        if (!folderId) return;
        const p = ws.findParent(folderId);
        const was = folderId;
        go(p ? p.id : null);
        setCurrent(was, true);
    }

    function openNode(id) {
        const n = nodeById(id);
        if (!n) return;
        if (n.type === 'folder') go(id);
        else if (ws.isImage(id)) openLightbox(id);
        else ws.open(n);                       // closes Reports and shows the file in Sheets
    }

    function duplicate(id) {
        const nid = ws.duplicate(id);
        if (!nid) return;
        computeList();
        sel.clear(); sel.add(nid); anchorId = curId = nid;
        render();
        const el = bodyEl.querySelector(`[data-id="${CSS.escape(nid)}"]`);
        if (el) { el.scrollIntoView({ block: 'nearest' }); el.classList.add('is-flash'); setTimeout(() => el.classList.remove('is-flash'), 1200); }
        const n = nodeById(nid);
        KS.toast('Duplicated as “' + (n ? n.name : '') + '”');
    }

    async function rename(id) {
        const n = nodeById(id);
        if (!n) return;
        const parent = ws.findParent(id);
        const sibs = parent ? parent.children : ws.data;
        const value = await KS.dialog.prompt({
            title: n.type === 'folder' ? 'Rename folder' : 'Rename file',
            label: 'Name',
            value: n.name,
            confirmText: 'Rename',
            validate: (v) => !v ? 'Enter a name.'
                : v.length > 120 ? 'Use at most 120 characters.'
                : /[\\/]/.test(v) ? 'A name cannot contain / or \\.'
                : sibs.some(s => s.id !== id && s.name.toLowerCase() === v.toLowerCase()) ? 'Something with that name already exists here.' : ''
        });
        if (value == null || !nodeById(id)) return;
        ws.rename(id, value);
        render();
    }

    async function remove(ids) {
        const nodes = ids.map(nodeById).filter(Boolean);
        if (!nodes.length) return;
        const set = new Set(nodes.map(n => n.id));
        const top = nodes.filter(n => { let p = ws.findParent(n.id); while (p) { if (set.has(p.id)) return false; p = ws.findParent(p.id); } return true; });
        let inside = 0;
        top.forEach(n => { if (n.type === 'folder') { const s = ws.folderStats(n); inside += s.files + s.folders; } });
        const one = top.length === 1 ? top[0] : null;
        const message = (one ? `“${one.name}”` : `${top.length} items`) + ' will be deleted' + (inside ? `, together with the ${inside} ${inside === 1 ? 'item' : 'items'} inside` : '') + '. You can undo this right after.';
        const ok = await KS.dialog.confirm({ title: one ? (one.type === 'folder' ? 'Delete folder?' : 'Delete file?') : 'Delete ' + top.length + ' items?', message, confirmText: 'Delete', danger: true });
        if (!ok) return;
        const h = ws.history;
        if (top.length > 1) h.beginBatch();
        top.forEach(n => ws.remove(n.id));
        if (top.length > 1) h.endBatch();
        const marker = h.past[h.past.length - 1];
        sel.clear(); anchorId = curId = null;
        render();
        KS.toast(one ? `Deleted “${one.name}”` : `Deleted ${top.length} items`, {
            action: 'Undo',
            onAction: () => {
                if (h.past[h.past.length - 1] === marker) h.undo(); else KS.toast('Other changes were made since - use Ctrl+Z step by step.');
            }
        });
    }

    // ---- lightbox ---------------------------------------------------------------------------------------------
    let lb = null;
    function openLightbox(id) {
        closeLightbox();
        const pics = list.filter(n => n.type === 'file' && ws.isImage(n.id));
        let pos = pics.findIndex(n => n.id === id);
        if (pos < 0) return;
        lb = document.createElement('div');
        lb.className = 'rp-lb';
        lb.setAttribute('role', 'dialog');
        lb.setAttribute('aria-modal', 'true');
        lb.innerHTML = `
            <div class="rp-lb-bar"><span class="rp-lb-title"></span><span class="rp-lb-info"></span>
                <button type="button" class="rp-lb-btn" data-lb="download" title="Download" aria-label="Download">${ICON.download}</button>
                <button type="button" class="rp-lb-btn" data-lb="close" title="Close (Esc)" aria-label="Close">${ICON.close}</button></div>
            <button type="button" class="rp-lb-nav rp-lb-prev" data-lb="prev" aria-label="Previous picture">${ICON.prev}</button>
            <div class="rp-lb-stage"><img alt=""></div>
            <button type="button" class="rp-lb-nav rp-lb-next" data-lb="next" aria-label="Next picture">${ICON.next}</button>`;
        document.body.appendChild(lb);
        const img = lb.querySelector('img');
        const show = () => {
            const n = pics[pos], en = ws.entry(n.id);
            if (!en) { closeLightbox(); return; }
            img.src = en.dataUrl;
            img.alt = n.name;
            lb.querySelector('.rp-lb-title').textContent = n.name;
            const dims = en.w && en.h ? `${en.w} × ${en.h} · ` : '';
            lb.querySelector('.rp-lb-info').textContent = `${dims}${Fi.humanSize(en.bytes)} · ${pos + 1} / ${pics.length}`;
            lb.querySelector('.rp-lb-prev').hidden = lb.querySelector('.rp-lb-next').hidden = pics.length < 2;
        };
        const step = (d) => { pos = (pos + d + pics.length) % pics.length; show(); };
        lb.addEventListener('click', (e) => {
            const b = e.target.closest('[data-lb]');
            if (b) {
                if (b.dataset.lb === 'close') closeLightbox();
                else if (b.dataset.lb === 'prev') step(-1);
                else if (b.dataset.lb === 'next') step(1);
                else if (b.dataset.lb === 'download') ws.download(pics[pos]);
            } else if (!e.target.closest('img')) closeLightbox();
        });
        lb._key = (e) => {
            if (document.querySelector('.kd-backdrop')) return;
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
            else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
            else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
        };
        document.addEventListener('keydown', lb._key, true);
        show();
        lb.querySelector('[data-lb="close"]').focus();
    }
    function closeLightbox() {
        if (!lb) return;
        document.removeEventListener('keydown', lb._key, true);
        lb.remove();
        lb = null;
        if (isOpen && bodyEl) bodyEl.focus({ preventScroll: true });
    }

    // ---- show / hide --------------------------------------------------------------------------------------------
    const onTree = () => scheduleRender();
    const onImported = (e) => {
        if (!isOpen) return;
        const d = e.detail || {};
        if (query.trim() || (d.parentId || null) !== (folderId || null)) return;
        render();
        sel.clear();
        (d.ids || []).forEach(id => sel.add(id));
        curId = anchorId = (d.ids || [])[0] || null;
        applySel();
        if (curId) bodyEl.querySelector(`[data-id="${CSS.escape(curId)}"]`)?.scrollIntoView({ block: 'nearest' });
    };

    function open(startFolder) {
        ensureDom();
        if (!isOpen) {
            if (KS.dashboards) KS.dashboards.close();
            ws.flush();
            isOpen = true;
            main.classList.add('is-reports');
            root.hidden = false;
            if (menuItem) menuItem.classList.add('is-active');
            document.addEventListener('kam:tree-changed', onTree);
            document.addEventListener('kam:synced', onTree);
            document.addEventListener('kam:imported', onImported);
        }
        folderId = startFolder !== undefined ? startFolder : (folderExists(prefs.folderId) ? prefs.folderId : null);
        query = ''; searchEl.value = '';
        sel.clear(); anchorId = curId = null;
        render();
        bodyEl.focus({ preventScroll: true });
    }

    function close() {
        if (!isOpen) return;
        closeLightbox();
        isOpen = false;
        main.classList.remove('is-reports');
        root.hidden = true;
        if (menuItem) menuItem.classList.remove('is-active');
        document.removeEventListener('kam:tree-changed', onTree);
        document.removeEventListener('kam:synced', onTree);
        document.removeEventListener('kam:imported', onImported);
        if (KS.sheet && KS.sheet.resize) requestAnimationFrame(() => KS.sheet.resize());
    }

    KS.reports = {
        open, close,
        toggle() { if (isOpen) close(); else open(); },
        isOpen: () => isOpen,
        showFolder(id) { if (isOpen && !(query.trim() === '' && id === folderId)) go(id); },
        currentFolderId: () => folderId,
        // test hooks
        _state: () => ({ view: prefs.view, sort: prefs.sort, dir: prefs.dir, folderId, query, count: list.length, selected: [...sel] })
    };
})();
