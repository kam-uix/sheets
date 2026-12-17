/* =====================================================================
 *  KAM Sheets - Dashboards
 *  A dashboard is a small web page (HTML / CSS / JS tabs, like CodePen) that runs in a sandboxed iframe and
 *  reads the workspace's files through window.KAM (see dashdata.js / dashhost.js).
 *    KS.dashboards.open() / close() / toggle() / openDash(id)
 * ===================================================================== */
(function () {
    'use strict';
    const KS = window.KS;
    const Fi = window.KSFiles;
    const D = window.KSDash;
    const T = window.KSDashTemplates;
    const ws = KS.workspace;
    const main = document.querySelector('main.main');
    const menuItem = document.querySelector('[data-action="dashboards"]');
    if (!ws || !main || !D || !T) return;

    const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const SVG = (inner) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
    const ICON = {
        back: SVG('<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>'),
        play: SVG('<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>'),
        plus: SVG('<path d="M12 5v14M5 12h14"/>'),
        db: SVG('<path d="M3 5c0-1.1 4-2 9-2s9 .9 9 2-4 2-9 2-9-.9-9-2z"/><path d="M3 5v14c0 1.1 4 2 9 2s9-.9 9-2V5"/><path d="M3 12c0 1.1 4 2 9 2s9-.9 9-2"/>'),
        lib: SVG('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>'),
        term: SVG('<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>'),
        code: SVG('<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>'),
        split: SVG('<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="12" y1="4" x2="12" y2="20"/>'),
        eye: SVG('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
        fmt: SVG('<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>'),
        dl: SVG('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>'),
        full: SVG('<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>'),
        sun: SVG('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'),
        moon: SVG('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
        edit: SVG('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>')
    };

    const PREF_KEY = 'kam_dashboards';
    const prefs = { mode: 'split', split: 46 };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem(PREF_KEY) || '{}')); } catch (e) { /* defaults */ }
    if (!['split', 'code', 'view'].includes(prefs.mode)) prefs.mode = 'split';
    prefs.split = Math.max(20, Math.min(80, Number(prefs.split) || 46));
    const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* ignore */ } };

    // ---- state ---------------------------------------------------------------------------------------------
    let isOpen = false;
    let curId = null;                    // dashboard being edited, null = home
    let tab = 'html';
    let root = null, homeEl = null, editEl = null, frameWrap = null, consoleEl = null, statusEl = null, nameEl = null, runBtn = null;
    let frame = null;
    let editor = null;
    let saveTimer = 0;
    let changedSinceRun = false;
    let logs = [], errCount = 0;
    let rec = new Map(), inflight = 0, lastAct = 0, frameReady = false;   // what the page asked for in this run (kept for the HTML export)

    // ======================================================================================================
    //  editors: Monaco from the CDN, with a plain textarea until (or instead of) it loads
    // ======================================================================================================
    const MONACO_BASE = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min';
    let monacoPromise = null;

    function loadMonaco() {
        if (window.monaco) return Promise.resolve(window.monaco);
        if (monacoPromise) return monacoPromise;
        monacoPromise = new Promise((resolve, reject) => {
            if (navigator.onLine === false) { reject(new Error('offline')); return; }
            const timer = setTimeout(() => reject(new Error('timeout')), 12000);
            const fail = (e) => { clearTimeout(timer); reject(e instanceof Error ? e : new Error('Monaco failed to load')); };
            const s = document.createElement('script');
            s.src = MONACO_BASE + '/vs/loader.js';
            s.onerror = fail;
            s.onload = () => {
                try {
                    // Monaco rejects pending language-service requests with 'Canceled' when a model changes or is disposed: expected, not an error
                    window.addEventListener('unhandledrejection', (ev) => { if (ev.reason && ev.reason.name === 'Canceled' && ev.reason.message === 'Canceled') ev.preventDefault(); });
                    window.MonacoEnvironment = {
                        getWorkerUrl: () => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(
                            `self.MonacoEnvironment={baseUrl:'${MONACO_BASE}/'};importScripts('${MONACO_BASE}/vs/base/worker/workerMain.js');`)
                    };
                    window.require.config({ paths: { vs: MONACO_BASE + '/vs' } });
                    window.require(['vs/editor/editor.main'], () => { clearTimeout(timer); resolve(window.monaco); }, fail);
                } catch (e) { fail(e); }
            };
            document.head.appendChild(s);
        });
        monacoPromise.catch(() => { monacoPromise = null; });
        return monacoPromise;
    }

    const KAM_DTS = `
type KamRows = Array<Record<string, any>> & { columns: string[]; truncated: boolean };
declare const KAM: {
  /** Rows of a range in one of your files. Ref: 'file.csv', 'Folder/book.xlsx#Sheet2!A1:D200', 'book.xlsx!MyTable'. */
  range(ref: string, options?: { limit?: number; header?: boolean; dates?: 'iso' | 'serial' }): Promise<KamRows>;
  /** SQL over your files: SELECT Region, SUM(Amount) AS total FROM "sales.csv" GROUP BY Region */
  sql(query: string, params?: any[], options?: { dates?: 'iso' | 'serial' }): Promise<KamRows>;
  /** Data URL of a picture, for <img src>. */
  image(ref: string): Promise<string>;
  /** Files in the workspace. */
  list(): Promise<Array<{ path: string; name: string; type: 'sheet' | 'image' | 'dashboard'; format: string; sheets: string[] }>>;
};
declare const Chart: any; declare const d3: any; declare const echarts: any;`;
    let monacoReady = false;

    function setupMonaco(monaco) {
        if (monacoReady) return;
        monacoReady = true;
        const ts = monaco.languages.typescript;
        ts.javascriptDefaults.setCompilerOptions({ target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, allowNonTsExtensions: true, allowJs: true });
        ts.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
        ts.javascriptDefaults.addExtraLib(KAM_DTS, 'kam.d.ts');
        monaco.editor.defineTheme('kam-dark', {
            base: 'vs-dark', inherit: true, rules: [],
            colors: { 'editor.background': '#0e0f12', 'editor.lineHighlightBackground': '#16181d', 'editorGutter.background': '#0e0f12' }
        });
    }

    const LANG = { html: 'html', css: 'css', js: 'javascript' };

    function textEditor(host) {
        const ta = document.createElement('textarea');
        ta.className = 'db-ta';
        ta.spellcheck = false;
        ta.setAttribute('aria-label', 'Code editor');
        host.appendChild(ta);
        const vals = { html: '', css: '', js: '' };
        let cur = 'html', cb = () => {};
        const insert = (text) => { ta.setRangeText(text, ta.selectionStart, ta.selectionEnd, 'end'); vals[cur] = ta.value; cb(); };
        ta.addEventListener('input', () => { vals[cur] = ta.value; cb(); });
        ta.addEventListener('keydown', (e) => {
            if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); insert('  '); }
            else if (e.key === 'Escape') ta.blur();
        });
        return {
            kind: 'text',
            setValues(v) { Object.assign(vals, v); ta.value = vals[cur]; },
            getValue: (t) => (t === cur ? ta.value : vals[t]),
            setTab(t) { vals[cur] = ta.value; cur = t; ta.value = vals[cur]; ta.scrollTop = 0; },
            insert, focus: () => ta.focus(), onChange(fn) { cb = fn; }, layout() {}, format: () => Promise.resolve(false),
            dispose() { ta.remove(); }
        };
    }

    function monacoEditor(monaco, host) {
        setupMonaco(monaco);
        const ed = monaco.editor.create(host, {
            theme: 'kam-dark', automaticLayout: true, minimap: { enabled: false }, fontSize: 13, tabSize: 2, insertSpaces: true,
            scrollBeyondLastLine: false, wordWrap: 'on', padding: { top: 10 }, fixedOverflowWidgets: true, smoothScrolling: true,
            fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
        });
        const models = {}, states = {};
        let cur = 'html', cb = () => {};
        const make = (t, value) => {
            if (models[t]) models[t].dispose();
            models[t] = monaco.editor.createModel(value || '', LANG[t]);
            models[t].onDidChangeContent(() => cb());
        };
        const api = {
            kind: 'monaco',
            setValues(v) { ['html', 'css', 'js'].forEach((t) => make(t, v[t])); ed.setModel(models[cur]); },
            getValue: (t) => models[t].getValue(),
            setTab(t) { states[cur] = ed.saveViewState(); cur = t; ed.setModel(models[t]); if (states[t]) ed.restoreViewState(states[t]); },
            insert(text) { const sel = ed.getSelection(); ed.executeEdits('kam-insert', [{ range: sel, text, forceMoveMarkers: true }]); ed.focus(); },
            focus: () => ed.focus(), onChange(fn) { cb = fn; }, layout: () => ed.layout(),
            async format() {
                const a = ed.getAction('editor.action.formatDocument');
                if (!a) return false;
                await a.run();
                return true;
            },
            dispose() { Object.values(models).forEach((m) => m.dispose()); ed.dispose(); }
        };
        return api;
    }

    /** The editor facade: starts as a textarea and becomes Monaco as soon as the CDN answers. */
    function createEditor(host) {
        const hostA = document.createElement('div');
        hostA.className = 'db-editor-host';
        host.appendChild(hostA);
        let impl = textEditor(hostA);
        const codeEl0 = host.closest('.db-code');
        if (codeEl0) codeEl0.dataset.engine = 'text';
        let changeCb = () => {};
        const facade = {
            get kind() { return impl.kind; },
            setValues: (v) => impl.setValues(v),
            getValue: (t) => impl.getValue(t),
            setTab: (t) => impl.setTab(t),
            insert: (x) => impl.insert(x),
            focus: () => impl.focus(),
            layout: () => impl.layout(),
            format: () => impl.format(),
            onChange(fn) { changeCb = fn; impl.onChange(fn); },
            dispose() { impl.dispose(); hostA.remove(); }
        };
        loadMonaco().then((monaco) => {
            if (hostA.isConnected === false) return;
            const vals = { html: impl.getValue('html'), css: impl.getValue('css'), js: impl.getValue('js') };
            const tabNow = tab;
            impl.dispose();
            impl = monacoEditor(monaco, hostA);
            impl.setValues(vals);
            impl.setTab(tabNow);
            impl.onChange(changeCb);
            hostA.dataset.engine = 'monaco';
            const codeEl = hostA.closest('.db-code');
            if (codeEl) codeEl.dataset.engine = 'monaco';
        }, () => { hostA.dataset.engine = 'text'; });
        return facade;
    }

    // ======================================================================================================
    //  DOM
    // ======================================================================================================
    function ensureDom() {
        if (root) return;
        root = document.createElement('section');
        root.className = 'dashboards';
        root.id = 'dashboards-view';
        root.hidden = true;
        root.setAttribute('aria-label', 'Dashboards');
        root.innerHTML = `
            <div class="db-home">
                <header class="rp-head"><div class="rp-crumbs"><span class="rp-crumb is-current">Dashboards</span></div><span class="db-spacer"></span><button type="button" class="db-btn" data-home="sample" hidden title="Adds the Sample project: data files, four ready dashboards and your pictures">${ICON.plus}<span>Load sample project</span></button></header>
                <div class="db-home-body">
                    <h3 class="db-h">Start from a template</h3>
                    <div class="db-templates"></div>
                    <h3 class="db-h">Your dashboards</h3>
                    <div class="db-list"></div>
                </div>
            </div>
            <div class="db-edit" hidden>
                <div class="db-bar">
                    <button type="button" class="db-btn db-icon" data-db="back" title="All dashboards" aria-label="Back to all dashboards">${ICON.back}</button>
                    <button type="button" class="db-name" data-db="rename" title="Rename"></button>
                    <span class="db-status" role="status"></span>
                    <span class="db-spacer"></span>
                    <div class="rp-seg" role="group" aria-label="Layout">
                        <button type="button" data-mode="code" title="Code only" aria-label="Code only">${ICON.code}</button>
                        <button type="button" data-mode="split" title="Code and preview" aria-label="Code and preview">${ICON.split}</button>
                        <button type="button" data-mode="view" title="Preview only" aria-label="Preview only">${ICON.eye}</button>
                    </div>
                    <div class="db-lib-wrap"><button type="button" class="db-btn" data-db="libs">${ICON.lib}<span>Libraries</span></button></div>
                    <button type="button" class="db-btn" data-db="insert">${ICON.db}<span>Insert data</span></button>
                    <button type="button" class="db-btn db-icon" data-db="theme" aria-label="Page theme"></button>
                    <button type="button" class="db-btn db-icon" data-db="full" title="Preview full screen" aria-label="Preview full screen">${ICON.full}</button>
                    <button type="button" class="db-btn db-icon" data-db="html" title="Export as a stand-alone .html page" aria-label="Export HTML">${ICON.dl}</button>
                    <button type="button" class="db-btn db-run" data-db="run" title="Run (Ctrl+Enter)">${ICON.play}<span>Run</span></button>
                </div>
                <div class="db-main">
                    <div class="db-code">
                        <div class="db-tabs" role="tablist">
                            <button type="button" role="tab" data-tab="html">HTML</button>
                            <button type="button" role="tab" data-tab="css">CSS</button>
                            <button type="button" role="tab" data-tab="js">JS</button>
                            <span class="db-tabs-spacer"></span>
                            <button type="button" class="db-fmt" data-db="format" title="Format this tab (Shift+Alt+F)" aria-label="Format code">${ICON.fmt}<span>Format</span></button>
                        </div>
                        <div class="db-editor-slot"></div>
                    </div>
                    <div class="db-split" role="separator" aria-orientation="vertical" tabindex="0" aria-label="Resize"></div>
                    <div class="db-preview">
                        <div class="db-frame-wrap"></div>
                        <div class="db-console" data-open="false">
                            <button type="button" class="db-console-head" data-db="console">${ICON.term}<span>Console</span><span class="db-badge" hidden></span></button>
                            <div class="db-console-body" role="log" aria-live="polite"></div>
                        </div>
                    </div>
                </div>
            </div>`;
        main.appendChild(root);
        homeEl = root.querySelector('.db-home');
        editEl = root.querySelector('.db-edit');
        frameWrap = root.querySelector('.db-frame-wrap');
        consoleEl = root.querySelector('.db-console');
        statusEl = root.querySelector('.db-status');
        nameEl = root.querySelector('.db-name');
        runBtn = root.querySelector('[data-db="run"]');

        root.querySelector('.db-templates').innerHTML = T.list.map((t) =>
            `<button type="button" class="db-tpl" data-tpl="${esc(t.id)}"><span class="db-tpl-ico">${ICON.plus}</span><span class="db-tpl-name">${esc(t.name)}</span><span class="db-tpl-desc">${esc(t.desc)}</span></button>`).join('');
        root.querySelector('.db-templates').addEventListener('click', (e) => {
            const b = e.target.closest('[data-tpl]');
            if (!b) return;
            const tpl = T.list.find((x) => x.id === b.dataset.tpl);
            const id = ws.createDashboard({ name: tpl.id === 'blank' ? 'Untitled dashboard' : tpl.name, parts: T.byId(tpl.id) });
            openDash(id);
        });
        root.querySelector('[data-home="sample"]').addEventListener('click', async (e) => {
            const b = e.currentTarget;
            b.disabled = true;
            try { await ws.loadSample(); } finally { b.disabled = false; renderHome(); }
        });
        root.querySelector('.db-list').addEventListener('click', (e) => {
            const b = e.target.closest('[data-open]');
            if (b) openDash(b.dataset.open);
        });
        editEl.addEventListener('click', onEditClick);
        document.addEventListener('pointerdown', (e) => {
            const pop = root.querySelector('.db-pop');
            if (pop && !pop.contains(e.target) && !e.target.closest('[data-db="libs"]')) pop.remove();
        }, true);
        setupSplitter();
    }

    // ---- home --------------------------------------------------------------------------------------------------
    function allDashboards() {
        const out = [];
        (function walk(items, trail) {
            for (const n of items || []) {
                if (n.type === 'folder') walk(n.children, trail.concat(n.name));
                else if (ws.isDash(n.id)) out.push({ node: n, where: trail.join(' / ') });
            }
        })(ws.data, []);
        return out;
    }

    function renderHome() {
        const items = allDashboards();
        const sampleBtn = root.querySelector('[data-home="sample"]');
        if (sampleBtn) sampleBtn.hidden = !(window.KSSeed && ws.loadSample) || !!ws.index.get(window.KSSeed.ROOT_ID);
        const el = root.querySelector('.db-list');
        if (!items.length) { el.innerHTML = '<div class="db-empty">No dashboards yet. Pick a template above, or create one from the sidebar (New dashboard).</div>'; return; }
        el.innerHTML = items.map(({ node, where }) => {
            const ic = ws.icon(node), size = ws.fileSize(node);
            const shot = (ws.entry(node.id) || {}).thumb;
            const lead = shot && /^data:image\/(jpeg|png);base64,/.test(shot)
                ? `<img class="db-card-shot" alt="" src="${shot}" draggable="false">`
                : `<span class="db-card-ico" style="color:${ic.color}">${ic.svg}</span>`;
            return `<button type="button" class="db-card" data-open="${esc(node.id)}">
                ${lead}
                <span class="db-card-text"><span class="rp-name">${esc(node.name)}</span><span class="rp-meta">${where ? esc(where) + ' · ' : ''}${esc(Fi.humanSize(size))}</span></span>
            </button>`;
        }).join('');
    }

    function showHome() {
        commit();
        stopFrame();
        curId = null;
        homeEl.hidden = false;
        editEl.hidden = true;
        renderHome();
    }

    // ---- editor ----------------------------------------------------------------------------------------------------
    function showEditor(id) {
        const entry = ws.entry(id);
        if (!entry) return;
        curId = id;
        homeEl.hidden = true;
        editEl.hidden = false;
        if (editor) editor.dispose();
        editor = createEditor(root.querySelector('.db-editor-slot'));
        editor.setValues({ html: entry.html || '', css: entry.css || '', js: entry.js || '' });
        editor.onChange(() => { changedSinceRun = true; runBtn.classList.add('is-stale'); clearTimeout(saveTimer); saveTimer = setTimeout(commit, 500); });
        setTab('html');
        applyMode();
        updateName();
        updateTheme();
        clearLog();
        run();
    }

    function commit() {
        clearTimeout(saveTimer);
        if (!curId || !editor) return;
        const entry = ws.entry(curId);
        if (!entry) return;
        const html = editor.getValue('html'), css = editor.getValue('css'), js = editor.getValue('js');
        if (html === entry.html && css === entry.css && js === entry.js) return;
        entry.html = html; entry.css = css; entry.js = js;
        ws.touch(curId);
    }

    function setTab(t) {
        tab = t;
        editEl.querySelectorAll('[data-tab]').forEach((b) => { const on = b.dataset.tab === t; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); });
        if (editor) editor.setTab(t);
    }

    function applyMode() {
        const m = editEl.querySelector('.db-main');
        m.dataset.mode = prefs.mode;
        m.style.setProperty('--db-split', prefs.split + '%');
        editEl.querySelectorAll('[data-mode]').forEach((b) => { const on = b.dataset.mode === prefs.mode; b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', String(on)); });
        if (editor) requestAnimationFrame(() => editor.layout());
    }

    function updateName() {
        const n = curId && ws.index.get(curId);
        nameEl.textContent = n ? n.node.name : '';
    }

    function onEditClick(e) {
        const tb = e.target.closest('button[data-tab]');
        if (tb) { setTab(tb.dataset.tab); if (editor) editor.focus(); return; }
        const mb = e.target.closest('button[data-mode]');
        if (mb) { prefs.mode = mb.dataset.mode; savePrefs(); applyMode(); return; }
        const b = e.target.closest('[data-db]');
        if (!b) return;
        switch (b.dataset.db) {
            case 'back': showHome(); break;
            case 'run': run(); break;
            case 'rename': renameCurrent(); break;
            case 'insert': openInsertData(); break;
            case 'libs': toggleLibs(b); break;
            case 'format': formatCode(); break;
            case 'theme': toggleTheme(); break;
            case 'full': fullscreen(); break;
            case 'html': exportHtml(); break;
            case 'console': consoleEl.dataset.open = consoleEl.dataset.open === 'true' ? 'false' : 'true'; break;
            default: break;
        }
    }

    async function renameCurrent() {
        const n = curId && ws.index.get(curId);
        if (!n) return;
        const parent = ws.findParent(curId);
        const sibs = parent ? parent.children : ws.data;
        const v = await KS.dialog.prompt({
            title: 'Rename dashboard', label: 'Name', value: n.node.name.replace(/\.dash$/i, ''), confirmText: 'Rename',
            validate: (x) => !x ? 'Enter a name.' : /[\\/]/.test(x) ? 'A name cannot contain / or \\.'
                : sibs.some((s) => s.id !== curId && s.name.toLowerCase() === (x + '.dash').toLowerCase()) ? 'Something with that name already exists here.' : ''
        });
        if (v == null) return;
        ws.rename(curId, v);
        updateName();
    }

    async function formatCode() {
        if (!editor) return;
        if (editor.kind !== 'monaco') { KS.toast('Formatting needs the code editor (it loads from the CDN - not available yet or offline).'); return; }
        const before = editor.getValue(tab);
        try { await editor.format(); } catch (e) { KS.toast('Could not format this tab: ' + ((e && e.message) || e)); return; }
        if (editor.getValue(tab) === before) KS.toast('Already formatted.');
        editor.focus();
    }

    function updateTheme() {
        const b = editEl.querySelector('[data-db="theme"]');
        const e = curId && ws.entry(curId);
        const light = !!e && e.theme === 'light';
        b.innerHTML = light ? ICON.sun : ICON.moon;
        b.dataset.theme = light ? 'light' : 'dark';
        b.title = 'Page theme: ' + (light ? 'light' : 'dark') + ' (click to switch)';
    }

    function toggleTheme() {
        const e = curId && ws.entry(curId);
        if (!e) return;
        e.theme = e.theme === 'light' ? 'dark' : 'light';
        ws.touch(curId);
        updateTheme();
        run();
    }

    function fullscreen() {
        const el = root.querySelector('.db-preview');
        if (document.fullscreenElement) { document.exitFullscreen(); return; }
        if (prefs.mode === 'code') { prefs.mode = 'split'; savePrefs(); applyMode(); }
        if (!el.requestFullscreen) { KS.toast('Full screen is not available in this browser.'); return; }
        el.requestFullscreen().catch(() => KS.toast('The browser did not allow full screen.'));
    }

    /** Resolves when the running page has gone quiet (loaded, no data request in flight for `quiet` ms), or after `max` ms. */
    function whenSettled(target, quiet, max) {
        const t0 = Date.now();
        return new Promise((resolve) => {
            const tick = () => {
                if (frame !== target) return resolve(false);
                const now = Date.now();
                if ((frameReady && inflight === 0 && now - lastAct >= quiet) || now - t0 >= max) return resolve(true);
                setTimeout(tick, 80);
            };
            tick();
        });
    }

    async function exportHtml() {
        if (!curId) return;
        commit();
        const entry = ws.entry(curId), n = ws.index.get(curId);
        if (!entry || !n) return;
        if (!frame || changedSinceRun) run();
        statusEl.textContent = 'Collecting data for the export...';
        await whenSettled(frame, 700, 10000);
        const snap = {};
        rec.forEach((v, k) => { snap[k] = v; });
        const stem = Fi.stemOf(n.node.name);
        const html = D.buildStandalone(entry, snap, { title: stem, date: new Date().toISOString().slice(0, 10) });
        const blob = new Blob([html], { type: 'text/html' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = stem.replace(/[\\/:*?"<>|]/g, '_') + '.html';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        const calls = Object.keys(snap).length;
        statusEl.textContent = 'Exported ' + a.download;
        KS.toast('Saved ' + a.download + ' (' + Fi.humanSize(blob.size) + ', ' + calls + ' data request' + (calls === 1 ? '' : 's') + ' stored as a snapshot).');
    }

    function toggleLibs(btn) {
        const old = root.querySelector('.db-pop');
        if (old) { old.remove(); return; }
        const entry = ws.entry(curId);
        const pop = document.createElement('div');
        pop.className = 'db-pop';
        pop.innerHTML = '<div class="db-pop-t">Libraries (loaded from the CDN)</div>' + Object.entries(D.LIBS).map(([id, l]) =>
            `<label class="db-check"><input type="checkbox" data-lib="${esc(id)}" ${(entry.libs || []).includes(id) ? 'checked' : ''}><span>${esc(l.label)}</span></label>`).join('') +
            '<div class="db-pop-n">Applied on the next Run. Any other library: add a &lt;script src&gt; to the HTML tab.</div>';
        btn.parentElement.appendChild(pop);
        pop.addEventListener('change', () => {
            const e2 = ws.entry(curId);
            e2.libs = [...pop.querySelectorAll('input:checked')].map((i) => i.dataset.lib);
            ws.touch(curId);
            runBtn.classList.add('is-stale');
        });
    }

    // ---- running ----------------------------------------------------------------------------------------------------
    function stopFrame() {
        if (frame) { frame.remove(); frame = null; }
    }

    function run() {
        if (!curId) return;
        commit();
        const entry = ws.entry(curId);
        if (!entry) return;
        KS.dashhost.reset();
        stopFrame();
        clearLog();
        rec = new Map(); inflight = 0; lastAct = Date.now(); frameReady = false;
        frame = document.createElement('iframe');
        frame.className = 'db-frame';
        frame.title = 'Dashboard preview';
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.srcdoc = D.buildSrcdoc(entry);
        const mine = frame;
        frameWrap.appendChild(frame);
        changedSinceRun = false;
        runBtn.classList.remove('is-stale');
        const t = new Date();
        statusEl.textContent = 'Ran ' + t.toLocaleTimeString();
        whenSettled(mine, 1300, 9000).then((ok) => {          // a small picture of the result for Reports
            if (ok && frame === mine && prefs.mode !== 'code' && mine.contentWindow) mine.contentWindow.postMessage({ kam: 2, capture: { w: 480, h: 300 } }, '*');
        });
    }

    function clearLog() {
        logs = []; errCount = 0;
        renderLog();
    }

    function addLog(level, text) {
        logs.push({ level, text: String(text).slice(0, 4000) });
        if (logs.length > 300) logs.shift();
        if (level === 'error') {
            errCount++;
            if (errCount === 1) consoleEl.dataset.open = 'true';
        }
        renderLog();
    }

    function renderLog() {
        const body = consoleEl.querySelector('.db-console-body');
        body.innerHTML = logs.map((l) => `<div class="db-log db-log-${l.level}">${esc(l.text)}</div>`).join('');
        body.scrollTop = body.scrollHeight;
        const badge = consoleEl.querySelector('.db-badge');
        badge.hidden = !logs.length;
        badge.textContent = errCount ? errCount + ' error' + (errCount === 1 ? '' : 's') : String(logs.length);
        badge.classList.toggle('is-err', errCount > 0);
    }

    // messages from the sandboxed page
    window.addEventListener('message', (e) => {
        if (!frame || e.source !== frame.contentWindow) return;
        const m = e.data;
        if (!m || m.kam !== 1) return;
        if (m.log) { addLog(m.log, m.text); return; }
        if (m.ready) { frameReady = true; lastAct = Date.now(); return; }
        if (m.thumb !== undefined) { saveThumb(m.thumb); return; }
        if (!m.method) return;
        const target = frame;
        const key = D.snapshotKey(m.method, m.args);
        inflight++; lastAct = Date.now();
        const done = (v) => { if (frame === target) { rec.set(key, v); inflight--; lastAct = Date.now(); } };
        const reply = (payload) => { if (frame === target && target.contentWindow) target.contentWindow.postMessage(Object.assign({ kam: 2, id: m.id }, payload), '*'); };
        KS.dashhost.call(m.method, m.args).then(
            (result) => { done({ result }); reply({ result }); },
            (err) => { done({ error: (err && err.message) || String(err) }); reply({ error: { message: (err && err.message) || String(err) } }); addLog('error', 'KAM.' + m.method + ': ' + ((err && err.message) || err)); }
        );
    });

    function saveThumb(u) {
        if (!curId || typeof u !== 'string' || !/^data:image\/jpeg;base64,/.test(u) || u.length > 150000) return;
        const e = ws.entry(curId);
        if (!e || e.thumb === u) return;
        e.thumb = u;
        ws.touch(curId);
    }

    // ---- splitter ------------------------------------------------------------------------------------------------------
    function setupSplitter() {
        const sp = root.querySelector('.db-split'), mainEl = root.querySelector('.db-main');
        const setPct = (p) => { prefs.split = Math.max(20, Math.min(80, p)); mainEl.style.setProperty('--db-split', prefs.split + '%'); };
        sp.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            sp.setPointerCapture(e.pointerId);
            mainEl.classList.add('is-dragging');
            const rect = mainEl.getBoundingClientRect();
            const stacked = getComputedStyle(mainEl).flexDirection === 'column';
            const move = (ev) => setPct(stacked ? ((ev.clientY - rect.top) / rect.height) * 100 : ((ev.clientX - rect.left) / rect.width) * 100);
            const up = () => { sp.removeEventListener('pointermove', move); sp.removeEventListener('pointerup', up); mainEl.classList.remove('is-dragging'); savePrefs(); if (editor) editor.layout(); };
            sp.addEventListener('pointermove', move);
            sp.addEventListener('pointerup', up);
        });
        sp.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); setPct(prefs.split - 3); savePrefs(); }
            else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); setPct(prefs.split + 3); savePrefs(); }
        });
    }

    // ---- "Insert data" -----------------------------------------------------------------------------------------------------
    function openInsertData() {
        if (!editor) return;
        KS.dashhost.reset();
        const files = KS.dashhost.list().filter((f) => f.type === 'sheet');
        return KS.dialog.custom((box, api) => {
            const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
            box.classList.add('db-insert');
            box.appendChild(el('div', 'kd-title', 'Insert data'));
            if (!files.length) {
                box.appendChild(el('div', 'kd-message', 'There are no spreadsheets yet. Import a CSV or XLSX file first (Import in the sidebar).'));
                const row = el('div', 'kd-actions'); const ok = el('button', 'kd-btn kd-primary', 'OK'); ok.type = 'button';
                ok.addEventListener('click', () => api.close(null)); row.appendChild(ok); box.appendChild(row);
                return { cancelValue: null, onEnter: () => api.close(null), focus: () => ok.focus() };
            }
            const modes = el('div', 'rp-seg db-insert-mode'); modes.setAttribute('role', 'group');
            const mBtn = (id, label) => { const x = el('button', '', label); x.type = 'button'; x.dataset.imode = id; modes.appendChild(x); return x; };
            const mRange = mBtn('range', 'Range'), mSql = mBtn('sql', 'SQL query');
            box.appendChild(modes);
            const rangeBox = el('div', 'db-ins-range'), sqlBox = el('div', 'db-ins-sql');
            box.append(rangeBox, sqlBox);
            const field = (label, node) => { const w = el('label', 'db-field'); w.appendChild(el('span', 'db-field-l', label)); w.appendChild(node); rangeBox.appendChild(w); return node; };
            const fileSel = el('select', 'kd-input');
            files.forEach((f) => { const o = el('option', '', f.path); o.value = f.path; fileSel.appendChild(o); });
            field('File', fileSel);
            const sheetSel = el('select', 'kd-input');
            field('Sheet', sheetSel);
            const rangeIn = el('input', 'kd-input'); rangeIn.placeholder = 'A1:D200 - empty = the whole sheet (or a table name)';
            field('Range', rangeIn);
            const limitIn = el('input', 'kd-input'); limitIn.type = 'number'; limitIn.min = '1'; limitIn.value = '10';
            field('Row limit', limitIn);
            const hdr = el('label', 'db-check'); const hc = el('input'); hc.type = 'checkbox'; hc.checked = true; hdr.append(hc, el('span', '', 'First row holds the column names'));
            rangeBox.appendChild(hdr);
            const sqlIn = el('textarea', 'kd-input db-sql-in'); sqlIn.rows = 4; sqlIn.spellcheck = false;
            sqlIn.placeholder = 'SELECT Region, SUM(Amount) AS total\nFROM "' + files[0].path + '"\nGROUP BY Region';
            sqlBox.appendChild(sqlIn);
            sqlBox.appendChild(el('div', 'db-prev-n', 'Tables are your files in double quotes: "sales.csv", "book.xlsx#Sheet2!A1:D20". Preview shows the first 6 rows.'));
            const prev = el('div', 'db-prev'); box.appendChild(prev);
            const err = el('div', 'kd-error'); box.appendChild(err);
            let mode = 'range';

            const refText = () => {
                const f = fileSel.value, sh = sheetSel.value, first = (files.find((x) => x.path === f) || {}).sheets || [];
                const sheetPart = sh && sh !== first[0] ? '#' + (/[!#']/.test(sh) ? "'" + sh.replace(/'/g, "''") + "'" : sh) : '';
                const r = rangeIn.value.trim();
                return f + sheetPart + (r ? '!' + r : '');
            };
            const snippet = () => {
                if (mode === 'sql') return 'const rows = await KAM.sql(`' + sqlIn.value.trim().replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${') + '`);\n';
                const lim = Math.max(1, parseInt(limitIn.value, 10) || 10);
                const opts = ['limit: ' + lim].concat(hc.checked ? [] : ['header: false']);
                return "const rows = await KAM.range('" + refText().replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "', { " + opts.join(', ') + ' });\n';
            };
            const showTable = (cols, rows, more) => {
                prev.innerHTML = '<table><thead><tr>' + cols.map((c) => '<th>' + esc(c) + '</th>').join('') + '</tr></thead><tbody>' +
                    rows.map((r) => '<tr>' + r.map((v) => '<td>' + esc(v == null ? '' : v) + '</td>').join('') + '</tr>').join('') + '</tbody></table>' +
                    (more ? '<div class="db-prev-n">First 6 rows shown</div>' : '');
            };
            let timer = 0;
            const refresh = () => {
                clearTimeout(timer);
                timer = setTimeout(() => {
                    try {
                        if (mode === 'sql') {
                            if (!sqlIn.value.trim()) { prev.innerHTML = ''; err.textContent = ''; return; }
                            const res = KS.dashhost.sql(sqlIn.value);
                            err.textContent = '';
                            showTable(res.columns || [], res.rows.slice(0, 6), res.rows.length > 6);
                        } else {
                            const res = KS.dashhost.range(refText(), { limit: 6, header: hc.checked });
                            err.textContent = '';
                            showTable(res.columns || [], res.rows, res.truncated);
                        }
                    } catch (e) { prev.innerHTML = ''; err.textContent = e.message; }
                }, 120);
            };
            const setMode = (m) => {
                mode = m;
                rangeBox.hidden = m !== 'range'; sqlBox.hidden = m !== 'sql';
                mRange.classList.toggle('is-on', m === 'range'); mSql.classList.toggle('is-on', m === 'sql');
                refresh();
            };
            mRange.addEventListener('click', () => setMode('range'));
            mSql.addEventListener('click', () => { setMode('sql'); sqlIn.focus(); });
            const fillSheets = () => {
                const f = files.find((x) => x.path === fileSel.value);
                sheetSel.innerHTML = '';
                (f && f.sheets.length ? f.sheets : ['Sheet1']).forEach((s) => { const o = el('option', '', s); o.value = s; sheetSel.appendChild(o); });
            };
            fileSel.addEventListener('change', () => { fillSheets(); refresh(); });
            [sheetSel, rangeIn, limitIn, hc, sqlIn].forEach((x) => x.addEventListener('input', refresh));
            fillSheets(); setMode('range');

            const row = el('div', 'kd-actions');
            const cancel = el('button', 'kd-btn', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => api.close(null));
            const ok = el('button', 'kd-btn kd-primary', 'Insert'); ok.type = 'button';
            const insert = () => { if (err.textContent || (mode === 'sql' && !sqlIn.value.trim())) return; api.close(snippet()); };
            ok.addEventListener('click', insert);
            row.append(cancel, ok); box.appendChild(row);
            return { cancelValue: null, onEnter: () => { if (mode === 'range') insert(); }, focus: () => fileSel.focus() };
        }).then((text) => {
            if (!text) return;
            setTab('js');
            editor.insert(text);
        });
    }

    // ---- show / hide --------------------------------------------------------------------------------------------------------
    const onTree = () => {
        if (!isOpen) return;
        requestAnimationFrame(() => {
            if (!isOpen) return;
            if (curId && !ws.isDash(curId)) { showHome(); return; }
            if (curId) updateName(); else renderHome();
        });
    };

    function open() {
        ensureDom();
        if (!isOpen) {
            if (KS.reports) KS.reports.close();
            ws.flush();
            isOpen = true;
            main.classList.add('is-dashboards');
            root.hidden = false;
            if (menuItem) menuItem.classList.add('is-active');
            document.addEventListener('kam:tree-changed', onTree);
            document.addEventListener('keydown', onDocKey, true);
        }
        if (!curId) { homeEl.hidden = false; editEl.hidden = true; renderHome(); }
    }

    function openDash(id) {
        if (!ws.isDash(id)) return;
        open();
        if (curId === id && !editEl.hidden) return;
        if (curId) { commit(); stopFrame(); }
        showEditor(id);
    }

    function close() {
        if (!isOpen) return;
        commit();
        stopFrame();
        isOpen = false;
        curId = null;
        main.classList.remove('is-dashboards');
        root.hidden = true;
        if (editor) { editor.dispose(); editor = null; }
        if (menuItem) menuItem.classList.remove('is-active');
        document.removeEventListener('kam:tree-changed', onTree);
        document.removeEventListener('keydown', onDocKey, true);
        if (KS.sheet && KS.sheet.resize) requestAnimationFrame(() => KS.sheet.resize());
    }

    // file references rewritten by a rename / move: save what is pending first, then show the new text
    document.addEventListener('kam:dash-before-rewrite', () => { if (isOpen && curId) commit(); });
    document.addEventListener('kam:dash-changed', (e) => {
        if (!isOpen || !curId || !editor || !e.detail || e.detail.id !== curId) return;
        const entry = ws.entry(curId);
        if (!entry) return;
        editor.setValues({ html: entry.html || '', css: entry.css || '', js: entry.js || '' });
        editor.setTab(tab);
        changedSinceRun = true; runBtn.classList.add('is-stale');
    });

    function onDocKey(e) {
        if (!isOpen || !curId) return;
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !document.querySelector('.kd-backdrop')) { e.preventDefault(); run(); }
        else if (e.key === 'Escape' && prefs.mode === 'view' && !document.querySelector('.kd-backdrop')) { prefs.mode = 'split'; savePrefs(); applyMode(); }
    }

    KS.dashboards = {
        open, close, openDash,
        toggle() { if (isOpen) close(); else open(); },
        isOpen: () => isOpen,
        // test hooks
        _state: () => ({ open: isOpen, id: curId, tab, mode: prefs.mode, engine: editor ? editor.kind : null, errors: errCount, logs: logs.slice() }),
        _run: run
    };
})();
