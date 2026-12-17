/* =====================================================================
 *  KAM Sheets - Dashboards: pure helpers (no DOM, testable in node)
 *    - reference grammar:  file[#Sheet][!A1:D200]   e.g. "sales.csv!A1:D200", "Data/book.xlsx#Q1!A:D"
 *    - file lookup by path / name / stem
 *    - shaping a grid of values into rows (header row -> objects)
 *    - the script injected into the dashboard's sandboxed page (window.KAM)
 *    - building the page (srcdoc) from the three code tabs
 *  Exposed as window.KSDash.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KSDash = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const LIBS = {
        'chart.js': { label: 'Chart.js 4.4.1', url: 'https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js' },
        'd3': { label: 'D3 7.9.0', url: 'https://cdn.jsdelivr.net/npm/d3@7.9.0/dist/d3.min.js' },
        'echarts': { label: 'ECharts 5.5.0', url: 'https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js' }
    };
    const LIMITS = { defaultRows: 10000, maxRows: 100000, maxCells: 2000000 };

    // ---- A1 helpers -------------------------------------------------------------------------------------
    const colToIndex = (s) => { let n = 0; for (const ch of String(s).toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
    const indexToCol = (i) => { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

    /**
     * "file[#Sheet][!range]" -> { path, sheet, range }.  The range part is whatever follows the last "!".
     */
    function parseRef(text) {
        let s = String(text == null ? '' : text).trim();
        if (!s) throw new Error('Empty reference - expected something like "sales.csv!A1:D200"');
        let range = null, sheet = null;
        const bang = s.lastIndexOf('!');
        if (bang > 0) { range = s.slice(bang + 1).trim(); s = s.slice(0, bang); }
        const hash = s.lastIndexOf('#');
        if (hash > 0) { sheet = s.slice(hash + 1).trim(); s = s.slice(0, hash); }
        if (sheet && sheet.length > 1 && sheet[0] === "'" && sheet[sheet.length - 1] === "'") sheet = sheet.slice(1, -1).replace(/''/g, "'");
        return { path: s.trim(), sheet: sheet || null, range: range || null };
    }

    /**
     * "A1:D200" | "A1" | "A:D" | "A1:D" | "2:10" -> { r1, c1, r2, c2 } (0-based, open ends are Infinity) or null
     * when the text is not a range (then it may be a table or a defined name).
     */
    function parseRange(text) {
        const m = /^\$?([A-Za-z]{0,3})\$?(\d{0,7})(?::\$?([A-Za-z]{0,3})\$?(\d{0,7}))?$/.exec(String(text || '').trim());
        if (!m) return null;
        const [, ca, ra, cb, rb] = m;
        if (!ca && !ra) return null;
        if (cb === undefined && rb === undefined) {                     // a single cell
            if (!ca || !ra) return null;
            const c = colToIndex(ca), r = parseInt(ra, 10) - 1;
            if (r < 0) return null;
            return { r1: r, c1: c, r2: r, c2: c };
        }
        if (!cb && !rb) return null;
        const c1 = ca ? colToIndex(ca) : 0, c2 = cb ? colToIndex(cb) : (ca ? c1 : Infinity);
        const r1 = ra ? parseInt(ra, 10) - 1 : 0, r2 = rb ? parseInt(rb, 10) - 1 : (ra && !cb ? r1 : Infinity);
        if (r1 < 0 || (r2 !== Infinity && r2 < 0)) return null;
        const out = { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
        if (!ca && !cb) { out.c1 = 0; out.c2 = Infinity; }
        return out;
    }

    // ---- files --------------------------------------------------------------------------------------------
    /** Flat list of the files in the tree: [{ id, name, path }]; typeOf(id) tells 'sheet' | 'image' | 'dashboard'. */
    function listFiles(tree, typeOf) {
        const out = [];
        (function walk(items, trail) {
            for (const n of items || []) {
                if (n.type === 'folder') walk(n.children, trail.concat(n.name));
                else out.push({ id: n.id, name: n.name, path: trail.concat(n.name).join('/'), type: typeOf ? typeOf(n.id) : 'sheet' });
            }
        })(tree, []);
        return out;
    }

    const stemOf = (name) => { const d = name.lastIndexOf('.'); return d > 0 ? name.slice(0, d) : name; };

    /** Finds one file by full path, then by name, by path suffix and last by name without extension. */
    function resolveFile(files, path) {
        const q = String(path || '').replace(/\\/g, '/').replace(/^\/+/, '').trim().toLowerCase();
        if (!q) return { error: 'No file given' };
        const steps = [
            (f) => f.path.toLowerCase() === q,
            (f) => f.name.toLowerCase() === q,
            (f) => f.path.toLowerCase().endsWith('/' + q),
            (f) => stemOf(f.name).toLowerCase() === q
        ];
        for (const test of steps) {
            const hits = files.filter(test);
            if (hits.length === 1) return { file: hits[0] };
            if (hits.length > 1) return { error: 'More than one file matches "' + path + '": ' + hits.slice(0, 5).map(h => h.path).join(', ') + ' - use the full path' };
        }
        return { error: 'No file named "' + path + '"' + suggest(files, q) };
    }

    function suggest(files, q) {
        const near = files.filter(f => f.name.toLowerCase().includes(q.slice(0, 4)) || q.includes(stemOf(f.name).toLowerCase())).slice(0, 3);
        return near.length ? ' (did you mean ' + near.map(f => '"' + f.path + '"').join(', ') + '?)' : '';
    }

    // ---- keeping references alive when files are renamed / moved ------------------------------------------------------
    const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    /**
     * changes: [{ from: 'Data/sales.csv', to: 'Data/sales_v2.csv' }] (full paths before / after).
     * Returns [{ from, to }]: every spelling a dashboard may use to point at the file (full path, or any trailing part
     * of it) that stopped being right.  Stems ('sales') are not rewritten - too likely to be ordinary words.
     */
    function planRewrites(changes) {
        const rules = [];
        for (const { from, to } of changes) {
            const a = from.split('/'), b = to.split('/');
            if (a.length === b.length) {
                for (let k = 0; k < a.length; k++) {
                    const x = a.slice(k).join('/'), y = b.slice(k).join('/');
                    if (x !== y) rules.push({ from: x, to: y });
                }
            } else {                                         // moved to another depth: multi-part spellings that no longer fit
                for (let k = 0; k < a.length - 1; k++) {
                    const x = a.slice(k).join('/');
                    if (!to.toLowerCase().endsWith('/' + x.toLowerCase()) && to.toLowerCase() !== x.toLowerCase()) rules.push({ from: x, to });
                }
            }
        }
        const seen = new Set();
        return rules.filter((r) => { const k = r.from.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    }

    const invertRules = (rules) => rules.map((r) => ({ from: r.to, to: r.from }));

    /** Replaces file references that stand alone inside a string: 'sales.csv', "Data/sales.csv#Sheet2!A1", `FROM "sales.csv"`. */
    function rewriteRefs(text, rules) {
        if (!text || !rules || !rules.length) return text;
        const map = new Map();
        for (const r of rules) if (!map.has(r.from.toLowerCase())) map.set(r.from.toLowerCase(), r.to);
        const alt = [...map.keys()].sort((x, y) => y.length - x.length).map(escRe).join('|');
        const re = new RegExp('(["\'`])(' + alt + ')(?=[#!"\'`])', 'gi');
        return text.replace(re, (m, q, name) => q + map.get(name.toLowerCase()).replace(/\\/g, '\\\\').split(q).join('\\' + q));
    }

    // ---- shaping ------------------------------------------------------------------------------------------
    /** Header cells -> unique, non-empty column names. */
    function columnNames(cells) {
        const seen = new Map(), out = [];
        cells.forEach((v, i) => {
            let name = v == null ? '' : String(v).trim();
            if (!name) name = 'Column' + (i + 1);
            const k = name.toLowerCase();
            const n = (seen.get(k) || 0) + 1;
            seen.set(k, n);
            out.push(n === 1 ? name : name + '_' + n);
        });
        return out;
    }

    /** Drops trailing rows that are empty in every column. */
    function trimRows(grid) {
        let end = grid.length;
        while (end > 0 && grid[end - 1].every(v => v === null || v === undefined || v === '')) end--;
        return end === grid.length ? grid : grid.slice(0, end);
    }

    /**
     * grid (2-D array of values) -> { columns, rows, truncated }.  header: first row names the columns.
     * limit counts data rows (the header row is free).
     */
    function shapeGrid(grid, { header = true, limit = LIMITS.defaultRows } = {}) {
        const g = trimRows(grid);
        let columns = null, body = g;
        if (header) { columns = g.length ? columnNames(g[0]) : []; body = g.slice(1); }
        else if (g.length) columns = g[0].map((_, i) => indexToCol(i));
        const lim = Math.max(0, Math.min(Math.floor(limit), LIMITS.maxRows));
        const truncated = body.length > lim;
        return { columns, rows: truncated ? body.slice(0, lim) : body, truncated };
    }

    // ---- the page -----------------------------------------------------------------------------------------
    const THEMES = {
        dark: ':root{color-scheme:dark;--bg:#0b0c0e;--panel:#14161a;--line:#262a31;--text:#e8eaed;--muted:#8b93a1;--accent:#4d8df6}',
        light: ':root{color-scheme:light;--bg:#f5f6f8;--panel:#ffffff;--line:#dde1e7;--text:#1a1d21;--muted:#5d6877;--accent:#2563eb}'
    };
    const BASE_REST = '*{box-sizing:border-box}html,body{margin:0}body{font:14px/1.5 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--text);padding:20px}';
    const baseCss = (theme) => (THEMES[theme] || THEMES.dark) + BASE_REST;
    const BASE_CSS = baseCss('dark');

    /* Runs inside the sandboxed page: window.KAM + console / error forwarding. Kept as a real function so it is
       easy to read and check; its source text is what gets injected. */
    function shim(SNAP) {
        const pending = new Map();
        let seq = 0;
        const post = (m) => { if (SNAP) return; try { parent.postMessage(Object.assign({ kam: 1 }, m), '*'); } catch (e) { /* detached */ } };
        const call = (method, args) => SNAP ? new Promise((resolve, reject) => {       // a saved page: answers come from the snapshot
            const hit = SNAP[method + '\n' + JSON.stringify(args)];
            setTimeout(() => {
                if (hit && !hit.error) resolve(JSON.parse(JSON.stringify(hit.result)));
                else {
                    const err = new Error(hit ? hit.error : 'This saved page has no data for KAM.' + method + '(' + String(args[0]).slice(0, 80) + ') - it only holds what the dashboard loaded when it was exported.');
                    err.name = 'KamError';
                    reject(err);
                }
            }, 0);
        }) : new Promise((resolve, reject) => {
            const id = ++seq;
            pending.set(id, { resolve, reject });
            post({ id, method, args });
        });
        /** A small picture of the page (SVG foreignObject -> canvas); null when the browser will not allow it. */
        const capture = async (o) => {
            try {
                const root = document.documentElement, clone = root.cloneNode(true);
                clone.querySelectorAll('script,iframe,link,video').forEach((n) => n.remove());
                const k = 960 / Math.max(1, window.innerWidth);
                const from = root.querySelectorAll('canvas'), to = clone.querySelectorAll('canvas');
                from.forEach((c, i) => {
                    try {
                        const img = document.createElement('img');
                        img.src = c.toDataURL();
                        img.setAttribute('style', 'display:block;width:' + Math.round(c.clientWidth * k) + 'px;height:' + Math.round(c.clientHeight * k) + 'px');
                        to[i].replaceWith(img);
                    } catch (e) { /* tainted canvas: leave blank */ }
                });
                const vw = 960, vh = Math.round(vw * o.h / o.w);
                clone.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
                const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + vw + '" height="' + vh + '"><foreignObject x="0" y="0" width="' + vw + '" height="' + vh + '">' +
                    new XMLSerializer().serializeToString(clone) + '</foreignObject></svg>';
                const img = new Image();
                await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
                const cv = document.createElement('canvas');
                cv.width = o.w; cv.height = o.h;
                const ctx = cv.getContext('2d');
                ctx.fillStyle = getComputedStyle(document.body).backgroundColor || '#0b0c0e';
                ctx.fillRect(0, 0, o.w, o.h);
                ctx.drawImage(img, 0, 0, o.w, o.h);
                return cv.toDataURL('image/jpeg', 0.72);
            } catch (e) { return null; }
        };
        window.addEventListener('message', (e) => {
            const m = e.data;
            if (m && m.kam === 2 && m.capture) { capture(m.capture).then((u) => post({ thumb: u })); return; }
            if (!m || m.kam !== 2 || !pending.has(m.id)) return;
            const p = pending.get(m.id);
            pending.delete(m.id);
            if (m.error) { const err = new Error(m.error.message); err.name = 'KamError'; p.reject(err); } else p.resolve(m.result);
        });
        const toObjects = (res, header) => {
            const rows = header === false || !res.columns
                ? res.rows
                : res.rows.map((r) => { const o = {}; res.columns.forEach((c, i) => { o[c] = r[i] === undefined ? null : r[i]; }); return o; });
            Object.defineProperty(rows, 'columns', { value: res.columns, enumerable: false });
            Object.defineProperty(rows, 'truncated', { value: !!res.truncated, enumerable: false });
            return rows;
        };
        window.KAM = {
            /** rows of a range: KAM.range('sales.csv!A1:D200', { limit: 10, header: true, dates: 'iso' }) */
            range: (ref, opts) => call('range', [ref, opts || {}]).then((r) => toObjects(r, (opts || {}).header)),
            /** KAM.sql('SELECT Region, SUM(Amount) AS total FROM "sales.csv" GROUP BY Region') */
            sql: (query, params, opts) => call('sql', [query, params || [], opts || {}]).then((r) => toObjects(r, true)),
            /** data URL of a picture: KAM.image('logo.png') */
            image: (ref) => call('image', [ref]),
            /** the files of the workspace: [{ path, name, type, format, sheets }] */
            list: () => call('list', [])
        };
        const fmt = (v) => {
            if (v instanceof Error) return v.stack || v.message;
            if (typeof v === 'string') return v;
            try { return JSON.stringify(v); } catch (e) { return String(v); }
        };
        ['log', 'info', 'warn', 'error'].forEach((k) => {
            const orig = console[k];
            console[k] = function () { post({ log: k, text: Array.prototype.map.call(arguments, fmt).join(' ') }); return orig.apply(console, arguments); };
        });
        window.addEventListener('error', (e) => post({ log: 'error', text: (e.message || 'Script error') + (e.lineno ? '  (line ' + e.lineno + ')' : '') }));
        window.addEventListener('unhandledrejection', (e) => post({ log: 'error', text: 'Unhandled promise rejection: ' + fmt(e.reason) }));
        document.addEventListener('DOMContentLoaded', () => {       // <img data-kam-src="logo.png">
            document.querySelectorAll('[data-kam-src]').forEach((el) => {
                window.KAM.image(el.getAttribute('data-kam-src')).then((u) => { el.src = u; }, (err) => console.error(err.message));
            });
            post({ ready: true });
        });
    }
    const SHIM_SOURCE = '(' + shim.toString() + ')(null);';

    const esc = (s, tag) => String(s == null ? '' : s).replace(new RegExp('</(' + tag + ')', 'gi'), '<\\/$1');

    /** The whole page for the sandboxed iframe. */
    function buildSrcdoc(entry, opts = {}) {
        const libs = (entry.libs || []).map((id) => LIBS[id]).filter(Boolean).map((l) => '<script src="' + l.url + '"></script>').join('\n');
        return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            (opts.title ? '<title>' + String(opts.title).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])) + '</title>' : '') +
            '<style>' + baseCss(entry.theme) + '</style>' +
            '<script>' + esc(opts.shim || SHIM_SOURCE, 'script') + '</script>\n' + libs +
            '\n<style>' + esc(entry.css, 'style') + '</style></head><body>\n' + (entry.html || '') +
            '\n<script type="module">' + esc(entry.js, 'script') + '\n</script></body></html>';
    }

    /** snapshot: { "<method>\n<json args>": { result } | { error } } as recorded during a run. */
    function snapshotKey(method, args) { return method + '\n' + JSON.stringify(args); }

    /** A page that works on its own (no KAM host): every KAM.* call is answered from the snapshot. */
    function buildStandalone(entry, snapshot, opts = {}) {
        const lit = JSON.stringify(snapshot || {}).replace(/<!--/g, '<\\!--').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        const html = buildSrcdoc(entry, { title: opts.title, shim: '(' + shim.toString() + ')(' + lit + ');' });
        return html.replace('<!doctype html>', '<!doctype html>\n<!-- Exported from KAM Sheets' + (opts.date ? ' on ' + opts.date : '') + '. Data is a snapshot taken at export time. -->');
    }

    function emptyEntry(parts = {}) {
        return {
            kind: 'dashboard', v: 1,
            html: parts.html || '', css: parts.css || '', js: parts.js || '',
            libs: Array.isArray(parts.libs) ? parts.libs.filter((l) => LIBS[l]) : ['chart.js'],
            theme: parts.theme === 'light' ? 'light' : 'dark'
        };
    }

    /** Reads a .dash (JSON) or .html file into an entry. */
    function entryFromText(text, ext) {
        if (ext === 'dash') {
            let o;
            try { o = JSON.parse(text); } catch (e) { throw new Error('is not a valid .dash file'); }
            if (!o || typeof o !== 'object' || (o.kind && o.kind !== 'dashboard')) throw new Error('is not a dashboard file');
            return emptyEntry({ html: String(o.html || ''), css: String(o.css || ''), js: String(o.js || ''), libs: o.libs, theme: o.theme });
        }
        return emptyEntry({ html: text, libs: [] });
    }

    const entryToText = (entry) => JSON.stringify({ kind: 'dashboard', v: 1, html: entry.html || '', css: entry.css || '', js: entry.js || '', libs: entry.libs || [], theme: entry.theme === 'light' ? 'light' : 'dark' }, null, 2);

    return {
        LIBS, LIMITS, BASE_CSS, THEMES, baseCss, SHIM_SOURCE, snapshotKey,
        colToIndex, indexToCol, parseRef, parseRange, listFiles, resolveFile, columnNames, trimRows, shapeGrid,
        planRewrites, invertRules, rewriteRefs, buildSrcdoc, buildStandalone, emptyEntry, entryFromText, entryToText
    };
});
