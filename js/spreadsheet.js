/* =====================================================================
 *  KAM Sheets - Spreadsheet model + canvas renderer
 * ===================================================================== */
(function () {
    'use strict';
    const KS = (window.KS = window.KS || {});
    const F = window.KSFormula;
    const triggerAutosave = () => { if (KS.changed) KS.changed(); };
    const ERROR_LITERALS = new Set(['#DIV/0!', '#N/A', '#NAME?', '#NULL!', '#NUM!', '#REF!', '#VALUE!']);
    const HISTORY_LIMIT = 25;              // undo steps
    const HISTORY_CELL_BUDGET = 3e6;       // cells kept across all undo entries (guards huge sheets)

    // User settings. Currency used to be hard-coded to PLN; now it is a setting (localStorage 'kam_settings').
    KS.settings = KS.settings || (() => {
        let s = {};
        try { s = JSON.parse(localStorage.getItem('kam_settings') || '{}'); } catch (e) { /* ignore */ }
        return Object.assign({ locale: navigator.language || 'en-GB', currency: 'GBP' }, s);
    })();
    const nfCache = new Map();
    function numberFormatter(key, opts) {
        let f = nfCache.get(key);
        if (!f) {
            try { f = new Intl.NumberFormat(KS.settings.locale, opts); }
            catch (e) { f = new Intl.NumberFormat('en-GB', opts); }
            nfCache.set(key, f);
        }
        return f;
    }
    const dtfCache = new Map();
    function formatDateDisplay(serial, withTime) {
        const key = KS.settings.locale + (withTime ? 't' : 'd');
        let f = dtfCache.get(key);
        if (!f) {
            const opts = { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC' };
            if (withTime) Object.assign(opts, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
            try { f = new Intl.DateTimeFormat(KS.settings.locale, opts); } catch (e) { f = new Intl.DateTimeFormat('en-GB', opts); }
            dtfCache.set(key, f);
        }
        // the serial is local wall-clock time, so build the instant in UTC and print it in UTC
        return f.format(new Date(Math.round(F.serialToDate(0).getTime() + serial * 86400000)));
    }
    // formulas that start with a date function show a date, unless they subtract another date/cell (a number of days)
    const DATE_LEAD = /^=\s*(TODAY|NOW|DATE|EDATE|EOMONTH|DATEVALUE)\s*\(/i;
    const dateFormulaCache = new Map();
    function dateFormulaKind(raw) {
        let k = dateFormulaCache.get(raw);
        if (k !== undefined) return k;
        k = null;
        const m = DATE_LEAD.exec(raw);
        if (m) {
            let depth = 0, top = '';
            for (const ch of raw.slice(1)) { if (ch === '(') depth++; else if (ch === ')') depth--; else if (depth === 0) top += ch; }
            if (!/-\s*(\$?[A-Z]{1,3}\$?\d+|TODAY|NOW|DATE|EDATE|EOMONTH|DATEVALUE)/i.test(top)) k = m[1].toUpperCase() === 'NOW' ? 'datetime' : 'date';
        }
        if (dateFormulaCache.size > 2000) dateFormulaCache.clear();
        dateFormulaCache.set(raw, k);
        return k;
    }
    /* ---------- fill series (drag the handle in the corner of the selection) ---------- */
    const FILL_LISTS = [
        ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'],
        ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'],
        ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']
    ];
    const matchFillList = (s) => {
        const l = String(s).toLowerCase();
        for (const list of FILL_LISTS) { const i = list.indexOf(l); if (i >= 0) return { list, i }; }
        return null;
    };
    const matchCase = (src, out) => (src.length > 1 && src === src.toUpperCase()) ? out.toUpperCase()
        : (src[0] === src[0].toUpperCase() ? out[0].toUpperCase() + out.slice(1) : out);
    const pad2 = (n) => String(n).padStart(2, '0');
    function parseFillDate(s) {
        const serial = F.parseDateText(s);
        if (serial === null) return null;
        const iso = /^\d{4}-/.test(String(s).trim());
        const sep = iso ? '-' : (/[\/.\-]/.exec(String(s)) || ['/'])[0];
        return { serial, iso, sep };
    }
    function fmtFillDate(serial, like) {
        const d = F.serialToDate(serial);
        const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, dd = d.getUTCDate();
        return like.iso ? `${y}-${pad2(m)}-${pad2(dd)}` : `${pad2(dd)}${like.sep}${pad2(m)}${like.sep}${y}`;
    }

    /**
     * Returns gen(k) -> raw value for the cell k positions after the first source cell (k < 0 fills backwards).
     * One cell copies (text ending in a number counts up: Item 1 -> Item 2); several cells continue the pattern
     * (numbers, dates, text+number, month/day names) when it is regular and otherwise repeat.
     */
    function buildFillSeries(vals) {
        const n = vals.length;
        const copy = (k) => vals[((k % n) + n) % n];
        const nums = vals.map((v) => F.numericString(v));
        if (nums.every((x) => x !== null)) {
            if (n === 1) return copy;
            const step = nums[1] - nums[0];
            return nums.every((x, i) => Math.abs(x - (nums[0] + step * i)) < 1e-9 * Math.max(1, Math.abs(x))) ? (k) => F.numToStr(nums[0] + step * k) : copy;
        }
        const dates = vals.map((v) => parseFillDate(v));
        if (dates.every(Boolean)) {
            const step = n === 1 ? 1 : dates[1].serial - dates[0].serial;
            if (!dates.every((d, i) => d.serial === dates[0].serial + step * i)) return copy;
            return (k) => fmtFillDate(dates[0].serial + step * k, dates[0]);
        }
        const tn = vals.map((v) => /^([\s\S]*?)(\d+)$/.exec(v));
        if (tn.every(Boolean) && tn.every((m) => m[1] === tn[0][1])) {
            const ints = tn.map((m) => parseInt(m[2], 10));
            const step = n === 1 ? 1 : ints[1] - ints[0];
            if (!ints.every((x, i) => x === ints[0] + step * i)) return copy;
            const width = tn[0][2].length > String(ints[0]).length || tn[0][2][0] === '0' ? tn[0][2].length : 0;
            return (k) => { const v = ints[0] + step * k; return v < 0 ? copy(k) : tn[0][1] + String(v).padStart(width, '0'); };
        }
        const lm = vals.map((v) => matchFillList(v));
        if (lm.every(Boolean) && lm.every((m) => m.list === lm[0].list)) {
            const len = lm[0].list.length;
            const step = n === 1 ? 1 : (((lm[1].i - lm[0].i) % len) + len) % len || 1;
            if (!lm.every((m, i) => m.i === (lm[0].i + step * i) % len)) return copy;
            return (k) => matchCase(vals[0], lm[0].list[(((lm[0].i + step * k) % len) + len) % len]);
        }
        return copy;
    }

    const tsvCell = (s) => (/[\t\n\r"]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s);
    function parseTSV(text) {
        const rows = [];
        let row = [], cell = '', q = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (q) {
                if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
                else cell += ch;
            } else if (ch === '"' && cell === '') q = true;
            else if (ch === '\t') { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                row.push(cell); rows.push(row); row = []; cell = '';
            } else cell += ch;
        }
        if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
        return rows;
    }
    const parseCellRef = (ref) => {
        let i = 0, col = 0;
        const n = ref.length;
        for (; i < n; i++) {
            const ch = ref.charCodeAt(i);
            if (ch >= 65 && ch <= 90) col = col * 26 + (ch - 64);
            else if (ch >= 97 && ch <= 122) col = col * 26 + (ch - 96);
            else break;
        }
        if (i === 0 || i === n) return null;
        let row = 0;
        for (let j = i; j < n; j++) {
            const d = ref.charCodeAt(j) - 48;
            if (d < 0 || d > 9) return null;
            row = row * 10 + d;
        }
        return { row: row - 1, col: col - 1 };
    };
    const SPILL_CAND = /:|\[|UNIQUE|FILTER|SORT|SEQUENCE|TRANSPOSE|ARRAYFORMULA|SQL/i;   // cheap pre-filter before compiling
    const MAX_ROWS = 1048576, MAX_COLS = 16384;
    const cellKey = (r, c) => r * 32768 + c;

    // =====================================================================
    //  CANVAS SPREADSHEET CLASS
    // =====================================================================
    class Spreadsheet {
        constructor(containerId) {
            this.container = document.getElementById(containerId);
            this.rows = 100;
            this.cols = 26;
            this.rowHeaderWidth = 44;
            this.colHeaderHeight = 28;
            this.scrollbarSize = 12;

            this.defaultColWidth = 100;
            this.defaultRowHeight = 28;

            this.colWidths = new Array(this.cols).fill(this.defaultColWidth);
            this.rowHeights = new Array(this.rows).fill(this.defaultRowHeight);

            this.data = {};
            this.clipboard = null;
            this.merges = [];
            this.styles = {};

            this.ranges = [{
                anchor: {
                    row: 0,
                    col: 0
                },
                focus: {
                    row: 0,
                    col: 0
                }
            }];
            this.activeRangeIndex = 0;

            this.scrollX = 0;
            this.scrollY = 0;
            this.hoveredCol = -1;

            this.isDragging = false;
            this.dragType = null;

            this.isResizing = false;
            this.resizeType = null;
            this.resizeIndex = null;
            this.resizeStartPos = 0;
            this.resizeStartSize = 0;

            this.isEditing = false;
            this.editor = null;
            this.originalValue = '';

            this.history = {
                past: [],
                future: []
            };
            this.isRestoring = false;
            this._tx = null;
            this._stale = false;
            this.hiddenRows = new Set();          // everything that is not drawn (filters + hidden by hand)
            this.filterHidden = new Set();        // rows hidden by filters only
            this.manualRows = new Set();          // rows hidden by the user
            this.hiddenCols = new Set();          // columns hidden by the user
            this.freezeRows = 0;
            this.freezeCols = 0;
            this.validations = [];                // data validation rules (see rules.js)
            this.condFormats = [];                // conditional formatting rules
            this.sheetName = null;
            this.disabled = false;
            this._cache = new Map();
            this._usedCache = new Map();
            this._spills = new Map();
            this._spillBuilding = new Set();
            this._evaluating = new Set();
            this._fbDirty = false;
            this.filters = {};
            if (KS.fonts) KS.fonts.listeners.push(() => { this._invalidate(); this.draw(); });   // a Google font arrived

            this._drawPending = false;
            this._drawScheduled = false;

            this.scrollbarDrag = null;

            this.init();
        }

        get anchor() {
            return this.ranges[this.activeRangeIndex].anchor;
        }
        set anchor(val) {
            this.ranges[this.activeRangeIndex].anchor = val;
        }
        get focus() {
            return this.ranges[this.activeRangeIndex].focus;
        }
        set focus(val) {
            this.ranges[this.activeRangeIndex].focus = val;
        }

        /* ---------- INIT / RESIZE ---------- */
        init() {
            this.container.innerHTML = '';
            this.container.style.position = 'relative';
            this.container.style.overflow = 'hidden';

            this.canvas = document.createElement('canvas');
            this.canvas.className = 'grid-canvas';
            this.canvas.tabIndex = 0;
            this.canvas.style.cursor = 'cell';
            this.container.appendChild(this.canvas);
            this.emptyEl = document.createElement('div');
            this.emptyEl.className = 'grid-empty';
            this.emptyEl.textContent = 'Open a file from the sidebar to start';
            this.container.appendChild(this.emptyEl);
            this.ctx = this.canvas.getContext('2d', {
                alpha: false
            });

            this.recalcLayout();
            this.bindEvents();
            this.resize();

            if (typeof ResizeObserver !== 'undefined') {
                this.resizeObserver = new ResizeObserver(() => this.resize());
                this.resizeObserver.observe(this.container);
            } else {
                window.addEventListener('resize', () => this.resize());
            }

            this.updateFormulaBar();
        }

        resize() {
            const dpr = window.devicePixelRatio || 1;
            const w = this.container.clientWidth;
            const h = this.container.clientHeight;
            this.viewWidth = w;
            this.viewHeight = h;
            this.canvas.width = Math.max(1, Math.floor(w * dpr));
            this.canvas.height = Math.max(1, Math.floor(h * dpr));
            this.canvas.style.width = w + 'px';
            this.canvas.style.height = h + 'px';
            this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            this.drawNow();
        }

        recalcLayout() {
            const nCols = this.colWidths.length;
            const nRows = this.rowHeights.length;
            this.colCumul = new Float64Array(nCols + 1);
            for (let c = 0; c < nCols; c++) this.colCumul[c + 1] = this.colCumul[c] + (this.hiddenCols.has(c) ? 0 : this.colWidths[c]);
            this.rowYMap = new Float64Array(nRows).fill(-1);
            this.visibleRowsList = [];
            let acc = 0;
            for (let r = 0; r < nRows; r++) {
                if (this.hiddenRows.has(r)) continue;
                this.rowYMap[r] = acc;
                this.visibleRowsList.push(r);
                acc += this.rowHeights[r];
            }
            this.dataWidth = this.colCumul[nCols];
            this.dataHeight = acc;
        }

        getDataArea() {
            return {
                x: this.rowHeaderWidth,
                y: this.colHeaderHeight,
                w: Math.max(0, this.viewWidth - this.rowHeaderWidth - this.scrollbarSize),
                h: Math.max(0, this.viewHeight - this.colHeaderHeight - this.scrollbarSize)
            };
        }

        /* ---------- STATE ---------- */
        getState() {
            return {
                data: this.data,
                styles: this.styles,
                merges: this.merges,
                colWidths: this.colWidths,
                rowHeights: this.rowHeights,
                filters: this.filtersToJSON(),
                view: this.viewToJSON(),
                validations: this.validations.length ? this.validations : undefined,
                condFormats: this.condFormats.length ? this.condFormats : undefined
            };
        }

        loadState(state) {
            state = state || {};
            this.sheetName = state.name || null;
            this.data = state.data ? JSON.parse(JSON.stringify(state.data)) : {};
            this.styles = state.styles ? JSON.parse(JSON.stringify(state.styles)) : {};
            this.merges = state.merges ? JSON.parse(JSON.stringify(state.merges)) : [];
            // literal defaults - never inherit sizes from the previously loaded sheet
            this.colWidths = (state.colWidths && state.colWidths.length) ? [...state.colWidths] : new Array(26).fill(this.defaultColWidth);
            this.rowHeights = (state.rowHeights && state.rowHeights.length) ? [...state.rowHeights] : new Array(100).fill(this.defaultRowHeight);
            this._fitToData();

            this.history = { past: [], future: [] };
            this._tx = null;
            this.hiddenRows.clear();
            this._loadFilters(state.filters);
            this._loadView(state.view);
            this.validations = Array.isArray(state.validations) ? JSON.parse(JSON.stringify(state.validations)) : [];
            this.condFormats = Array.isArray(state.condFormats) ? JSON.parse(JSON.stringify(state.condFormats)) : [];
            this._cf = null; this._closeListDropdown();
            this.scrollX = 0;
            this.scrollY = 0;
            this._invalidate();
            if (this.hasFilters() || this.manualRows.size) this._computeHidden();
            this.recalcLayout();
            this.selectCell(0, 0);
        }

        /** Grow the grid so that every stored cell is reachable (CSV import used to hide rows >100 / cols >26). */
        _fitToData() {
            let maxR = -1, maxC = -1;
            for (const obj of [this.data, this.styles]) {
                for (const id in obj) {
                    const p = parseCellRef(id);
                    if (p) { if (p.row > maxR) maxR = p.row; if (p.col > maxC) maxC = p.col; }
                }
            }
            this.ensureSize(Math.max(this.rowHeights.length, maxR + 1), Math.max(this.colWidths.length, maxC + 1));   // saved sizes are kept as they are
        }

        ensureSize(rows, cols) {
            while (this.rowHeights.length < rows) this.rowHeights.push(this.defaultRowHeight);
            while (this.colWidths.length < cols) this.colWidths.push(this.defaultColWidth);
            this.rows = this.rowHeights.length;
            this.cols = this.colWidths.length;
        }

        setDisabled(flag) {
            this.disabled = !!flag;
            this.emptyEl.classList.toggle('is-visible', this.disabled);
            if (this.disabled && this.isEditing) this.stopEditing(false);
        }

        /** Headless instance (no DOM) - used to evaluate formulas for export. */
        static headless(data, sheetName = null, resolver = null, names = null, tables = null) {
            const t = Object.create(Spreadsheet.prototype);
            t.data = data || {};
            t.styles = {};
            t.merges = [];
            t.sheetName = sheetName;
            t.sheetResolver = resolver;
            t.namesList = names || [];
            t.tablesList = tables || [];
            t.hiddenRows = new Set();
            t.filterHidden = new Set();
            t.validations = [];
            t.condFormats = [];
            t._cache = new Map();
            t._usedCache = new Map();
            t._spills = new Map();
            t._spillBuilding = new Set();
            t._evaluating = new Set();
            return t;
        }

        /* ---------- undo / redo ----------
         * At most HISTORY_LIMIT steps. saveSnapshot() is called BEFORE a change and opens a journal entry:
         * every cell write goes through _put(), which remembers the previous raw value once, so an entry costs
         * only as much as the edit itself ("delta"). Operations that rebuild the whole map (insert/delete
         * rows and columns, shift up) ask for a 'full' entry: a shallow copy of the map (values are
         * immutable strings). Styles, merges and sizes are small, so every entry keeps them whole. */
        _entry(kind) {
            const e = {
                kind,
                styles: Object.keys(this.styles).length ? JSON.stringify(this.styles) : '',
                merges: this.merges.length ? JSON.stringify(this.merges) : '',
                colWidths: this.colWidths.slice(),
                rowHeights: this.rowHeights.slice(),
                delta: kind === 'delta' ? new Map() : null,
                full: null,
                cost: 0
            };
            // names and tables live outside the cells but belong to the same undo step (create / remove / grow / shift)
            if (KS.names) e.names = KS.names.snapshot();
            if (KS.tables) e.tables = KS.tables.snapshot();
            e.view = this._view();
            e.rules = this._rulesJSON();
            if (kind === 'full') {
                e.full = Object.assign({}, this.data);
                e.cost = Object.keys(e.full).length;
                e.filters = JSON.stringify(this.filtersToJSON() || null);   // ... and the columns filters sit on
            }
            return e;
        }

        /** Swaps the live state with entry e and returns the inverse entry (for redo / undo). */
        _swap(e) {
            const inv = {
                kind: e.kind,
                styles: Object.keys(this.styles).length ? JSON.stringify(this.styles) : '',
                merges: this.merges.length ? JSON.stringify(this.merges) : '',
                colWidths: this.colWidths,
                rowHeights: this.rowHeights,
                delta: null, full: null, cost: 0
            };
            if (e.kind === 'full') {
                inv.full = this.data;
                inv.cost = e.cost;
                this.data = e.full;
                if (e.filters !== undefined) { inv.filters = JSON.stringify(this.filtersToJSON() || null); this._loadFilters(JSON.parse(e.filters)); }
            } else {
                inv.delta = new Map();
                for (const [id, old] of e.delta) {
                    inv.delta.set(id, this.data[id]);
                    if (old === undefined) delete this.data[id]; else this.data[id] = old;
                }
            }
            if (e.names !== undefined && KS.names) { inv.names = KS.names.snapshot(); if (inv.names !== e.names) KS.names.restore(e.names); }
            if (e.rules !== undefined) { inv.rules = this._rulesJSON(); this._loadRules(e.rules); }
            if (e.view !== undefined) { inv.view = this._view(); this._loadView(e.view ? JSON.parse(e.view) : null); }
            if (e.tables !== undefined && KS.tables) { inv.tables = KS.tables.snapshot(); if (inv.tables !== e.tables) KS.tables.restore(e.tables); }
            this.styles = e.styles ? JSON.parse(e.styles) : {};
            this.merges = e.merges ? JSON.parse(e.merges) : [];
            this.colWidths = e.colWidths;
            this.rowHeights = e.rowHeights;
            this.rows = this.rowHeights.length;
            this.cols = this.colWidths.length;
            for (const r of this.ranges) {
                for (const p of [r.anchor, r.focus]) {
                    p.row = Math.min(p.row, this.rows - 1);
                    p.col = Math.min(p.col, this.cols - 1);
                }
            }
            this._invalidate();
            this._computeHidden();                         // filters stay; the rows they hide follow the restored data
            this.recalcLayout();
            this.drawNow();
            this.updateSelectionVisuals();
            return inv;
        }

        _trimHistory() {
            const past = this.history.past;
            const weight = (e) => (e.delta ? e.delta.size : e.cost) + 1;
            while (past.length > HISTORY_LIMIT) past.shift();
            let total = 0;
            for (const e of past) total += weight(e);
            while (past.length > 1 && total > HISTORY_CELL_BUDGET) total -= weight(past.shift());
        }

        saveSnapshot(kind) {
            this._snapDirty = true;                     // the next frame drops cached values, whatever the change turns out to be
            if (this.isRestoring) return;
            const e = this._entry(kind === 'full' ? 'full' : 'delta');
            this.history.past.push(e);
            this.history.future = [];
            this._tx = e;
            this._trimHistory();
            triggerAutosave();
        }

        /** The only way raw cell values change (so undo can journal them). '' / undefined / null delete the cell. */
        _put(id, val) {
            const d = this.data, cur = d[id];
            const empty = val === undefined || val === null || val === '';
            if (empty ? cur === undefined : cur === val) return false;
            const tx = this._tx;
            if (tx && tx.delta && !tx.delta.has(id)) tx.delta.set(id, cur);
            const st = this.styles[id];
            if (st && st.wrap) { const p = parseCellRef(id); if (p) (this._wrapDirty || (this._wrapDirty = new Set())).add(p.row); }
            if (empty) delete d[id]; else {
                d[id] = val;
                const T = KS.tables;
                if (T && T.hasAny()) { const p = parseCellRef(id); if (p) T.grow(this, p.row, p.col); }   // typing under a table extends it
            }
            return true;
        }

        undo() {
            const h = this.history;
            if (h.past.length === 0) return;
            this.isRestoring = true;
            try { h.future.push(this._swap(h.past.pop())); } finally { this.isRestoring = false; }
            this._tx = null;
            triggerAutosave();
        }

        redo() {
            const h = this.history;
            if (h.future.length === 0) return;
            this.isRestoring = true;
            try { h.past.push(this._swap(h.future.pop())); } finally { this.isRestoring = false; }
            this._tx = null;
            this._trimHistory();
            triggerAutosave();
        }

        getColLabel(col) {
            let label = '';
            col++;
            while (col > 0) {
                let rem = (col - 1) % 26;
                label = String.fromCharCode(65 + rem) + label;
                col = Math.floor((col - 1) / 26);
            }
            return label;
        }

        getCellId(row, col) {
            return this.getColLabel(col) + (row + 1);
        }

        /* ---------- data validation + conditional formatting (rules.js holds the pure logic) ---------- */
        _rulesJSON() {
            return this.validations.length || this.condFormats.length ? JSON.stringify({ v: this.validations, c: this.condFormats }) : '';
        }

        _loadRules(str) {
            const o = str ? JSON.parse(str) : null;
            this.validations = o ? o.v : [];
            this.condFormats = o ? o.c : [];
            this._cf = null;
        }

        /** Replaces the rule lists (the caller has already called saveSnapshot()). */
        setRules(validations, condFormats) {
            if (validations) this.validations = validations;
            if (condFormats) this.condFormats = condFormats;
            this._cf = null;
            this._closeListDropdown();
            this.draw();
            triggerAutosave();
        }

        validationAt(row, col) { return this.validations.length && KS.rules ? KS.rules.validationAt(this.validations, row, col) : null; }

        /** Values offered by a list rule: typed items or the cells of a range / named range / table column. */
        _validationItems(rule) {
            if (!rule.ref) return (rule.items || []).map(String);
            const out = [];
            try {
                const c = F.compile(rule.ref[0] === '=' ? rule.ref : '=' + rule.ref);
                if (c.error) return out;
                const v = F.evaluateArray(c.ast, this._ctx(null, 0, 0));
                const add = (x) => { if (x === null || x === undefined || x === '' || x instanceof F.CellError) return; out.push(typeof x === 'number' ? F.numToStr(x) : typeof x === 'boolean' ? (x ? 'TRUE' : 'FALSE') : String(x)); };
                if (Array.isArray(v)) v.forEach((line) => line.forEach(add)); else add(v);
            } catch (e) { /* an unreadable source offers nothing */ }
            return [...new Set(out)];
        }

        /** '' when the typed text is allowed in (row, col), otherwise the message; also returns the rule. */
        _validateInput(row, col, text) {
            const rule = this.validationAt(row, col);
            if (!rule) return null;
            const env = {
                list: (r) => this._validationItems(r),
                formula: (f, t) => {
                    const c = F.compile(KS.rules.shiftFormula(f, row - rule.r1, col - rule.c1));
                    if (c.error) return true;
                    const ctx = this._ctx(null, row, col), base = ctx.getCell, n = F.numericString(t), tv = n !== null ? n : t;
                    ctx.getCell = (sh, r, cc) => ((sh == null || sh === this.sheetName) && r === row && cc === col ? tv : base(sh, r, cc));
                    const v = F.evaluate(c.ast, ctx);
                    return v === true || (typeof v === 'number' && v !== 0);
                }
            };
            const msg = KS.rules.check(rule, text, env);
            return msg ? { rule, msg } : null;
        }

        /** Per-rule statistics for the conditional formats, rebuilt after every recalculation. */
        _cfEngine() {
            if (this._stale) this._flushCache();
            if (this._cf) return this._cf;
            const R = KS.rules, u = this._used(null);
            this._cf = this.condFormats.map((cf) => {
                const rule = cf.rule || {};
                let st = null;
                if (['dup', 'unique', 'top', 'bottom', 'scale'].includes(rule.type)) {
                    const vals = [], r2 = Math.min(cf.r2, Math.max(u.maxRow, cf.r1)), c2 = Math.min(cf.c2, Math.max(u.maxCol, cf.c1));
                    for (let r = cf.r1; r <= r2; r++) for (let c = cf.c1; c <= c2; c++) vals.push(this.cellValue(null, r, c));
                    st = R.stats(rule, vals);
                }
                return { cf, rule, st, memo: rule.type === 'formula' ? new Map() : null };
            });
            return this._cf;
        }

        /** Style overrides produced by the conditional formats for a cell, or null. Earlier rules win. */
        _cfAt(row, col) {
            if (!this.condFormats.length || !KS.rules) return null;
            const R = KS.rules;
            let out = null, v;
            for (const e of this._cfEngine()) {
                const cf = e.cf;
                if (row < cf.r1 || row > cf.r2 || col < cf.c1 || col > cf.c2) continue;
                if (v === undefined) v = this.cellValue(null, row, col);
                let fmt = null;
                if (e.rule.type === 'scale') {
                    if (typeof v === 'number' && isFinite(e.st.min)) fmt = { bgColor: R.scaleColor(e.rule.colors || ['#f87171', '#fde047', '#4ade80'], e.st.max === e.st.min ? 0.5 : (v - e.st.min) / (e.st.max - e.st.min)) };
                } else {
                    let hit;
                    if (e.rule.type === 'formula') {
                        const k = row * 20000 + col;
                        hit = e.memo.get(k);
                        if (hit === undefined) {
                            const c = F.compile(R.shiftFormula(e.rule.formula || '', row - cf.r1, col - cf.c1));
                            let r = c.error ? null : F.evaluate(c.ast, this._ctx(null, row, col));
                            hit = r === true || (typeof r === 'number' && r !== 0);
                            e.memo.set(k, hit);
                        }
                    } else hit = R.matches(e.rule, v, e.st);
                    if (hit) fmt = cf.fmt || null;
                }
                if (fmt) out = Object.assign({}, fmt, out || {});
            }
            return out;
        }

        /* ----- list drop-down ----- */
        _listArrowRect() {
            if (this.disabled || this.isEditing || !this.validations.length || this.ranges.length !== 1) return null;
            const a = this.getActiveCellCoord();
            const rule = this.validationAt(a.row, a.col);
            if (!rule || rule.type !== 'list' || rule.dropdown === false) return null;
            if (this.hiddenRows.has(a.row) || this.hiddenCols.has(a.col)) return null;
            const h = this.rowHeights[a.row];
            const right = this.rowHeaderWidth + this.colCumul[a.col + 1] - this._sxFor(a.col);
            const top = this.colHeaderHeight + this.rowYMap[a.row] - this._syFor(a.row);
            const w = 18, hh = Math.min(h - 6, 20);
            const x = right - w - 3, y = top + (h - hh) / 2;
            if (x < this.rowHeaderWidth || y < this.colHeaderHeight || right > this.viewWidth - this.scrollbarSize || y + hh > this.viewHeight - this.scrollbarSize) return null;
            return { x, y, w, h: hh, row: a.row, col: a.col, rule };
        }

        drawListArrow() {
            const a = this._listArrowRect();
            if (!a) return;
            const ctx = this.ctx;
            ctx.save();
            ctx.fillStyle = 'rgba(40,43,50,0.96)';
            ctx.fillRect(a.x, a.y, a.w, a.h);
            ctx.strokeStyle = '#4a4f5c';
            ctx.lineWidth = 1;
            ctx.strokeRect(a.x + 0.5, a.y + 0.5, a.w - 1, a.h - 1);
            ctx.fillStyle = '#c8cad2';
            const cx = a.x + a.w / 2, cy = a.y + a.h / 2;
            ctx.beginPath(); ctx.moveTo(cx - 4, cy - 2); ctx.lineTo(cx + 4, cy - 2); ctx.lineTo(cx, cy + 3); ctx.closePath(); ctx.fill();
            ctx.restore();
        }

        _closeListDropdown() {
            const d = this._listDd;
            if (!d) return;
            this._listDd = null;
            document.removeEventListener('keydown', d.onKey, true);
            document.removeEventListener('pointerdown', d.onDown, true);
            d.el.remove();
        }

        /** Opens the drop-down of the active cell when it carries a list rule. Returns true when it opened. */
        openListDropdown() {
            this._closeListDropdown();
            if (this.disabled || this.isEditing) return false;
            const a = this.getActiveCellCoord();
            const rule = this.validationAt(a.row, a.col);
            if (!rule || rule.type !== 'list') return false;
            const items = this._validationItems(rule);
            const cur = this.getText(a.row, a.col);
            const box = document.createElement('div');
            box.className = 'kv-dropdown';
            box.setAttribute('role', 'listbox');
            const cell = this.canvas.getBoundingClientRect();
            const x = cell.left + this.rowHeaderWidth + this.colCumul[a.col] - this._sxFor(a.col);
            const y = cell.top + this.colHeaderHeight + this.rowYMap[a.row] + this.rowHeights[a.row] - this._syFor(a.row);
            const w = this.colCumul[a.col + 1] - this.colCumul[a.col];
            box.style.left = Math.max(4, x) + 'px';
            box.style.minWidth = Math.max(120, w) + 'px';
            const btns = [];
            let active = -1;
            const pick = (item) => {
                this._closeListDropdown();
                this.saveSnapshot();
                this.updateCellValue(a.row, a.col, item);
                this.canvas.focus();
            };
            if (!items.length) { const e = document.createElement('div'); e.className = 'kv-empty'; e.textContent = 'No values to choose from'; box.appendChild(e); }
            items.forEach((item, i) => {
                const b = document.createElement('button');
                b.type = 'button'; b.className = 'kv-item'; b.textContent = item; b.setAttribute('role', 'option');
                if (item.toLowerCase() === cur.toLowerCase()) { b.classList.add('is-current'); active = i; }
                b.addEventListener('click', () => pick(item));
                box.appendChild(b); btns.push(b);
            });
            document.body.appendChild(box);
            const maxH = Math.max(120, window.innerHeight - y - 12);
            box.style.maxHeight = maxH + 'px';
            box.style.top = (y + box.offsetHeight > window.innerHeight - 8 && y > box.offsetHeight ? Math.max(4, y - this.rowHeights[a.row] - box.offsetHeight) : y) + 'px';
            const mark = (i) => {
                if (!btns.length) return;
                active = (i + btns.length) % btns.length;
                btns.forEach((b, k) => b.classList.toggle('is-active', k === active));
                btns[active].scrollIntoView({ block: 'nearest' });
            };
            mark(Math.max(active, 0));
            const onKey = (e) => {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this._closeListDropdown(); this.canvas.focus(); }
                else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); mark(active + 1); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); mark(active - 1); }
                else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); if (btns[active]) pick(items[active]); else this._closeListDropdown(); }
            };
            const onDown = (e) => { if (!box.contains(e.target)) { this._ddClosedTs = e.timeStamp; this._closeListDropdown(); } };
            document.addEventListener('keydown', onKey, true);
            document.addEventListener('pointerdown', onDown, true);
            this._listDd = { el: box, onKey, onDown };
            return true;
        }

        /* ---------- evaluation (parser + evaluator live in formula.js) ---------- */
        /** Marks evaluated values stale (O(1)); they are dropped by the next read, never per frame. */
        _invalidate() { this._stale = true; }

        _flushCache() {
            if (!this._stale) return;
            this._stale = false;
            this._cache.clear();
            this._usedCache.clear();
            this._spills.clear();
            if (this._sqlSrc) this._sqlSrc.clear();
            this._cf = null;
            this._cacheAt = Date.now();
        }

        _sheetData(sheet) {
            if (sheet == null || sheet === this.sheetName) return this.data;
            if (this.sheetResolver) return this.sheetResolver(sheet);
            return KS.getSheetData ? KS.getSheetData(sheet) : null;
        }

        /** Definition of a named range / constant, or undefined. */
        _resolveName(name) {
            let ref;
            if (this.namesList) { const l = String(name).toLowerCase(); const e = this.namesList.find((x) => String(x.name).toLowerCase() === l); ref = e ? e.ref : undefined; }
            else ref = KS.names ? KS.names.get(name) : undefined;
            if (ref === undefined) {                                  // a bare table name stands for its data rows
                const t = this._findTable(name);
                if (t) return KS.tables ? KS.tables.dataRef(t) : this._tableRef(t);
            }
            return ref;
        }

        _tablesAll() { return this.tablesList || (KS.tables ? KS.tables.all() : []); }

        _findTable(name) {
            const l = String(name).toLowerCase();
            return this._tablesAll().find((t) => String(t.name).toLowerCase() === l) || null;
        }

        _tableRef(t) {
            return F.formatRef({ sheet: t.sheet, isRange: true, wholeCol: false, ac1: true, ar1: true, ac2: true, ar2: true, c1: t.c1, r1: t.r1 + 1, c2: t.c2, r2: t.r2 });
        }

        /** What a structured reference needs: the table's rectangle and its column names. */
        _tableInfo(name, sheet, row, col) {
            let t;
            if (name) t = this._findTable(name);
            else {
                const sh = sheet == null ? this.sheetName : sheet;
                t = this._tablesAll().find((x) => x.sheet === sh && row >= x.r1 && row <= x.r2 && col >= x.c1 && col <= x.c2) || null;
            }
            if (!t) return null;
            const headers = [];
            for (let c = t.c1; c <= t.c2; c++) { const v = this.cellValue(t.sheet, t.r1, c); headers.push(v == null || v instanceof F.CellError ? '' : String(v)); }
            return { sheet: t.sheet, r1: t.r1, c1: t.c1, r2: t.r2, c2: t.c2, headers };
        }

        /** Rows of a range as a SQL source: the first row holds the column names. */
        _sqlGrid(sheet, r1, c1, r2, c2) {
            const g = this._ctx(sheet, 0, 0).getRange(sheet, r1, c1, r2, c2);
            const columns = (g[0] || []).map((v, i) => {
                const t = v == null || v instanceof F.CellError ? '' : String(v).trim();
                return t || 'Column' + (i + 1);
            });
            const rows = g.slice(1).map((line) => line.map((v) => (v instanceof F.CellError ? v.code : (v === undefined ? null : v))));
            return { columns, rows };
        }

        /** Runs =SQL("..."): tables, named ranges, sheets and A1 ranges can be used as tables. */
        _runSql(sql, params, sheet) {
            const SQL = (typeof window !== 'undefined' && window.KSSql) || (typeof KSSql !== 'undefined' ? KSSql : null);
            if (!SQL) throw new F.CellError(F.ERR.NAME);
            if (!this._sqlSrc) this._sqlSrc = new Map();
            const cache = this._sqlSrc;
            const used = (sh) => this._used(sh);
            const fromRef = (a, key) => {
                const hit = cache.get(key);
                if (hit) return hit;
                const sh = a.sheet || sheet;
                if (a.sheet && !this._hasSheet(a.sheet)) return null;
                const r2 = a.r2 === undefined ? a.r1 : a.r2, c2 = a.c2 === undefined ? a.c1 : a.c2;
                const out = this._sqlGrid(sh, Math.min(a.r1, r2), Math.min(a.c1, c2), Math.max(a.r1, r2) === Infinity ? Math.max(0, used(sh).maxRow) : Math.max(a.r1, r2), Math.max(a.c1, c2));
                cache.set(key, out);
                return out;
            };
            const resolve = (src) => {
                if (src.kind === 'name') {
                    const key = 'n:' + String(src.name).toLowerCase();
                    const t = this._findTable(src.name);
                    if (t) {
                        const hit = cache.get(key);
                        if (hit) return hit;
                        const out = this._sqlGrid(t.sheet, t.r1, t.c1, t.r2, t.c2);
                        cache.set(key, out);
                        return out;
                    }
                    const def = this._resolveName(src.name);
                    if (def !== undefined) {
                        const c = F.compile(String(def).replace(/^=/, ''));
                        if (c.ast && (c.ast.t === 'range' || c.ast.t === 'ref')) return fromRef(c.ast, key);
                        return null;
                    }
                    if (this._hasSheet(src.name) && (this._sheetData(src.name) || src.name === this.sheetName)) {
                        const hit = cache.get('s:' + src.name);
                        if (hit) return hit;
                        const u = this._used(src.name);
                        if (u.maxRow < 0) return { columns: [], rows: [] };
                        const out = this._sqlGrid(src.name, 0, 0, u.maxRow, u.maxCol);
                        cache.set('s:' + src.name, out);
                        return out;
                    }
                    return null;
                }
                const c = F.compile(String(src.a1));
                if (!c.ast || (c.ast.t !== 'range' && c.ast.t !== 'ref')) return null;
                const a = Object.assign({}, c.ast, { sheet: src.sheet || c.ast.sheet || null });
                return fromRef(a, 'a:' + (a.sheet || '') + '!' + src.a1);
            };
            return SQL.run(sql, resolve, {
                params,
                parseDate: F.parseDateText,
                serialToParts: (n) => { const d = F.serialToDate(n); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
            });
        }

        /** Matches a formula that mentions a defined name (such formulas may return a range). */
        _nameRegex() {
            const list = (this.namesList || (KS.names ? KS.names.list() : [])).concat(this._tablesAll());
            if (!list.length) return null;
            const esc = list.map((e) => String(e.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
            return new RegExp('(^|[^A-Za-z0-9_.!])(' + esc + ')(?![A-Za-z0-9_.(])', 'i');
        }

        _hasSheet(name) {
            return name === this.sheetName || !!this._sheetData(name);
        }

        /** One pass over a sheet: used extent (raw cells) + formulas that may return several cells. */
        _index(sheet) {
            this._flushCache();
            const key = sheet == null ? '' : sheet;
            let u = this._usedCache.get(key);
            if (u) return u;
            let maxRow = -1, maxCol = -1;
            const cands = [];
            const nameRe = this._nameRegex();
            const d = this._sheetData(sheet) || {};
            for (const id in d) {
                const p = parseCellRef(id);
                if (!p) continue;
                if (p.row > maxRow) maxRow = p.row;
                if (p.col > maxCol) maxCol = p.col;
                const raw = d[id];
                if (typeof raw === 'string' && raw.length > 1 && raw.charCodeAt(0) === 61 && (SPILL_CAND.test(raw) || (nameRe && nameRe.test(raw)))) {
                    const k = F.compile(raw);
                    if (k.ast && k.spills) cands.push({ id, row: p.row, col: p.col, ast: k.ast });
                }
            }
            cands.sort((x, y) => x.row - y.row || x.col - y.col);
            u = { maxRow, maxCol, cands, spillDone: false };
            this._usedCache.set(key, u);
            return u;
        }

        /** Used extent of a sheet, including cells that array results spill into. */
        _used(sheet) {
            const u = this._index(sheet);
            if (u.cands.length && !u.spillDone) this._spillMap(sheet);
            return u;
        }

        /**
         * Array results ("spills"). A formula such as =UNIQUE(A:A) fills the cells below / right of it; the
         * anchor shows #SPILL! when one of those cells already holds something. The map is rebuilt lazily after
         * every change: anchors are evaluated in reading order, repeated until chained anchors settle.
         */
        _spillMap(sheet) {
            this._flushCache();
            const key = sheet == null ? '' : sheet;
            let m = this._spills.get(key);
            if (m) return m;
            m = { cells: new Map(), anchors: new Map(), pending: null };
            this._spills.set(key, m);
            const u = this._index(sheet);
            if (!u.cands.length) { u.spillDone = true; return m; }
            const d = this._sheetData(sheet) || {};
            const eq = (x, y) => (x instanceof F.CellError || y instanceof F.CellError)
                ? (x instanceof F.CellError && y instanceof F.CellError && x.code === y.code) : x === y;
            const settled = (x, y) => {                       // did a pass change anything?
                if (x.anchors.size !== y.anchors.size || x.cells.size !== y.cells.size) return false;
                for (const [id, a] of x.anchors) { const o = y.anchors.get(id); if (!o || o.h !== a.h || o.w !== a.w || !eq(o.value, a.value)) return false; }
                for (const [k, v] of x.cells) if (!y.cells.has(k) || !eq(v, y.cells.get(k))) return false;
                return true;
            };
            this._spillBuilding.add(key);
            try {
                const passes = u.cands.length > 1 ? 3 : 1;
                for (let pass = 0; pass < passes; pass++) {
                    const next = { cells: new Map(), anchors: new Map() };
                    m.pending = next;
                    for (const c of u.cands) {
                        const res = F.evaluateArray(c.ast, this._ctx(sheet, c.row, c.col));
                        if (!Array.isArray(res)) { next.anchors.set(c.id, { value: res, h: 1, w: 1 }); continue; }
                        const h = res.length, w = res[0].length;
                        let ok = c.row + h <= MAX_ROWS && c.col + w <= MAX_COLS && h * w <= 2e6;
                        for (let r = 0; ok && r < h; r++) {
                            for (let q = 0; q < w; q++) {
                                if (r === 0 && q === 0) continue;
                                const raw = d[this.getCellId(c.row + r, c.col + q)];
                                if ((raw !== undefined && raw !== '') || next.cells.has(cellKey(c.row + r, c.col + q))) { ok = false; break; }
                            }
                        }
                        if (!ok) { next.anchors.set(c.id, { value: new F.CellError(F.ERR.SPILL), h: 1, w: 1 }); continue; }
                        next.anchors.set(c.id, { value: res[0][0], h, w });
                        for (let r = 0; r < h; r++) for (let q = 0; q < w; q++) next.cells.set(cellKey(c.row + r, c.col + q), res[r][q]);
                    }
                    const stable = pass > 0 && settled(next, m);
                    m.cells = next.cells; m.anchors = next.anchors; m.pending = null;
                    if (stable) break;
                }
            } finally {
                this._spillBuilding.delete(key);
                m.pending = null;
            }
            let er = -1, ec = -1;
            for (const c of u.cands) {
                const a = m.anchors.get(c.id);
                if (a) { er = Math.max(er, c.row + a.h - 1); ec = Math.max(ec, c.col + a.w - 1); }
            }
            u.maxRow = Math.max(u.maxRow, er);
            u.maxCol = Math.max(u.maxCol, ec);
            u.spillDone = true;
            if (key === '' && (er >= this.rows || ec >= this.cols)) this._spillGrow = true;
            return m;
        }

        /** Value a spill puts into an otherwise empty cell, or undefined. */
        _spillAt(sheet, row, col) {
            const m = this._spillMap(sheet);
            if (m.pending && m.pending.cells.size) { const v = m.pending.cells.get(cellKey(row, col)); if (v !== undefined) return v; }
            return m.cells.size ? m.cells.get(cellKey(row, col)) : undefined;
        }

        _ctx(sheet, row, col) {
            const self = this;
            return {
                row, col,
                hasSheet: (n) => self._hasSheet(n),
                resolveName: (n) => self._resolveName(n),
                resolveTable: (n, r, c) => self._tableInfo(n, sheet, r, c),
                sql: (q, p) => self._runSql(q, p, sheet),
                isHidden: (sh, r, manual) => { const s2 = sh == null ? sheet : sh; if (!(s2 == null || s2 === self.sheetName)) return false; const set = manual ? self.hiddenRows : self.filterHidden; return !!set && set.has(r); },
                isSubtotal: (sh, r, c) => {
                    const dd = self._sheetData(sh == null ? sheet : sh);
                    const raw = dd && dd[self.getCellId(r, c)];
                    return typeof raw === 'string' && raw.length > 9 && /^=\s*SUBTOTAL\s*\(/i.test(raw);
                },
                getCell: (sh, r, c) => self.cellValue(sh == null ? sheet : sh, r, c),
                getRange: (sh, r1, c1, r2, c2) => {
                    const s = sh == null ? sheet : sh;
                    const u = self._used(s);
                    const rr1 = Math.min(r1, r2), cc1 = Math.min(c1, c2);
                    let rr2 = Math.max(r1, r2), cc2 = Math.max(c1, c2);
                    if (rr2 === Infinity || (rr2 - rr1 + 1) * (cc2 - cc1 + 1) > 1e6) {
                        rr2 = Math.max(rr1, Math.min(rr2, u.maxRow));
                        cc2 = Math.max(cc1, Math.min(cc2, u.maxCol));
                    }
                    const out = [];
                    for (let r = rr1; r <= rr2; r++) {
                        const line = [];
                        for (let c = cc1; c <= cc2; c++) line.push(self.cellValue(s, r, c));
                        out.push(line);
                    }
                    return out;
                }
            };
        }

        /** Evaluated value of a cell: number | string | boolean | null | F.CellError. Memoised until _invalidate(). */
        cellValue(sheet, row, col) {
            if (this._stale) this._flushCache();
            if (sheet === this.sheetName) sheet = null;
            const key = (sheet == null ? '' : sheet) + '\u0001' + row + '_' + col;
            const hit = this._cache.get(key);
            if (hit !== undefined) return hit;
            const sm = this._spillMap(sheet);        // built before anything is marked as "being evaluated" (it evaluates anchors itself)
            const d = this._sheetData(sheet);
            const id = this.getCellId(row, col);
            const raw = d ? d[id] : undefined;
            let v;
            if (raw === undefined || raw === null || raw === '') {
                v = this._spillAt(sheet, row, col);        // cells an array formula spills into
                if (v === undefined) v = null;
            }
            else if (sheet == null && this.styles[id]?.numberFormat === 'text') v = String(raw);   // "Plain text" format
            else if (F.isFormula(raw)) {
                if (this._evaluating.has(key)) return new F.CellError('#REF!'); // circular reference
                this._evaluating.add(key);
                try {
                    const an = sm.anchors.size ? sm.anchors.get(id) : undefined;   // anchor of an array result: its first cell (or #SPILL!)
                    if (an) v = an.value;
                    else {
                        const c = F.compile(raw);
                        v = c.error ? new F.CellError('#ERROR!') : F.evaluate(c.ast, this._ctx(sheet, row, col));
                    }
                } finally { this._evaluating.delete(key); }
            } else if (typeof raw === 'string' && raw.charCodeAt(0) === 35 && ERROR_LITERALS.has(raw)) {
                v = new F.CellError(raw);                      // an error value (#N/A ...) imported from a file or typed in
            } else {
                const n = F.numericString(raw);
                v = n !== null ? n : raw;
            }
            if (!this._spillBuilding.size) this._cache.set(key, v);   // while a spill map is being built, values may still change
            return v;
        }

        /** What the grid shows for a cell. */
        getDisplay(row, col) {
            const v = this.cellValue(null, row, col);
            if (v === null) return { text: '', isNum: false, isErr: false };
            if (v instanceof F.CellError) return { text: v.code, isNum: false, isErr: true };
            if (typeof v === 'boolean') return { text: v ? 'TRUE' : 'FALSE', isNum: false, isErr: false };
            const id = this.getCellId(row, col);
            if (typeof v === 'number') {
                const style = this.styles[id];
                const raw = this.data[id];
                let text;
                const dk = (!style || !style.numberFormat) && F.isFormula(raw) ? dateFormulaKind(raw) : null;
                if (style && style.numberFormat) text = this.applyFormatting(v, style);
                else if (dk) text = formatDateDisplay(v, dk === 'datetime');
                else if (style && Number.isInteger(style.decimals)) text = this.applyFormatting(v, style);   // decimal buttons on an Automatic cell
                if (text === null || text === undefined) text = (raw === undefined || F.isFormula(raw)) ? F.numToStr(v) : String(raw);
                return { text, isNum: true, isErr: false };
            }
            return { text: String(v), isNum: false, isErr: false };
        }

        /** Unformatted value as text (filters, sort keys, clipboard, export). */
        getText(row, col) {
            const v = this.cellValue(null, row, col);
            if (v === null) return '';
            if (v instanceof F.CellError) return v.code;
            if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
            if (typeof v === 'number') return F.numToStr(v);
            return String(v);
        }


        applyFormatting(num, style) {
            const env = this._fmtEnv || (this._fmtEnv = { locale: null, currency: null, date: formatDateDisplay });
            env.locale = KS.settings.locale;
            env.currency = KS.settings.currency || 'GBP';
            return KS.formats.formatNumber(num, style, env);
        }

        /** What a filter compares against: the text the cell shows ("(Blanks)" for empty cells). */
        filterKey(row, col) {
            const t = this.getDisplay(row, col).text;
            return t === '' ? '(Blanks)' : t;
        }

        /** Distinct values of a column (header row excluded), in natural order, blanks last. Not narrowed by other filters. */
        filterValues(col) {
            this._invalidate();
            const last = Math.max(this._used(null).maxRow, 0);
            const set = new Set();
            for (let r = 1; r <= last; r++) set.add(this.filterKey(r, col));
            const coll = new Intl.Collator(KS.settings.locale, { numeric: true, sensitivity: 'base' });
            return [...set].sort((a, b) => (a === '(Blanks)') - (b === '(Blanks)') || coll.compare(a, b));
        }

        hasFilters() { return Object.keys(this.filters).some((c) => this.filters[c]); }

        /** Filters as plain JSON ({ col: [allowed values] }) for saving, or undefined when there are none. */
        filtersToJSON() {
            const out = {};
            for (const c of Object.keys(this.filters)) if (this.filters[c]) out[c] = [...this.filters[c]];
            return Object.keys(out).length ? out : undefined;
        }

        _loadFilters(obj) {
            this.filters = {};
            if (obj) for (const c of Object.keys(obj)) if (Array.isArray(obj[c])) this.filters[c] = new Set(obj[c]);
        }

        /** A row without any content is never hidden (a freshly inserted row would vanish otherwise). */
        _rowIsEmpty(r, maxCol) {
            for (let c = 0; c <= maxCol; c++) {
                const raw = this.data[this.getCellId(r, c)];
                if (raw !== undefined && raw !== '') return false;
            }
            return true;
        }

        /** Recomputes hiddenRows from the filters (no drawing). */
        _computeHidden() {
            this.hiddenRows.clear();
            this.filterHidden.clear();
            const cols = Object.keys(this.filters).map(Number).filter(c => this.filters[c]);
            if (cols.length) {
                this._invalidate();                       // evaluated values are cached while the rows are scanned
                const u = this._used(null);
                const last = Math.min(this.rows - 1, Math.max(u.maxRow, 0));   // only the data block is filtered
                for (let r = 1; r <= last; r++) {
                    for (const col of cols) {
                        if (!this.filters[col].has(this.filterKey(r, col))) {
                            if (!this._rowIsEmpty(r, u.maxCol)) { this.hiddenRows.add(r); this.filterHidden.add(r); }
                            break;
                        }
                    }
                }
            }
            for (const r of this.manualRows) this.hiddenRows.add(r);
            this._invalidate();                           // SUBTOTAL and friends depend on which rows are hidden
        }

        /* ---------- view: hidden rows / columns, frozen panes ---------- */
        viewToJSON() {
            if (!this.manualRows.size && !this.hiddenCols.size && !this.freezeRows && !this.freezeCols) return undefined;
            const o = {};
            if (this.manualRows.size) o.rows = [...this.manualRows].sort((a, b) => a - b);
            if (this.hiddenCols.size) o.cols = [...this.hiddenCols].sort((a, b) => a - b);
            if (this.freezeRows) o.fr = this.freezeRows;
            if (this.freezeCols) o.fc = this.freezeCols;
            return o;
        }

        _loadView(v) {
            this.manualRows = new Set((v && v.rows) || []);
            this.hiddenCols = new Set((v && v.cols) || []);
            this.freezeRows = (v && v.fr) || 0;
            this.freezeCols = (v && v.fc) || 0;
        }

        _view() { return this.viewToJSON() ? JSON.stringify(this.viewToJSON()) : ''; }

        /** Hide (or show) whole rows / columns. `list` = indexes. */
        setHidden(axis, list, hidden) {
            this.saveSnapshot();
            const set = axis === 'row' ? this.manualRows : this.hiddenCols;
            for (const i of list) { if (hidden) set.add(i); else set.delete(i); }
            this._afterViewChange();
        }

        /** Show every row / column in [lo, hi] (the selection) - used by "Unhide". */
        unhideRange(axis, lo, hi) {
            const set = axis === 'row' ? this.manualRows : this.hiddenCols;
            const list = [];
            for (const i of set) if (i >= lo && i <= hi) list.push(i);
            if (list.length) this.setHidden(axis, list, false);
            return list.length;
        }

        unhideAll() {
            if (!this.manualRows.size && !this.hiddenCols.size) return;
            this.saveSnapshot();
            this.manualRows.clear(); this.hiddenCols.clear();
            this._afterViewChange();
        }

        setFreeze(rows, cols) {
            this.saveSnapshot();
            this.freezeRows = Math.max(0, Math.min(rows | 0, this.rows - 1));
            this.freezeCols = Math.max(0, Math.min(cols | 0, this.cols - 1));
            this._afterViewChange();
        }

        _afterViewChange() {
            this._computeHidden();
            this.recalcLayout();
            this.setScroll(this.scrollX, this.scrollY);
            this.drawNow();
            this.updateSelectionVisuals();
            triggerAutosave();
        }

        applyFilters() {
            this._computeHidden();
            this.recalcLayout();
            this.drawNow();
            this.updateSelectionVisuals();
            triggerAutosave();
        }

        /** After a bulk change (paste, fill, delete, sort ...) hidden rows follow the data again. */
        _refilter() {
            if (!this.hasFilters()) return;
            this._computeHidden();
            this.recalcLayout();
        }

        /* ---------- DRAWING ---------- */
        draw() {
            if (this._drawScheduled) return;
            this._drawScheduled = true;
            requestAnimationFrame(() => {
                this._drawScheduled = false;
                this.drawNow();
            });
        }

        drawNow() {
            // cached values live until the data changes; a TODAY()/NOW() sheet is refreshed at most every 30 s
            if (this._snapDirty || Date.now() - (this._cacheAt || 0) > 30000) { this._snapDirty = false; this._invalidate(); }
            const ctx = this.ctx;
            const W = this.viewWidth;
            const H = this.viewHeight;
            if (!W || !H) return;
            this._fitWrapRows();

            const RHH = this.rowHeaderWidth;
            const CHH = this.colHeaderHeight;
            const SB = this.scrollbarSize;
            const dataX = RHH;
            const dataY = CHH;
            const dataW = Math.max(0, W - RHH - SB);
            const dataH = Math.max(0, H - CHH - SB);

            // Background
            ctx.fillStyle = '#08090a';
            ctx.fillRect(0, 0, W, H);

            // Data cells
            ctx.fillStyle = '#101113';
            ctx.fillRect(dataX, dataY, dataW, dataH);

            // The grid is painted in up to four regions so frozen rows / columns stay in place:
            // scrolling area, frozen rows (scroll X only), frozen columns (scroll Y only) and the frozen corner.
            const fw = this._frozenW(), fh = this._frozenH();
            const keepX = this.scrollX, keepY = this.scrollY;
            const regions = [{ x: dataX + fw, y: dataY + fh, w: dataW - fw, h: dataH - fh, sx: keepX, sy: keepY, fr: false, fc: false }];
            if (fh) regions.push({ x: dataX + fw, y: dataY, w: dataW - fw, h: fh, sx: keepX, sy: 0, fr: true, fc: false });
            if (fw) regions.push({ x: dataX, y: dataY + fh, w: fw, h: dataH - fh, sx: 0, sy: keepY, fr: false, fc: true });
            if (fw && fh) regions.push({ x: dataX, y: dataY, w: fw, h: fh, sx: 0, sy: 0, fr: true, fc: true });
            let visCols = null, visRows = null;
            try {
                for (const g of regions) {
                    if (g.w <= 0 || g.h <= 0) continue;
                    this.scrollX = g.sx; this.scrollY = g.sy;
                    const vc = this.getVisibleColRange(), vr = this.getVisibleRowRange();
                    if (g.fc) vc.endCol = Math.min(vc.endCol, this.freezeCols - 1);
                    if (g.fr) vr.endRow = Math.min(vr.endRow, this.freezeRows - 1);
                    if (!g.fc && this.freezeCols) vc.startCol = Math.max(vc.startCol, 0);
                    if (!visCols) { visCols = vc; visRows = vr; }
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(g.x, g.y, g.w, g.h);
                    ctx.clip();
                    this.drawCells(dataX, dataY, dataW, dataH, vr, vc);
                    this.drawGridLines(dataX, dataY, dataW, dataH, vr, vc);
                    this.drawBorders(dataX, dataY, vr, vc);
                    this.drawSelectionOverlay(dataX, dataY);
                    ctx.restore();
                }
            } finally { this.scrollX = keepX; this.scrollY = keepY; }
            if (!visCols) { visCols = this.getVisibleColRange(); visRows = this.getVisibleRowRange(); }
            if (this._spillGrow) {                       // an array result reaches past the grid: extend it and redraw
                this._spillGrow = false;
                const u = this._index(null);
                this.ensureSize(Math.max(this.rows, u.maxRow + 1), Math.max(this.cols, u.maxCol + 1));
                this.recalcLayout();
                this.draw();
            }
            if (fw || fh) {                              // divider between frozen and scrolling cells
                ctx.save();
                ctx.strokeStyle = 'rgba(120,140,180,0.75)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                if (fw) { ctx.moveTo(dataX + fw, dataY); ctx.lineTo(dataX + fw, dataY + dataH); }
                if (fh) { ctx.moveTo(dataX, dataY + fh); ctx.lineTo(dataX + dataW, dataY + fh); }
                ctx.stroke();
                ctx.restore();
            }

            // Headers (frozen columns / rows keep their labels in place)
            const hdr = (fn, clip, sx, sy, ranges) => {
                this.scrollX = sx; this.scrollY = sy;
                ctx.save(); ctx.beginPath(); ctx.rect(clip[0], clip[1], clip[2], clip[3]); ctx.clip();
                fn(); ctx.restore();
            };
            try {
                const vcAll = (sx) => { this.scrollX = sx; return this.getVisibleColRange(); };
                const vrAll = (sy) => { this.scrollY = sy; return this.getVisibleRowRange(); };
                hdr(() => this.drawColHeaders(dataX, dataW, vcAll(keepX)), [dataX + fw, 0, dataW - fw, CHH], keepX, keepY);
                if (fw) { const vc = vcAll(0); vc.endCol = Math.min(vc.endCol, this.freezeCols - 1); hdr(() => this.drawColHeaders(dataX, dataW, vc), [dataX, 0, fw, CHH], 0, keepY); }
                hdr(() => this.drawRowHeaders(dataY, dataH, vrAll(keepY)), [0, dataY + fh, RHH, dataH - fh], keepX, keepY);
                if (fh) { const vr = vrAll(0); vr.endRow = Math.min(vr.endRow, this.freezeRows - 1); hdr(() => this.drawRowHeaders(dataY, dataH, vr), [0, dataY, RHH, fh], keepX, 0); }
            } finally { this.scrollX = keepX; this.scrollY = keepY; }

            // Corner
            ctx.fillStyle = '#16171a';
            ctx.fillRect(0, 0, RHH, CHH);
            ctx.strokeStyle = '#2a2c31';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(RHH - 0.5, 0);
            ctx.lineTo(RHH - 0.5, CHH);
            ctx.moveTo(0, CHH - 0.5);
            ctx.lineTo(RHH, CHH - 0.5);
            ctx.stroke();

            // Scrollbars
            this.drawScrollbars(dataX, dataY, dataW, dataH);
        }

        /* ---------- frozen panes: screen <-> content coordinates ---------- */
        _frozenW() { return this.freezeCols ? this.colCumul[Math.min(this.freezeCols, this.cols)] : 0; }
        _frozenH() {
            if (!this.freezeRows) return 0;
            let h = 0;
            for (const r of this.visibleRowsList) { if (r >= this.freezeRows) break; h += this.rowHeights[r]; }
            return h;
        }
        _sxFor(col) { return col < this.freezeCols ? 0 : this.scrollX; }       // how far a column is scrolled
        _syFor(row) { return row < this.freezeRows ? 0 : this.scrollY; }
        _contentX(px) { return px < this._frozenW() ? px : px + this.scrollX; }
        _contentY(py) { return py < this._frozenH() ? py : py + this.scrollY; }

        getVisibleRowRange() {
            const sy = this.scrollY;
            const area = this.getDataArea();
            const ey = sy + area.h;
            let startRow = -1,
                endRow = -1;
            for (const r of this.visibleRowsList) {
                const top = this.rowYMap[r];
                const bot = top + this.rowHeights[r];
                if (bot > sy && top < ey) {
                    if (startRow === -1) startRow = r;
                    endRow = r;
                }
                if (top >= ey) break;
            }
            return {
                startRow: startRow === -1 ? 0 : startRow,
                endRow: endRow === -1 ? -1 : endRow
            };
        }

        getVisibleColRange() {
            const sx = this.scrollX;
            const area = this.getDataArea();
            const ex = sx + area.w;
            let startCol = 0;
            for (let c = 0; c < this.cols; c++) {
                if (this.colCumul[c + 1] > sx) {
                    startCol = c;
                    break;
                }
            }
            let endCol = this.cols - 1;
            for (let c = startCol; c < this.cols; c++) {
                if (this.colCumul[c] >= ex) {
                    endCol = c - 1;
                    break;
                }
            }
            return {
                startCol,
                endCol
            };
        }

        getFormulaRefs() {
            const refs = new Map();
            if (this.ranges.length !== 1) return refs;
            const a = this.getActiveCellCoord();
            if (this.isEditing && this.editor && KS.hints) {
                // while typing: highlight what the half-written formula points at (the parser would reject it)
                KS.hints.scanRefs(this.editor.value).forEach((n, idx) => {
                    for (let r = n.r1; r <= n.r2; r++)
                        for (let cc = n.c1; cc <= n.c2; cc++) refs.set(`${r}_${cc}`, idx);
                });
                return refs;
            }
            const raw = this.data[this.getCellId(a.row, a.col)];
            if (!F.isFormula(raw)) return refs;
            const c = F.compile(raw);
            if (!c.ast) return refs;
            F.collectRefs(c.ast).forEach((n, idx) => {
                if (n.sheet && n.sheet !== this.sheetName) return;
                const r2 = n.r2 === Infinity ? Math.max(n.r1, this._used(null).maxRow) : n.r2;
                for (let r = Math.min(n.r1, r2); r <= Math.max(n.r1, r2); r++)
                    for (let cc = Math.min(n.c1, n.c2); cc <= Math.max(n.c1, n.c2); cc++) refs.set(`${r}_${cc}`, idx);
            });
            return refs;
        }

        drawCells(dataX, dataY, dataW, dataH, visRows, visCols) {
            const ctx = this.ctx;
            const sx = this.scrollX,
                sy = this.scrollY;
            if (visRows.endRow < visRows.startRow || visCols.endCol < visCols.startCol) return;

            const formulaRefs = this.getFormulaRefs();
            const sm = this._spillMap(null);
            const spilled = sm.cells.size ? sm.cells : null;       // cells filled by array results have no raw value of their own
            const refColors = ['rgba(34,197,94,0.9)', 'rgba(59,130,246,0.9)', 'rgba(245,158,11,0.9)', 'rgba(168,85,247,0.9)', 'rgba(236,72,153,0.9)'];
            const refBgs = ['rgba(34,197,94,0.15)', 'rgba(59,130,246,0.15)', 'rgba(245,158,11,0.15)', 'rgba(168,85,247,0.15)', 'rgba(236,72,153,0.15)'];

            // Które komórki są "nie-anchorami" merge'a (pomijamy w pętli po komórkach)
            const mergedNonAnchor = new Set();
            const mergeAnchors = new Set();
            const visibleMerges = [];
            for (const m of this.merges) {
                mergeAnchors.add(`${m.minRow}_${m.minCol}`);
                for (let r = m.minRow; r <= m.maxRow; r++)
                    for (let c = m.minCol; c <= m.maxCol; c++)
                        if (!(r === m.minRow && c === m.minCol)) mergedNonAnchor.add(`${r}_${c}`);
                if (m.maxRow >= visRows.startRow && m.minRow <= visRows.endRow &&
                    m.maxCol >= visCols.startCol && m.minCol <= visCols.endCol) {
                    visibleMerges.push(m);
                }
            }

            // Zwykłe komórki
            for (const r of this.visibleRowsList) {
                if (r < visRows.startRow) continue;
                if (r > visRows.endRow) break;
                const rowTop = this.rowYMap[r];
                const screenY = dataY + rowTop - sy;
                const rowH = this.rowHeights[r];

                for (let c = visCols.startCol; c <= visCols.endCol; c++) {
                    const key = `${r}_${c}`;
                    if (mergedNonAnchor.has(key) || mergeAnchors.has(key)) continue;

                    const cellId = this.getCellId(r, c);
                    const screenX = dataX + this.colCumul[c] - sx;
                    const colW = this.colCumul[c + 1] - this.colCumul[c];
                    const style = this.styles[cellId];

                    const cf = this.condFormats.length ? this._cfAt(r, c) : null;
                    if (style?.bgColor) {
                        ctx.fillStyle = style.bgColor;
                        ctx.fillRect(screenX, screenY, colW, rowH);
                    }
                    if (cf && cf.bgColor) {
                        ctx.fillStyle = cf.bgColor;
                        ctx.fillRect(screenX, screenY, colW, rowH);
                    }
                    if (this.findSet && this.findSet.has(key)) {          // Find & Replace matches
                        ctx.fillStyle = key === this.findCurrent ? 'rgba(255,170,0,0.45)' : 'rgba(255,220,0,0.22)';
                        ctx.fillRect(screenX, screenY, colW, rowH);
                    }
                    const refIdx = formulaRefs.get(key);
                    if (refIdx !== undefined) {
                        ctx.fillStyle = refBgs[refIdx % 5];
                        ctx.fillRect(screenX, screenY, colW, rowH);
                        ctx.strokeStyle = refColors[refIdx % 5];
                        ctx.lineWidth = 2;
                        ctx.strokeRect(screenX + 1, screenY + 1, colW - 2, rowH - 2);
                    }

                    const rawVal = this.data[cellId];
                    if ((rawVal !== undefined && rawVal !== '') || (spilled && spilled.has(cellKey(r, c)))) {
                        const disp = this.getDisplay(r, c);
                        this.drawCellText(disp.text, cf ? Object.assign({}, style, cf) : style, screenX, screenY, colW, rowH, disp.isNum, disp.isErr);
                    }
                }
            }

            // Merge anchors (rysowane jako jeden prostokąt, niezależnie od tego czy anchor jest w viewporcie)
            for (const m of visibleMerges) {
                const cellId = this.getCellId(m.minRow, m.minCol);
                const x = dataX + this.colCumul[m.minCol] - sx;
                const y = dataY + this.rowYMap[m.minRow] - sy;
                const w = this.colCumul[m.maxCol + 1] - this.colCumul[m.minCol];
                let h = 0;
                for (let rr = m.minRow; rr <= m.maxRow; rr++)
                    if (!this.hiddenRows.has(rr)) h += this.rowHeights[rr];

                const style = this.styles[cellId];
                const cf = this.condFormats.length ? this._cfAt(m.minRow, m.minCol) : null;
                if (style?.bgColor) {
                    ctx.fillStyle = style.bgColor;
                    ctx.fillRect(x, y, w, h);
                }
                if (cf && cf.bgColor) {
                    ctx.fillStyle = cf.bgColor;
                    ctx.fillRect(x, y, w, h);
                }
                const refIdx = formulaRefs.get(`${m.minRow}_${m.minCol}`);
                if (refIdx !== undefined) {
                    ctx.fillStyle = refBgs[refIdx % 5];
                    ctx.fillRect(x, y, w, h);
                    ctx.strokeStyle = refColors[refIdx % 5];
                    ctx.lineWidth = 2;
                    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
                }
                const rawVal = this.data[cellId];
                if (rawVal !== undefined && rawVal !== '') {
                    const disp = this.getDisplay(m.minRow, m.minCol);
                    this.drawCellText(disp.text, cf ? Object.assign({}, style, cf) : style, x, y, w, h, disp.isNum, disp.isErr);
                }
            }
        }

        /** Word-wraps `text` into lines no wider than maxW (uses the canvas font that is currently set). */
        _wrapLines(text, maxW) {
            const ctx = this.ctx;
            const out = [];
            for (const para of String(text).split('\n')) {
                if (para === '') { out.push(''); continue; }
                const words = para.split(/(\s+)/);
                let line = '';
                for (const wd of words) {
                    if (wd === '') continue;
                    const test = line + wd;
                    if (line && ctx.measureText(test).width > maxW && !/^\s+$/.test(wd)) { out.push(line.replace(/\s+$/, '')); line = wd; }
                    else line = test;
                    // a single word wider than the cell is broken by characters
                    while (ctx.measureText(line.replace(/\s+$/, '')).width > maxW && line.length > 1) {
                        let k = line.length - 1;
                        while (k > 1 && ctx.measureText(line.slice(0, k)).width > maxW) k--;
                        out.push(line.slice(0, k)); line = line.slice(k);
                    }
                }
                out.push(line.replace(/\s+$/, ''));
            }
            return out;
        }

        drawCellText(displayVal, style, x, y, w, h, isNum = false, isErrFlag = false) {
            const ctx = this.ctx;
            const isErr = isErrFlag;
            const FM = KS.formats;
            if (style?.fontFamily) FM.fonts.request(style.fontFamily);       // Google Fonts load on first use, then the grid redraws
            ctx.font = FM.canvasFont(style);

            let color = '#9a9da6';
            if (style?.textColor) color = style.textColor;
            else if (style?.bold) color = '#e8e9ed';
            if (isErr) color = '#f87171';
            ctx.fillStyle = color;

            const align = style?.align || (isNum ? 'right' : 'left');
            let textX;
            if (align === 'center') {
                ctx.textAlign = 'center';
                textX = x + w / 2;
            } else if (align === 'right') {
                ctx.textAlign = 'right';
                textX = x + w - 6;
            } else {
                ctx.textAlign = 'left';
                textX = x + 6;
            }
            ctx.textBaseline = 'middle';

            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            const px = FM.sizePx(style?.fontSize);
            const txt = String(displayVal);
            const lines = style?.wrap ? this._wrapLines(txt, Math.max(10, w - 12)) : [txt];
            const lh = Math.round(px * 1.3);
            const block = lines.length * lh;
            const va = style?.valign || 'middle';
            let top;                                                  // y of the first line's middle
            if (va === 'top') top = y + 4 + lh / 2;
            else if (va === 'bottom') top = y + h - 4 - block + lh / 2;
            else top = y + (h - block) / 2 + lh / 2;
            for (let i = 0; i < lines.length; i++) {
                const ly = top + i * lh + 0.5;
                const line = lines[i];
                ctx.fillText(line, textX, ly);
                if (style?.underline || style?.strike) {
                    const m = ctx.measureText(line);
                    let ux;
                    if (align === 'center') ux = textX - m.width / 2;
                    else if (align === 'right') ux = textX - m.width;
                    else ux = textX;
                    const t = Math.max(1, Math.round(px / 12));
                    if (style.underline) ctx.fillRect(ux, ly + px * 0.55, m.width, t);
                    if (style.strike) ctx.fillRect(ux, ly - t / 2, m.width, t);
                }
            }
            ctx.restore();
        }

        /** Rows that hold wrapped text grow so every line is visible (they never shrink: manual heights stay). */
        _fitWrapRows() {
            const rows = this._wrapDirty;
            if (!rows || !rows.size) return;
            this._wrapDirty = null;
            const ctx = this.ctx, FM = KS.formats;
            let changed = false;
            for (const r of rows) {
                if (r < 0 || r >= this.rows || this.hiddenRows.has(r)) continue;
                let need = 0;
                for (let c = 0; c < this.cols; c++) {
                    const id = this.getCellId(r, c), st = this.styles[id];
                    if (!st || !st.wrap) continue;
                    const raw = this.data[id];
                    if (raw === undefined || raw === '') continue;
                    ctx.font = FM.canvasFont(st);
                    const w = (this.colCumul[c + 1] - this.colCumul[c]) - 12;
                    if (w <= 10) continue;
                    const lines = this._wrapLines(this.getDisplay(r, c).text, w).length;
                    need = Math.max(need, lines * Math.round(FM.sizePx(st.fontSize) * 1.3) + 8);
                }
                if (need > this.rowHeights[r]) { this.rowHeights[r] = Math.min(need, 600); changed = true; }
            }
            if (changed) this.recalcLayout();
        }

        /** Cell borders (style.border). Drawn after the grid lines so they cover them. */
        drawBorders(dataX, dataY, visRows, visCols) {
            if (visRows.endRow < visRows.startRow || visCols.endCol < visCols.startCol) return;
            const ctx = this.ctx;
            const sx = this.scrollX, sy = this.scrollY;
            const line = (x1, y1, x2, y2, b) => {
                const w = b.w || 1;
                ctx.strokeStyle = b.c || '#e8e9ed';
                ctx.lineWidth = w;
                ctx.setLineDash(b.d === 'dashed' ? [5, 3] : b.d === 'dotted' ? [1.5, 2] : []);
                const off = w % 2 ? 0.5 : 0;
                ctx.beginPath();
                if (x1 === x2) { const x = Math.round(x1) + off; ctx.moveTo(x, y1 - w / 2); ctx.lineTo(x, y2 + w / 2); }
                else { const y = Math.round(y1) + off; ctx.moveTo(x1 - w / 2, y); ctx.lineTo(x2 + w / 2, y); }
                ctx.stroke();
            };
            const box = (x, y, w, h, t, r, b, l) => {
                if (t) line(x, y, x + w, y, t);
                if (b) line(x, y + h, x + w, y + h, b);
                if (l) line(x, y, x, y + h, l);
                if (r) line(x + w, y, x + w, y + h, r);
            };
            const members = new Set();
            const visibleMerges = [];
            for (const m of this.merges) {
                for (let r = m.minRow; r <= m.maxRow; r++)
                    for (let c = m.minCol; c <= m.maxCol; c++) members.add(`${r}_${c}`);
                if (m.maxRow >= visRows.startRow && m.minRow <= visRows.endRow && m.maxCol >= visCols.startCol && m.minCol <= visCols.endCol) visibleMerges.push(m);
            }
            ctx.save();
            ctx.lineCap = 'butt';
            for (const r of this.visibleRowsList) {
                if (r < visRows.startRow) continue;
                if (r > visRows.endRow) break;
                const y = dataY + this.rowYMap[r] - sy, h = this.rowHeights[r];
                for (let c = visCols.startCol; c <= visCols.endCol; c++) {
                    if (members.size && members.has(`${r}_${c}`)) continue;
                    const bd = this.styles[this.getCellId(r, c)]?.border;
                    if (!bd) continue;
                    box(dataX + this.colCumul[c] - sx, y, this.colCumul[c + 1] - this.colCumul[c], h, bd.t, bd.r, bd.b, bd.l);
                }
            }
            for (const m of visibleMerges) {
                const x = dataX + this.colCumul[m.minCol] - sx, y = dataY + this.rowYMap[m.minRow] - sy;
                const w = this.colCumul[m.maxCol + 1] - this.colCumul[m.minCol];
                let h = 0;
                for (let rr = m.minRow; rr <= m.maxRow; rr++) if (!this.hiddenRows.has(rr)) h += this.rowHeights[rr];
                const at = (r, c) => this.styles[this.getCellId(r, c)]?.border || {};
                box(x, y, w, h, at(m.minRow, m.minCol).t, at(m.minRow, m.maxCol).r, at(m.maxRow, m.minCol).b, at(m.minRow, m.minCol).l);
            }
            ctx.restore();
        }

        drawGridLines(dataX, dataY, dataW, dataH, visRows, visCols) {
            const ctx = this.ctx;
            const sx = this.scrollX,
                sy = this.scrollY;
            ctx.strokeStyle = '#2a2c31';
            ctx.lineWidth = 1;

            // Prekomputuj: które granice kolumn/wierszy są "wewnętrzne" dla merge'y
            const skipV = new Map(); // colBoundary -> Set(rowów do pominięcia)
            const skipH = new Map(); // rowBoundary -> Set(kolumn do pominięcia)
            for (const m of this.merges) {
                for (let c = m.minCol + 1; c <= m.maxCol; c++) {
                    if (!skipV.has(c)) skipV.set(c, new Set());
                    const s = skipV.get(c);
                    for (let r = m.minRow; r <= m.maxRow; r++) s.add(r);
                }
                for (let r = m.minRow + 1; r <= m.maxRow; r++) {
                    if (!skipH.has(r)) skipH.set(r, new Set());
                    const s = skipH.get(r);
                    for (let c = m.minCol; c <= m.maxCol; c++) s.add(c);
                }
            }

            // Pionowe linie — rysuj segmentami, pomijając wnętrza merge'y
            ctx.beginPath();
            for (let c = visCols.startCol; c <= visCols.endCol + 1 && c <= this.cols; c++) {
                const x = dataX + this.colCumul[c] - sx + 0.5;
                if (x < dataX || x > dataX + dataW) continue;
                const skip = skipV.get(c);
                if (!skip) {
                    ctx.moveTo(x, dataY);
                    ctx.lineTo(x, dataY + dataH);
                } else {
                    let segStartY = null;
                    let lastRow = -1;
                    for (const r of this.visibleRowsList) {
                        if (r < visRows.startRow) continue;
                        if (r > visRows.endRow) break;
                        lastRow = r;
                        const rowTop = dataY + this.rowYMap[r] - sy;
                        if (skip.has(r)) {
                            if (segStartY !== null) {
                                ctx.moveTo(x, segStartY);
                                ctx.lineTo(x, rowTop);
                                segStartY = null;
                            }
                        } else if (segStartY === null) {
                            segStartY = rowTop;
                        }
                    }
                    if (segStartY !== null && lastRow >= 0) {
                        const endY = dataY + this.rowYMap[lastRow] + this.rowHeights[lastRow] - sy;
                        ctx.moveTo(x, segStartY);
                        ctx.lineTo(x, endY);
                    }
                }
            }
            ctx.stroke();

            // Poziome linie — analogicznie
            ctx.beginPath();
            for (const r of this.visibleRowsList) {
                if (r < visRows.startRow) continue;
                if (r > visRows.endRow) break;
                const y = dataY + this.rowYMap[r] + this.rowHeights[r] - sy + 0.5;
                if (y < dataY || y > dataY + dataH) continue;
                const skip = skipH.get(r + 1);
                if (!skip) {
                    ctx.moveTo(dataX, y);
                    ctx.lineTo(dataX + dataW, y);
                } else {
                    let segStartX = null;
                    let lastCol = -1;
                    for (let c = visCols.startCol; c <= visCols.endCol; c++) {
                        lastCol = c;
                        const colLeft = dataX + this.colCumul[c] - sx;
                        if (skip.has(c)) {
                            if (segStartX !== null) {
                                ctx.moveTo(segStartX, y);
                                ctx.lineTo(colLeft, y);
                                segStartX = null;
                            }
                        } else if (segStartX === null) {
                            segStartX = colLeft;
                        }
                    }
                    if (segStartX !== null && lastCol >= 0) {
                        const endX = dataX + this.colCumul[lastCol + 1] - sx;
                        ctx.moveTo(segStartX, y);
                        ctx.lineTo(endX, y);
                    }
                }
            }
            ctx.stroke();
        }

        drawSelectionOverlay(dataX, dataY) {
            const ctx = this.ctx;
            const sx = this.scrollX,
                sy = this.scrollY;

            for (let i = 0; i < this.ranges.length; i++) {
                const range = this.ranges[i];
                const minR = Math.min(range.anchor.row, range.focus.row);
                const maxR = Math.max(range.anchor.row, range.focus.row);
                const minC = Math.min(range.anchor.col, range.focus.col);
                const maxC = Math.max(range.anchor.col, range.focus.col);

                let x1 = dataX + this.colCumul[minC] - sx;
                let x2 = dataX + this.colCumul[maxC + 1] - sx;
                let y1 = dataY + this.rowYMap[minR] - sy;
                let y2 = dataY + this.rowYMap[maxR] + this.rowHeights[maxR] - sy;

                ctx.fillStyle = 'rgba(77,141,246,0.10)';
                ctx.fillRect(x1, y1, x2 - x1, y2 - y1);

                if (i === this.activeRangeIndex) {
                    // Merge expansion for active
                    const exactMerge = this.merges.find(m =>
                        m.minRow === minR && m.maxRow === maxR && m.minCol === minC && m.maxCol === maxC);
                    if (exactMerge) {
                        x1 = dataX + this.colCumul[exactMerge.minCol] - sx;
                        x2 = dataX + this.colCumul[exactMerge.maxCol + 1] - sx;
                        y1 = dataY + this.rowYMap[exactMerge.minRow] - sy;
                        y2 = dataY + this.rowYMap[exactMerge.maxRow] + this.rowHeights[exactMerge.maxRow] - sy;
                    }
                    ctx.strokeStyle = '#4d8df6';
                    ctx.lineWidth = 2;
                    ctx.strokeRect(x1 + 1, y1 + 1, x2 - x1 - 2, y2 - y1 - 2);
                }
            }
            this.drawFillHandle();
            this.drawListArrow();
            this.drawFillPreview(dataX, dataY);
        }

        /** Canvas position of the fill handle (bottom-right corner of the selection), or null when it is not shown. */
        _fillHandlePos() {
            if (this.disabled || this.isEditing || this.ranges.length !== 1) return null;
            const b = this._bounds(this.ranges[0]);
            const x = this.rowHeaderWidth + this.colCumul[b.maxC + 1] - this._sxFor(b.maxC);
            const y = this.colHeaderHeight + this.rowYMap[b.maxR] + this.rowHeights[b.maxR] - this._syFor(b.maxR);
            if (x <= this.rowHeaderWidth || y <= this.colHeaderHeight || x > this.viewWidth - this.scrollbarSize || y > this.viewHeight - this.scrollbarSize) return null;
            return { x, y };
        }

        drawFillHandle() {
            const hp = this._fillHandlePos();
            if (!hp) return;
            const ctx = this.ctx;
            ctx.fillStyle = '#4d8df6';
            ctx.fillRect(hp.x - 4, hp.y - 4, 7, 7);
            ctx.strokeStyle = '#101113';
            ctx.lineWidth = 1;
            ctx.strokeRect(hp.x - 4.5, hp.y - 4.5, 8, 8);
        }

        drawFillPreview(dataX, dataY) {
            const f = this.fillPreview;
            if (!f) return;
            const ctx = this.ctx;
            const x1 = dataX + this.colCumul[f.c1] - this._sxFor(f.c1), x2 = dataX + this.colCumul[f.c2 + 1] - this._sxFor(f.c2);
            const y1 = dataY + this.rowYMap[f.r1] - this._syFor(f.r1), y2 = dataY + this.rowYMap[f.r2] + this.rowHeights[f.r2] - this._syFor(f.r2);
            ctx.save();
            ctx.setLineDash([5, 4]);
            ctx.strokeStyle = '#e8e9ed';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(x1 + 1, y1 + 1, x2 - x1 - 2, y2 - y1 - 2);
            ctx.restore();
        }

        /** Which rectangle would the fill cover when the mouse is over (row, col)? One axis only, like Excel. */
        _fillTarget(src, row, col) {
            const down = row - src.r2, up = src.r1 - row, right = col - src.c2, left = src.c1 - col;
            const vert = Math.max(down, up, 0), horiz = Math.max(right, left, 0);
            if (!vert && !horiz) return null;
            const t = { r1: src.r1, c1: src.c1, r2: src.r2, c2: src.c2 };
            if (vert >= horiz) { if (down > 0) t.r2 = row; else t.r1 = row; }
            else if (right > 0) t.c2 = col; else t.c1 = col;
            return t;
        }

        /** Fill dst (which contains src) from the cells in src. */
        fillRange(src, dst) {
            const vertical = dst.r1 !== src.r1 || dst.r2 !== src.r2;
            this.saveSnapshot();
            this.ensureSize(dst.r2 + 1, dst.c2 + 1);
            const lines = vertical ? src.c2 - src.c1 + 1 : src.r2 - src.r1 + 1;
            const n = vertical ? src.r2 - src.r1 + 1 : src.c2 - src.c1 + 1;
            const from = vertical ? src.r1 : src.c1;
            const lo = vertical ? dst.r1 : dst.c1, hi = vertical ? dst.r2 : dst.c2;
            const sLo = vertical ? src.r1 : src.c1, sHi = vertical ? src.r2 : src.c2;
            for (let line = 0; line < lines; line++) {
                const at = (pos) => vertical ? this.getCellId(pos, src.c1 + line) : this.getCellId(src.r1 + line, pos);
                const raws = [];
                for (let k = 0; k < n; k++) raws.push(this.data[at(from + k)]);
                const anyFormula = raws.some((v) => F.isFormula(v));
                const texts = raws.map((v) => (v === undefined ? '' : String(v)));
                const gen = (anyFormula || this._fillCopyOnly || texts.some((x) => x === '')) ? null : buildFillSeries(texts);
                for (let pos = lo; pos <= hi; pos++) {
                    if (pos >= sLo && pos <= sHi) continue;
                    const k = pos - from;
                    const idx = ((k % n) + n) % n;
                    const srcRaw = raws[idx];
                    let out;
                    if (F.isFormula(srcRaw)) out = vertical ? F.shiftRefs(srcRaw, pos - (from + idx), 0) : F.shiftRefs(srcRaw, 0, pos - (from + idx));
                    else out = gen ? gen(k) : srcRaw;
                    const id = at(pos), sid = at(from + idx);
                    this._put(id, out);
                    if (this.styles[sid]) this.styles[id] = JSON.parse(JSON.stringify(this.styles[sid])); else delete this.styles[id];
                }
            }
            this.recalcLayout();
            this.ranges = [{ anchor: { row: dst.r1, col: dst.c1 }, focus: { row: dst.r2, col: dst.c2 } }];
            this.activeRangeIndex = 0;
            this._invalidate();
            this._refilter();
            this.updateSelectionVisuals();
            triggerAutosave();
        }

        /** Double-click on the handle: fill down as far as the neighbouring column has data. */
        autoFillDown() {
            const b = this._bounds(this.ranges[0]);
            const keyCol = b.minC > 0 ? b.minC - 1 : b.maxC + 1;
            if (keyCol >= this.cols) return;
            let r = b.maxR;
            while (r + 1 < this.rows && !this._isEmptyAt(r + 1, keyCol)) r++;
            if (r > b.maxR) this.fillRange({ r1: b.minR, c1: b.minC, r2: b.maxR, c2: b.maxC }, { r1: b.minR, c1: b.minC, r2: r, c2: b.maxC });
        }

        /** Ctrl+D / Ctrl+R: copy the first row/column of the selection over the rest (or from the neighbour for one cell). */
        fillEdge(down) {
            const b = this._bounds(this.ranges[this.activeRangeIndex]);
            const multi = down ? b.maxR > b.minR : b.maxC > b.minC;
            let src, dst;
            if (multi) {
                src = down ? { r1: b.minR, c1: b.minC, r2: b.minR, c2: b.maxC } : { r1: b.minR, c1: b.minC, r2: b.maxR, c2: b.minC };
                dst = { r1: b.minR, c1: b.minC, r2: b.maxR, c2: b.maxC };
            } else {
                if (down ? b.minR === 0 : b.minC === 0) return;
                src = down ? { r1: b.minR - 1, c1: b.minC, r2: b.minR - 1, c2: b.maxC } : { r1: b.minR, c1: b.minC - 1, r2: b.maxR, c2: b.minC - 1 };
                dst = down ? { r1: src.r1, c1: b.minC, r2: b.minR, c2: b.maxC } : { r1: b.minR, c1: src.c1, r2: b.maxR, c2: b.minC };
            }
            // Ctrl+D copies; a series would be surprising here
            this._fillCopyOnly = true;
            try { this.fillRange(src, dst); } finally { this._fillCopyOnly = false; }
            this.ranges = [{ anchor: { row: b.minR, col: b.minC }, focus: { row: b.maxR, col: b.maxC } }];
            this.updateSelectionVisuals();
        }

        drawColHeaders(dataX, dataW, visCols) {
            const ctx = this.ctx;
            const CHH = this.colHeaderHeight;
            const sx = this.scrollX;
            ctx.fillStyle = '#16171a';
            ctx.fillRect(dataX, 0, dataW, CHH);
            ctx.save();
            ctx.beginPath();
            ctx.rect(dataX, 0, dataW, CHH);
            ctx.clip();

            ctx.font = '500 12px Inter, system-ui, sans-serif';
            ctx.textBaseline = 'middle';

            for (let c = visCols.startCol; c <= visCols.endCol; c++) {
                if (c < 0 || c >= this.cols) continue;
                const x = dataX + this.colCumul[c] - sx;
                const w = this.colCumul[c + 1] - this.colCumul[c];
                if (w <= 0) continue;

                const isSel = this.ranges.some(range => {
                    const minC = Math.min(range.anchor.col, range.focus.col);
                    const maxC = Math.max(range.anchor.col, range.focus.col);
                    return c >= minC && c <= maxC;
                });
                if (isSel) {
                    ctx.fillStyle = '#232428';
                    ctx.fillRect(x, 0, w, CHH);
                }

                ctx.fillStyle = isSel ? '#e8e9ed' : '#6b6e77';
                ctx.textAlign = 'center';
                ctx.fillText(this.getColLabel(c), x + w / 2, CHH / 2);

                const showFilter = !!this.filters[c] || this.hoveredCol === c;
                if (showFilter) {
                    ctx.fillStyle = this.filters[c] ? '#4d8df6' : '#6b6e77';
                    const cx = x + w - 10,
                        cy = CHH / 2;
                    ctx.beginPath();
                    ctx.moveTo(cx - 4, cy - 4);
                    ctx.lineTo(cx + 4, cy - 4);
                    ctx.lineTo(cx + 1, cy + 1);
                    ctx.lineTo(cx + 1, cy + 4);
                    ctx.lineTo(cx - 1, cy + 4);
                    ctx.lineTo(cx - 1, cy + 1);
                    ctx.closePath();
                    ctx.fill();
                }

                ctx.strokeStyle = '#2a2c31';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x + w - 0.5, 0);
                ctx.lineTo(x + w - 0.5, CHH);
                ctx.stroke();
            }
            ctx.restore();

            ctx.strokeStyle = '#2a2c31';
            ctx.beginPath();
            ctx.moveTo(dataX, CHH - 0.5);
            ctx.lineTo(dataX + dataW, CHH - 0.5);
            ctx.stroke();
        }

        drawRowHeaders(dataY, dataH, visRows) {
            const ctx = this.ctx;
            const RHH = this.rowHeaderWidth;
            const sy = this.scrollY;
            ctx.fillStyle = '#16171a';
            ctx.fillRect(0, dataY, RHH, dataH);
            ctx.save();
            ctx.beginPath();
            ctx.rect(0, dataY, RHH, dataH);
            ctx.clip();

            ctx.font = '500 12px Inter, system-ui, sans-serif';
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'center';

            for (const r of this.visibleRowsList) {
                if (r < visRows.startRow) continue;
                if (r > visRows.endRow + 1) break;
                const y = dataY + this.rowYMap[r] - sy;
                const h = this.rowHeights[r];

                const isSel = this.ranges.some(range => {
                    const minR = Math.min(range.anchor.row, range.focus.row);
                    const maxR = Math.max(range.anchor.row, range.focus.row);
                    return r >= minR && r <= maxR;
                });
                if (isSel) {
                    ctx.fillStyle = '#232428';
                    ctx.fillRect(0, y, RHH, h);
                }
                ctx.fillStyle = isSel ? '#e8e9ed' : '#6b6e77';
                ctx.fillText(String(r + 1), RHH / 2, y + h / 2);

                ctx.strokeStyle = '#2a2c31';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(0, y + h - 0.5);
                ctx.lineTo(RHH, y + h - 0.5);
                ctx.stroke();
            }
            ctx.restore();

            ctx.strokeStyle = '#2a2c31';
            ctx.beginPath();
            ctx.moveTo(RHH - 0.5, dataY);
            ctx.lineTo(RHH - 0.5, dataY + dataH);
            ctx.stroke();
        }

        drawScrollbars(dataX, dataY, dataW, dataH) {
            const ctx = this.ctx;
            const W = this.viewWidth,
                H = this.viewHeight;
            const RHH = this.rowHeaderWidth,
                CHH = this.colHeaderHeight,
                SB = this.scrollbarSize;

            // Track
            ctx.fillStyle = '#0e0f11';
            ctx.fillRect(W - SB, CHH, SB, H - CHH - SB);
            ctx.fillRect(RHH, H - SB, W - RHH - SB, SB);
            ctx.fillStyle = '#0a0b0d';
            ctx.fillRect(W - SB, H - SB, SB, SB);

            // Vertical thumb
            if (this.dataHeight > dataH) {
                const trackH = H - CHH - SB;
                const thumbH = Math.max(24, (dataH / this.dataHeight) * trackH);
                const thumbY = CHH + ((this.scrollY / Math.max(1, this.dataHeight - dataH)) * (trackH - thumbH));
                ctx.fillStyle = 'rgba(255,255,255,0.16)';
                ctx.fillRect(W - SB + 2, thumbY, SB - 4, thumbH);
            }

            // Horizontal thumb
            if (this.dataWidth > dataW) {
                const trackW = W - RHH - SB;
                const thumbW = Math.max(24, (dataW / this.dataWidth) * trackW);
                const thumbX = RHH + ((this.scrollX / Math.max(1, this.dataWidth - dataW)) * (trackW - thumbW));
                ctx.fillStyle = 'rgba(255,255,255,0.16)';
                ctx.fillRect(thumbX, H - SB + 2, thumbW, SB - 4);
            }
        }

        /* ---------- HIT TESTING ---------- */
        hitTest(clientX, clientY, allowHandle = false) {
            const rect = this.canvas.getBoundingClientRect();
            const x = clientX - rect.left;
            const y = clientY - rect.top;
            const RHH = this.rowHeaderWidth,
                CHH = this.colHeaderHeight,
                SB = this.scrollbarSize;

            // scrollbars
            if (x >= this.viewWidth - SB && y >= CHH && y < this.viewHeight - SB) return {
                type: 'v-scrollbar',
                x,
                y
            };
            if (y >= this.viewHeight - SB && x >= RHH && x < this.viewWidth - SB) return {
                type: 'h-scrollbar',
                x,
                y
            };
            if (x >= this.viewWidth - SB && y >= this.viewHeight - SB) return {
                type: 'corner-scroll'
            };

            if (allowHandle) {
                const hp = this._fillHandlePos();
                if (hp && Math.abs(x - hp.x) <= 6 && Math.abs(y - hp.y) <= 6) return { type: 'fill-handle', x, y };
            }

            // col resizer (in header, near right edge of column)
            if (y >= 0 && y < CHH && x >= RHH) {
                const cx = this._contentX(x - RHH);
                const c = this.xToCol(cx);
                const rightEdge = RHH + this.colCumul[c + 1] - this._sxFor(c);
                if (Math.abs(x - rightEdge) < 4) return {
                    type: 'col-resizer',
                    col: c
                };
            }

            // row resizer
            if (x >= 0 && x < RHH && y >= CHH) {
                const cy = this._contentY(y - CHH);
                const r = this.yToRow(cy);
                const bottomEdge = CHH + this.rowYMap[r] + this.rowHeights[r] - this._syFor(r);
                if (Math.abs(y - bottomEdge) < 4) return {
                    type: 'row-resizer',
                    row: r
                };
            }

            if (x < RHH && y < CHH) return {
                type: 'corner'
            };
            if (y < CHH) {
                const cx = this._contentX(x - RHH);
                return {
                    type: 'col-header',
                    col: this.xToCol(cx)
                };
            }
            if (x < RHH) {
                const cy = this._contentY(y - CHH);
                return {
                    type: 'row-header',
                    row: this.yToRow(cy)
                };
            }
            const r = this.yToRow(this._contentY(y - CHH));
            const c = this.xToCol(this._contentX(x - RHH));
            return {
                type: 'cell',
                row: r,
                col: c,
                x,
                y
            };
        }

        xToCol(x) {
            if (x <= 0) return 0;
            if (x >= this.dataWidth) return this.cols - 1;
            let lo = 0,
                hi = this.cols;
            while (lo < hi) {
                const mid = (lo + hi) >> 1;
                if (this.colCumul[mid + 1] <= x) lo = mid + 1;
                else hi = mid;
            }
            return Math.min(lo, this.cols - 1);
        }

        yToRow(y) {
            if (!this.visibleRowsList.length) return 0;
            if (y <= 0) return this.visibleRowsList[0];
            if (y >= this.dataHeight) return this.visibleRowsList[this.visibleRowsList.length - 1];
            // linear scan (could be binary search if needed)
            for (const r of this.visibleRowsList) {
                const top = this.rowYMap[r];
                if (y >= top && y < top + this.rowHeights[r]) return r;
            }
            return this.visibleRowsList[this.visibleRowsList.length - 1];
        }

        /* ---------- SCROLLING ---------- */
        setScroll(x, y) {
            const area = this.getDataArea();
            const maxX = Math.max(0, this.dataWidth - area.w);
            const maxY = Math.max(0, this.dataHeight - area.h);
            const nx = Math.max(0, Math.min(maxX, x));
            const ny = Math.max(0, Math.min(maxY, y));
            if (nx !== this.scrollX || ny !== this.scrollY) {
                this.scrollX = nx;
                this.scrollY = ny;
                this.draw();
                this._positionEditor();
            }
        }

        scrollCellIntoView(row, col) {
            const area = this.getDataArea();
            const x1 = this.colCumul[col],
                x2 = this.colCumul[col + 1];
            const y1 = this.rowYMap[row],
                y2 = y1 + this.rowHeights[row];
            let nx = this.scrollX,
                ny = this.scrollY;
            const fw = this._frozenW(), fh = this._frozenH();             // frozen panes are always in view
            if (col >= this.freezeCols) {
                if (x1 < nx + fw) nx = x1 - fw;
                else if (x2 > nx + area.w) nx = x2 - area.w;
            }
            if (row >= this.freezeRows) {
                if (y1 < ny + fh) ny = y1 - fh;
                else if (y2 > ny + area.h) ny = y2 - area.h;
            }
            const maxX = Math.max(0, this.dataWidth - area.w);
            const maxY = Math.max(0, this.dataHeight - area.h);
            this.scrollX = Math.max(0, Math.min(maxX, nx));
            this.scrollY = Math.max(0, Math.min(maxY, ny));
            this._positionEditor();
        }

        startScrollbarDrag(axis, e) {
            const rect = this.canvas.getBoundingClientRect();
            const x = e.clientX - rect.left,
                y = e.clientY - rect.top;
            if (axis === 'v') {
                const trackH = this.viewHeight - this.colHeaderHeight - this.scrollbarSize;
                const thumbH = Math.max(24, (this.getDataArea().h / Math.max(1, this.dataHeight)) * trackH);
                const thumbY = this.colHeaderHeight + ((this.scrollY / Math.max(1, this.dataHeight - this.getDataArea().h)) * (trackH - thumbH));
                this.scrollbarDrag = {
                    axis,
                    startY: y,
                    startX: x,
                    startScroll: this.scrollY,
                    thumbH,
                    thumbY,
                    trackH
                };
            } else {
                const trackW = this.viewWidth - this.rowHeaderWidth - this.scrollbarSize;
                const thumbW = Math.max(24, (this.getDataArea().w / Math.max(1, this.dataWidth)) * trackW);
                const thumbX = this.rowHeaderWidth + ((this.scrollX / Math.max(1, this.dataWidth - this.getDataArea().w)) * (trackW - thumbW));
                this.scrollbarDrag = {
                    axis,
                    startY: y,
                    startX: x,
                    startScroll: this.scrollX,
                    thumbW,
                    thumbX,
                    trackW
                };
            }
            this.canvas.setPointerCapture(e.pointerId);
        }

        updateScrollbarDrag(e) {
            const rect = this.canvas.getBoundingClientRect();
            const x = e.clientX - rect.left,
                y = e.clientY - rect.top;
            const d = this.scrollbarDrag;
            if (d.axis === 'v') {
                const delta = y - d.startY;
                const range = d.trackH - d.thumbH;
                const maxScroll = Math.max(0, this.dataHeight - this.getDataArea().h);
                this.setScroll(this.scrollX, d.startScroll + (delta / Math.max(1, range)) * maxScroll);
            } else {
                const delta = x - d.startX;
                const range = d.trackW - d.thumbW;
                const maxScroll = Math.max(0, this.dataWidth - this.getDataArea().w);
                this.setScroll(d.startScroll + (delta / Math.max(1, range)) * maxScroll, this.scrollY);
            }
        }

        /* ---------- SELECTION ---------- */
        /* ---------- keyboard navigation helpers ---------- */
        _isEmptyAt(r, c) {
            const v = this.data[this.getCellId(r, c)];
            return v === undefined || v === null || v === '';
        }

        /** One step in a direction; rows hidden by a filter are skipped. null when it would leave the grid. */
        _step(r, c, dr, dc) {
            r += dr; c += dc;
            while (dr !== 0 && r >= 0 && r < this.rows && this.hiddenRows.has(r)) r += dr;
            while (dc !== 0 && c >= 0 && c < this.cols && this.hiddenCols.has(c)) c += dc;
            if (r < 0 || r >= this.rows || c < 0 || c >= this.cols) return null;
            return { row: r, col: c };
        }

        /**
         * Cmd/Ctrl+Arrow, same rules as Excel and Google Sheets:
         * inside a block of filled cells -> last cell of the block;
         * on an empty cell or at the end of a block -> next filled cell, or the edge of the sheet.
         */
        jumpTarget(row, col, dr, dc) {
            let cur = { row, col };
            const first = this._step(cur.row, cur.col, dr, dc);
            if (!first) return cur;
            if (!this._isEmptyAt(cur.row, cur.col) && !this._isEmptyAt(first.row, first.col)) {
                cur = first;
                for (;;) {
                    const n = this._step(cur.row, cur.col, dr, dc);
                    if (!n || this._isEmptyAt(n.row, n.col)) break;
                    cur = n;
                }
                return cur;
            }
            cur = first;
            while (this._isEmptyAt(cur.row, cur.col)) {
                const n = this._step(cur.row, cur.col, dr, dc);
                if (!n) break;
                cur = n;
            }
            return cur;
        }

        selectCell(row, col, isShift = false, isCtrl = false) {
            if (this.isEditing) this.stopEditing(true);
            if (row < 0) row = 0;
            if (col < 0) col = 0;
            if (row >= this.rows) row = this.rows - 1;
            if (col >= this.cols) col = this.cols - 1;

            let targetRow = row,
                targetCol = col;
            const merge = this.merges.find(m => row >= m.minRow && row <= m.maxRow && col >= m.minCol && col <= m.maxCol);
            if (merge && !isShift) {
                targetRow = merge.minRow;
                targetCol = merge.minCol;
            }

            if (isCtrl) {
                this.ranges.push({
                    anchor: {
                        row: targetRow,
                        col: targetCol
                    },
                    focus: {
                        row: targetRow,
                        col: targetCol
                    }
                });
                this.activeRangeIndex = this.ranges.length - 1;
            } else if (isShift) {
                this.focus = {
                    row,
                    col
                };
            } else {
                if (merge) {
                    this.ranges = [{
                        anchor: {
                            row: merge.minRow,
                            col: merge.minCol
                        },
                        focus: {
                            row: merge.maxRow,
                            col: merge.maxCol
                        }
                    }];
                } else {
                    this.ranges = [{
                        anchor: {
                            row: targetRow,
                            col: targetCol
                        },
                        focus: {
                            row: targetRow,
                            col: targetCol
                        }
                    }];
                }
                this.activeRangeIndex = 0;
            }
            this.scrollCellIntoView(targetRow, targetCol);
            this.updateSelectionVisuals();
        }

        updateSelectionVisuals() {
            const anchor = this.getActiveCellCoord();
            const activeCellId = this.getCellId(anchor.row, anchor.col);
            const activeStyle = this.styles[activeCellId] || {};

            const btnBold = document.querySelector('[data-tool="bold"]');
            const btnItalic = document.querySelector('[data-tool="italic"]');
            const btnUnderline = document.querySelector('[data-tool="underline"]');
            const btnAlignLeft = document.querySelector('[data-tool="align-left"]');
            const btnAlignCenter = document.querySelector('[data-tool="align-center"]');
            const btnAlignRight = document.querySelector('[data-tool="align-right"]');
            if (btnBold) btnBold.classList.toggle('is-active', !!activeStyle.bold);
            if (btnItalic) btnItalic.classList.toggle('is-active', !!activeStyle.italic);
            if (btnUnderline) btnUnderline.classList.toggle('is-active', !!activeStyle.underline);
            if (btnAlignLeft) btnAlignLeft.classList.toggle('is-active', !activeStyle.align || activeStyle.align === 'left');
            if (btnAlignCenter) btnAlignCenter.classList.toggle('is-active', activeStyle.align === 'center');
            if (btnAlignRight) btnAlignRight.classList.toggle('is-active', activeStyle.align === 'right');

            const flag = (tool, on) => { const b = document.querySelector('[data-tool="' + tool + '"]'); if (b) b.classList.toggle('is-active', !!on); };
            flag('strike', activeStyle.strike); flag('wrap', activeStyle.wrap);
            flag('valign-top', activeStyle.valign === 'top'); flag('valign-bottom', activeStyle.valign === 'bottom'); flag('valign-middle', !activeStyle.valign || activeStyle.valign === 'middle');
            flag('freeze', this.freezeRows || this.freezeCols);

            const fmtCurrency = document.querySelector('[data-tool="format-currency"]');
            const fmtPercent = document.querySelector('[data-tool="format-percent"]');
            const fmtComma = document.querySelector('[data-tool="format-comma"]');
            if (fmtCurrency) fmtCurrency.classList.toggle('is-active', activeStyle.numberFormat === 'currency');
            if (fmtPercent) fmtPercent.classList.toggle('is-active', activeStyle.numberFormat === 'percent');
            if (fmtComma) fmtComma.classList.toggle('is-active', activeStyle.numberFormat === 'comma');

            const fontLabel = document.getElementById('font-family-label');
            if (fontLabel) { fontLabel.textContent = activeStyle.fontFamily || 'Default'; fontLabel.style.fontFamily = KS.formats.fontStack(activeStyle.fontFamily); }
            const sizeInput = document.getElementById('font-size-input');
            if (sizeInput && document.activeElement !== sizeInput) sizeInput.value = activeStyle.fontSize || KS.formats.DEFAULT_FONT_SIZE;
            const textColorBtn = document.getElementById('text-color-btn');
            if (textColorBtn) textColorBtn.style.color = activeStyle.textColor || 'var(--text-2)';
            const fillColorBtn = document.getElementById('fill-color-btn');
            if (fillColorBtn) fillColorBtn.style.color = activeStyle.bgColor || 'var(--text-2)';

            this.updateFormulaBar();
            this.draw();
        }

        updateFormulaBar() {
            if (this.isEditing) return;
            const activeRange = this.ranges[this.activeRangeIndex];
            const minRow = Math.min(activeRange.anchor.row, activeRange.focus.row);
            const maxRow = Math.max(activeRange.anchor.row, activeRange.focus.row);
            const minCol = Math.min(activeRange.anchor.col, activeRange.focus.col);
            const maxCol = Math.max(activeRange.anchor.col, activeRange.focus.col);

            let refText;
            if (minRow === maxRow && minCol === maxCol) refText = this.getCellId(minRow, minCol);
            else if (minCol === 0 && maxCol === this.cols - 1 && minRow === maxRow) refText = `${minRow + 1}:${maxRow + 1}`;
            else if (minRow === 0 && maxRow === this.rows - 1 && minCol === maxCol) refText = `${this.getColLabel(minCol)}:${this.getColLabel(maxCol)}`;
            else refText = `${this.getCellId(minRow, minCol)}:${this.getCellId(maxRow, maxCol)}`;
            if (this.ranges.length === 1 && KS.names) {
                const nm = KS.names.nameFor(this.sheetName, minRow, minCol, maxRow, maxCol);
                if (nm) refText = nm;                       // a named range shows its name, like Excel
            }
            if (this.ranges.length > 1) refText += ` (+${this.ranges.length - 1})`;

            const formulaRef = document.querySelector('.cell-ref');
            const formulaInput = document.querySelector('.formula-input');
            if (formulaRef) { if ('value' in formulaRef) { if (document.activeElement !== formulaRef) formulaRef.value = refText; } else formulaRef.textContent = refText; }
            if (formulaInput && document.activeElement !== formulaInput) {
                const exactMerge = this.merges.find(m =>
                    m.minRow === minRow && m.maxRow === maxRow &&
                    m.minCol === minCol && m.maxCol === maxCol);
                if (this.ranges.length === 1 && (minRow === maxRow && minCol === maxCol || exactMerge)) {
                    formulaInput.value = this.data[this.getCellId(minRow, minCol)] || '';
                } else {
                    formulaInput.value = '';
                }
            }
            const bar = formulaInput && formulaInput.parentNode;
            if (bar) {                                           // the reason behind #SQL! and friends
                let msg = '';
                if (this.ranges.length === 1 && minRow === maxRow && minCol === maxCol) {
                    const v = this.cellValue(null, minRow, minCol);
                    if (v instanceof F.CellError && v.msg) msg = v.code + ' ' + v.msg;
                }
                if (msg) bar.setAttribute('data-err', msg); else bar.removeAttribute('data-err');
            }
        }

        getActiveCellCoord() {
            const focus = this.focus;
            const merge = this.merges.find(m =>
                focus.row >= m.minRow && focus.row <= m.maxRow &&
                focus.col >= m.minCol && focus.col <= m.maxCol
            );
            return merge ? {
                row: merge.minRow,
                col: merge.minCol
            } : {
                row: focus.row,
                col: focus.col
            };
        }

        /* ---------- EDITING ---------- */
        startEditing(initialValue = null) {
            if (this.isEditing || this.ranges.length !== 1) return;

            // Anchor cell: A1 dla merged, this.focus dla zwykłej
            const anchor = this.getActiveCellCoord();
            const row = anchor.row;
            const col = anchor.col;
            const cellId = this.getCellId(row, col);

            // Znajdź merge (do pozycjonowania inputu)
            const merge = this.merges.find(m =>
                this.focus.row >= m.minRow && this.focus.row <= m.maxRow &&
                this.focus.col >= m.minCol && this.focus.col <= m.maxCol
            );

            this.scrollCellIntoView(row, col);
            this.drawNow();

            const screenX = this.rowHeaderWidth + this.colCumul[col] - this._sxFor(col);
            const screenY = this.colHeaderHeight + this.rowYMap[row] - this._syFor(row);
            let w = this.colCumul[col + 1] - this.colCumul[col];
            let h = this.rowHeights[row];
            if (merge) {
                w = this.colCumul[merge.maxCol + 1] - this.colCumul[merge.minCol];
                h = 0;
                for (let rr = merge.minRow; rr <= merge.maxRow; rr++)
                    if (!this.hiddenRows.has(rr)) h += this.rowHeights[rr];
            }

            this.isEditing = true;
            this.originalValue = this.data[cellId] || '';

            const wrap = document.createElement('div');
            wrap.className = 'cell-editor';
            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'cell-editor-input';
            input.autocomplete = 'off';
            input.spellcheck = false;
            input.value = initialValue !== null ? initialValue : this.originalValue;
            wrap.style.width = w + 'px';
            wrap.style.height = h + 'px';
            this._editorFont = KS.formats.canvasFont(this.styles[cellId]);     // edit in the cell's own font
            wrap.style.font = this._editorFont;
            wrap.appendChild(input);

            this._editorCell = { row, col, w, h };
            this.container.appendChild(wrap);
            this.editorWrap = wrap;
            this.editor = input;
            this._positionEditor();

            input.focus();
            if (initialValue === null) input.select();
            else input.setSelectionRange(input.value.length, input.value.length);

            const formulaInput = document.querySelector('.formula-input');
            formulaInput.value = input.value;
            this._assist = KS.FormulaAssist ? new KS.FormulaAssist(this, input, wrap, formulaInput) : null;

            input.addEventListener('input', (e) => {
                formulaInput.value = e.target.value;
            });
            input.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (this._assist && this._assist.onKeydown(e)) return;
                if (e.key === 'Enter') {
                    e.preventDefault();
                    this.stopEditing(true);
                    this.selectCell(Math.min(this.rows - 1, row + 1), col);
                    this.canvas.focus();
                } else if (e.key === 'Tab') {
                    e.preventDefault();
                    this.stopEditing(true);
                    this.selectCell(row, Math.min(this.cols - 1, col + (e.shiftKey ? -1 : 1)));
                    this.canvas.focus();
                } else if (e.key === 'Escape') {
                    e.preventDefault();
                    this.stopEditing(false);
                    this.canvas.focus();
                }
            });
            input.addEventListener('blur', () => {
                // clicking the grid while a reference is being pointed must not end the edit
                if (this.isEditing && !this._keepEditor) this.stopEditing(true);
            });
        }

        /** The editor widens to fit long text (like Excel / Sheets), up to the right edge of the grid. */
        _growEditor() {
            if (!this.editorWrap || !this._editorCell) return;
            const ctx = this._measureCtx || (this._measureCtx = document.createElement('canvas').getContext('2d'));
            ctx.font = this._editorFont || "12.5px 'Inter', system-ui, -apple-system, sans-serif";
            const need = Math.ceil(ctx.measureText(this.editor.value).width) + 28;
            const room = Math.max(this._editorCell.w, this.viewWidth - this._editorRect.x - 8);
            this.editorWrap.style.width = Math.min(room, Math.max(this._editorCell.w, need)) + 'px';
        }

        /** Keep the editor on its cell while the grid scrolls; fade it out when the cell is off-screen. */
        _positionEditor() {
            if (!this.editorWrap || !this._editorCell) return;
            const c = this._editorCell;
            const x = this.rowHeaderWidth + this.colCumul[c.col] - this._sxFor(c.col);
            const y = this.colHeaderHeight + this.rowYMap[c.row] - this._syFor(c.row);
            this._editorRect = { x, y, w: c.w, h: c.h };
            this.editorWrap.style.left = x + 'px';
            this.editorWrap.style.top = y + 'px';
            const visible = x + c.w > this.rowHeaderWidth && x < this.viewWidth && y + c.h > this.colHeaderHeight && y < this.viewHeight;
            this.editorWrap.style.opacity = visible ? '' : '0';
            this.editorWrap.style.pointerEvents = visible ? '' : 'none';
            if (this._assist) this._assist.place();
        }

        stopEditing(save = true) {
            if (!this.isEditing) return;
            this.isEditing = false;

            const anchor = this.getActiveCellCoord();
            let val = this.editor.value;
            if (save && KS.hints) val = KS.hints.autoClose(val);   // =SUM(A1:A3  ->  =SUM(A1:A3)

            const bad = save && val !== this.originalValue && this.validations.length && !F.isFormula(val) ? this._validateInput(anchor.row, anchor.col, val) : null;
            if (bad) {
                this.updateCellValue(anchor.row, anchor.col, this.originalValue);
                this._rejectInput(anchor, val, bad);
            } else if (save) {
                if (val !== this.originalValue) {
                    this.saveSnapshot();
                    this.updateCellValue(anchor.row, anchor.col, val);
                }
            } else {
                this.updateCellValue(anchor.row, anchor.col, this.originalValue);
            }

            if (this._assist) { this._assist.destroy(); this._assist = null; }
            if (this.editorWrap && this.editorWrap.parentNode) this.editorWrap.parentNode.removeChild(this.editorWrap);
            this.editorWrap = null;
            this.editor = null;
            this._editorCell = null;
            this._keepEditor = false;
            this.updateFormulaBar();
            this.draw();
        }

        /** Invalid entry: 'stop' rules refuse it (the editor reopens to retry), 'warn' rules ask whether to keep it. */
        _rejectInput(anchor, val, bad) {
            const retry = () => { this.selectCell(anchor.row, anchor.col); this.canvas.focus(); this.startEditing(val); };
            if (bad.rule.mode === 'warn') {
                KS.dialog.confirm({ title: 'Value outside the rule', message: bad.msg + '\n\nKeep "' + val + '" anyway?', confirmText: 'Keep it', cancelText: 'Edit' }).then((keep) => {
                    if (keep) { this.saveSnapshot(); this.updateCellValue(anchor.row, anchor.col, val); this.canvas.focus(); } else retry();
                });
            } else {
                KS.dialog.alert({ title: 'Invalid value', message: bad.msg }).then(retry);
            }
        }

        updateCellValue(row, col, val) {
            this._put(this.getCellId(row, col), val);
            this._invalidate();
            this.draw();
            triggerAutosave();
        }

        addRows(count) {
            if (count <= 0) return;
            this.saveSnapshot();
            const oldRows = this.rows;
            this.ensureSize(this.rows + count, this.cols);
            this.recalcLayout();
            this.selectCell(oldRows, this.focus.col);
            this.drawNow();
            triggerAutosave();
        }

        _bounds(range) {
            return {
                minR: Math.min(range.anchor.row, range.focus.row), maxR: Math.max(range.anchor.row, range.focus.row),
                minC: Math.min(range.anchor.col, range.focus.col), maxC: Math.max(range.anchor.col, range.focus.col)
            };
        }

        /** Copy the active range. Keeps raw formulas + styles internally, returns TSV of values for the system clipboard. */
        copy() {
            const b = this._bounds(this.ranges[this.activeRangeIndex]);
            this._invalidate();
            const cells = [], values = [], lines = [];
            for (let r = b.minR; r <= b.maxR; r++) {
                const cr = [], vr = [], tr = [];
                for (let c = b.minC; c <= b.maxC; c++) {
                    const id = this.getCellId(r, c);
                    const raw = this.data[id];
                    cr.push({ raw: raw === undefined ? '' : raw, style: this.styles[id] ? JSON.parse(JSON.stringify(this.styles[id])) : null });
                    const v = (F.isFormula(raw) || raw === undefined) ? this.getText(r, c) : raw;
                    vr.push(v);
                    tr.push(tsvCell(v));
                }
                cells.push(cr); values.push(vr); lines.push(tr.join('\t'));
            }
            const text = lines.join('\n');
            this.clipboard = { r0: b.minR, c0: b.minC, h: cells.length, w: cells[0].length, cells, values, text };
            return text;
        }

        cut() {
            const text = this.copy();
            this.saveSnapshot();
            const b = this._bounds(this.ranges[this.activeRangeIndex]);
            for (let r = b.minR; r <= b.maxR; r++) {
                for (let c = b.minC; c <= b.maxC; c++) {
                    const id = this.getCellId(r, c);
                    this._put(id, undefined);
                    delete this.styles[id];
                }
            }
            this._invalidate();
            this._refilter();
            this.draw();
            return text;
        }

        pasteFromText(text) {
            if (!text) return;
            const norm = (s) => s.replace(/\r\n/g, '\n').replace(/\n$/, '');
            // our own copy -> keep formulas (shifted) and styles
            if (this.clipboard && norm(text) === norm(this.clipboard.text)) { this.pasteInternal('all'); return; }
            const rows = parseTSV(text.replace(/\n$/, ''));
            if (!rows.length) return;
            this.saveSnapshot();
            const b = this._bounds(this.ranges[this.activeRangeIndex]);
            const w = Math.max(...rows.map((r) => r.length));
            this.ensureSize(b.minR + rows.length, b.minC + w);
            this.recalcLayout();
            rows.forEach((row, ro) => row.forEach((cellText, co) => {
                const id = this.getCellId(b.minR + ro, b.minC + co);
                this._put(id, cellText);
            }));
            this.ranges = [{ anchor: { row: b.minR, col: b.minC }, focus: { row: b.minR + rows.length - 1, col: b.minC + w - 1 } }];
            this.activeRangeIndex = 0;
            this._invalidate();
            this._refilter();
            this.draw();
            this.updateSelectionVisuals();
        }

        paste() { this.pasteInternal('all'); }

        /** mode: 'all' | 'values' | 'format' | 'formula' */
        pasteInternal(mode = 'all') {
            const cb = this.clipboard;
            if (!cb) return;
            this.saveSnapshot();
            const b = this._bounds(this.ranges[this.activeRangeIndex]);
            this.ensureSize(b.minR + cb.h, b.minC + cb.w);
            this.recalcLayout();
            const dR = b.minR - cb.r0, dC = b.minC - cb.c0;
            for (let r = 0; r < cb.h; r++) {
                for (let c = 0; c < cb.w; c++) {
                    const cell = cb.cells[r][c];
                    const id = this.getCellId(b.minR + r, b.minC + c);
                    if (mode !== 'format') {
                        let raw = mode === 'values' ? cb.values[r][c] : cell.raw;
                        if (mode !== 'values' && F.isFormula(raw)) raw = F.shiftRefs(raw, dR, dC);
                        this._put(id, raw);
                    }
                    if (mode === 'all' || mode === 'format') {
                        if (cell.style) this.styles[id] = JSON.parse(JSON.stringify(cell.style)); else delete this.styles[id];
                    }
                }
            }
            this.ranges = [{ anchor: { row: b.minR, col: b.minC }, focus: { row: b.minR + cb.h - 1, col: b.minC + cb.w - 1 } }];
            this.activeRangeIndex = 0;
            this._invalidate();
            this._refilter();
            this.draw();
            this.updateSelectionVisuals();
        }

        pasteSpecial(mode) { this.pasteInternal(mode); }

        /**
         * Insert/delete whole rows or columns. Moves data, styles, merges and sizes and rewrites
         * references inside formulas (ranges grow/shrink, deleted cells become #REF!).
         */
        _restructure(axis, op, at, count) {
            this._invalidate();
            const isRow = axis === 'row';
            const map = (i) => {
                if (op === 'insert') return i >= at ? i + count : i;
                if (i < at) return i;
                if (i >= at + count) return i - count;
                return null;
            };
            const rebuild = (obj) => {
                const out = {};
                for (const id in obj) {
                    const p = parseCellRef(id);
                    if (!p) continue;
                    const ni = map(isRow ? p.row : p.col);
                    if (ni === null) continue;
                    out[isRow ? this.getCellId(ni, p.col) : this.getCellId(p.row, ni)] = obj[id];
                }
                return out;
            };
            this.data = rebuild(this.data);
            this.styles = rebuild(this.styles);

            const span = (lo, hi) => {
                if (op === 'insert') return [lo >= at ? lo + count : lo, hi === Infinity ? hi : (hi >= at ? hi + count : hi)];
                const nlo = lo < at ? lo : (lo >= at + count ? lo - count : at);
                const nhi = hi === Infinity ? hi : (hi < at ? hi : (hi >= at + count ? hi - count : at - 1));
                return [nlo, nhi];
            };
            this.merges = this.merges.map((m) => {
                const [nlo, nhi] = span(isRow ? m.minRow : m.minCol, isRow ? m.maxRow : m.maxCol);
                if (nhi < nlo) return null;
                const n = Object.assign({}, m);
                if (isRow) { n.minRow = nlo; n.maxRow = nhi; } else { n.minCol = nlo; n.maxCol = nhi; }
                return (n.maxRow > n.minRow || n.maxCol > n.minCol) ? n : null;
            }).filter(Boolean);

            const arr = isRow ? this.rowHeights : this.colWidths;
            const def = isRow ? this.defaultRowHeight : this.defaultColWidth;
            if (op === 'insert') arr.splice(at, 0, ...new Array(count).fill(def));
            else { arr.splice(at, count); while (arr.length < 1) arr.push(def); }       // deleting really removes lines (Z becomes Y); one always stays
            this.ensureSize(this.rowHeights.length, this.colWidths.length);

            const shiftRef = (r) => {
                if (isRow && r.wholeCol) return r;
                const [nlo, nhi] = span(isRow ? r.r1 : r.c1, isRow ? r.r2 : r.c2);
                if (nhi < nlo) return null;
                if (isRow) { r.r1 = nlo; r.r2 = nhi; } else { r.c1 = nlo; r.c2 = nhi; }
                return r;
            };
            for (const id in this.data) {
                const raw = this.data[id];
                if (!F.isFormula(raw)) continue;
                this.data[id] = F.transformRefs(raw, (r) => ((r.sheet && r.sheet !== this.sheetName) ? r : shiftRef(r)));
            }
            // named ranges always carry their sheet name
            if (KS.names) KS.names.rewrite((ref) => F.transformRefs(ref, (r) => (r.sheet === this.sheetName ? shiftRef(r) : r)));
            if (KS.tables) KS.tables.restructure(this.sheetName, axis, op, at, count);
            if (KS.rules && (this.validations.length || this.condFormats.length)) {
                this.validations = KS.rules.restructure(this.validations, axis, op, at, count);
                this.condFormats = KS.rules.restructure(this.condFormats, axis, op, at, count);
                this._cf = null;
            }
            {   // hidden rows / columns and frozen panes move with their rows / columns
                const set = isRow ? this.manualRows : this.hiddenCols;
                const moved = new Set();
                for (const i of set) { const ni = map(i); if (ni !== null) moved.add(ni); }
                if (isRow) this.manualRows = moved; else this.hiddenCols = moved;
                const key = isRow ? 'freezeRows' : 'freezeCols';
                if (this[key]) { const m2 = map(this[key] - 1); this[key] = m2 === null ? Math.min(this[key], at) : m2 + 1; }
            }
            if (!isRow && this.hasFilters()) {                   // filters move with their columns; a deleted column loses its filter
                const moved = {};
                for (const c of Object.keys(this.filters)) {
                    const ni = map(Number(c));
                    if (ni !== null && this.filters[c]) moved[ni] = this.filters[c];
                }
                this.filters = moved;
            }
            this._computeHidden();
            this.recalcLayout();
            this.drawNow();
        }

        _selBounds() { return this._bounds(this.ranges[this.activeRangeIndex]); }

        insertRow(above = true) {
            const b = this._selBounds();
            const n = b.maxR - b.minR + 1, at = above ? b.minR : b.maxR + 1;
            this.saveSnapshot('full');
            this._restructure('row', 'insert', at, n);
            this.selectCell(at, this.focus.col);
        }

        deleteRow() {
            const b = this._selBounds();
            this.saveSnapshot('full');
            this._restructure('row', 'delete', b.minR, b.maxR - b.minR + 1);
            this.selectCell(Math.min(b.minR, this.rows - 1), this.focus.col);
        }

        insertCol(left = true) {
            const b = this._selBounds();
            const n = b.maxC - b.minC + 1, at = left ? b.minC : b.maxC + 1;
            this.saveSnapshot('full');
            this._restructure('col', 'insert', at, n);
            this.selectCell(this.focus.row, at);
        }

        deleteCol() {
            const b = this._selBounds();
            this.saveSnapshot('full');
            this._restructure('col', 'delete', b.minC, b.maxC - b.minC + 1);
            this.selectCell(this.focus.row, Math.min(b.minC, this.cols - 1));
        }

        /** Delete the selected cells and shift the cells below them up (data + styles; formula references are not rewritten). */
        deleteCell() {
            const b = this._selBounds();
            const h = b.maxR - b.minR + 1;
            this.saveSnapshot('full');
            const shift = (obj) => {
                const out = {};
                for (const id in obj) {
                    const p = parseCellRef(id);
                    if (!p) continue;
                    if (p.col >= b.minC && p.col <= b.maxC) {
                        if (p.row >= b.minR && p.row <= b.maxR) continue;
                        if (p.row > b.maxR) { out[this.getCellId(p.row - h, p.col)] = obj[id]; continue; }
                    }
                    out[id] = obj[id];
                }
                return out;
            };
            this.data = shift(this.data);
            this.styles = shift(this.styles);
            this._invalidate();
            this._refilter();
            this.draw();
        }

        /**
         * Sort rows by a column. A multi-row selection sorts just that block; otherwise the whole data
         * block is sorted and a header row is kept in place when row 1 is all text. Blanks always go last.
         * Compares evaluated values with a locale-aware collator; formulas keep their relative references.
         */
        sortByColumn(colIndex, ascending, opts) {
            this._invalidate();
            const u = this._used(null);
            if (u.maxRow < 0) return;
            const b = this._selBounds();
            const wholeColumns = b.minR === 0 && b.maxR >= this.rows - 1;
            const useSelection = !(opts && opts.whole);
            let r0, r1, c0, c1, keyCol = colIndex;
            if (useSelection && b.maxR > b.minR && !wholeColumns) {
                r0 = b.minR; r1 = b.maxR; c0 = b.minC; c1 = b.maxC;
                keyCol = Math.min(Math.max(colIndex, c0), c1);
            } else {
                c0 = 0; c1 = u.maxCol; r1 = u.maxRow;
                let header = false;
                if (u.maxRow >= 1) {
                    let any = false, allText = true;
                    for (let c = 0; c <= u.maxCol; c++) {
                        const v = this.cellValue(null, 0, c);
                        if (v === null) continue;
                        any = true;
                        if (typeof v !== 'string') { allText = false; break; }
                    }
                    header = any && allText;
                }
                r0 = header ? 1 : 0;
            }
            if (r1 <= r0) return;
            this.saveSnapshot();
            this._invalidate();

            const items = [];
            for (let r = r0; r <= r1; r++) {
                const cells = [];
                for (let c = c0; c <= c1; c++) {
                    const id = this.getCellId(r, c);
                    cells.push({ raw: this.data[id], style: this.styles[id] });
                }
                items.push({ from: r, cells, key: this.cellValue(null, r, keyCol) });
            }
            const coll = new Intl.Collator(KS.settings.locale, { numeric: true, sensitivity: 'base' });
            const rank = (v) => (v === null || v === '') ? 3 : typeof v === 'number' ? 0 : typeof v === 'boolean' ? 2 : v instanceof F.CellError ? 4 : 1;
            items.sort((a, b2) => {
                const ra = rank(a.key), rb = rank(b2.key);
                if (ra === 3 || rb === 3) return ra === rb ? 0 : (ra === 3 ? 1 : -1);
                let d;
                if (ra !== rb) d = ra - rb;
                else if (ra === 0 || ra === 2) d = Number(a.key) - Number(b2.key);
                else if (ra === 1) d = coll.compare(a.key, b2.key);
                else d = coll.compare(a.key.code, b2.key.code);
                return ascending ? d : -d;
            });

            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) {
                    const id = this.getCellId(r, c);
                    this._put(id, undefined);
                    delete this.styles[id];
                }
            }
            items.forEach((it, i) => {
                const target = r0 + i;
                it.cells.forEach((cell, k) => {
                    const id = this.getCellId(target, c0 + k);
                    if (cell.raw !== undefined) this._put(id, F.isFormula(cell.raw) ? F.shiftRefs(cell.raw, target - it.from, 0) : cell.raw);
                    if (cell.style) this.styles[id] = cell.style;
                });
            });
            this._invalidate();
            this.applyFilters();                          // rows moved: keep the active filters and re-evaluate them
        }

        toggleMerge() {
            if (!this.ranges.length) return;
            this.saveSnapshot();
            const activeRange = this.ranges[this.activeRangeIndex];
            let minR = Math.min(activeRange.anchor.row, activeRange.focus.row);
            let maxR = Math.max(activeRange.anchor.row, activeRange.focus.row);
            let minC = Math.min(activeRange.anchor.col, activeRange.focus.col);
            let maxC = Math.max(activeRange.anchor.col, activeRange.focus.col);

            let expanded = true;
            while (expanded) {
                expanded = false;
                for (const m of this.merges) {
                    const overlaps = !(maxR < m.minRow || minR > m.maxRow || maxC < m.minCol || minC > m.maxCol);
                    if (overlaps) {
                        const nMinR = Math.min(minR, m.minRow);
                        const nMaxR = Math.max(maxR, m.maxRow);
                        const nMinC = Math.min(minC, m.minCol);
                        const nMaxC = Math.max(maxC, m.maxCol);
                        if (nMinR !== minR || nMaxR !== maxR || nMinC !== minC || nMaxC !== maxC) {
                            minR = nMinR;
                            maxR = nMaxR;
                            minC = nMinC;
                            maxC = nMaxC;
                            expanded = true;
                        }
                    }
                }
            }

            const existingIdx = this.merges.findIndex(m => m.minRow === minR && m.maxRow === maxR && m.minCol === minC && m.maxCol === maxC);
            if (existingIdx !== -1) {
                this.merges.splice(existingIdx, 1);
                this._invalidate();
                this.drawNow();
                this.selectCell(minR, minC);
                return;
            }
            if (minR === maxR && minC === maxC) return;
            this.merges = this.merges.filter(m => !(m.minRow >= minR && m.maxRow <= maxR && m.minCol >= minC && m.maxCol <= maxC));
            for (let r = minR; r <= maxR; r++) {
                for (let c = minC; c <= maxC; c++) {
                    if (r !== minR || c !== minC) this._put(this.getCellId(r, c), undefined);
                }
            }
            this.merges.push({
                minRow: minR,
                maxRow: maxR,
                minCol: minC,
                maxCol: maxC
            });
            this._invalidate();
            this.drawNow();
            this.selectCell(minR, minC);
        }

        toggleStyle(property, value = null) {
            if (!this.ranges.length) return;
            this.saveSnapshot();
            const activeRange = this.ranges[this.activeRangeIndex];
            const focusId = this.getCellId(activeRange.focus.row, activeRange.focus.col);
            const currentStyle = this.styles[focusId] || {};

            let newValue;
            if (property === 'align' || property === 'numberFormat' || property === 'textColor' || property === 'bgColor') newValue = value;
            else if (property === 'valign') newValue = value === 'middle' ? null : value;
            else newValue = !currentStyle[property];
                if (property === 'numberFormat' && currentStyle.numberFormat === value) newValue = null;

            this.ranges.forEach(range => {
                const minR = Math.min(range.anchor.row, range.focus.row);
                const maxR = Math.max(range.anchor.row, range.focus.row);
                const minC = Math.min(range.anchor.col, range.focus.col);
                const maxC = Math.max(range.anchor.col, range.focus.col);
                for (let r = minR; r <= maxR; r++) {
                    for (let c = minC; c <= maxC; c++) {
                        const id = this.getCellId(r, c);
                        if (!this.styles[id]) this.styles[id] = {};
                        if (newValue) this.styles[id][property] = newValue;
                        else delete this.styles[id][property];
                        if (Object.keys(this.styles[id]).length === 0) delete this.styles[id];
                    }
                    if (property === 'wrap' && newValue) (this._wrapDirty || (this._wrapDirty = new Set())).add(r);
                }
            });
            this._invalidate();                    // a "Plain text" format changes how a cell is evaluated
            this.draw();
            this.updateSelectionVisuals();
        }

        /** Cells of every selected range as {minR,maxR,minC,maxC} blocks. */
        _selectedBlocks() {
            return this.ranges.map((range) => ({
                minR: Math.min(range.anchor.row, range.focus.row), maxR: Math.max(range.anchor.row, range.focus.row),
                minC: Math.min(range.anchor.col, range.focus.col), maxC: Math.max(range.anchor.col, range.focus.col)
            }));
        }

        /** Style of the active cell ({} when it has none). */
        activeStyle() {
            const a = this.getActiveCellCoord();
            return this.styles[this.getCellId(a.row, a.col)] || {};
        }

        /** Sets style properties on every selected cell in one undo step; null / false removes a property. */
        applyStyle(props) {
            if (!this.ranges.length) return;
            this.saveSnapshot();
            const keys = Object.keys(props);
            for (const b of this._selectedBlocks()) {
                for (let r = b.minR; r <= b.maxR; r++) {
                    for (let c = b.minC; c <= b.maxC; c++) {
                        const id = this.getCellId(r, c);
                        const st = this.styles[id] || (this.styles[id] = {});
                        for (const k of keys) {
                            const v = props[k];
                            if (v === null || v === undefined || v === false) delete st[k]; else st[k] = v;
                        }
                        if (!Object.keys(st).length) delete this.styles[id];
                    }
                }
            }
            if (props.fontSize) this._fitRowsToFont(props.fontSize);
            this._invalidate();
            this.draw();
            this.updateSelectionVisuals();
        }

        /** Rows grow to fit a bigger font (they never shrink on their own, so manual heights are respected). */
        _fitRowsToFont(size) {
            const need = KS.formats.rowHeightFor(size);
            let changed = false;
            for (const b of this._selectedBlocks()) {
                for (let r = b.minR; r <= Math.min(b.maxR, this.rows - 1); r++) {
                    if (this.rowHeights[r] < need) { this.rowHeights[r] = need; changed = true; }
                }
            }
            if (changed) this.recalcLayout();
        }

        setFontSize(size) {
            const n = Number(size);
            if (!isFinite(n) || n <= 0) return false;
            const v = KS.formats.clampSize(n);
            this.applyStyle({ fontSize: v === KS.formats.DEFAULT_FONT_SIZE ? null : v });
            return true;
        }

        stepFontSize(dir) {
            this.setFontSize(KS.formats.stepFontSize(this.activeStyle().fontSize, dir));
        }

        setFontFamily(name) {
            this.applyStyle({ fontFamily: name || null });
        }

        /** entry.set from KS.formats.FORMAT_MENU; picking a format resets the decimal places to that format's own. */
        setNumberFormat(set) {
            this.applyStyle({ numberFormat: set.numberFormat || null, currency: set.currency || null, decimals: null });
        }

        adjustDecimals(delta) {
            const a = this.getActiveCellCoord();
            const st = this.styles[this.getCellId(a.row, a.col)];
            const shown = this.getDisplay(a.row, a.col).text;
            this.applyStyle({ decimals: KS.formats.stepDecimals(st, shown, delta, KS.settings.locale) });
        }

        /** mode: one of KS.formats.BORDER_MODES; pen: {c, w, d} */
        applyBorder(mode, pen) {
            if (!this.ranges.length) return;
            this.saveSnapshot();
            for (const b of this._selectedBlocks()) {
                KS.formats.applyBorders(this.styles, (r, c) => this.getCellId(r, c), b, mode, mode === 'clear' ? null : pen, { rows: this.rows, cols: this.cols });
            }
            this.draw();
            this.updateSelectionVisuals();
        }

        setColWidth(col, width) {
            this.colWidths[col] = Math.max(20, Math.min(800, width));
            this.recalcLayout();
            this.draw();
        }

        setRowHeight(row, height) {
            this.rowHeights[row] = Math.max(10, Math.min(200, height));
            this.recalcLayout();
            this.draw();
        }

        /* ---------- EVENT BINDING ---------- */
        bindEvents() {
            const formulaInput = document.querySelector('.formula-input');

            this.canvas.addEventListener('wheel', (e) => {
                e.preventDefault();
                const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? this.viewHeight : 1; // Firefox sends lines, not pixels
                const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit;
                const dy = (e.shiftKey ? 0 : e.deltaY) * unit;
                this.setScroll(this.scrollX + dx, this.scrollY + dy);
            }, {
                passive: false
            });

            // no focus change while a reference is being pointed (the editor keeps the caret)
            this.canvas.addEventListener('mousedown', (e) => { if (this._keepEditor) e.preventDefault(); });

            this.canvas.addEventListener('pointerdown', (e) => {
                if (e.button !== 0) return;
                const hit = this.hitTest(e.clientX, e.clientY, true);
                if (hit.type === 'fill-handle') {
                    this.canvas.focus();
                    this.isDragging = true;
                    this.dragType = 'fill';
                    const b = this._bounds(this.ranges[0]);
                    this.fillSrc = { r1: b.minR, c1: b.minC, r2: b.maxR, c2: b.maxC };
                    this.fillPreview = null;
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                {
                    const la = this._listArrowRect();
                    if (la) {
                        const cr = this.canvas.getBoundingClientRect(), px = e.clientX - cr.left, py = e.clientY - cr.top;
                        if (px >= la.x && px <= la.x + la.w && py >= la.y && py <= la.y + la.h) {
                            e.preventDefault();
                            this.canvas.focus();
                            if (this._listDd) this._closeListDropdown(); else if (this._ddClosedTs !== e.timeStamp) this.openListDropdown();
                            return;
                        }
                    }
                }
                if (this.isEditing && this._assist && this._assist.pointDown(hit, e)) {
                    this._keepEditor = true;
                    this.isDragging = true;
                    this.dragType = 'point';
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'col-header') {
                    const canvasRect = this.canvas.getBoundingClientRect();
                    const clickX = e.clientX - canvasRect.left;
                    const colRight = this.rowHeaderWidth + this.colCumul[hit.col + 1] - this._sxFor(hit.col);
                    const colLeft = this.rowHeaderWidth + this.colCumul[hit.col] - this._sxFor(hit.col);
                    const isFilterIconArea = clickX >= colRight - 20 && clickX <= colRight - 2 && clickX > colLeft;
                    if (isFilterIconArea && (this.filters[hit.col] || this.hoveredCol === hit.col)) {
                        e.preventDefault();
                        if (typeof window.openFilterMenu === 'function') window.openFilterMenu(hit.col, null);
                        return;
                    }
                }
                this.canvas.focus();

                if (hit.type === 'col-resizer') {
                    this.saveSnapshot();
                    this.isResizing = true;
                    this.resizeType = 'col';
                    this.resizeIndex = hit.col;
                    this.resizeStartPos = e.clientX;
                    this.resizeStartSize = this.colWidths[hit.col];
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'row-resizer') {
                    this.saveSnapshot();
                    this.isResizing = true;
                    this.resizeType = 'row';
                    this.resizeIndex = hit.row;
                    this.resizeStartPos = e.clientY;
                    this.resizeStartSize = this.rowHeights[hit.row];
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'v-scrollbar') {
                    this.startScrollbarDrag('v', e);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'h-scrollbar') {
                    this.startScrollbarDrag('h', e);
                    e.preventDefault();
                    return;
                }

                if (hit.type === 'cell') {
                    if (this.isEditing) this.stopEditing(true);
                    this.isDragging = true;
                    this.dragType = 'cell';
                    this.selectCell(hit.row, hit.col, e.shiftKey, e.ctrlKey || e.metaKey);
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'col-header') {
                    this.isDragging = true;
                    this.dragType = 'col-header';
                    if (e.ctrlKey || e.metaKey) {
                        this.ranges.push({
                            anchor: {
                                row: 0,
                                col: hit.col
                            },
                            focus: {
                                row: this.rows - 1,
                                col: hit.col
                            }
                        });
                        this.activeRangeIndex = this.ranges.length - 1;
                    } else if (e.shiftKey) {
                        this.anchor = {
                            row: 0,
                            col: this.anchor.col
                        };
                        this.focus = {
                            row: this.rows - 1,
                            col: hit.col
                        };
                    } else {
                        this.ranges = [{
                            anchor: {
                                row: 0,
                                col: hit.col
                            },
                            focus: {
                                row: this.rows - 1,
                                col: hit.col
                            }
                        }];
                        this.activeRangeIndex = 0;
                    }
                    this.updateSelectionVisuals();
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'row-header') {
                    this.isDragging = true;
                    this.dragType = 'row-header';
                    if (e.ctrlKey || e.metaKey) {
                        this.ranges.push({
                            anchor: {
                                row: hit.row,
                                col: 0
                            },
                            focus: {
                                row: hit.row,
                                col: this.cols - 1
                            }
                        });
                        this.activeRangeIndex = this.ranges.length - 1;
                    } else if (e.shiftKey) {
                        this.anchor = {
                            row: this.anchor.row,
                            col: 0
                        };
                        this.focus = {
                            row: hit.row,
                            col: this.cols - 1
                        };
                    } else {
                        this.ranges = [{
                            anchor: {
                                row: hit.row,
                                col: 0
                            },
                            focus: {
                                row: hit.row,
                                col: this.cols - 1
                            }
                        }];
                        this.activeRangeIndex = 0;
                    }
                    this.updateSelectionVisuals();
                    this.canvas.setPointerCapture(e.pointerId);
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'corner') {
                    const isAll = this.ranges.length === 1 && this.ranges[0].anchor.row === 0 && this.ranges[0].anchor.col === 0 && this.ranges[0].focus.row === this.rows - 1 && this.ranges[0].focus.col === this.cols - 1;
                    if (isAll) this.ranges = [{
                        anchor: {
                            row: 0,
                            col: 0
                        },
                        focus: {
                            row: 0,
                            col: 0
                        }
                    }];
                    else this.ranges = [{
                        anchor: {
                            row: 0,
                            col: 0
                        },
                        focus: {
                            row: this.rows - 1,
                            col: this.cols - 1
                        }
                    }];
                    this.activeRangeIndex = 0;
                    this.updateSelectionVisuals();
                    e.preventDefault();
                }
            });

            this.canvas.addEventListener('pointermove', (e) => {
                if (this.isResizing) {
                    if (this.resizeType === 'col') {
                        const delta = e.clientX - this.resizeStartPos;
                        this.setColWidth(this.resizeIndex, this.resizeStartSize + delta);
                    } else {
                        const delta = e.clientY - this.resizeStartPos;
                        this.setRowHeight(this.resizeIndex, this.resizeStartSize + delta);
                    }
                    return;
                }
                if (this.scrollbarDrag) {
                    this.updateScrollbarDrag(e);
                    return;
                }

                if (this.isDragging) {
                    const hit = this.hitTest(e.clientX, e.clientY);
                    if (this.dragType === 'point') {
                        if (this._assist) this._assist.pointDrag(hit);
                        return;
                    }
                    if (this.dragType === 'fill') {
                        if (hit.type === 'cell') {
                            this.fillPreview = this._fillTarget(this.fillSrc, hit.row, hit.col);
                            this.draw();
                        }
                        return;
                    }
                    if (this.dragType === 'cell' && hit.type === 'cell') {
                        const activeRange = this.ranges[this.activeRangeIndex];
                        const minR = Math.min(activeRange.anchor.row, activeRange.focus.row);
                        const maxR = Math.max(activeRange.anchor.row, activeRange.focus.row);
                        const minC = Math.min(activeRange.anchor.col, activeRange.focus.col);
                        const maxC = Math.max(activeRange.anchor.col, activeRange.focus.col);
                        const isMerge = this.merges.some(m => m.minRow === minR && m.maxRow === maxR && m.minCol === minC && m.maxCol === maxC);
                        if (!(isMerge && hit.row >= minR && hit.row <= maxR && hit.col >= minC && hit.col <= maxC)) {
                            if (this.focus.row !== hit.row || this.focus.col !== hit.col) {
                                this.focus = {
                                    row: hit.row,
                                    col: hit.col
                                };
                                this.updateSelectionVisuals();
                            }
                        }
                    } else if (this.dragType === 'col-header') {
                        if (hit.type === 'col-header' && this.focus.col !== hit.col) {
                            this.focus = {
                                row: this.rows - 1,
                                col: hit.col
                            };
                            this.updateSelectionVisuals();
                        }
                    } else if (this.dragType === 'row-header') {
                        if (hit.type === 'row-header' && this.focus.row !== hit.row) {
                            this.focus = {
                                row: hit.row,
                                col: this.cols - 1
                            };
                            this.updateSelectionVisuals();
                        }
                    }
                    return;
                }

                // cursor
                const hit = this.hitTest(e.clientX, e.clientY, true);
                if (hit.type === 'fill-handle') this.canvas.style.cursor = 'crosshair';
                else if (hit.type === 'col-resizer') this.canvas.style.cursor = 'col-resize';
                else if (hit.type === 'row-resizer') this.canvas.style.cursor = 'row-resize';
                else if (hit.type === 'cell') this.canvas.style.cursor = 'cell';
                else if (hit.type === 'col-header' || hit.type === 'row-header') this.canvas.style.cursor = 'pointer';
                else if (hit.type === 'v-scrollbar' || hit.type === 'h-scrollbar') this.canvas.style.cursor = 'default';
                else this.canvas.style.cursor = 'default';

                // hover tracking for filter icon
                const hc = hit.type === 'col-header' ? hit.col : -1;
                if (this.hoveredCol !== hc) {
                    this.hoveredCol = hc;
                    this.draw();
                }
            });

            this.canvas.addEventListener('pointerleave', () => {
                if (this.hoveredCol !== -1) {
                    this.hoveredCol = -1;
                    this.draw();
                }
            });

            const endPointer = (e) => {
                if (this.isResizing) {
                    this.isResizing = false;
                    this.resizeType = null;
                    this.resizeIndex = null;
                    try {
                        this.canvas.releasePointerCapture(e.pointerId);
                    } catch (_) {}
                    triggerAutosave();
                    return;
                }
                if (this.scrollbarDrag) {
                    this.scrollbarDrag = null;
                    try {
                        this.canvas.releasePointerCapture(e.pointerId);
                    } catch (_) {}
                    return;
                }
                if (this.isDragging) {
                    const wasPoint = this.dragType === 'point';
                    const wasFill = this.dragType === 'fill';
                    this.isDragging = false;
                    this.dragType = null;
                    if (wasFill) {
                        const dst = this.fillPreview, src = this.fillSrc;
                        this.fillPreview = null;
                        this.fillSrc = null;
                        try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
                        if (dst) this.fillRange(src, dst); else this.draw();
                        return;
                    }
                    try {
                        this.canvas.releasePointerCapture(e.pointerId);
                    } catch (_) {}
                    if (wasPoint) {
                        // back to typing: focus returns to the editor with the caret after the inserted reference
                        this._keepEditor = false;
                        if (this.editor) {
                            const p = this._assist && this._assist.point;
                            this.editor.focus();
                            if (p) this.editor.setSelectionRange(p.end, p.end);
                        }
                        return;
                    }
                    triggerAutosave();
                }
            };
            this.canvas.addEventListener('pointerup', endPointer);
            this.canvas.addEventListener('pointercancel', endPointer);

            this.canvas.addEventListener('dblclick', (e) => {
                if (this.isEditing) return;
                const hit = this.hitTest(e.clientX, e.clientY, true);
                if (hit.type === 'fill-handle') { this.autoFillDown(); return; }
                if (hit.type === 'col-resizer') {
                    // Auto-fit column
                    const col = hit.col;
                    this.saveSnapshot();
                    let maxWidth = 60;
                    for (let r = 0; r < this.rows; r++) {
                        const val = this.getDisplay(r, col).text;
                        if (val) maxWidth = Math.max(maxWidth, String(val).length * 7 + 20);
                    }
                    this.setColWidth(col, maxWidth);
                    triggerAutosave();
                    e.preventDefault();
                    return;
                }
                if (hit.type === 'cell') {
                    this.startEditing();
                    e.preventDefault();
                }
            });

            // Clipboard events
            document.addEventListener('copy', (e) => {
                if (this.isEditing || this.disabled || document.activeElement !== this.canvas) return;
                e.preventDefault();
                e.clipboardData.setData('text/plain', this.copy());
            });
            document.addEventListener('cut', (e) => {
                if (this.isEditing || this.disabled || document.activeElement !== this.canvas) return;
                e.preventDefault();
                e.clipboardData.setData('text/plain', this.cut());
            });
            document.addEventListener('paste', (e) => {
                if (this.isEditing || this.disabled || document.activeElement !== this.canvas) return;
                const data = e.clipboardData.getData('text/plain');
                if (!data) return;
                e.preventDefault();
                this.pasteFromText(data);
            });

            // Keyboard
            this.canvas.addEventListener('keydown', (e) => {
                if (e.target.matches('input, textarea')) return;
                if (this.isEditing || this.disabled) return;
                const mod = e.metaKey || e.ctrlKey;

                if (mod && e.key.toLowerCase() === 'z') {
                    e.preventDefault();
                    if (e.shiftKey) this.redo();
                    else this.undo();
                    return;
                } else if (mod && e.key.toLowerCase() === 'y') {
                    e.preventDefault();
                    this.redo();
                    return;
                }
                if (e.altKey && !mod && e.key === 'ArrowDown' && this.openListDropdown()) { e.preventDefault(); return; }
                if (mod && !e.altKey && !e.shiftKey && (e.key.toLowerCase() === 'd' || e.key.toLowerCase() === 'r')) {
                    e.preventDefault();
                    this.fillEdge(e.key.toLowerCase() === 'd');
                    return;
                }
                if (mod && !e.altKey && ((e.shiftKey && e.key.toLowerCase() === 'x') || (!e.shiftKey && e.key === '5'))) {
                    e.preventDefault();
                    this.toggleStyle('strike');
                    return;
                }
                if (mod && !e.altKey && ['a', 'b', 'i', 'u'].includes(e.key.toLowerCase())) {
                        e.preventDefault();
                        const k = e.key.toLowerCase();
                        if (k === 'a') {
                            this.ranges = [{ anchor: { row: 0, col: 0 }, focus: { row: this.rows - 1, col: this.cols - 1 } }];
                            this.activeRangeIndex = 0;
                            this.updateSelectionVisuals();
                        } else this.toggleStyle(k === 'b' ? 'bold' : k === 'i' ? 'italic' : 'underline');
                        return;
                    }
                    if (mod && e.shiftKey && !e.altKey && ['Digit1', 'Digit3', 'Digit4', 'Digit5'].includes(e.code)) {
                        // Excel number-format shortcuts: Ctrl+Shift+1 number, 3 date, 4 currency, 5 percent
                        e.preventDefault();
                        this.toggleStyle('numberFormat', { Digit1: 'comma', Digit3: 'date', Digit4: 'currency', Digit5: 'percent' }[e.code]);
                        return;
                    }
                    if (mod && (e.key.toLowerCase() === 'c' || e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 'v')) {
                    // Nie blokujemy native copy/cut/paste — document-level listenery je obsłużą
                    // i zapiszą do system clipboard. Dzięki temu Ctrl+V oraz paste do innych apek działają.
                    return;
                }

                if (e.key.length === 1 && !e.metaKey && (!e.ctrlKey || e.altKey)) {
                    e.preventDefault();
                    this.startEditing(e.key);
                    return;
                }
                if (e.key === 'F2') {
                    e.preventDefault();
                    this.startEditing();
                    return;
                }

                if (e.key === 'Backspace' || e.key === 'Delete') {
                    e.preventDefault();
                    this.saveSnapshot();
                    this.ranges.forEach(range => {
                        const minR = Math.min(range.anchor.row, range.focus.row);
                        const maxR = Math.max(range.anchor.row, range.focus.row);
                        const minC = Math.min(range.anchor.col, range.focus.col);
                        const maxC = Math.max(range.anchor.col, range.focus.col);
                        for (let r = minR; r <= maxR; r++)
                            for (let c = minC; c <= maxC; c++)
                                this.updateCellValue(r, c, '');
                    });
                    this._refilter();
                    this.updateFormulaBar();
                    return;
                }

                let newRow = this.focus.row,
                    newCol = this.focus.col,
                    handled = false;
                if (e.shiftKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
                    // extend selection
                } else if (this.ranges.length > 1) {
                    this.ranges = [{
                        anchor: {
                            row: this.focus.row,
                            col: this.focus.col
                        },
                        focus: {
                            row: this.focus.row,
                            col: this.focus.col
                        }
                    }];
                    this.activeRangeIndex = 0;
                }

                const jumpMod = (e.metaKey || e.ctrlKey) && !e.altKey;
                const dirs = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
                if (jumpMod && dirs[e.key]) {
                    const t = this.jumpTarget(this.focus.row, this.focus.col, dirs[e.key][0], dirs[e.key][1]);
                    e.preventDefault();
                    this.selectCell(t.row, t.col, e.shiftKey, false);
                    return;
                }
                if (e.key === 'Home') {
                    e.preventDefault();
                    this.selectCell(jumpMod ? 0 : this.focus.row, 0, e.shiftKey, false);
                    return;
                }
                if (e.key === 'End' && jumpMod) {
                    e.preventDefault();
                    this._invalidate();
                    const u = this._used(null);
                    this.selectCell(Math.max(u.maxRow, 0), Math.max(u.maxCol, 0), e.shiftKey, false);
                    return;
                }
                if (e.key === 'PageDown' || e.key === 'PageUp') {
                    e.preventDefault();
                    const page = Math.max(1, Math.floor((this.viewHeight - this.colHeaderHeight) / this.defaultRowHeight) - 1);
                    const target = this.focus.row + (e.key === 'PageDown' ? page : -page);
                    this.selectCell(Math.min(this.rows - 1, Math.max(0, target)), this.focus.col, e.shiftKey, false);
                    return;
                }

                switch (e.key) {
                    case 'ArrowUp': {
                        const n = this._step(newRow, newCol, -1, 0);
                        if (n) newRow = n.row;
                        handled = true;
                        break;
                    }
                    case 'ArrowDown': {
                        const n = this._step(newRow, newCol, 1, 0);
                        if (n) newRow = n.row;
                        handled = true;
                        break;
                    }
                    case 'ArrowLeft': {
                        const n = this._step(newRow, newCol, 0, -1);
                        if (n) newCol = n.col;
                        handled = true;
                        break;
                    }
                    case 'ArrowRight': {
                        const n = this._step(newRow, newCol, 0, 1);
                        if (n) newCol = n.col;
                        handled = true;
                        break;
                    }
                    case 'Tab': {
                        e.preventDefault();
                        const n = this._step(newRow, newCol, 0, e.shiftKey ? -1 : 1);
                        if (n) newCol = n.col;
                        handled = true;
                        break;
                    }
                    case 'Enter':
                        e.preventDefault();
                        this.startEditing();
                        return;
                }

                if (handled) {
                    e.preventDefault();
                    this.selectCell(newRow, newCol, e.shiftKey, false);
                }
            });

            formulaInput.addEventListener('focus', () => { this._fbDirty = false; });
                    formulaInput.addEventListener('input', (e) => {
                        if (this.disabled || this.ranges.length !== 1 || this.isEditing) return;
                        if (!this._fbDirty) { this.saveSnapshot(); this._fbDirty = true; }
                        const anchor = this.getActiveCellCoord();
                        this.updateCellValue(anchor.row, anchor.col, e.target.value);
                    });
            formulaInput.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    formulaInput.blur();
                    this.selectCell(Math.min(this.rows - 1, this.focus.row + 1), this.focus.col);
                    this.canvas.focus();
                } else if (e.key === 'Escape') {
                    formulaInput.blur();
                    this.updateFormulaBar();
                    this.canvas.focus();
                }
            });
        }
    }

    KS.Spreadsheet = Spreadsheet;
    Spreadsheet.dateFormulaKind = dateFormulaKind;
})();
