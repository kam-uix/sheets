/* =====================================================================
 *  KAM Sheets - Dashboards: the data provider behind window.KAM
 *  Answers range / sql / image / list requests with the *calculated* values of the workspace's files.
 *  Read-only: nothing here can change a file.
 *    KS.dashhost.call(method, args) -> Promise<result>     (rejects with an Error whose message is shown to the author)
 *    KS.dashhost.reset()                                    (call before each run: saves the open sheet, drops caches)
 * ===================================================================== */
(function () {
    'use strict';
    const KS = window.KS;
    const D = window.KSDash;
    const F = window.KSFormula;
    const ws = KS.workspace;
    if (!ws || !D || !F) return;

    const ERRORS = new Set(['#DIV/0!', '#N/A', '#NAME?', '#NULL!', '#NUM!', '#REF!', '#VALUE!']);
    let engines = new Map();
    let sqlCache = new Map();

    const typeOf = (id) => (ws.isImage(id) ? 'image' : ws.isDash(id) ? 'dashboard' : 'sheet');
    const allFiles = () => D.listFiles(ws.data, typeOf);

    function reset() {
        ws.flush();
        engines = new Map();
        sqlCache = new Map();
    }

    function findFile(path) {
        const r = D.resolveFile(allFiles(), path);
        if (r.error) throw new Error(r.error);
        return r.file;
    }

    // ---- one headless spreadsheet per sheet ------------------------------------------------------------------
    function engine(file) {
        let en = engines.get(file.id);
        if (en) return en;
        if (file.type !== 'sheet') throw new Error('"' + file.path + '" is a ' + (file.type === 'image' ? 'picture' : 'dashboard') + ', not a spreadsheet');
        const entry = ws.entry(file.id) || { sheets: [{ name: 'Sheet1', data: {} }] };
        const sheetsIn = entry.sheets || [{ name: 'Sheet1', data: entry.data || {} }];
        en = {
            entry, sheetsIn, hs: new Map(),
            names: entry.names || [], tables: entry.tables || [],
            resolver: (n) => { const s = sheetsIn.find((x) => x.name === n); return s ? (s.data || {}) : null; }
        };
        engines.set(file.id, en);
        return en;
    }

    function hsFor(en, sheetName) {
        let hs = en.hs.get(sheetName);
        if (hs) return hs;
        const sh = en.sheetsIn.find((x) => x.name === sheetName);
        hs = KS.Spreadsheet.headless(sh.data || {}, sh.name, en.resolver, en.names, en.tables);
        hs.styles = sh.styles || {};
        hs.rows = 1048576;
        hs.cols = 16384;
        en.hs.set(sheetName, hs);
        return hs;
    }

    function pickSheet(en, name) {
        if (!name) return en.sheetsIn[0];
        const l = name.toLowerCase();
        const sh = en.sheetsIn.find((x) => x.name.toLowerCase() === l);
        if (!sh) throw new Error('There is no sheet "' + name + '" (sheets: ' + en.sheetsIn.map((x) => x.name).join(', ') + ')');
        return sh;
    }

    /** A table or a defined name -> { sheet, r1, c1, r2, c2 } or null. */
    function tableOrName(en, name, fallbackSheet) {
        const l = name.toLowerCase();
        const t = en.tables.find((x) => String(x.name).toLowerCase() === l);
        if (t) return { sheet: t.sheet, r1: t.r1, c1: t.c1, r2: t.r2, c2: t.c2 };
        const nm = en.names.find((x) => String(x.name).toLowerCase() === l);
        if (nm) {
            const ref = String(nm.ref).replace(/^=/, '');
            const bang = ref.lastIndexOf('!');
            const sheet = bang > 0 ? ref.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'") : fallbackSheet;
            const rect = D.parseRange(bang > 0 ? ref.slice(bang + 1) : ref);
            if (rect) return Object.assign({ sheet }, rect);
        }
        return null;
    }

    // ---- values ------------------------------------------------------------------------------------------------
    const pad = (n) => (n < 10 ? '0' : '') + n;
    function isoDate(n, withTime) {
        let s = F.serialToDate(n).toISOString().slice(0, 10);
        if (withTime) {
            const secs = Math.round((n - Math.floor(n)) * 86400);
            s += 'T' + pad(Math.floor(secs / 3600) % 24) + ':' + pad(Math.floor(secs / 60) % 60) + ':' + pad(secs % 60);
        }
        return s;
    }

    function cellOut(hs, r, c, dates) {
        let v = hs.cellValue(null, r, c);
        if (v === null || v === undefined) return null;
        if (v instanceof F.CellError) return ERRORS.has(v.code) ? v.code : '#VALUE!';
        if (typeof v === 'number' && dates !== 'serial') {
            const id = hs.getCellId(r, c), st = hs.styles[id], raw = hs.data[id];
            let kind = null;
            if (st && (st.numberFormat === 'date' || st.numberFormat === 'datetime')) kind = st.numberFormat;
            else if ((!st || !st.numberFormat) && F.isFormula(raw)) kind = KS.Spreadsheet.dateFormulaKind(raw);
            if (kind) return isoDate(v, kind === 'datetime');
        }
        return v;
    }

    function extent(hs) {
        const u = hs._used(null);
        let maxRow = u.maxRow, maxCol = u.maxCol;
        try {
            for (const [key] of hs._spillMap(null).cells) {
                const r = Math.floor(key / 32768), c = key % 32768;
                if (r > maxRow) maxRow = r;
                if (c > maxCol) maxCol = c;
            }
        } catch (e) { /* no spills */ }
        return { maxRow, maxCol };
    }

    /**
     * The cells a reference points at, as a 2-D array of values.  `maxRows` limits how many rows are read
     * (the sheet may hold a million of them).
     */
    function readGrid(ref, { maxRows = Infinity, dates = 'iso' } = {}) {
        const file = findFile(ref.path);
        const en = engine(file);
        let sheetName = pickSheet(en, ref.sheet).name;
        let rect = { r1: 0, c1: 0, r2: Infinity, c2: Infinity };
        if (ref.range) {
            const r = D.parseRange(ref.range);
            if (r) rect = r;
            else {
                const t = tableOrName(en, ref.range, sheetName);
                if (!t) throw new Error('"' + ref.range + '" is neither a range (A1:D20), a table nor a defined name in "' + file.path + '"');
                rect = t;
                if (en.sheetsIn.some((x) => x.name === t.sheet)) sheetName = t.sheet;
            }
        }
        const hs = hsFor(en, sheetName);
        const ext = extent(hs);
        if (ext.maxRow < 0 || rect.r1 > ext.maxRow || rect.c1 > ext.maxCol) return [];
        const r2 = Math.min(rect.r2, ext.maxRow, rect.r1 + maxRows - 1), c2 = Math.min(rect.c2, ext.maxCol);
        if ((r2 - rect.r1 + 1) * (c2 - rect.c1 + 1) > D.LIMITS.maxCells) throw new Error('That range is too large - narrow it down or use { limit: n }');
        const grid = [];
        for (let r = rect.r1; r <= r2; r++) {
            const line = [];
            for (let c = rect.c1; c <= c2; c++) line.push(cellOut(hs, r, c, dates));
            grid.push(line);
        }
        return grid;
    }

    // ---- the four calls ------------------------------------------------------------------------------------------
    function range(refText, opts) {
        const ref = D.parseRef(refText);
        const header = opts.header !== false;
        const lim = Number.isFinite(opts.limit) ? Math.max(0, Math.floor(opts.limit)) : D.LIMITS.defaultRows;
        const capped = Math.min(lim, D.LIMITS.maxRows);
        const grid = readGrid(ref, { maxRows: capped + (header ? 1 : 0) + 1, dates: opts.dates === 'serial' ? 'serial' : 'iso' });
        return D.shapeGrid(grid, { header, limit: capped });
    }

    function sql(query, params, opts) {
        if (!window.KSSql) throw new Error('The SQL engine did not load');
        const dates = opts && opts.dates === 'serial' ? 'serial' : 'iso';
        const resolve = (src) => {
            if (src.kind !== 'name') return null;
            const key = String(src.name).toLowerCase();
            if (sqlCache.has(key)) return sqlCache.get(key);
            const grid = D.trimRows(readGrid(D.parseRef(src.name), { dates }));
            const columns = grid.length ? D.columnNames(grid[0]) : [];
            const out = { columns, rows: grid.slice(1) };
            sqlCache.set(key, out);
            return out;
        };
        const res = window.KSSql.run(String(query), resolve, {
            params: Array.isArray(params) ? params : [],
            parseDate: F.parseDateText,
            serialToParts: (n) => { const d = F.serialToDate(n); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
        });
        const truncated = res.rows.length > D.LIMITS.maxRows;
        return { columns: res.columns, rows: truncated ? res.rows.slice(0, D.LIMITS.maxRows) : res.rows, truncated };
    }

    function image(refText) {
        const ref = D.parseRef(refText);
        const file = findFile(ref.path);
        if (file.type !== 'image') throw new Error('"' + file.path + '" is not a picture');
        const entry = ws.entry(file.id);
        if (!entry || !entry.dataUrl) throw new Error('"' + file.path + '" has no picture data');
        return entry.dataUrl;
    }

    function list() {
        return allFiles().map((f) => {
            const e = f.type === 'sheet' ? ws.entry(f.id) : null;
            const dot = f.name.lastIndexOf('.');
            return { path: f.path, name: f.name, type: f.type, format: dot > 0 ? f.name.slice(dot + 1).toUpperCase() : '', sheets: e && e.sheets ? e.sheets.map((s) => s.name) : [] };
        });
    }

    const methods = {
        range: (a) => range(a[0], a[1] || {}),
        sql: (a) => sql(a[0], a[1], a[2] || {}),
        image: (a) => image(a[0]),
        list: () => list()
    };

    KS.dashhost = {
        reset,
        async call(method, args) {
            const fn = methods[method];
            if (!fn) throw new Error('KAM.' + method + ' does not exist');
            return fn(Array.isArray(args) ? args : []);
        },
        // exposed for the "insert data" dialog
        list, readGrid: (refText, opts) => readGrid(D.parseRef(refText), opts || {}), range, sql: (q) => sql(q, [], {})
    };
})();
