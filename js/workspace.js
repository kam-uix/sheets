/* =====================================================================
 *  KAM Sheets - workspace: file tree, tabs, storage, import/export
 * ===================================================================== */
(function () {
    'use strict';
    const KS = window.KS;
    const Fi = window.KSFiles;
    const appSpreadsheet = new KS.Spreadsheet("grid-container");
    KS.sheet = appSpreadsheet;


    const sidebar = document.getElementById('sidebar');
    const toggleBtn = document.getElementById('toggle-sidebar');
    const setCollapsed = (flag) => {
        sidebar.classList.toggle('is-collapsed', flag);
        toggleBtn.title = flag ? 'Expand sidebar' : 'Collapse sidebar';
        try { localStorage.setItem('kam_sidebar_collapsed', flag ? '1' : '0'); } catch (e) { /* ignore */ }
    };
    toggleBtn.addEventListener('click', () => setCollapsed(!sidebar.classList.contains('is-collapsed')));
    // touch devices have no hover: the logo works as the expand button in the collapsed rail
    document.querySelector('.logo-container').addEventListener('click', () => {
        if (sidebar.classList.contains('is-collapsed')) setCollapsed(false);
    });
    try { if (localStorage.getItem('kam_sidebar_collapsed') === '1') { sidebar.style.transition = 'none'; setCollapsed(true); requestAnimationFrame(() => requestAnimationFrame(() => { sidebar.style.transition = ''; })); } } catch (e) { /* ignore */ }

    const ICO = `viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"`;
    const ICONS = {
        folder: `<svg ${ICO}><path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.2a2 2 0 0 1-1.6-.8l-.9-1.2A2 2 0 0 0 8.7 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>`,
        file: `<svg ${ICO}><path d="M14.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14.5 3Z"/><path d="M14 3v6h6"/></svg>`,
        csv: `<svg ${ICO}><path d="M14.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14.5 3Z"/><path d="M14 3v6h6"/><path d="M8 13h8"/><path d="M8 17h8"/></svg>`,
        xlsx: `<svg ${ICO}><path d="M14.5 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5L14.5 3Z"/><path d="M14 3v6h6"/><path d="M8 13h8"/><path d="M8 17h8"/></svg>`,
        dashboard: `<svg ${ICO}><rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/></svg>`,
        image: `<svg ${ICO}><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>`,
        chevron: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>`,
        plus: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
        rename: `<svg ${ICO}><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/></svg>`,
        del: `<svg ${ICO}><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6M14 11v6"/></svg>`,
        duplicate: `<svg ${ICO}><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
        close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
        filter: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/></svg>`
    };

    const FILE_TYPES = {
        csv: {
            shape: 'csv',
            color: '#22c55e'
        },
        xlsx: {
            shape: 'xlsx',
            color: '#22c55e'
        },
        xls: {
            shape: 'xlsx',
            color: '#22c55e'
        }
    };
    const IMAGE_COLOR = '#a78bfa';
    const DASH_COLOR = '#fb923c';
    for (const ext of Fi.IMAGE_EXTS) FILE_TYPES[ext] = { shape: 'image', color: IMAGE_COLOR };

    // An image file keeps its picture icon whatever it is renamed to; a spreadsheet named "x.png" does not get one.
    function resolveFileIcon(name, isImage) {
        if (isImage === 'dash') return { shape: 'dashboard', color: DASH_COLOR };
        if (isImage) return { shape: 'image', color: IMAGE_COLOR };
        const e = Fi.extOf(name);
        const t = e && FILE_TYPES[e];
        if (!t || t.shape === 'image' || e === 'dash') return { shape: 'file', color: null };
        return { shape: t.shape, color: t.color };
    }
    const isImageId = (id) => !!(fileDataStore[id] && fileDataStore[id].kind === 'image');
    const isDashId = (id) => !!(fileDataStore[id] && fileDataStore[id].kind === 'dashboard');
    const kindFlag = (id) => (isImageId(id) ? true : isDashId(id) ? 'dash' : false);
    const iconFor = (node) => resolveFileIcon(node.name, kindFlag(node.id));

    const MAX_DEPTH = 7;
    const indentForDepth = (d) => d <= 2 ? '24px' : d <= 4 ? '20px' : '18px';

    const fileContents = new Map();
    const parseCellRef = (ref) => {
        const match = ref.match(/([A-Z]+)(\d+)/);
        if (!match) return null;
        let col = 0;
        const letters = match[1];
        for (let i = 0; i < letters.length; i++) col = col * 26 + (letters.charCodeAt(i) - 64);
        return {
            row: parseInt(match[2], 10) - 1,
            col: col - 1
        };
    };

    const escapeCSV = (val) => {
        if (val === null || val === undefined) return '';
        val = String(val);
        if (val.includes(',') || val.includes('\n') || val.includes('"')) return '"' + val.replace(/"/g, '""') + '"';
        return val;
    };

    const dataToCSV = (dataObj) => {
        let maxRow = -1,
            maxCol = -1;
        for (const key in dataObj) {
            const pos = parseCellRef(key);
            if (pos) {
                if (pos.row > maxRow) maxRow = pos.row;
                if (pos.col > maxCol) maxCol = pos.col;
            }
        }
        if (maxRow === -1) return '';
        let csv = '';
        for (let r = 0; r <= maxRow; r++) {
            const rowArr = [];
            for (let c = 0; c <= maxCol; c++) {
                const cellId = appSpreadsheet ? appSpreadsheet.getCellId(r, c) : '';
                rowArr.push(escapeCSV(dataObj[cellId] || ''));
            }
            csv += rowArr.join(',') + '\n';
        }
        return csv;
    };

    const parseCSV = (text) => Fi.parseCSV(text);

    let DATA = [{
            id: 'general',
            name: 'Data',
            type: 'folder',
            expanded: true,
            children: [{
                    id: 'onboarding',
                    name: 'Reports 2024',
                    type: 'folder',
                    expanded: true,
                    children: [{
                            id: 'sub-1',
                            name: 'Q1 Report',
                            type: 'folder',
                            expanded: false,
                            children: []
                        },
                        {
                            id: 'f-csv-1',
                            name: 'sales_data.csv',
                            type: 'file'
                        },
                        {
                            id: 'f-xlsx-1',
                            name: 'revenue.xlsx',
                            type: 'file'
                        }
                    ]
                },
                {
                    id: 'f-csv-2',
                    name: 'monthly_metrics.csv',
                    type: 'file'
                }
            ]
        },
        {
            id: 'f-xlsx-2',
            name: 'yearly_targets.xlsx',
            type: 'file'
        }
    ];

    let fileDataStore = {
        'f-csv-1': {
            sheets: [{
                name: 'Sheet1',
                data: {
                    'A1': 'Region',
                    'B1': 'Q1 Sales',
                    'C1': 'Q2 Sales',
                    'A2': 'North',
                    'B2': '15000',
                    'C2': '18000',
                    'A3': 'South',
                    'B3': '12000',
                    'C3': '14500',
                    'A4': 'East',
                    'B4': '18000',
                    'C4': '21000',
                    'A5': 'West',
                    'B5': '9000',
                    'C5': '11000'
                }
            }],
            activeSheetIndex: 0
        },
        'f-xlsx-1': {
            sheets: [{
                name: 'Sheet1',
                data: {
                    'A1': 'Month',
                    'B1': 'Revenue',
                    'C1': 'Costs',
                    'A2': 'January',
                    'B2': '50000',
                    'C2': '30000',
                    'A3': 'February',
                    'B3': '55000',
                    'C3': '32000',
                    'A4': 'March',
                    'B4': '60000',
                    'C4': '35000'
                }
            }],
            activeSheetIndex: 0
        }
    };

    let openTabs = [];
    let activeTabId = null;
    let autosaveTimeout = null;
    let lastTreeSig = null;          // the tree as last read from / written to the store (it is only rewritten when it changed here)
    const saveStatusEl = document.getElementById('save-status');

    function setSaveStatus(state, detail) {
        if (!saveStatusEl) return;
        saveStatusEl.dataset.state = state;
        saveStatusEl.textContent = state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Not saved';
        saveStatusEl.title = state === 'error' ? ('Could not write to browser storage (' + (detail || 'unknown error') + '). Export your files to keep them.') : '';
    }

    /** Copy the live grid back into the file store (the store is otherwise only updated on tab/sheet switches). */
    function flushActiveSheet() {
        if (!activeTabId || !appSpreadsheet || appSpreadsheet.disabled) return;
        const file = fileDataStore[activeTabId];
        if (!file) return;
        if (!file.sheets) {
            file.sheets = [{ name: 'Sheet1', data: file.data || {} }];
            file.activeSheetIndex = 0;
        }
        const idx = file.activeSheetIndex || 0;
        // update in place: tab handlers hold references to these sheet objects
        const sheet = file.sheets[idx] || (file.sheets[idx] = { name: 'Sheet1' });
        const st = appSpreadsheet.getState();
        sheet.name = sheet.name || 'Sheet1';
        sheet.data = st.data;
        sheet.styles = st.styles;
        sheet.merges = st.merges;
        sheet.colWidths = st.colWidths;
        sheet.rowHeights = st.rowHeights;
        if (st.filters) sheet.filters = st.filters; else delete sheet.filters;
        if (st.view) sheet.view = st.view; else delete sheet.view;
        if (st.validations) sheet.validations = st.validations; else delete sheet.validations;
        if (st.condFormats) sheet.condFormats = st.condFormats; else delete sheet.condFormats;
    }

    // Only files that changed are written (the tree/tabs record is small and always written).
    const dirtyFiles = new Set();
    const sizeCache = new Map();     // file id -> serialized size, dropped whenever the file changes
    const markDirty = (id = activeTabId) => { if (id) { dirtyFiles.add(id); sizeCache.delete(id); } };
    const storedIds = new Set();     // file records that exist in the store
    let saveChain = Promise.resolve();
    let booted = false;

    function saveNow() {
        clearTimeout(autosaveTimeout);
        autosaveTimeout = null;
        if (!booted) return saveChain;           // nothing to save before the stored workspace has been loaded
        flushActiveSheet();
        const live = liveNodes();
        // changed files, plus files that came back (undo of a delete) and are not in the store any more
        const ids = new Set([...dirtyFiles].filter(id => fileDataStore[id]));
        for (const id of Object.keys(fileDataStore)) if (live.has(id) && !storedIds.has(id)) ids.add(id);
        dirtyFiles.clear();
        const files = {};
        ids.forEach(id => { files[id] = fileDataStore[id]; });
        const treeSig = JSON.stringify(DATA);
        const treeChanged = treeSig !== lastTreeSig;
        const meta = { openTabs, activeTabId };
        if (treeChanged) meta.DATA = DATA;                                // never overwrite a tree another tab saved with a stale copy
        const removed = [...storedIds].filter(id => !live.has(id));      // files deleted from the tree
        saveChain = saveChain.catch(() => {}).then(async () => {
            try {
                await KS.store.save(meta, files, removed);
                ids.forEach(id => storedIds.add(id));
                removed.forEach(id => storedIds.delete(id));
                if (treeChanged) lastTreeSig = treeSig;
                if (ids.size || removed.length || treeChanged) KS.sync.announce({ files: [...ids], removed, tree: treeChanged });
                if (!autosaveTimeout && !dirtyFiles.size) setSaveStatus('saved');
            } catch (err) {
                console.error('Autosave error:', err);
                ids.forEach(id => dirtyFiles.add(id));      // try again with the next save
                setSaveStatus('error', err && err.name);
            }
        });
        return saveChain;
    }

    /** Ids and names of every node that currently exists in the tree. */
    function liveNodes() {
        const map = new Map();
        (function walk(list) {
            for (const n of list || []) {
                map.set(n.id, n);
                if (n.children) walk(n.children);
            }
        })(DATA);
        return map;
    }

    /** Keep open tabs in sync with the tree: drop tabs of deleted files, follow renames. */
    function reconcileTabs() {
        if (!openTabs.length) return;
        const live = liveNodes();
        let renamed = false;
        for (const tab of openTabs) {
            const n = live.get(tab.id);
            if (n && n.name !== tab.name) { tab.name = n.name; renamed = true; }
        }
        const gone = openTabs.filter(tab => !live.has(tab.id));
        if (!gone.length) { if (renamed) renderTabs(); return; }
        const wasActive = gone.some(tab => tab.id === activeTabId);
        const activePos = openTabs.findIndex(tab => tab.id === activeTabId);
        if (wasActive) flushActiveSheet();
        openTabs = openTabs.filter(tab => live.has(tab.id));
        if (!wasActive) { renderTabs(); return; }
        activeTabId = null;
        if (openTabs.length) setActiveTab(openTabs[Math.min(Math.max(activePos - 1, 0), openTabs.length - 1)].id, true);
        else showEmptyState();
    }

    function showEmptyState() {
        activeTabId = null;
        appSpreadsheet.loadState({});
        appSpreadsheet.setDisabled(true);
        renderSheetTabs(null);
        renderTabs();
    }

    function triggerAutosave() {
        reconcileTabs();
        document.dispatchEvent(new CustomEvent('kam:tree-changed'));
        setSaveStatus('saving');
        clearTimeout(autosaveTimeout);
        autosaveTimeout = setTimeout(saveNow, 500);
    }

    // write pending edits when the page is hidden or closed (a debounced save may still be waiting)
    window.addEventListener('beforeunload', () => { if (autosaveTimeout || dirtyFiles.size) saveNow(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && (autosaveTimeout || dirtyFiles.size)) saveNow(); });

    // Formulas like =Sheet2!A1 look sheets up through the file that is currently open.
    KS.getSheetData = function (name) {
        const f = fileDataStore[activeTabId];
        if (!f || !f.sheets) return null;
        const lower = String(name).toLowerCase();
        const s = f.sheets.find(x => x.name === name) || f.sheets.find(x => String(x.name).toLowerCase() === lower);
        if (!s) return null;
        if (appSpreadsheet && s.name === appSpreadsheet.sheetName) return appSpreadsheet.data;
        return s.data || {};
    };

    // Named ranges belong to the open file.
    if (KS.names) KS.names.host = () => (activeTabId && fileDataStore[activeTabId]) || null;
    if (KS.tables) KS.tables.host = KS.names ? KS.names.host : () => (activeTabId && fileDataStore[activeTabId]) || null;

    /** Switch to a sheet of the open file by name (used by the name box). */
    KS.activateSheet = function (name) {
        const f = activeTabId && fileDataStore[activeTabId];
        if (!f || !f.sheets) return false;
        const idx = f.sheets.findIndex((s) => s.name === name);
        if (idx < 0) return false;
        if (idx === f.activeSheetIndex) return true;
        flushActiveSheet();
        markDirty();
        f.activeSheetIndex = idx;
        appSpreadsheet.loadState(f.sheets[idx]);
        renderSheetTabs(f);
        triggerAutosave();
        return true;
    };

    /** Values of a sheet as text (formulas evaluated) - used for CSV export. */
    function evaluatedData(data, sheetName, file) {
        const F = window.KSFormula;
        let hasFormula = false;
        for (const k in data) if (F.isFormula(data[k])) { hasFormula = true; break; }
        if (!hasFormula) return data;
        const resolver = (n) => {
            const s = file && file.sheets && file.sheets.find(x => x.name === n);
            return s ? (s.data || {}) : null;
        };
        const sh = KS.Spreadsheet.headless(data, sheetName, resolver, (file && file.names) || [], (file && file.tables) || []);
        const out = {};
        for (const k in data) {
            const m = F.isFormula(data[k]) ? /^([A-Z]+)(\d+)$/.exec(k) : null;
            out[k] = m ? sh.getText(parseInt(m[2], 10) - 1, F.colToIndex(m[1])) : data[k];
        }
        for (const [key, v] of sh._spillMap(null).cells) {        // cells filled by array results (UNIQUE, FILTER, ...)
            const r = Math.floor(key / 32768), c = key % 32768, id = sh.getCellId(r, c);
            if (data[id] === undefined || data[id] === '') out[id] = sh.getText(r, c);
        }
        return out;
    }

    const index = new Map();
    const treeEl = document.getElementById('tree');
    const searchEl = document.getElementById('kb-search');
    const selection = {
        ids: new Set(),
        anchorId: null,
        primaryId: null
    };

    function getSelectionArray() {
        if (!selection.ids.size) return [];
        const order = new Map([...treeEl.querySelectorAll('.tree-node')].map((n, i) => [n.parentElement.dataset.id, i]));
        return [...selection.ids].sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9));
    }

    function applySelectionVisuals() {
        treeEl.querySelectorAll('.tree-node.is-selected').forEach(n => n.classList.remove('is-selected'));
        for (const id of selection.ids) {
            const e = index.get(id);
            if (e) e.nodeEl.classList.add('is-selected');
        }
    }

    function selectNode(id, mode = 'replace') {
        if (!id) return;
        if (mode === 'replace') {
            selection.ids.clear();
            selection.ids.add(id);
            selection.anchorId = id;
            selection.primaryId = id;
        } else if (mode === 'toggle') {
            if (selection.ids.has(id)) {
                selection.ids.delete(id);
                if (selection.primaryId === id) selection.primaryId = selection.ids.values().next().value || null;
                if (selection.anchorId === id) selection.anchorId = selection.primaryId;
            } else {
                selection.ids.add(id);
                selection.anchorId = id;
                selection.primaryId = id;
            }
        } else if (mode === 'range') {
            if (!selection.anchorId) {
                selectNode(id, 'replace');
                return;
            }
            const rows = visibleRows().map(r => r.parentElement.dataset.id);
            const ai = rows.indexOf(selection.anchorId),
                bi = rows.indexOf(id);
            if (ai < 0 || bi < 0) {
                selectNode(id, 'replace');
                return;
            }
            const [from, to] = ai < bi ? [ai, bi] : [bi, ai];
            selection.ids.clear();
            for (let i = from; i <= to; i++) selection.ids.add(rows[i]);
            selection.primaryId = id;
        }
        applySelectionVisuals();
        treeEl.dispatchEvent(new CustomEvent('tree:select', {
            bubbles: true,
            detail: {
                ids: [...selection.ids],
                primaryId: selection.primaryId
            }
        }));
    }

    const genId = () => (crypto?.randomUUID?.() ?? 'n_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8));
    const levelClass = (d) => d === 0 ? 'parent' : d === 1 ? 'child' : 'nchild';
    const escapeHtml = (s) => s.replace(/[&<>"']/g, c => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    } [c]));

    function findParent(list, id) {
        for (const item of list) {
            if ((item.children || []).some(c => c.id === id)) return item;
            const d = findParent(item.children || [], id);
            if (d) return d;
        }
        return null;
    }

    function indexSubtree(node, out) {
        out.push(node.id);
        (node.children || []).forEach(c => indexSubtree(c, out));
    }

    function findAndRemove(list, id, removed) {
        for (let i = 0; i < list.length; i++) {
            if (list[i].id === id) {
                removed.push(list[i]);
                list.splice(i, 1);
                return true;
            }
            if (list[i].children && findAndRemove(list[i].children, id, removed)) return true;
        }
        return false;
    }

    function isDescendantOf(root, id) {
        if (root.id === id) return true;
        if (root.type !== 'folder') return false;
        for (const c of root.children || [])
            if (isDescendantOf(c, id)) return true;
        return false;
    }

    function folderDepthExceeds(node, baseDepth) {
        if (node.type === 'folder' && baseDepth > MAX_DEPTH) return true;
        if (node.type !== 'folder') return false;
        for (const c of node.children || [])
            if (folderDepthExceeds(c, baseDepth + 1)) return true;
        return false;
    }

    function filterDescendants(ids) {
        return ids.filter(id => {
            if (!index.get(id)) return false;
            for (const other of ids) {
                if (other === id) continue;
                const oe = index.get(other);
                if (!oe) continue;
                if (oe.node.type === 'folder' && isDescendantOf(oe.node, id)) return false;
            }
            return true;
        });
    }

    const HISTORY_LIMIT = 100;
    const history = {
        past: [],
        future: [],
        isApplying: false,
        _depth: 0,
        _batch: null,
        record(e) {
            if (this.isApplying) return;
            if (this._depth > 0) {
                this._batch.push(e);
                return;
            }
            this.past.push(e);
            if (this.past.length > HISTORY_LIMIT) this.past.shift();
            this.future.length = 0;
        },
        beginBatch() {
            if (this._depth === 0) this._batch = [];
            this._depth++;
        },
        endBatch() {
            this._depth--;
            if (this._depth === 0 && this._batch) {
                if (this._batch.length) {
                    this.past.push({
                        type: 'batch',
                        entries: this._batch
                    });
                    if (this.past.length > HISTORY_LIMIT) this.past.shift();
                    this.future.length = 0;
                }
                this._batch = null;
            }
        },
        undo() {
            const e = this.past.pop();
            if (!e) return false;
            this.isApplying = true;
            applyHistory(e, 'undo');
            this.isApplying = false;
            this.future.push(e);
            triggerAutosave();
            return true;
        },
        redo() {
            const e = this.future.pop();
            if (!e) return false;
            this.isApplying = true;
            applyHistory(e, 'redo');
            this.isApplying = false;
            this.past.push(e);
            triggerAutosave();
            return true;
        }
    };

    // ---- dashboards point at files by name: renaming / moving a file (or a folder) updates those references ------
    const pathMap = () => new Map(window.KSDash.listFiles(DATA).map((f) => [f.id, f.path]));

    /** Rewrites the file references inside every dashboard's HTML / JS; returns how many dashboards changed. */
    function applyDashRules(rules) {
        const D = window.KSDash;
        if (!D || !rules || !rules.length) return 0;
        document.dispatchEvent(new CustomEvent('kam:dash-before-rewrite'));     // an open editor saves what is still pending
        let n = 0;
        for (const id of Object.keys(fileDataStore)) {
            const e = fileDataStore[id];
            if (!e || e.kind !== 'dashboard') continue;
            let changed = false;
            for (const k of ['html', 'js']) {
                const t = D.rewriteRefs(e[k] || '', rules);
                if (t !== (e[k] || '')) { e[k] = t; changed = true; }
            }
            if (changed) { n++; markDirty(id); document.dispatchEvent(new CustomEvent('kam:dash-changed', { detail: { id } })); }
        }
        return n;
    }

    /** After a rename / move: compares paths with `before`, fixes the dashboards, returns { rules } for the history entry (or null). */
    function rewriteDashRefs(before) {
        const D = window.KSDash;
        if (!D || !before) return null;
        const changes = [];
        for (const f of D.listFiles(DATA)) {
            const o = before.get(f.id);
            if (o !== undefined && o !== f.path) changes.push({ from: o, to: f.path });
        }
        if (!changes.length) return null;
        const rules = D.planRewrites(changes);
        const n = applyDashRules(rules);
        if (!n) return null;
        if (KS.toast) KS.toast('Updated file references in ' + n + ' dashboard' + (n === 1 ? '' : 's') + '.');
        return { rules };
    }

    function applyHistory(entry, direction) {
        if (entry.type === 'batch') {
            const list = direction === 'undo' ? [...entry.entries].reverse() : entry.entries;
            for (const e of list) applyHistory(e, direction);
            return;
        }
        switch (entry.type) {
            case 'add':
                if (direction === 'undo') deleteNodeRaw(entry.id);
                else insertNodeAt(entry.node, entry.parentId, entry.index);
                break;
            case 'delete':
                if (direction === 'undo') insertNodeAt(entry.node, entry.parentId, entry.index);
                else deleteNodeRaw(entry.node.id);
                break;
            case 'rename':
                applyRenameRaw(entry.id, direction === 'undo' ? entry.oldName : entry.newName);
                if (entry.rules) applyDashRules(direction === 'undo' ? window.KSDash.invertRules(entry.rules) : entry.rules);
                break;
            case 'move':
                if (direction === 'undo') moveNodeRaw(entry.id, entry.oldParentId, entry.oldIndex);
                else moveNodeRaw(entry.id, entry.newParentId, entry.newIndex);
                if (entry.rules) applyDashRules(direction === 'undo' ? window.KSDash.invertRules(entry.rules) : entry.rules);
                break;
        }
    }

    function createNode(node, depth) {
        const isFolder = node.type === 'folder';
        const kids = isFolder ? (node.children || []) : [];
        const hasKids = kids.length > 0;
        const branchEl = document.createElement('div');
        branchEl.className = 'tree-branch ' + levelClass(depth);
        branchEl.dataset.id = node.id;
        branchEl.dataset.depth = depth;
        if (hasKids && node.expanded) branchEl.classList.add('is-open');

        const trunk = document.createElement('div');
        trunk.className = 'tree-line trunk';
        const elbow = document.createElement('div');
        elbow.className = 'tree-line elbow';
        branchEl.append(trunk, elbow);

        const nodeEl = document.createElement('div');
        nodeEl.className = 'tree-node';
        nodeEl.tabIndex = -1;
        nodeEl.setAttribute('role', 'treeitem');
        nodeEl.setAttribute('aria-level', depth + 1);
        if (hasKids) nodeEl.setAttribute('aria-expanded', String(!!node.expanded));

        const twisty = document.createElement('span');
        twisty.className = 'twisty' + (hasKids ? '' : ' is-empty');
        twisty.innerHTML = ICONS.chevron;

        const ico = document.createElement('span');
        ico.className = 'ico';
        if (isFolder) ico.innerHTML = ICONS.folder;
        else {
            const {
                shape,
                color
            } = iconFor(node);
            ico.innerHTML = ICONS[shape] || ICONS.file;
            if (color) ico.style.color = color;
        }

        const label = document.createElement('span');
        label.className = 'label';
        label.textContent = node.name;
        if (!isFolder && isImageId(node.id)) nodeEl.title = 'Picture - it is used in Dashboards, not shown in Sheets';

        const actions = document.createElement('div');
        actions.className = 'node-actions';
        let html = '';
        if (isFolder) html += `<button class="node-action" type="button" data-action="add-child" title="New inside" aria-label="New inside">${ICONS.plus}</button>`;
        html += `<button class="node-action" type="button" data-action="rename" title="Rename" aria-label="Rename">${ICONS.rename}</button>`;
        html += `<button class="node-action" type="button" data-action="duplicate" title="Duplicate" aria-label="Duplicate">${ICONS.duplicate}</button>`;
        html += `<button class="node-action" type="button" data-action="delete" title="Delete" aria-label="Delete">${ICONS.del}</button>`;
        actions.innerHTML = html;

        nodeEl.append(twisty, ico, label, actions);
        branchEl.appendChild(nodeEl);

        if (hasKids) {
            const box = document.createElement('div');
            box.className = 'tree-children' + (node.expanded ? ' is-open' : '');
            box.style.height = node.expanded ? 'auto' : '0px';
            box.setAttribute('role', 'group');
            box.style.setProperty('--indent', indentForDepth(depth + 1));
            kids.forEach(child => box.appendChild(createNode(child, depth + 1)));
            branchEl.appendChild(box);
        }
        index.set(node.id, {
            node,
            el: branchEl,
            nodeEl
        });
        return branchEl;
    }

    function renderTree(data) {
        index.clear();
        selection.ids.clear();
        selection.anchorId = null;
        selection.primaryId = null;
        treeEl.innerHTML = '';
        const frag = document.createDocumentFragment();
        data.forEach(n => frag.appendChild(createNode(n, 0)));
        treeEl.appendChild(frag);
    }

    function setOpen(id, open, animate = true) {
        const entry = index.get(id);
        if (!entry) return;
        const {
            node,
            el,
            nodeEl
        } = entry;
        const box = el.querySelector(':scope > .tree-children');
        if (!box) return;
        node.expanded = open;
        el.classList.toggle('is-open', open);
        box.classList.toggle('is-open', open);
        nodeEl.setAttribute('aria-expanded', String(open));
        if (box._onEnd) {
            box.removeEventListener('transitionend', box._onEnd);
            box._onEnd = null;
        }
        const h = box.scrollHeight;
        if (!animate || h === 0) {
            box.style.height = open ? 'auto' : '0px';
            return;
        }
        box.style.height = (open ? 0 : h) + 'px';
        void box.offsetHeight;
        box.style.height = (open ? h : 0) + 'px';
        if (open) {
            box._onEnd = (e) => {
                if (e.target !== box || e.propertyName !== 'height') return;
                box.style.height = 'auto';
                box.removeEventListener('transitionend', box._onEnd);
                box._onEnd = null;
            };
            box.addEventListener('transitionend', box._onEnd);
        }
    }

    function toggleNode(id) {
        const entry = index.get(id);
        if (!entry) return;
        const box = entry.el.querySelector(':scope > .tree-children');
        if (!box) return;
        setOpen(id, !entry.node.expanded);
    }

    function syncBranchState(branchEl) {
        const id = branchEl?.dataset?.id;
        if (!id) return;
        const entry = index.get(id);
        if (!entry) return;
        const hasKids = (entry.node.children || []).length > 0;
        const twisty = entry.nodeEl.querySelector('.twisty');
        const box = branchEl.querySelector(':scope > .tree-children');
        if (hasKids) {
            twisty?.classList.remove('is-empty');
            return;
        }
        twisty?.classList.add('is-empty');
        entry.node.expanded = false;
        branchEl.classList.remove('is-open');
        entry.nodeEl.removeAttribute('aria-expanded');
        if (box) box.remove();
    }

    function updateSubtreeDepths(branchEl, newDepth) {
        branchEl.dataset.depth = newDepth;
        branchEl.classList.remove('parent', 'child', 'nchild');
        branchEl.classList.add(levelClass(newDepth));
        const nodeEl = branchEl.querySelector(':scope > .tree-node');
        if (nodeEl) nodeEl.setAttribute('aria-level', newDepth + 1);
        const box = branchEl.querySelector(':scope > .tree-children');
        if (!box) return;
        box.style.setProperty('--indent', indentForDepth(newDepth + 1));
        for (const child of Array.from(box.children)) updateSubtreeDepths(child, newDepth + 1);
    }

    function moveNodeRaw(id, newParentId, insertIndex = null) {
        const entry = index.get(id);
        if (!entry) return false;
        const node = entry.node;
        const isRoot = newParentId === null || newParentId === undefined;
        if (!isRoot && id === newParentId) return false;
        let newParentEntry = null,
            newBaseDepth = 0;
        if (!isRoot) {
            newParentEntry = index.get(newParentId);
            if (!newParentEntry) return false;
            if (newParentEntry.node.type !== 'folder') return false;
            if (node.type === 'folder' && isDescendantOf(node, newParentId)) return false;
            newBaseDepth = parseInt(newParentEntry.el.dataset.depth, 10) + 1;
        }
        if (folderDepthExceeds(node, newBaseDepth)) return false;
        const oldParent = findParent(DATA, id);
        const oldChildren = oldParent ? oldParent.children : DATA;
        const oldIndex = oldChildren.findIndex(n => n.id === id);
        if (oldIndex === -1) return false;
        const [movedNode] = oldChildren.splice(oldIndex, 1);
        const newChildren = isRoot ? DATA : newParentEntry.node.children;
        let insertAt = insertIndex === null ? newChildren.length : insertIndex;
        insertAt = Math.max(0, Math.min(insertAt, newChildren.length));
        newChildren.splice(insertAt, 0, movedNode);
        const branchEl = entry.el;
        branchEl.remove();
        if (isRoot) {
            const ref = treeEl.children[insertAt] || null;
            treeEl.insertBefore(branchEl, ref);
            updateSubtreeDepths(branchEl, 0);
        } else {
            const newParentBranch = newParentEntry.el;
            let box = newParentBranch.querySelector(':scope > .tree-children');
            if (!box) {
                box = document.createElement('div');
                box.className = 'tree-children';
                box.setAttribute('role', 'group');
                box.style.height = '0px';
                box.style.setProperty('--indent', indentForDepth(newBaseDepth));
                newParentBranch.appendChild(box);
            }
            const ref = box.children[insertAt] || null;
            box.insertBefore(branchEl, ref);
            updateSubtreeDepths(branchEl, newBaseDepth);
            syncBranchState(newParentBranch);
            const pEntry = index.get(newParentId);
            if (!pEntry.node.expanded) {
                void box.offsetHeight;
                setOpen(newParentId, true);
            } else box.style.height = 'auto';
        }
        if (oldParent && (!newParentEntry || oldParent.id !== newParentId)) {
            const oldPE = index.get(oldParent.id);
            if (oldPE) syncBranchState(oldPE.el);
        }
        treeEl.dispatchEvent(new CustomEvent('tree:move', {
            bubbles: true,
            detail: {
                id,
                node: movedNode,
                oldParentId: oldParent ? oldParent.id : null,
                newParentId: newParentId ?? null,
                index: insertAt
            }
        }));
        return true;
    }

    function moveNode(id, newParentId, insertIndex = null) {
        const oldParent = findParent(DATA, id);
        const oldChildren = oldParent ? oldParent.children : DATA;
        const oldIndex = oldChildren.findIndex(n => n.id === id);
        if (oldIndex === -1) return false;
        const before = pathMap();
        const ok = moveNodeRaw(id, newParentId, insertIndex);
        if (!ok) return false;
        const fix = rewriteDashRefs(before);
        const newParent = findParent(DATA, id);
        const newChildren = newParent ? newParent.children : DATA;
        const newIndex = newChildren.findIndex(n => n.id === id);
        history.record({
            type: 'move',
            id,
            oldParentId: oldParent ? oldParent.id : null,
            oldIndex,
            newParentId: newParent ? newParent.id : null,
            newIndex,
            rules: fix ? fix.rules : undefined
        });
        triggerAutosave();
        return true;
    }

    function moveRelative(id, siblingId, before) {
        if (id === siblingId) return false;
        if (!index.get(siblingId)) return false;
        const sibParent = findParent(DATA, siblingId);
        const targetParentId = sibParent ? sibParent.id : null;
        const targetChildren = sibParent ? sibParent.children : DATA;
        const myParent = findParent(DATA, id);
        const sameParent = (myParent ? myParent.id : null) === targetParentId;
        let sibIdx = targetChildren.findIndex(n => n.id === siblingId);
        if (sibIdx === -1) return false;
        if (sameParent) {
            const myIdx = targetChildren.findIndex(n => n.id === id);
            if (myIdx >= 0 && myIdx < sibIdx) sibIdx -= 1;
        }
        const targetIndex = before ? sibIdx : sibIdx + 1;
        return moveNode(id, targetParentId, targetIndex);
    }
    const moveBefore = (id, sib) => moveRelative(id, sib, true);
    const moveAfter = (id, sib) => moveRelative(id, sib, false);

    function moveUp(id) {
        const p = findParent(DATA, id);
        const sib = p ? p.children : DATA;
        const i = sib.findIndex(n => n.id === id);
        if (i <= 0) return false;
        return moveNode(id, p ? p.id : null, i - 1);
    }

    function moveDown(id) {
        const p = findParent(DATA, id);
        const sib = p ? p.children : DATA;
        const i = sib.findIndex(n => n.id === id);
        if (i === -1 || i === sib.length - 1) return false;
        return moveNode(id, p ? p.id : null, i + 1);
    }

    function moveOutdent(id) {
        const p = findParent(DATA, id);
        if (!p) return false;
        const gp = findParent(DATA, p.id);
        const gpId = gp ? gp.id : null;
        const gpChildren = gp ? gp.children : DATA;
        const pIdx = gpChildren.findIndex(n => n.id === p.id);
        if (pIdx === -1) return false;
        return moveNode(id, gpId, pIdx + 1);
    }

    function moveIndent(id) {
        const p = findParent(DATA, id);
        const sib = p ? p.children : DATA;
        const i = sib.findIndex(n => n.id === id);
        if (i <= 0) return false;
        const prev = sib[i - 1];
        if (prev.type !== 'folder') return false;
        prev.children = prev.children || [];
        return moveNode(id, prev.id, prev.children.length);
    }

    function insertNodeAt(node, parentId, position) {
        const isRoot = parentId === null || parentId === undefined;
        const list = isRoot ? DATA : index.get(parentId).node.children;
        const pos = Math.max(0, Math.min(position ?? list.length, list.length));
        list.splice(pos, 0, node);
        const depth = isRoot ? 0 : parseInt(index.get(parentId).el.dataset.depth, 10) + 1;
        const branchEl = createNode(node, depth);
        if (isRoot) {
            const ref = treeEl.children[pos] || null;
            treeEl.insertBefore(branchEl, ref);
        } else {
            const pBranch = index.get(parentId).el;
            let box = pBranch.querySelector(':scope > .tree-children');
            if (!box) {
                box = document.createElement('div');
                box.className = 'tree-children';
                box.setAttribute('role', 'group');
                box.style.height = '0px';
                box.style.setProperty('--indent', indentForDepth(depth));
                pBranch.appendChild(box);
            }
            const ref = box.children[pos] || null;
            box.insertBefore(branchEl, ref);
            syncBranchState(pBranch);
            const pE = index.get(parentId);
            if (!pE.node.expanded) setOpen(parentId, true);
            else box.style.height = 'auto';
        }
        return branchEl;
    }

    function addNode(parentId, {
        name,
        type = 'folder',
        dash = null
    } = {}) {
        const isRoot = parentId === null || parentId === undefined;
        if (!name) name = dash ? 'Untitled dashboard.dash' : type === 'file' ? 'untitled.csv' : 'New Folder';
        const newNode = {
            id: genId(),
            name,
            type,
            expanded: false
        };
        if (type === 'folder') newNode.children = [];
        if (dash) { fileDataStore[newNode.id] = window.KSDash.emptyEntry(dash); markDirty(newNode.id); }
        let parentBranch = null,
            parentDepth = -1,
            insertIdx = 0;
        if (isRoot) {
            DATA.push(newNode);
            insertIdx = DATA.length - 1;
        } else {
            const pe = index.get(parentId);
            if (!pe || pe.node.type !== 'folder') return null;
            parentBranch = pe.el;
            parentDepth = parseInt(parentBranch.dataset.depth, 10);
            if (type === 'folder' && parentDepth >= MAX_DEPTH) {
                parentBranch.animate([{
                    transform: 'translateX(0)'
                }, {
                    transform: 'translateX(-3px)'
                }, {
                    transform: 'translateX(3px)'
                }, {
                    transform: 'translateX(0)'
                }], {
                    duration: 220
                });
                return null;
            }
            pe.node.children = pe.node.children || [];
            pe.node.children.push(newNode);
            insertIdx = pe.node.children.length - 1;
        }
        if (isRoot) treeEl.appendChild(createNode(newNode, 0));
        else {
            let box = parentBranch.querySelector(':scope > .tree-children');
            if (!box) {
                box = document.createElement('div');
                box.className = 'tree-children';
                box.setAttribute('role', 'group');
                box.style.height = '0px';
                box.style.setProperty('--indent', indentForDepth(parentDepth + 1));
                parentBranch.appendChild(box);
            }
            box.appendChild(createNode(newNode, parentDepth + 1));
            syncBranchState(parentBranch);
            const pe = index.get(parentId);
            if (!pe.node.expanded) setOpen(parentId, true);
            else box.style.height = 'auto';
        }
        const addEntry = {
            type: 'add',
            id: newNode.id,
            node: newNode,
            parentId: parentId ?? null,
            index: insertIdx
        };
        history.record(addEntry);
        const e = index.get(newNode.id);
        if (e) e.addEntry = addEntry;
        selectNode(newNode.id, 'replace');
        requestAnimationFrame(() => startRename(newNode.id, {
            isNew: true
        }));
        treeEl.dispatchEvent(new CustomEvent('tree:add', {
            bubbles: true,
            detail: {
                id: newNode.id,
                node: newNode,
                parentId: parentId ?? null
            }
        }));
        triggerAutosave();
        return newNode.id;
    }

    function applyRenameRaw(id, name) {
        const e = index.get(id);
        if (!e) return;
        e.node.name = name;
        const label = e.nodeEl.querySelector('.label');
        if (label) label.textContent = name;
        if (e.node.type === 'file') {
            const ico = e.nodeEl.querySelector('.ico');
            if (ico) {
                const {
                    shape,
                    color
                } = resolveFileIcon(name, kindFlag(id));
                ico.innerHTML = ICONS[shape] || ICONS.file;
                if (color) ico.style.color = color;
                else ico.style.removeProperty('color');
            }
        }
    }

    /** A picture keeps an image extension so it never turns into a file that looks like a spreadsheet. */
    function fixImageName(id, name) {
        const e = index.get(id);
        if (name && e && e.node.type === 'file' && isDashId(id)) return /\.dash$/i.test(name) ? name : name + '.dash';
        if (!name || !e || e.node.type !== 'file' || !isImageId(id) || Fi.isImageName(name)) return name;
        const ext = Fi.extOf(e.node.name);
        return ext ? name + '.' + ext : name;
    }

    function renameNode(id, rawName) {
        const entry = index.get(id);
        if (!entry) return false;
        const name = fixImageName(id, String(rawName || '').trim());
        if (!name || name === entry.node.name) return false;
        const oldName = entry.node.name;
        const before = pathMap();
        applyRenameRaw(id, name);
        const fix = rewriteDashRefs(before);
        history.record({ type: 'rename', id, oldName, newName: name, rules: fix ? fix.rules : undefined });
        treeEl.dispatchEvent(new CustomEvent('tree:rename', { bubbles: true, detail: { id, name, node: entry.node } }));
        if (currentSearchQuery) applySearch(currentSearchQuery);
        triggerAutosave();
        return true;
    }

    function startRename(id, {
        isNew = false
    } = {}) {
        const entry = index.get(id);
        if (!entry) return;
        const label = entry.nodeEl.querySelector('.label');
        if (!label || label.dataset.editing === '1') return;
        const oldName = entry.node.name;
        label.dataset.editing = '1';
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'label-input';
        input.value = oldName;
        label.replaceWith(input);
        input.focus();
        if (isNew || entry.node.type === 'folder') input.select();
        else {
            const dot = oldName.lastIndexOf('.');
            if (dot > 0 && dot < oldName.length - 1) input.setSelectionRange(0, dot);
            else input.select();
        }
        let cancelled = false,
            finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            input.removeEventListener('blur', onBlur);
            input.removeEventListener('keydown', onKey);
            const value = fixImageName(id, input.value.trim());
            if (isNew && (cancelled || !value)) {
                const e = index.get(id);
                if (e?.addEntry) {
                    const last = history.past[history.past.length - 1];
                    if (last === e.addEntry) history.past.pop();
                }
                const p = findParent(DATA, id);
                const pid = p ? p.id : null;
                deleteNodeRaw(id);
                if (pid) index.get(pid)?.nodeEl.focus();
                triggerAutosave();
                return;
            }
            if (cancelled || !value || value === oldName) {
                input.replaceWith(label);
                delete label.dataset.editing;
                return;
            }
            input.replaceWith(label);
            const before = pathMap();
            applyRenameRaw(id, value);
            const fix = rewriteDashRefs(before);
            history.record({
                type: 'rename',
                id,
                oldName,
                newName: value,
                rules: fix ? fix.rules : undefined
            });
            treeEl.dispatchEvent(new CustomEvent('tree:rename', {
                bubbles: true,
                detail: {
                    id,
                    name: value,
                    node: entry.node
                }
            }));
            delete label.dataset.editing;
            if (currentSearchQuery) applySearch(currentSearchQuery);
            triggerAutosave();
        };
        const onBlur = () => finish();
        const onKey = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                input.blur();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelled = true;
                input.blur();
            }
            e.stopPropagation();
        };
        input.addEventListener('blur', onBlur);
        input.addEventListener('keydown', onKey);
    }

    function deleteNodeRaw(id) {
        const entry = index.get(id);
        if (!entry) return false;
        const parentNode = findParent(DATA, id);
        const parentId = parentNode ? parentNode.id : null;
        const list = parentNode ? parentNode.children : DATA;
        const position = list.findIndex(n => n.id === id);
        if (position === -1) return false;
        const removed = [];
        if (!findAndRemove(DATA, id, removed)) return false;
        const ids = [];
        removed.forEach(n => indexSubtree(n, ids));
        ids.forEach(x => index.delete(x));
        entry.el.remove();
        removed.forEach(n => {
            if (n.type === 'file') fileContents.delete(n.id);
        });
        for (const x of ids) selection.ids.delete(x);
        if (selection.anchorId && ids.includes(selection.anchorId)) selection.anchorId = null;
        if (selection.primaryId && ids.includes(selection.primaryId)) selection.primaryId = null;
        if (parentId) {
            const pE = index.get(parentId);
            if (pE) syncBranchState(pE.el);
        }
        return true;
    }

    function deleteNode(id) {
        const entry = index.get(id);
        if (!entry) return;
        const parentNode = findParent(DATA, id);
        const parentId = parentNode ? parentNode.id : null;
        const list = parentNode ? parentNode.children : DATA;
        const position = list.findIndex(n => n.id === id);
        if (position === -1) return;
        const snapshot = entry.node;
        if (!deleteNodeRaw(id)) return;
        history.record({
            type: 'delete',
            node: snapshot,
            parentId,
            index: position
        });
        treeEl.dispatchEvent(new CustomEvent('tree:delete', {
            bubbles: true,
            detail: {
                id,
                node: snapshot
            }
        }));
        if (currentSearchQuery) applySearch(currentSearchQuery);
        triggerAutosave();
    }

    function deleteSelected() {
        const ids = getSelectionArray();
        if (!ids.length) return;
        const filtered = filterDescendants(ids);
        if (filtered.length > 1) history.beginBatch();
        for (const id of filtered) deleteNode(id);
        if (filtered.length > 1) history.endBatch();
    }

    function cloneWithNewIds(node) {
        const newId = genId();
        const clone = {
            id: newId,
            name: node.name,
            type: node.type,
            expanded: false
        };
        if (node.type === 'folder') {
            clone.children = (node.children || []).map(cloneWithNewIds);
        } else {
            const blob = fileContents.get(node.id);
            if (blob) fileContents.set(newId, blob);
            const src = fileDataStore[node.id];
            if (src) { fileDataStore[newId] = JSON.parse(JSON.stringify(src)); markDirty(newId); }
        }
        return clone;
    }

    function uniqueDuplicateName(originalName, siblings) {
        const dot = originalName.lastIndexOf('.');
        const hasExt = dot > 0 && dot < originalName.length - 1;
        const base = hasExt ? originalName.slice(0, dot) : originalName;
        const ext = hasExt ? originalName.slice(dot) : '';
        const names = new Set(siblings.map(s => s.name));
        let candidate = `${base} copy${ext}`;
        if (!names.has(candidate)) return candidate;
        let n = 2;
        while (true) {
            candidate = `${base} copy ${n}${ext}`;
            if (!names.has(candidate)) return candidate;
            n++;
        }
    }

    function duplicateNode(id) {
        const entry = index.get(id);
        if (!entry) return null;
        flushActiveSheet();
        const parent = findParent(DATA, id);
        const siblings = parent ? parent.children : DATA;
        const origIndex = siblings.findIndex(n => n.id === id);
        if (origIndex === -1) return null;
        const clone = cloneWithNewIds(entry.node);
        clone.name = uniqueDuplicateName(entry.node.name, siblings);
        const insertAt = origIndex + 1;
        siblings.splice(insertAt, 0, clone);
        const depth = parent ? parseInt(index.get(parent.id).el.dataset.depth, 10) + 1 : 0;
        const branchEl = createNode(clone, depth);
        if (parent) {
            const box = index.get(parent.id).el.querySelector(':scope > .tree-children');
            const ref = box.children[insertAt] || null;
            box.insertBefore(branchEl, ref);
            const pE = index.get(parent.id);
            if (!pE.node.expanded) setOpen(parent.id, true);
            else box.style.height = 'auto';
        } else {
            const ref = treeEl.children[insertAt] || null;
            treeEl.insertBefore(branchEl, ref);
        }
        history.record({
            type: 'add',
            id: clone.id,
            node: clone,
            parentId: parent ? parent.id : null,
            index: insertAt
        });
        selectNode(clone.id, 'replace');
        treeEl.dispatchEvent(new CustomEvent('tree:add', {
            bubbles: true,
            detail: {
                id: clone.id,
                node: clone,
                parentId: parent ? parent.id : null,
                source: 'duplicate'
            }
        }));
        if (currentSearchQuery) applySearch(currentSearchQuery);
        triggerAutosave();
        return clone.id;
    }

    function duplicateSelected() {
        const ids = getSelectionArray();
        if (!ids.length) return;
        const filtered = filterDescendants(ids);
        if (filtered.length > 1) history.beginBatch();
        for (const id of filtered) duplicateNode(id);
        if (filtered.length > 1) history.endBatch();
    }

    function getColLabel(col) {
        let label = '';
        col++;
        while (col > 0) {
            let rem = (col - 1) % 26;
            label = String.fromCharCode(65 + rem) + label;
            col = Math.floor((col - 1) / 26);
        }
        return label;
    }

    // =================================================================================================
    //  Import: files, folders (picker or drag & drop), CSV / TXT / XLSX / PNG / JPG / SVG / WEBP
    // =================================================================================================
    const IMPORT_ACCEPT = '.csv,.txt,.xlsx,.png,.jpg,.jpeg,.svg,.webp,.dash,.html,.htm';
    const IMPORT_MAX_FILES = 2000;
    const IMPORT_MAX_TEXT = 100 * 1024 * 1024;
    let importBusy = false;
    const reportsOpen = () => !!document.querySelector('.main.is-reports, .main.is-dashboards');

    function getImportParentId() {
        const pid = selection.primaryId;
        if (!pid) return null;
        const entry = index.get(pid);
        if (!entry) return null;
        if (entry.node.type === 'folder') return pid;
        const parent = findParent(DATA, pid);
        return parent ? parent.id : null;
    }

    async function decodeText(file) {
        const buf = await file.arrayBuffer();
        try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
        catch (e) {
            try { return new TextDecoder('windows-1250').decode(buf); }      // Polish Excel exports
            catch (e2) { return new TextDecoder().decode(buf); }
        }
    }

    function measureImage(url) {
        return new Promise((resolve) => {
            const img = new Image();
            const done = (v) => { img.onload = img.onerror = null; resolve(v); };
            img.onload = () => done({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
            img.onerror = () => done({ w: 0, h: 0 });
            setTimeout(() => done({ w: 0, h: 0 }), 4000);
            img.src = url;
        });
    }

    /** Turns one picked file into a file-store entry. Throws an Error with a human message when it can't. */
    async function entryFromFile(file, name, notes) {
        const kind = Fi.kindOf(name);
        if (kind === 'image') {
            if (file.size > Fi.MAX_IMAGE_BYTES) throw new Error('is larger than ' + Fi.humanSize(Fi.MAX_IMAGE_BYTES) + ' (' + Fi.humanSize(file.size) + ')');
            const bytes = new Uint8Array(await file.arrayBuffer());
            const ext = Fi.extOf(name);
            if (!Fi.sniffImage(bytes, ext)) throw new Error('is not a valid ' + ext.toUpperCase() + ' image');
            const mime = Fi.mimeOf(name);
            const dataUrl = Fi.bytesToDataUrl(bytes, mime);
            const dims = await measureImage(dataUrl);
            return { kind: 'image', mime, bytes: bytes.length, dataUrl, w: dims.w, h: dims.h };
        }
        if (kind === 'dashboard') {
            if (file.size > 5 * 1024 * 1024) throw new Error('is too large for a dashboard (' + Fi.humanSize(file.size) + ')');
            try { return window.KSDash.entryFromText(await decodeText(file), Fi.extOf(name)); }
            catch (e) { throw new Error(e.message); }
        }
        if (Fi.extOf(name) === 'xlsx') {
            if (!window.KSXlsxRead) throw new Error('cannot be read: the XLSX reader did not load');
            const bytes = new Uint8Array(await file.arrayBuffer());
            let res;
            try { res = await window.KSXlsxRead.read(bytes); }
            catch (e) { throw new Error('could not be read as a workbook (' + (e && e.message || e) + ')'); }
            (res.warnings || []).forEach(w => notes.push(name + ': ' + w));
            return res.file;
        }
        if (file.size > IMPORT_MAX_TEXT) throw new Error('is too large (' + Fi.humanSize(file.size) + ')');
        const rows = parseCSV(await decodeText(file));
        const data = {};
        for (let r = 0; r < rows.length; r++) {
            const row = rows[r];
            for (let c = 0; c < row.length; c++) if (row[c] !== '') data[`${getColLabel(c)}${r + 1}`] = row[c];
        }
        return { sheets: [{ name: 'Sheet1', data }], activeSheetIndex: 0 };
    }

    // ---- progress + toast ------------------------------------------------------------------------------
    let progressEl = null;
    function showProgress(text) {
        if (!progressEl) {
            progressEl = document.createElement('div');
            progressEl.className = 'ki-progress';
            progressEl.setAttribute('role', 'status');
            progressEl.innerHTML = '<span class="ki-spin"></span><span class="ki-progress-text"></span>';
            document.body.appendChild(progressEl);
        }
        progressEl.querySelector('.ki-progress-text').textContent = text;
    }
    function hideProgress() { if (progressEl) { progressEl.remove(); progressEl = null; } }
    const tick = () => new Promise(r => setTimeout(r, 0));

    const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

    function showImportSummary(rep) {
        const parts = [];
        if (rep.sheets) parts.push(plural(rep.sheets, 'spreadsheet'));
        if (rep.dashboards) parts.push(plural(rep.dashboards, 'dashboard'));
        if (rep.images) parts.push(plural(rep.images, 'image'));
        if (rep.folders) parts.push(plural(rep.folders, 'folder'));
        const headline = parts.length ? 'Imported ' + parts.join(', ') + '.' : 'Nothing was imported.';
        const notes = rep.notes.slice();
        if (rep.flattened) notes.push(plural(rep.flattened, 'file') + ' sat deeper than ' + (MAX_DEPTH + 1) + ' folder levels and was placed in the deepest allowed folder.');
        if (rep.truncated) notes.push('Only the first ' + IMPORT_MAX_FILES + ' files of the dropped folders were read.');
        if (!rep.skipped.length && !notes.length) {
            KS.toast(headline);
            return;
        }
        return KS.dialog.custom((box, api) => {
            const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
            box.classList.add('ki-summary');
            box.appendChild(el('div', 'kd-title', rep.skipped.length && !parts.length ? 'Import failed' : 'Import finished'));
            box.appendChild(el('div', 'kd-message', headline));
            const list = (title, items) => {
                if (!items.length) return;
                box.appendChild(el('div', 'ki-sub', title + ' (' + items.length + ')'));
                const ul = el('ul', 'ki-list');
                items.slice(0, 12).forEach(t => ul.appendChild(el('li', '', t)));
                if (items.length > 12) ul.appendChild(el('li', 'ki-more', '… and ' + (items.length - 12) + ' more'));
                box.appendChild(ul);
            };
            list('Skipped', rep.skipped);
            list('Notes', notes);
            const row = el('div', 'kd-actions');
            const ok = el('button', 'kd-btn kd-primary', 'OK');
            ok.type = 'button';
            ok.addEventListener('click', () => api.close(undefined));
            row.appendChild(ok);
            box.appendChild(row);
            return { cancelValue: undefined, onEnter: () => api.close(undefined), focus: () => ok.focus() };
        });
    }

    /**
     * items: [{ file, path }] - path is relative ("Folder/sub/a.csv") for folders, the file name otherwise.
     * opts.parentId: target folder (null = top level); default = folder of the selected tree item.
     * Resolves to { ids } (top-level nodes created) or null.
     */
    async function importItems(items, opts = {}) {
        if (!items || !items.length) return null;
        if (importBusy) { KS.toast('An import is already running.'); return null; }
        importBusy = true;
        const rep = { sheets: 0, images: 0, dashboards: 0, folders: 0, skipped: [], notes: [], flattened: 0, truncated: !!opts.truncated };
        try {
            let parentId = opts.parentId !== undefined ? opts.parentId : getImportParentId();
            let parentEntry = parentId ? index.get(parentId) : null;
            if (parentId && (!parentEntry || parentEntry.node.type !== 'folder')) { parentId = null; parentEntry = null; }
            const baseDepth = parentEntry ? parseInt(parentEntry.el.dataset.depth, 10) : -1;
            const plan = Fi.planImport(items.map(it => ({ path: it.path || it.file.name, file: it.file })), baseDepth, MAX_DEPTH);
            rep.flattened = plan.flattened;
            const entries = plan.entries.sort((a, b) => (a.dirs.join('/') + '/' + a.name).localeCompare(b.dirs.join('/') + '/' + b.name, undefined, { numeric: true, sensitivity: 'base' }));

            const parentList = parentEntry ? (parentEntry.node.children || []) : DATA;
            const topTaken = new Set(parentList.map(n => n.name.toLowerCase()));
            const created = [];                       // top-level nodes to insert
            const folders = new Map();                // "a\0b" -> { node, taken }
            const ensureFolder = (dirs) => {
                if (!dirs.length) return { list: created, taken: topTaken };
                const key = dirs.join('\0');
                let f = folders.get(key);
                if (f) return { list: f.node.children, taken: f.taken };
                const up = ensureFolder(dirs.slice(0, -1));
                const name = Fi.uniqueName(dirs[dirs.length - 1], up.taken);
                up.taken.add(name.toLowerCase());
                const node = { id: genId(), name, type: 'folder', expanded: false, children: [] };
                up.list.push(node);
                f = { node, taken: new Set() };
                folders.set(key, f);
                rep.folders++;
                return { list: node.children, taken: f.taken };
            };

            let done = 0;
            const newFileIds = [];
            for (const e of entries) {
                done++;
                const kind = Fi.kindOf(e.name);
                if (kind === 'legacy') { rep.skipped.push(e.name + ': the old .xls format is not supported - save it as .xlsx first'); continue; }
                if (kind === 'unsupported') { rep.skipped.push(e.name + ': unsupported file type'); continue; }
                if (entries.length > 1 || kind !== 'sheet') { showProgress('Importing ' + done + ' / ' + entries.length + ' - ' + e.name); await tick(); }
                else showProgress('Importing ' + e.name);
                let entry;
                try { entry = await entryFromFile(e.item.file, e.name, rep.notes); }
                catch (err) { rep.skipped.push(e.name + ' ' + (err && err.message || err)); continue; }
                const target = ensureFolder(e.dirs);
                const wanted = entry.kind === 'dashboard' && !/\.dash$/i.test(e.name) ? Fi.stemOf(e.name) + '.dash' : e.name;
                const name = Fi.uniqueName(wanted, target.taken);
                target.taken.add(name.toLowerCase());
                const node = { id: genId(), name, type: 'file' };
                fileDataStore[node.id] = entry;
                markDirty(node.id);
                target.list.push(node);
                newFileIds.push(node.id);
                if (entry.kind === 'image') rep.images++; else if (entry.kind === 'dashboard') rep.dashboards++; else rep.sheets++;
            }
            hideProgress();

            if (!created.length) { await showImportSummary(rep); return null; }

            // folders first, then files, natural order - inside every new folder
            const byName = (a, b) => (a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1) || a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
            const sortRec = (list) => { list.sort(byName); list.forEach(n => n.children && sortRec(n.children)); };
            sortRec(created);

            flushActiveSheet();
            history.beginBatch();
            let at = parentList.length;
            for (const node of created) {
                insertNodeAt(node, parentId, at);
                history.record({ type: 'add', id: node.id, node, parentId, index: at });
                at++;
            }
            history.endBatch();
            if (currentSearchQuery) applySearch(currentSearchQuery);
            selectNode(created[created.length - 1].id, 'replace');
            const onlySheet = newFileIds.length === 1 && created.length === 1 && created[0].type === 'file' && !isImageId(created[0].id) && !isDashId(created[0].id);
            if (onlySheet && opts.open !== false && !reportsOpen()) openFileTab(created[0]);
            triggerAutosave();
            const ids = created.map(n => n.id);
            document.dispatchEvent(new CustomEvent('kam:imported', { detail: { ids, parentId } }));
            await showImportSummary(rep);
            return { ids };
        } catch (err) {
            console.error('Import failed', err);
            hideProgress();
            KS.dialog.alert({ title: 'Import failed', message: String(err && err.message || err) });
            return null;
        } finally {
            hideProgress();
            importBusy = false;
        }
    }

    let importInput = null;
    /** Opens the browser's file (or folder) picker and imports the choice. getParent() is read when the choice is made. */
    function pickAndImport({ folder = false, getParent = null } = {}) {
        if (importInput) importInput.remove();
        const input = importInput = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        input.hidden = true;
        input.dataset.ksImport = folder ? 'folder' : 'files';
        if (folder) input.webkitdirectory = true; else input.accept = IMPORT_ACCEPT;
        input.addEventListener('change', () => {
            const all = Array.from(input.files || []).map(f => ({ file: f, path: folder && f.webkitRelativePath ? f.webkitRelativePath : f.name }));
            input.remove();
            if (importInput === input) importInput = null;
            const items = all.slice(0, IMPORT_MAX_FILES);
            importItems(items, { parentId: getParent ? getParent() : undefined, truncated: all.length > items.length });
        });
        document.body.appendChild(input);
        input.click();
    }

    function openImportMenu(anchorEl, getParent) {
        closeAddMenu();
        const menu = document.createElement('div');
        menu.className = 'files-menu';
        menu.innerHTML = `
            <button class="files-menu-item" type="button" data-pick="files">
                <span class="files-menu-ico">${ICONS.file}</span><span>Files…</span>
                <span class="files-menu-hint">csv, xlsx, images</span>
            </button>
            <button class="files-menu-item" type="button" data-pick="folder">
                <span class="files-menu-ico">${ICONS.folder}</span><span>Folder…</span>
            </button>`;
        document.body.appendChild(menu);
        const r = anchorEl.getBoundingClientRect();
        const mw = menu.offsetWidth, mh = menu.offsetHeight;
        let x = r.left, y = r.bottom + 6;
        if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
        if (x < 8) x = 8;
        if (y + mh > window.innerHeight - 8) y = r.top - mh - 6;
        if (y < 8) y = 8;
        menu.style.left = x + 'px';
        menu.style.top = y + 'px';
        currentMenu = menu;
        menu.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-pick]');
            if (!btn) return;
            e.stopPropagation();
            closeAddMenu();
            pickAndImport({ folder: btn.dataset.pick === 'folder', getParent });
        });
        const onMouseDown = (e) => { if (!menu.contains(e.target)) closeAddMenu(); };
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); closeAddMenu(); } };
        setTimeout(() => {
            if (!currentMenu) return;
            document.addEventListener('mousedown', onMouseDown, true);
            document.addEventListener('keydown', onKey, true);
        }, 0);
        currentMenuCleanup = () => {
            document.removeEventListener('mousedown', onMouseDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
        menu.querySelector('button').focus();
    }

    // ---- drag & drop from the OS --------------------------------------------------------------------------
    (function setupDropImport() {
        const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
        let overlay = null, depth = 0;
        const dropTarget = () => {
            if (reportsOpen() && KS.reports) return KS.reports.currentFolderId();
            return getImportParentId();
        };
        const targetLabel = () => {
            const pid = dropTarget();
            const e = pid && index.get(pid);
            return e ? '“' + e.node.name + '”' : 'the top level';
        };
        const showOverlay = () => {
            if (!overlay) {
                overlay = document.createElement('div');
                overlay.className = 'ki-drop';
                overlay.innerHTML = '<div class="ki-drop-box"><div class="ki-drop-title">Drop to import</div><div class="ki-drop-sub"></div></div>';
                document.body.appendChild(overlay);
            }
            overlay.querySelector('.ki-drop-sub').textContent = 'Files and folders go into ' + targetLabel() + ' (csv, xlsx, png, jpg, svg, webp)';
        };
        const hideOverlay = () => { depth = 0; if (overlay) { overlay.remove(); overlay = null; } };
        document.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; depth++; showOverlay(); });
        document.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) hideOverlay(); });
        document.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
        document.addEventListener('drop', async (e) => {
            if (!hasFiles(e)) return;
            e.preventDefault();
            hideOverlay();
            const parentId = dropTarget();
            // the DataTransfer is only valid during the event: take everything out synchronously
            const entries = [], loose = [];
            for (const it of Array.from(e.dataTransfer.items || [])) {
                if (it.kind !== 'file') continue;
                const en = it.webkitGetAsEntry ? it.webkitGetAsEntry() : null;
                if (en) entries.push(en); else { const f = it.getAsFile(); if (f) loose.push(f); }
            }
            if (!entries.length && !loose.length) for (const f of Array.from(e.dataTransfer.files || [])) loose.push(f);
            try {
                showProgress('Reading dropped files…');
                const walked = await Fi.walkEntries(entries, IMPORT_MAX_FILES);
                hideProgress();
                const items = walked.items.concat(loose.map(f => ({ file: f, path: f.name }))).slice(0, IMPORT_MAX_FILES);
                importItems(items, { parentId, truncated: walked.truncated });
            } catch (err) {
                hideProgress();
                KS.dialog.alert({ title: 'Import failed', message: 'The dropped items could not be read: ' + (err && err.message || err) });
            }
        });
        window.addEventListener('blur', hideOverlay);
    })();

    function sanitizeFilename(name) {
        return name.replace(/[\\/:*?"<>|]/g, '_');
    }

    function writeSelectionToClipboard(sheet) {
        if (sheet.clipboard && sheet.clipboard.text !== undefined) navigator.clipboard.writeText(sheet.clipboard.text).catch(() => {});
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
            URL.revokeObjectURL(url);
            a.remove();
        }, 100);
    }

    function buildZip(entries) {
        const enc = new TextEncoder();
        const files = [];
        let offset = 0;
        const centralDir = [];
        for (const entry of entries) {
            const nameBytes = enc.encode(entry.path);
            const data = entry.data;
            const crc = crc32(data);
            const local = new Uint8Array(30 + nameBytes.length);
            const dv = new DataView(local.buffer);
            dv.setUint32(0, 0x04034b50, true);
            dv.setUint16(4, 20, true);
            dv.setUint16(6, 0x0800, true);      // names are UTF-8
            dv.setUint16(8, 0, true);
            dv.setUint16(10, 0, true);
            dv.setUint16(12, 0, true);
            dv.setUint32(14, crc, true);
            dv.setUint32(18, data.length, true);
            dv.setUint32(22, data.length, true);
            dv.setUint16(26, nameBytes.length, true);
            dv.setUint16(28, 0, true);
            local.set(nameBytes, 30);
            files.push(local, data);
            const cd = new Uint8Array(46 + nameBytes.length);
            const cdv = new DataView(cd.buffer);
            cdv.setUint32(0, 0x02014b50, true);
            cdv.setUint16(4, 20, true);
            cdv.setUint16(6, 20, true);
            cdv.setUint16(8, 0x0800, true);
            cdv.setUint16(10, 0, true);
            cdv.setUint16(12, 0, true);
            cdv.setUint16(14, 0, true);
            cdv.setUint32(16, crc, true);
            cdv.setUint32(20, data.length, true);
            cdv.setUint32(24, data.length, true);
            cdv.setUint16(28, nameBytes.length, true);
            cdv.setUint32(42, offset, true);
            cd.set(nameBytes, 46);
            centralDir.push(cd);
            offset += local.length + data.length;
        }
        let cdSize = 0;
        for (const cd of centralDir) cdSize += cd.length;
        const eocd = new Uint8Array(22);
        const edv = new DataView(eocd.buffer);
        edv.setUint32(0, 0x06054b50, true);
        edv.setUint16(8, entries.length, true);
        edv.setUint16(10, entries.length, true);
        edv.setUint32(12, cdSize, true);
        edv.setUint32(16, offset, true);
        const total = offset + cdSize + 22;
        const out = new Uint8Array(total);
        let pos = 0;
        for (const f of files) {
            out.set(f, pos);
            pos += f.length;
        }
        for (const cd of centralDir) {
            out.set(cd, pos);
            pos += cd.length;
        }
        out.set(eocd, pos);
        return new Blob([out], {
            type: 'application/zip'
        });
    }

    let crcTable = null;

    function crc32(data) {
        if (!crcTable) {
            crcTable = new Uint32Array(256);
            for (let i = 0; i < 256; i++) {
                let c = i;
                for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
                crcTable[i] = c;
            }
        }
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < data.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ data[i]) & 0xFF];
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    /* ---------- XLSX ---------- */
    const XLSX_ERRORS = new Set(['#DIV/0!', '#N/A', '#NAME?', '#NULL!', '#NUM!', '#REF!', '#VALUE!']);

    /** Everything the XLSX writer needs for one file: evaluated values, formulas, styles, layout, rules, names, tables. */
    function xlsxModel(file) {
        const F = window.KSFormula;
        const sheetsIn = file.sheets || [{ name: 'Sheet1', data: file.data || {} }];
        const resolver = (n) => { const s = sheetsIn.find((x) => x.name === n); return s ? (s.data || {}) : null; };
        const sheets = sheetsIn.map((sh) => {
            const data = sh.data || {}, styles = sh.styles || {};
            const hs = KS.Spreadsheet.headless(data, sh.name, resolver, file.names || [], file.tables || []);
            hs.styles = styles;
            hs.rows = 1048576; hs.cols = 16384;
            hs._loadFilters(sh.filters); hs._loadView(sh.view);
            hs._computeHidden();
            const ids = new Set(Object.keys(data));
            for (const id in styles) if (styles[id] && Object.keys(styles[id]).length) ids.add(id);
            for (const [key] of hs._spillMap(null).cells) { const r = Math.floor(key / 32768), c = key % 32768; ids.add(hs.getCellId(r, c)); }
            const cells = [];
            for (const id of ids) {
                const m = /^([A-Z]+)(\d+)$/.exec(id);
                if (!m) continue;
                const r = parseInt(m[2], 10) - 1, c = F.colToIndex(m[1]);
                const raw = data[id], st = styles[id];
                const isText = st && st.numberFormat === 'text';
                let v = hs.cellValue(null, r, c);
                if (v instanceof F.CellError) v = { err: XLSX_ERRORS.has(v.code) ? v.code : '#VALUE!' };
                if (v === undefined) v = null;
                const cell = { r, c, v, s: st };
                if (!isText && F.isFormula(raw)) {
                    cell.f = raw;
                    if (!st || !st.numberFormat) cell.dateKind = KS.Spreadsheet.dateFormulaKind(raw);
                }
                if (v === null && !cell.f && !(st && Object.keys(st).length)) continue;
                cells.push(cell);
            }
            const view = sh.view || {};
            return {
                name: sh.name, cells, merges: sh.merges || [], colWidths: sh.colWidths || [], rowHeights: sh.rowHeights || [],
                hiddenRows: [...hs.hiddenRows], hiddenCols: view.cols || [], freezeRows: view.fr || 0, freezeCols: view.fc || 0,
                validations: sh.validations || [], condFormats: sh.condFormats || []
            };
        });
        return { sheets, names: file.names || [], tables: file.tables || [], activeSheet: file.activeSheetIndex || 0 };
    }

    async function xlsxBytes(file) {
        return window.KSXlsx.build(xlsxModel(file), {
            currency: KS.settings.currency || 'GBP',
            currencySymbol: (code) => (KS.formats && KS.formats.currencySymbol ? KS.formats.currencySymbol(KS.settings.locale, code) : code)
        });
    }

    function askExportFormat(what) {
        return KS.dialog.custom((box, dlg) => {
            const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
            box.appendChild(el('div', 'kd-title', 'Export ' + what));
            box.appendChild(el('div', 'kd-message', 'Excel keeps every sheet with formulas, formatting, frozen panes, validation rules, conditional formats, named ranges and tables. CSV holds the values of the open sheet only.'));
            const row = el('div', 'kd-actions');
            const mk = (label, cls, val) => { const b = el('button', 'kd-btn' + (cls ? ' ' + cls : ''), label); b.type = 'button'; b.addEventListener('click', () => dlg.close(val)); return b; };
            const cancel = mk('Cancel', '', null), csv = mk('CSV', '', 'csv'), xl = mk('Excel (.xlsx)', 'kd-primary', 'xlsx');
            row.append(cancel, csv, xl);
            box.appendChild(row);
            return { cancelValue: null, onEnter: () => dlg.close('xlsx'), focus: () => xl.focus() };
        });
    }

    async function exportSelection() {
        const pid = selection.primaryId;
        if (!pid) {
            KS.dialog.alert({ title: 'Nothing to export', message: 'Select a file or folder first.' });
            return;
        }
        const entry = index.get(pid);
        if (!entry) return;
        return exportNode(entry.node);
    }

    async function exportNode(node) {
        if (node.type === 'file' && isImageId(node.id)) {          // pictures are downloaded as they were imported
            const img = fileDataStore[node.id];
            downloadBlob(new Blob([Fi.dataUrlToBytes(img.dataUrl)], { type: img.mime }), sanitizeFilename(node.name));
            return;
        }
        if (node.type === 'file' && isDashId(node.id)) {            // a dashboard is its three code tabs
            downloadBlob(new Blob([window.KSDash.entryToText(fileDataStore[node.id])], { type: 'application/json' }), sanitizeFilename(node.name));
            return;
        }
        const fmt = await askExportFormat(node.type === 'file' ? '“' + node.name + '”' : 'the folder “' + node.name + '”');
        if (!fmt) return;
        flushActiveSheet();
        const getDataForFile = (fileId) => {
            const f = fileDataStore[fileId];
            if (!f) return {};
            if (!f.sheets) return f.data || {};
            const s = f.sheets[f.activeSheetIndex || 0];
            if (!s) return {};
            return evaluatedData(s.data || {}, s.name, f);
        };
        const base = (n) => sanitizeFilename(n).replace(/\.[^/.]+$/, '');
        const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        try {
            if (node.type === 'file') {
                if (fmt === 'xlsx') {
                    const f = fileDataStore[node.id];
                    if (!f) { KS.dialog.alert({ title: 'Nothing to export', message: 'This file has no data yet.' }); return; }
                    downloadBlob(new Blob([await xlsxBytes(f)], { type: XLSX_MIME }), base(node.name) + '.xlsx');
                } else {
                    downloadBlob(new Blob([dataToCSV(getDataForFile(node.id))], { type: 'text/csv;charset=utf-8;' }), base(node.name) + '.csv');
                }
                return;
            }
            // a folder becomes a zip that keeps its sub-folders; pictures go in untouched
            const fileBytes = async (ch) => {
                if (isImageId(ch.id)) return { name: sanitizeFilename(ch.name), data: Fi.dataUrlToBytes(fileDataStore[ch.id].dataUrl) };
                if (isDashId(ch.id)) return { name: sanitizeFilename(ch.name), data: new TextEncoder().encode(window.KSDash.entryToText(fileDataStore[ch.id])) };
                if (fmt === 'xlsx') {
                    const f = fileDataStore[ch.id];
                    return f ? { name: base(ch.name) + '.xlsx', data: await xlsxBytes(f) } : null;
                }
                return { name: base(ch.name) + '.csv', data: new TextEncoder().encode(dataToCSV(getDataForFile(ch.id))) };
            };
            const zipEntries = [];
            const walk = async (folder, dir) => {
                const used = new Set();
                for (const ch of (folder.children || [])) {
                    if (ch.type === 'folder') {
                        const dn = Fi.uniqueName(sanitizeFilename(ch.name), used);
                        used.add(dn.toLowerCase());
                        await walk(ch, dir + dn + '/');
                    } else {
                        const out = await fileBytes(ch);
                        if (!out) continue;
                        const nm = Fi.uniqueName(out.name, used);
                        used.add(nm.toLowerCase());
                        zipEntries.push({ path: dir + nm, data: out.data });
                    }
                }
            };
            await walk(node, '');
            if (!zipEntries.length) { KS.dialog.alert({ title: 'Nothing to export', message: 'The selected folder is empty.' }); return; }
            downloadBlob(buildZip(zipEntries), sanitizeFilename(node.name) + '.zip');
        } catch (e) {
            console.error(e);
            KS.dialog.alert({ title: 'Export failed', message: String(e && e.message || e) });
        }
    }

    let currentSearchQuery = '';
    let preSearchExpanded = null;

    function applySearch(rawQuery) {
        const q = (rawQuery || '').trim().toLowerCase();
        currentSearchQuery = rawQuery;
        if (!q) {
            if (preSearchExpanded) {
                for (const [id, expanded] of preSearchExpanded) {
                    const e = index.get(id);
                    if (e && e.node.type === 'folder' && e.node.expanded !== expanded) setOpen(id, expanded, false);
                }
                preSearchExpanded = null;
            }
            for (const [, {
                    node,
                    nodeEl
                }] of index) {
                nodeEl.classList.remove('is-dimmed');
                const label = nodeEl.querySelector('.label');
                if (label) label.textContent = node.name;
            }
            return;
        }
        if (!preSearchExpanded) {
            preSearchExpanded = new Map();
            for (const [id, {
                    node
                }] of index)
                if (node.type === 'folder') preSearchExpanded.set(id, node.expanded);
        }
        const directMatches = new Set(),
            ancestorMatches = new Set();

        function walk(node, ancestors) {
            const matches = node.name.toLowerCase().includes(q);
            if (matches) {
                directMatches.add(node.id);
                ancestors.forEach(a => ancestorMatches.add(a));
            }
            if (node.children)
                for (const c of node.children) walk(c, [...ancestors, node.id]);
        }
        for (const root of DATA) walk(root, []);
        for (const id of ancestorMatches) {
            const e = index.get(id);
            if (e && !e.node.expanded) setOpen(id, true, false);
        }
        for (const [, {
                node,
                nodeEl
            }] of index) {
            const label = nodeEl.querySelector('.label');
            if (!label) continue;
            const isDirect = directMatches.has(node.id);
            const isAncestor = ancestorMatches.has(node.id);
            if (isDirect) {
                const lower = node.name.toLowerCase();
                const idx = lower.indexOf(q);
                const before = escapeHtml(node.name.slice(0, idx));
                const match = escapeHtml(node.name.slice(idx, idx + q.length));
                const after = escapeHtml(node.name.slice(idx + q.length));
                label.innerHTML = `${before}<mark class="hl">${match}</mark>${after}`;
                nodeEl.classList.remove('is-dimmed');
            } else if (isAncestor) {
                label.textContent = node.name;
                nodeEl.classList.remove('is-dimmed');
            } else {
                label.textContent = node.name;
                nodeEl.classList.add('is-dimmed');
            }
        }
    }

    function isVisible(nodeEl) {
        let el = nodeEl.parentElement;
        while (el && el !== treeEl) {
            if (el.classList.contains('tree-children') && !el.classList.contains('is-open')) return false;
            el = el.parentElement;
        }
        return true;
    }
    const visibleRows = () => [...treeEl.querySelectorAll('.tree-node')].filter(isVisible);

    function focusRow(nodeEl) {
        if (!nodeEl) return;
        nodeEl.focus({
            preventScroll: false
        });
        selectNode(nodeEl.parentElement.dataset.id, 'replace');
        nodeEl.scrollIntoView({
            block: 'nearest'
        });
    }

    const DRAG_THRESHOLD = 5,
        AUTO_EXPAND_MS = 620,
        EDGE_THRESHOLD = 48,
        EDGE_SPEED_MAX = 14;
    let drag = null,
        rafId = null,
        blockClick = false;

    function makeGhost(nodes) {
        const el = document.createElement('div');
        el.className = 'drag-ghost';
        const first = nodes[0];
        const isFolder = first.type === 'folder';
        let icoHtml, icoStyle = '';
        if (isFolder) icoHtml = ICONS.folder;
        else {
            const {
                shape,
                color
            } = iconFor(first);
            icoHtml = ICONS[shape] || ICONS.file;
            if (color) icoStyle = ` style="color:${color}"`;
        }
        el.innerHTML = `<span class="drag-ghost-ico"${icoStyle}>${icoHtml}</span><span class="drag-ghost-label"></span>${nodes.length > 1 ? `<span class="drag-ghost-count">+${nodes.length - 1}</span>` : ''}`;
        el.querySelector('.drag-ghost-label').textContent = first.name;
        return el;
    }

    function startDrag(e, ids, pendingReplaceId = null) {
        if (drag) cleanupDrag();
        const entries = ids.map(id => index.get(id)).filter(Boolean);
        if (!entries.length) return;
        drag = {
            ids,
            nodes: entries.map(en => en.node),
            startX: e.clientX,
            startY: e.clientY,
            lastX: e.clientX,
            lastY: e.clientY,
            active: false,
            ghost: null,
            dropTarget: null,
            expandTimer: null,
            expandId: null,
            pendingReplaceId
        };
        document.addEventListener('pointermove', onDragMove, true);
        document.addEventListener('pointerup', onDragEnd, true);
        document.addEventListener('pointercancel', onDragEnd, true);
    }

    function activateDrag() {
        drag.active = true;
        for (const id of drag.ids) {
            const b = index.get(id)?.el;
            if (b) b.classList.add('is-dragging');
        }
        drag.ghost = makeGhost(drag.nodes);
        document.body.appendChild(drag.ghost);
        positionGhost(drag.lastX, drag.lastY);
        document.body.classList.add('is-dragging');
    }

    function positionGhost(x, y) {
        if (!drag?.ghost) return;
        drag.ghost.style.transform = `translate(${x + 12}px, ${y - 16}px)`;
    }

    function onDragMove(e) {
        if (!drag) return;
        drag.lastX = e.clientX;
        drag.lastY = e.clientY;
        if (!drag.active) {
            const dx = e.clientX - drag.startX,
                dy = e.clientY - drag.startY;
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            activateDrag();
        }
        positionGhost(e.clientX, e.clientY);
        updateDropTarget(e.clientX, e.clientY);
        if (!rafId) rafId = requestAnimationFrame(autoScrollTick);
    }

    function onDragEnd() {
        if (!drag) return;
        const wasActive = drag.active,
            target = drag.dropTarget,
            ids = drag.ids,
            pendingId = drag.pendingReplaceId;
        if (wasActive) {
            blockClick = true;
            requestAnimationFrame(() => {
                blockClick = false;
            });
            if (target) performDrop(ids, target);
        } else if (pendingId) selectNode(pendingId, 'replace');
        cleanupDrag();
    }

    function cleanupDrag() {
        if (!drag) return;
        cancelAutoExpand();
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
        if (drag.ghost) drag.ghost.remove();
        clearDropVisuals();
        document.body.classList.remove('is-dragging');
        for (const id of drag.ids) {
            const b = index.get(id)?.el;
            if (b) b.classList.remove('is-dragging');
        }
        document.removeEventListener('pointermove', onDragMove, true);
        document.removeEventListener('pointerup', onDragEnd, true);
        document.removeEventListener('pointercancel', onDragEnd, true);
        drag = null;
    }

    function getDropPosition(branchEl, y) {
        const row = branchEl.querySelector(':scope > .tree-node');
        const rect = row.getBoundingClientRect();
        const rel = (y - rect.top) / rect.height;
        const node = index.get(branchEl.dataset.id).node;
        if (rel < 0.25) return 'before';
        if (rel > 0.75) return 'after';
        if (node.type === 'folder') return 'inside';
        return rel < 0.5 ? 'before' : 'after';
    }

    function isValidDrop(dragIds, targetId, position) {
        if (dragIds.includes(targetId)) return false;
        const tEntry = index.get(targetId);
        if (!tEntry) return false;
        const multi = dragIds.length > 1;
        for (const dragId of dragIds) {
            const dE = index.get(dragId);
            if (!dE) return false;
            if (dE.node.type === 'folder' && isDescendantOf(dE.node, targetId)) return false;
            const base = parseInt(tEntry.el.dataset.depth, 10) + (position === 'inside' ? 1 : 0);
            if (folderDepthExceeds(dE.node, base)) return false;
        }
        if (position === 'inside' && tEntry.node.type !== 'folder') return false;
        if (multi && position !== 'inside') return false;
        return true;
    }

    function findBranchAt(x, y) {
        const ghost = drag?.ghost;
        if (ghost) ghost.style.visibility = 'hidden';
        const el = document.elementFromPoint(x, y);
        if (ghost) ghost.style.visibility = '';
        if (!el || !treeEl.contains(el)) return null;
        const b = el.closest('.tree-branch');
        if (!b || !treeEl.contains(b)) return null;
        return b;
    }

    function sameTarget(a, b) {
        if (a === b) return true;
        if (!a || !b) return false;
        return a.id === b.id && a.position === b.position;
    }

    function clearDropVisuals() {
        treeEl.querySelectorAll('.tree-node.drop-before, .tree-node.drop-after, .tree-node.drop-inside')
            .forEach(n => n.classList.remove('drop-before', 'drop-after', 'drop-inside'));
    }

    function updateDropTarget(x, y) {
        const branchEl = findBranchAt(x, y);
        let newTarget = null;
        if (branchEl) {
            const id = branchEl.dataset.id;
            const pos = getDropPosition(branchEl, y);
            if (isValidDrop(drag.ids, id, pos)) newTarget = {
                id,
                position: pos,
                branchEl
            };
        }
        if (sameTarget(newTarget, drag.dropTarget)) return;
        clearDropVisuals();
        drag.dropTarget = newTarget;
        if (newTarget) {
            const row = newTarget.branchEl.querySelector(':scope > .tree-node');
            row.classList.add('drop-' + newTarget.position);
            if (newTarget.position === 'inside') scheduleAutoExpand(newTarget.id);
            else cancelAutoExpand();
        } else cancelAutoExpand();
    }

    function scheduleAutoExpand(targetId) {
        if (drag.expandId === targetId) return;
        cancelAutoExpand();
        const e = index.get(targetId);
        if (!e || e.node.type !== 'folder' || e.node.expanded) return;
        drag.expandId = targetId;
        drag.expandTimer = setTimeout(() => {
            if (!drag) return;
            if (drag.dropTarget?.id !== targetId) return;
            if (drag.dropTarget.position !== 'inside') return;
            setOpen(targetId, true);
            requestAnimationFrame(() => {
                if (drag) updateDropTarget(drag.lastX, drag.lastY);
            });
        }, AUTO_EXPAND_MS);
    }

    function cancelAutoExpand() {
        if (!drag) return;
        if (drag.expandTimer) clearTimeout(drag.expandTimer);
        drag.expandTimer = null;
        drag.expandId = null;
    }

    function autoScrollTick() {
        rafId = null;
        if (!drag?.active) return;
        const body = document.querySelector('.kb-body');
        const rect = body.getBoundingClientRect();
        const y = drag.lastY;
        let dy = 0;
        if (y < rect.top + EDGE_THRESHOLD && y >= rect.top - 20) {
            const t = 1 - Math.max(0, (y - rect.top) / EDGE_THRESHOLD);
            dy = -EDGE_SPEED_MAX * t;
        } else if (y > rect.bottom - EDGE_THRESHOLD && y <= rect.bottom + 20) {
            const t = 1 - Math.max(0, (rect.bottom - y) / EDGE_THRESHOLD);
            dy = EDGE_SPEED_MAX * t;
        }
        if (dy !== 0) {
            const before = body.scrollTop;
            body.scrollTop += dy;
            if (body.scrollTop !== before) updateDropTarget(drag.lastX, drag.lastY);
        }
        rafId = requestAnimationFrame(autoScrollTick);
    }

    function performDrop(ids, target) {
        const filtered = filterDescendants(ids);
        if (!filtered.length) return;
        if (filtered.length === 1) {
            const id = filtered[0];
            if (target.position === 'inside') {
                const tNode = index.get(target.id).node;
                tNode.children = tNode.children || [];
                moveNode(id, target.id, tNode.children.length);
            } else if (target.position === 'before') moveBefore(id, target.id);
            else moveAfter(id, target.id);
            return;
        }
        history.beginBatch();
        for (const id of filtered) moveNode(id, target.id, null);
        history.endBatch();
        if (currentSearchQuery) applySearch(currentSearchQuery);
    }

    let currentMenu = null,
        currentMenuCleanup = null;

    function closeAddMenu() {
        if (currentMenu) currentMenu.remove();
        currentMenuCleanup?.();
        currentMenu = null;
        currentMenuCleanup = null;
    }

    function openAddMenu(anchorEl, parentId, parentDepth) {
        closeAddMenu();
        const canAddFolder = parentDepth < MAX_DEPTH;
        const menu = document.createElement('div');
        menu.className = 'files-menu';
        menu.innerHTML = `
            <button class="files-menu-item" type="button" data-type="folder" ${canAddFolder ? '' : 'disabled'}>
                <span class="files-menu-ico">${ICONS.folder}</span><span>New folder</span>
                ${canAddFolder ? '' : '<span class="files-menu-hint">max depth</span>'}
            </button>
            <button class="files-menu-item" type="button" data-type="file">
                <span class="files-menu-ico">${ICONS.file}</span><span>New file</span>
            </button>
            <button class="files-menu-item" type="button" data-type="dashboard">
                <span class="files-menu-ico">${ICONS.dashboard}</span><span>New dashboard</span>
            </button>`;
        document.body.appendChild(menu);
        const r = anchorEl.getBoundingClientRect();
        const mw = menu.offsetWidth,
            mh = menu.offsetHeight;
        let x = r.left,
            y = r.bottom + 6;
        if (x + mw > window.innerWidth - 8) x = window.innerWidth - mw - 8;
        if (x < 8) x = 8;
        if (y + mh > window.innerHeight - 8) y = r.top - mh - 6;
        if (y < 8) y = 8;
        menu.style.left = x + 'px';
        menu.style.top = y + 'px';
        currentMenu = menu;
        menu.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-type]');
            if (!btn || btn.disabled) return;
            e.stopPropagation();
            closeAddMenu();
            if (btn.dataset.type === 'dashboard') {
                const T = window.KSDashTemplates;
                addNode(parentId, { type: 'file', dash: T ? T.byId('blank') : {} });
            } else addNode(parentId, {
                type: btn.dataset.type
            });
        });
        const onMouseDown = (e) => {
            if (!menu.contains(e.target)) closeAddMenu();
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                closeAddMenu();
            }
        };
        const onScroll = () => closeAddMenu();
        const onResize = () => closeAddMenu();
        setTimeout(() => {
            if (!currentMenu) return;
            document.addEventListener('mousedown', onMouseDown, true);
            document.addEventListener('keydown', onKey, true);
            window.addEventListener('scroll', onScroll, true);
            window.addEventListener('resize', onResize);
        }, 0);
        currentMenuCleanup = () => {
            document.removeEventListener('mousedown', onMouseDown, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('scroll', onScroll, true);
            window.removeEventListener('resize', onResize);
        };
    }

    function openHeaderAddMenu(anchorEl) {
        let parentId = null,
            parentDepth = -1;
        const primary = selection.primaryId;
        if (primary) {
            const e = index.get(primary);
            if (e) {
                if (e.node.type === 'folder') {
                    parentId = primary;
                    parentDepth = parseInt(e.el.dataset.depth, 10);
                } else {
                    const p = findParent(DATA, primary);
                    if (p) {
                        parentId = p.id;
                        parentDepth = parseInt(index.get(p.id).el.dataset.depth, 10);
                    }
                }
            }
        }
        openAddMenu(anchorEl, parentId, parentDepth);
    }

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && drag?.active) {
            e.preventDefault();
            blockClick = true;
            requestAnimationFrame(() => {
                blockClick = false;
            });
            cleanupDrag();
        }
    });
    document.addEventListener('keydown', (e) => {
        const mod = e.metaKey || e.ctrlKey;
        if (!mod) return;
        const k = e.key.toLowerCase();
        if (k === 's') { e.preventDefault(); saveNow(); return; }
        if (e.target.matches('input, textarea')) return;
        // The grid has its own undo; these tree shortcuts must not also fire while the grid has focus.
        if (!e.target.closest || !e.target.closest('#sidebar')) return;
        if (k === 'z' && !e.shiftKey) {
            e.preventDefault();
            history.undo();
        } else if ((k === 'z' && e.shiftKey) || k === 'y') {
            e.preventDefault();
            history.redo();
        } else if (k === 'd') {
            e.preventDefault();
            duplicateSelected();
        }
    });

    searchEl.addEventListener('input', () => applySearch(searchEl.value));
    searchEl.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            searchEl.value = '';
            applySearch('');
            searchEl.blur();
        } else if (e.key === 'Enter') {
            const first = treeEl.querySelector('.tree-node:not(.is-dimmed)');
            if (first) {
                first.scrollIntoView({
                    block: 'center',
                    behavior: 'smooth'
                });
                focusRow(first);
            }
        }
    });

    treeEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.node-action')) return;
        if (e.target.closest('.twisty')) return;
        if (e.target.closest('.label-input')) return;
        const row = e.target.closest('.tree-node');
        if (!row || !treeEl.contains(row)) return;
        const id = row.parentElement.dataset.id;
        const wasSelected = selection.ids.has(id);
        let pendingReplaceId = null;
        if (e.shiftKey) selectNode(id, 'range');
        else if (e.metaKey || e.ctrlKey) selectNode(id, 'toggle');
        else if (!wasSelected) selectNode(id, 'replace');
        else pendingReplaceId = id;
        const ids = (wasSelected && selection.ids.size > 1) ? getSelectionArray() : [id];
        startDrag(e, ids, pendingReplaceId);
    });

    treeEl.addEventListener('click', (e) => {
        if (blockClick) {
            e.preventDefault();
            e.stopPropagation();
            return;
        }
        const actionBtn = e.target.closest('.node-action');
        if (actionBtn && treeEl.contains(actionBtn)) {
            if (actionBtn.disabled) return;
            e.stopPropagation();
            const branchEl = actionBtn.closest('.tree-branch');
            const id = branchEl.dataset.id;
            const action = actionBtn.dataset.action;
            if (action === 'add-child') openAddMenu(actionBtn, id, parseInt(branchEl.dataset.depth, 10));
            else if (action === 'rename') startRename(id);
            else if (action === 'duplicate') duplicateNode(id);
            else if (action === 'delete') deleteNode(id);
            return;
        }
        const row = e.target.closest('.tree-node');
        if (!row || !treeEl.contains(row)) return;
        const id = row.parentElement.dataset.id;
        const entry = index.get(id);
        if (entry && entry.node.type === 'file') openFileTab(entry.node);
        else if (entry && entry.node.type === 'folder' && KS.reports) KS.reports.showFolder(id);     // Reports follows the sidebar
        if (e.target.closest('.twisty')) toggleNode(id);
    });

    treeEl.addEventListener('dblclick', (e) => {
        if (e.target.closest('.node-action')) return;
        const row = e.target.closest('.tree-node');
        if (!row || e.target.closest('.twisty')) return;
        toggleNode(row.parentElement.dataset.id);
    });

    treeEl.addEventListener('keydown', (e) => {
        const nodeEl = e.target.closest?.('.tree-node');
        if (!nodeEl || !treeEl.contains(nodeEl)) return;
        if (e.target.classList.contains('label-input')) return;
        const branch = nodeEl.parentElement;
        const id = branch.dataset.id;
        const rows = visibleRows();
        const i = rows.indexOf(nodeEl);
        if (e.ctrlKey && e.shiftKey) {
            let handled = true;
            switch (e.key) {
                case 'ArrowUp':
                    moveUp(id);
                    break;
                case 'ArrowDown':
                    moveDown(id);
                    break;
                case 'ArrowLeft':
                    moveOutdent(id);
                    break;
                case 'ArrowRight':
                    moveIndent(id);
                    break;
                default:
                    handled = false;
            }
            if (handled) {
                e.preventDefault();
                e.stopPropagation();
                nodeEl.focus();
                nodeEl.scrollIntoView({
                    block: 'nearest'
                });
                return;
            }
        }
        switch (e.key) {
            case 'ArrowDown':
                e.preventDefault();
                focusRow(rows[Math.min(i + 1, rows.length - 1)]);
                break;
            case 'ArrowUp':
                e.preventDefault();
                focusRow(rows[Math.max(i - 1, 0)]);
                break;
            case 'ArrowRight': {
                e.preventDefault();
                const entry = index.get(id);
                const box = entry?.el.querySelector(':scope > .tree-children');
                if (!box) break;
                if (!entry.node.expanded) setOpen(id, true);
                else focusRow(rows[i + 1]);
                break;
            }
            case 'ArrowLeft': {
                e.preventDefault();
                const entry = index.get(id);
                if (entry?.node.expanded) {
                    setOpen(id, false);
                    break;
                }
                const pB = branch.parentElement.closest('.tree-branch');
                if (pB) focusRow(pB.querySelector(':scope > .tree-node'));
                break;
            }
            case 'F2':
                e.preventDefault();
                if (selection.primaryId) startRename(selection.primaryId);
                break;
            case 'Delete':
                e.preventDefault();
                deleteSelected();
                break;
            case 'Enter':
                e.preventDefault();
                toggleNode(id);
                break;
            case ' ':
                e.preventDefault();
                selectNode(id, 'replace');
                break;
        }
    });

    document.querySelector('[data-action="new-file"]').addEventListener('click', (e) => openHeaderAddMenu(e.currentTarget));
    document.querySelector('[data-action="import"]').addEventListener('click', (e) => openImportMenu(e.currentTarget, null));
    document.querySelector('[data-action="export"]').addEventListener('click', async () => await exportSelection());

    const tabsContainer = document.getElementById('tabs-container');

    function renderTabs() {
        tabsContainer.innerHTML = '';
        openTabs.forEach(tab => {
            const tabEl = document.createElement('div');
            tabEl.className = 'tab' + (tab.id === activeTabId ? ' active' : '');
            tabEl.dataset.id = tab.id;
            tabEl.innerHTML = `
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>
                <span class="tab-label">${escapeHtml(tab.name)}</span>
                <span class="tab-close" title="Close">${ICONS.close}</span>`;
            tabEl.addEventListener('click', (e) => {
                if (e.target.closest('.tab-close')) {
                    e.stopPropagation();
                    closeTab(tab.id);
                } else setActiveTab(tab.id);
            });
            tabsContainer.appendChild(tabEl);
        });
    }

    function openFileTab(node) {
        if (isImageId(node.id)) return;          // pictures are only used in Dashboards, Sheets just lists them
        if (isDashId(node.id)) { if (KS.dashboards) KS.dashboards.openDash(node.id); return; }
        if (KS.reports) KS.reports.close();
        if (KS.dashboards) KS.dashboards.close();
        const existing = openTabs.find(t => t.id === node.id);
        if (!existing) openTabs.push({
            id: node.id,
            name: node.name
        });
        setActiveTab(node.id);
    }

    function setActiveTab(id, skipSave = false) {
        if (!skipSave) flushActiveSheet();
        activeTabId = id;
        renderTabs();
        let file = fileDataStore[id];
        if (!file) {
            file = { sheets: [{ name: 'Sheet1', data: {} }], activeSheetIndex: 0 };
            fileDataStore[id] = file;
            markDirty(id);
        }
        if (!file.sheets || !file.sheets.length) {
            file.sheets = [{ name: 'Sheet1', data: file.data || {} }];
        }
        if (!file.sheets[file.activeSheetIndex || 0]) file.activeSheetIndex = 0;
        file.activeSheetIndex = file.activeSheetIndex || 0;
        renderSheetTabs(file);
        appSpreadsheet.setDisabled(false);
        appSpreadsheet.loadState(file.sheets[file.activeSheetIndex]);
        triggerAutosave();
    }

    function closeTab(id) {
        const idx = openTabs.findIndex(t => t.id === id);
        if (idx === -1) return;
        if (activeTabId === id) flushActiveSheet();
        openTabs.splice(idx, 1);
        if (activeTabId === id) {
            if (openTabs.length > 0) setActiveTab(openTabs[Math.max(0, idx - 1)].id, true);
            else { showEmptyState(); triggerAutosave(); }
        } else {
            renderTabs();
            triggerAutosave();
        }
    }

    function uniqueSheetName(fileData, base) {
        const names = new Set(fileData.sheets.map(s => String(s.name).toLowerCase()));
        let n = fileData.sheets.length + 1, name = base || `Sheet${n}`;
        while (names.has(name.toLowerCase())) name = `Sheet${n++}`;
        return name;
    }

    async function deleteSheet(fileData, sheet) {
        if (fileData.sheets.length < 2 || !fileData.sheets.includes(sheet)) return;
        const used = Object.keys(sheet.data || {}).length;
        const ok = await KS.dialog.confirm({
            title: 'Delete sheet?',
            message: `“${sheet.name}” ${used ? `and its ${used.toLocaleString()} non-empty cell${used === 1 ? '' : 's'} will` : 'will'} be deleted. Formulas in other sheets that point to it will show #REF!. This can't be undone.`,
            confirmText: 'Delete',
            danger: true
        });
        if (!ok) return;
        const idx = fileData.sheets.indexOf(sheet);
        if (idx === -1 || fileData.sheets.length < 2) return;
        flushActiveSheet();
        const wasActive = idx === fileData.activeSheetIndex;
        fileData.sheets.splice(idx, 1);
        if (wasActive) fileData.activeSheetIndex = Math.min(idx, fileData.sheets.length - 1);
        else if (idx < fileData.activeSheetIndex) fileData.activeSheetIndex--;
        markDirty();
        if (wasActive) appSpreadsheet.loadState(fileData.sheets[fileData.activeSheetIndex]);
        else { appSpreadsheet._invalidate(); appSpreadsheet.draw(); }
        renderSheetTabs(fileData);
        triggerAutosave();
    }

    function renderSheetTabs(fileData) {
        const container = document.getElementById('bottom-sheet-tabs');
        container.innerHTML = '';
        if (!fileData || !fileData.sheets) return;
        fileData.sheets.forEach((sheet, index) => {
            const tabEl = document.createElement('div');
            tabEl.className = 'sheet-tab' + (index === fileData.activeSheetIndex ? ' active' : '');
            const nameEl = document.createElement('span');
            nameEl.className = 'sheet-tab-name';
            nameEl.textContent = sheet.name;
            tabEl.appendChild(nameEl);
            tabEl.addEventListener('click', () => {
                if (index === fileData.activeSheetIndex) return;
                flushActiveSheet();
                markDirty();
                fileData.activeSheetIndex = index;
                appSpreadsheet.loadState(fileData.sheets[index]);
                renderSheetTabs(fileData);
                triggerAutosave();
            });
            tabEl.addEventListener('dblclick', async (e) => {
                if (e.target.closest('.sheet-tab-close')) return;
                const newName = await KS.dialog.prompt({
                    title: 'Rename sheet',
                    label: 'Sheet name',
                    value: sheet.name,
                    confirmText: 'Rename',
                    validate: (v) => !v ? 'Enter a name.'
                        : v.length > 60 ? 'Use at most 60 characters.'
                        : fileData.sheets.some(s => s !== sheet && String(s.name).toLowerCase() === v.toLowerCase()) ? 'A sheet with that name already exists.'
                        : ''
                });
                if (!newName || newName === sheet.name) return;
                if (!fileData.sheets.includes(sheet)) return;      // the sheet was removed while the dialog was open
                flushActiveSheet();
                markDirty();
                const oldName = sheet.name;
                sheet.name = newName;
                // keep formulas that point at this sheet working
                const F = window.KSFormula;
                for (const s of fileData.sheets) {
                    for (const id in (s.data || {})) {
                        const raw = s.data[id];
                        if (F.isFormula(raw) && raw.includes('!')) {
                            s.data[id] = F.transformRefs(raw, (r) => {
                                if (r.sheet === oldName) r.sheet = newName;
                                return r;
                            });
                        }
                    }
                }
                if (KS.names) KS.names.rewrite((ref) => F.transformRefs(ref, (r) => { if (r.sheet === oldName) r.sheet = newName; return r; }));
                if (KS.tables) KS.tables.renameSheet(oldName, newName);
                if (fileData.sheets[fileData.activeSheetIndex] === sheet) {
                    // the store shares the live data object after flushActiveSheet(), so formulas are already rewritten
                    appSpreadsheet.sheetName = newName;
                }
                appSpreadsheet._invalidate();
                appSpreadsheet.draw();
                renderSheetTabs(fileData);
                triggerAutosave();
            });

            // delete button (the last remaining sheet cannot be deleted)
            if (fileData.sheets.length > 1) {
                const closeBtn = document.createElement('button');
                closeBtn.type = 'button';
                closeBtn.className = 'sheet-tab-close';
                closeBtn.title = 'Delete sheet';
                closeBtn.setAttribute('aria-label', 'Delete sheet ' + sheet.name);
                closeBtn.innerHTML = '<svg viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg>';
                closeBtn.addEventListener('click', (e) => { e.stopPropagation(); deleteSheet(fileData, sheet); });
                closeBtn.addEventListener('dblclick', (e) => e.stopPropagation());
                tabEl.appendChild(closeBtn);
            }
            container.appendChild(tabEl);
        });
        const addBtn = document.createElement('div');
        addBtn.className = 'sheet-tab-add';
        addBtn.textContent = '+';
        addBtn.title = 'Add sheet';
        addBtn.addEventListener('click', () => {
            flushActiveSheet();
            markDirty();
            const sheet = {
                name: uniqueSheetName(fileData),
                data: {},
                rowHeights: new Array(100).fill(28),
                colWidths: new Array(26).fill(100)
            };
            fileData.sheets.push(sheet);
            fileData.activeSheetIndex = fileData.sheets.length - 1;
            appSpreadsheet.loadState(sheet);
            renderSheetTabs(fileData);
            triggerAutosave();
        });
        container.appendChild(addBtn);
    }

    // edits made in the grid mark the open file as changed
    KS.changed = () => { markDirty(); triggerAutosave(); };

    document.getElementById('add-1000-rows-btn').addEventListener('click', () => {
        const input = document.getElementById('add-rows-input');
        const count = parseInt(input.value) || 1000;
        appSpreadsheet.addRows(count);
    });

    // INIT (storage is asynchronous: the grid stays disabled until the saved workspace has been loaded)
    /* ---------- several browser tabs ----------
     * Every save announces what it wrote on a BroadcastChannel. Other tabs reload those files (and the tree) from
     * the store unless the user is typing or has unsaved changes to the same file - then the local copy wins and
     * is saved next, as before. Per-tab state (open file tabs, active tab) is never taken from another tab. */
    KS.sync = (function () {
        const id = Math.random().toString(36).slice(2) + Date.now().toString(36);
        let channel = null;
        try { if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('kam-sheets-sync'); } catch (e) { channel = null; }
        const pending = { files: new Set(), removed: new Set(), tree: false };
        let timer = null;

        function announce(msg) {
            if (!channel) return;
            try { channel.postMessage(Object.assign({ from: id }, msg)); } catch (e) { /* best effort */ }
        }

        async function run() {
            timer = null;
            if (!booted) return;
            if (appSpreadsheet.isEditing || (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains('formula-input'))) {
                timer = setTimeout(run, 600);                       // do not disturb typing; try again shortly
                return;
            }
            const files = [...pending.files], removed = [...pending.removed], tree = pending.tree;
            pending.files.clear(); pending.removed.clear(); pending.tree = false;
            // a file that is being changed here keeps its local copy
            const localDirty = new Set(dirtyFiles);
            if (activeTabId && autosaveTimeout) localDirty.add(activeTabId);
            const wanted = files.filter((fid) => !localDirty.has(fid));
            let loaded;
            try { loaded = await KS.store.loadSome(wanted); } catch (e) { console.warn('Sync read failed', e); return; }

            let rerenderTabs = false;
            if (tree && loaded.meta && loaded.meta.DATA && !(autosaveTimeout && JSON.stringify(DATA) !== lastTreeSig)) {
                DATA = loaded.meta.DATA;
                lastTreeSig = JSON.stringify(DATA);
                rerenderTabs = true;
            }
            let reloadActive = false;
            for (const fid of wanted) {
                const incoming = loaded.files[fid];
                if (!incoming) continue;
                const previous = fileDataStore[fid];
                if (previous && fid === activeTabId) {
                    incoming.activeSheetIndex = Math.min(previous.activeSheetIndex || 0, Math.max(0, (incoming.sheets || []).length - 1));   // each tab keeps its own sheet
                    reloadActive = true;
                }
                fileDataStore[fid] = incoming;
                sizeCache.delete(fid);
                storedIds.add(fid);
            }
            for (const fid of removed) {
                delete fileDataStore[fid];
                storedIds.delete(fid);
                dirtyFiles.delete(fid);
            }
            if (rerenderTabs || removed.length) {
                const live = liveNodes();
                openTabs = openTabs.filter((t) => live.has(t.id));
                if (!openTabs.some((t) => t.id === activeTabId)) activeTabId = null;
                renderTree(DATA);
                if (!activeTabId) { if (openTabs.length) setActiveTab(openTabs[0].id, true); else showEmptyState(); }
                else renderTabs();
            }
            if (reloadActive && activeTabId && fileDataStore[activeTabId]) {
                const s = appSpreadsheet;
                const keep = { sx: s.scrollX, sy: s.scrollY, ranges: JSON.parse(JSON.stringify(s.ranges)), idx: s.activeRangeIndex, focus: s.focus && { row: s.focus.row, col: s.focus.col } };
                const file = fileDataStore[activeTabId];
                renderSheetTabs(file);
                s.loadState(file.sheets[file.activeSheetIndex]);
                s.ranges = keep.ranges.map((r) => ({ anchor: { row: Math.min(r.anchor.row, s.rows - 1), col: Math.min(r.anchor.col, s.cols - 1) }, focus: { row: Math.min(r.focus.row, s.rows - 1), col: Math.min(r.focus.col, s.cols - 1) } }));
                s.activeRangeIndex = Math.min(keep.idx, s.ranges.length - 1);
                if (keep.focus) s.focus = { row: Math.min(keep.focus.row, s.rows - 1), col: Math.min(keep.focus.col, s.cols - 1) };
                s.setScroll(keep.sx, keep.sy);
                s.updateSelectionVisuals();
                s.drawNow();
            }
            document.dispatchEvent(new CustomEvent('kam:synced', { detail: { files: wanted, removed, tree } }));
        }

        if (channel) {
            channel.onmessage = (ev) => {
                const m = ev.data;
                if (!m || m.from === id) return;
                (m.files || []).forEach((f) => pending.files.add(f));
                (m.removed || []).forEach((f) => pending.removed.add(f));
                if (m.tree) pending.tree = true;
                clearTimeout(timer);
                timer = setTimeout(run, 120);
            };
        }
        return { id, announce, active: !!channel };
    })();

    // ---- the sample project (first start, or "Load sample project") ----------------------------------------------------
    const PLAIN = /[?&]plain\b/.test(location.search);       // ?plain starts with the small built-in workspace (used by the tests)

    /** Reads the project's images/ folder and adds the pictures to the sample's Images folder node (and the store). */
    async function addSampleImages(seed) {
        if (!window.KSSeed) return 0;
        let imgs = [];
        try { imgs = await Promise.race([window.KSSeed.loadImages(), new Promise((res) => setTimeout(() => res([]), 6000))]); } catch (e) { imgs = []; }
        const folder = (function find(list) { for (const n of list) { if (n.id === seed.imagesId) return n; if (n.children) { const r = find(n.children); if (r) return r; } } return null; })([seed.node]);
        if (!folder) return 0;
        let n = 0;
        for (const im of imgs) {
            if (!Fi.isImageName(im.name)) continue;
            const id = genId();
            const bytes = Fi.dataUrlBytes(im.dataUrl);
            if (bytes > Fi.MAX_IMAGE_BYTES) continue;
            const dims = await measureImage(im.dataUrl);
            seed.files[id] = { kind: 'image', mime: im.mime || Fi.mimeOf(im.name), bytes, dataUrl: im.dataUrl, w: dims.w, h: dims.h };
            folder.children.push({ id, name: im.name, type: 'file' });
            n++;
        }
        if (n) folder.expanded = true;
        return n;
    }

    /** Adds the "Sample project" folder to the current workspace (data files, four dashboards, pictures). */
    async function loadSample() {
        if (!window.KSSeed || !booted) return false;
        if (index.get(window.KSSeed.ROOT_ID)) { if (KS.toast) KS.toast('The sample project is already in your files.'); return false; }
        const seed = window.KSSeed.build();
        await addSampleImages(seed);
        for (const id of Object.keys(seed.files)) { fileDataStore[id] = seed.files[id]; markDirty(id); }
        insertNodeAt(seed.node, null, DATA.length);
        triggerAutosave();
        if (KS.toast) KS.toast('Sample project added: data files, four dashboards and your pictures.');
        return true;
    }

    async function boot() {
        appSpreadsheet.emptyEl.textContent = 'Loading…';
        appSpreadsheet.setDisabled(true);
        let hadSaved = false;
        try {
            await KS.store.open();
            const loaded = await KS.store.load();
            if (loaded.meta) {
                hadSaved = true;
                if (loaded.meta.DATA) { DATA = loaded.meta.DATA; lastTreeSig = JSON.stringify(DATA); }
                fileDataStore = loaded.files || {};
                Object.keys(fileDataStore).forEach(id => storedIds.add(id));
                if (loaded.meta.openTabs) openTabs = loaded.meta.openTabs;
                if (loaded.meta.activeTabId) activeTabId = loaded.meta.activeTabId;
            }
        } catch (e) {
            console.error('Load error', e);
        }

        let sampleStart = false;
        if (!hadSaved && !PLAIN && window.KSSeed) {                   // a brand-new workspace starts with the sample project
            const seed = window.KSSeed.build();
            await addSampleImages(seed);
            DATA = [seed.node];
            fileDataStore = seed.files;
            sampleStart = true;
        }

        // drop leftovers that no longer match the tree (deleted files, stale tabs)
        const live = liveNodes();
        openTabs = openTabs.filter(tab => live.has(tab.id) && !isImageId(tab.id) && !isDashId(tab.id));
        if (!openTabs.some(tab => tab.id === activeTabId)) activeTabId = openTabs.length ? openTabs[0].id : null;
        const orphans = Object.keys(fileDataStore).filter(id => !live.has(id));
        orphans.forEach(id => delete fileDataStore[id]);

        appSpreadsheet.emptyEl.textContent = 'Open a file from the sidebar to start';
        renderTree(DATA);
        renderTabs();
        booted = true;

        if (!hadSaved) Object.keys(fileDataStore).forEach(id => markDirty(id));   // first run: store the sample files
        if (activeTabId) setActiveTab(activeTabId, true);
        else if (!hadSaved) {
            const defaultFile = sampleStart ? DATA[0].children[0].children[0] : DATA[0]?.children?.[0]?.children?.[1];
            if (defaultFile && defaultFile.type === 'file') {
                openTabs.push({ id: defaultFile.id, name: defaultFile.name });
                setActiveTab(defaultFile.id);
            } else showEmptyState();
        } else showEmptyState();

        if (!hadSaved || orphans.length) saveNow();
        else setSaveStatus('saved');
        try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) { /* best effort */ }
        KS.ready = true;
        document.dispatchEvent(new CustomEvent('kam:ready'));
    }
    // ---- what the Reports view needs from the workspace --------------------------------------------------
    function fileSize(node) {
        const f = fileDataStore[node.id];
        if (!f) return 0;
        if (f.kind === 'image') return f.bytes || Fi.dataUrlBytes(f.dataUrl);
        let n = sizeCache.get(node.id);
        if (n === undefined) {
            try { n = JSON.stringify(f).length - (f.kind === 'dashboard' && f.thumb ? f.thumb.length : 0); } catch (e) { n = 0; }
            sizeCache.set(node.id, n);
        }
        return n;
    }
    function folderStats(node) {
        const st = { bytes: 0, files: 0, folders: 0 };
        (function walk(list) {
            for (const ch of list || []) {
                if (ch.type === 'folder') { st.folders++; walk(ch.children); } else { st.files++; st.bytes += fileSize(ch); }
            }
        })(node.children);
        return st;
    }
    /** A new dashboard file (not renamed inline). parts: { html, css, js, libs }. Returns its id. */
    function createDashboard({ name, parts, parentId } = {}) {
        let pid = parentId !== undefined ? parentId : getImportParentId();
        let pe = pid ? index.get(pid) : null;
        if (pid && (!pe || pe.node.type !== 'folder')) { pid = null; pe = null; }
        const list = pe ? (pe.node.children || []) : DATA;
        const taken = new Set(list.map(n => n.name.toLowerCase()));
        let nm = (name || 'Untitled dashboard').trim().replace(/[\\/]/g, '-');
        if (!/\.dash$/i.test(nm)) nm += '.dash';
        nm = Fi.uniqueName(nm, taken);
        const node = { id: genId(), name: nm, type: 'file' };
        fileDataStore[node.id] = window.KSDash.emptyEntry(parts || {});
        markDirty(node.id);
        flushActiveSheet();
        insertNodeAt(node, pid, list.length);
        history.record({ type: 'add', id: node.id, node, parentId: pid, index: list.length });
        triggerAutosave();
        return node.id;
    }

    KS.workspace = {
        get data() { return DATA; },
        isDash: isDashId,
        touch(id) { markDirty(id); triggerAutosave(); },
        createDashboard,
        folderOfSelection: getImportParentId,
        index, history, MAX_DEPTH, moveNode, loadSample,
        findParent: (id) => findParent(DATA, id),
        isImage: isImageId,
        entry: (id) => fileDataStore[id],
        flush() { flushActiveSheet(); if (activeTabId) sizeCache.delete(activeTabId); },
        fileSize, folderStats,
        icon: (node) => { const r = iconFor(node); return { svg: node.type === 'folder' ? ICONS.folder : (ICONS[r.shape] || ICONS.file), color: node.type === 'folder' ? null : r.color }; },
        duplicate: duplicateNode,
        remove: deleteNode,
        rename: renameNode,
        open: openFileTab,
        download: exportNode,
        importItems, pickAndImport, openImportMenu,
        ICONS
    };

    boot();

})();
