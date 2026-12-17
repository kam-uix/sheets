/* =====================================================================
 *  KAM Sheets - tables
 *  A table is a named rectangle whose first row holds the column names:
 *      file.tables = [{ name, sheet, r1, c1, r2, c2, types: { Column: 'number' } }]
 *  Formulas can then say  Sales[Amount]  /  Sales[@Amount]  /  Sales[#All]  and  =SQL("select ... from Sales").
 *
 *  Pure logic is testable in node (tests/tables.test.js); dialogs are added in the browser only.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./formula.js'));
    else {
        const KS = (root.KS = root.KS || {});
        KS.tables = factory(root.KSFormula);
        KS.tables.initUI(KS);
    }
})(typeof self !== 'undefined' ? self : this, function (F) {
    'use strict';

    const api = {
        host: null,           // () => file object | null   (set by the workspace)
        onChange: null,       // called after every change (autosave, re-evaluation)
        otherNames: null      // (name) => true when a named range already uses it
    };

    const lower = (s) => String(s).toLowerCase();
    const entriesOf = (create) => {
        const f = api.host && api.host();
        if (!f) return null;
        if (!Array.isArray(f.tables)) { if (!create) return null; f.tables = []; }
        return f.tables;
    };
    const changed = () => { if (api.onChange) api.onChange(); };

    api.list = () => (entriesOf(false) || []).slice().sort((a, b) => (lower(a.name) < lower(b.name) ? -1 : 1));
    api.all = () => entriesOf(false) || [];
    api.hasAny = () => { const l = entriesOf(false); return !!(l && l.length); };
    api.find = (name) => { const l = lower(name); return (entriesOf(false) || []).find((t) => lower(t.name) === l) || null; };

    /** Table that contains the cell, or null. `sheet` is a sheet name. */
    api.at = (sheet, row, col) => (entriesOf(false) || []).find((t) => t.sheet === sheet && row >= t.r1 && row <= t.r2 && col >= t.c1 && col <= t.c2) || null;

    /** '' when the name can be used, otherwise a message for the user. */
    api.validateName = (name, except) => {
        name = String(name == null ? '' : name).trim();
        if (!name) return 'Enter a name.';
        if (name.length > 64) return 'Use at most 64 characters.';
        if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) return 'Use letters, numbers, underscores and dots, and start with a letter or underscore.';
        if (/^[A-Za-z]{1,3}\d+$/.test(name) || /^[RrCc]$/.test(name) || /^(true|false)$/i.test(name)) return 'That name looks like a cell reference or a keyword.';
        if (F.FUNCS[name.toUpperCase()]) return 'That is the name of a function.';
        if (/^(select|from|where|join|group|order|limit)$/i.test(name)) return 'That is a SQL keyword.';
        const hit = api.find(name);
        if (hit && (!except || lower(except) !== lower(name))) return 'A table called "' + hit.name + '" already exists.';
        if (api.otherNames && api.otherNames(name)) return 'A named range called "' + name + '" already exists.';
        return '';
    };

    /** '' when `headers` can be the column names of a table. */
    api.validateHeaders = (headers) => {
        const seen = new Set();
        for (let i = 0; i < headers.length; i++) {
            const h = headers[i] == null ? '' : String(headers[i]).trim();
            if (!h) return 'Every column in the first row needs a name (column ' + (F.indexToCol(i)) + ' is empty).';
            if (/[\[\]#']/.test(h)) return 'Column names cannot contain [ ] # or \'. Rename "' + h + '".';
            const l = h.toLowerCase();
            if (seen.has(l)) return 'Column names must be different - "' + h + '" appears twice.';
            seen.add(l);
        }
        return '';
    };

    const overlaps = (a, b) => a.sheet === b.sheet && a.r1 <= b.r2 && b.r1 <= a.r2 && a.c1 <= b.c2 && b.c1 <= a.c2;

    const normalize = (spec) => {
        const t = {
            name: String(spec.name || '').trim(), sheet: spec.sheet,
            r1: Math.min(spec.r1, spec.r2), c1: Math.min(spec.c1, spec.c2),
            r2: Math.max(spec.r1, spec.r2), c2: Math.max(spec.c1, spec.c2),
            types: spec.types ? Object.assign({}, spec.types) : {}
        };
        if (t.r2 < t.r1 + 1) t.r2 = t.r1 + 1;                  // header + at least one data row
        return t;
    };

    /** '' when `spec` could be created (nothing is changed). */
    api.validateSpec = (spec) => {
        const t = normalize(spec);
        const err = api.validateName(t.name);
        if (err) return err;
        for (const o of entriesOf(false) || []) {
            if (overlaps(o, t)) return 'That area overlaps the table "' + o.name + '". A cell can belong to one table only - open Tables... and remove "' + o.name + '" first, or select different cells.';
        }
        return '';
    };

    /** Create. spec = { name, sheet, r1, c1, r2, c2 }. Returns '' or an error message. */
    api.create = (spec) => {
        const err = api.validateSpec(spec);
        if (err) return err;
        const list = entriesOf(true);
        if (!list) return 'No file is open.';
        list.push(normalize(spec));
        changed();
        return '';
    };

    api.remove = (name) => {
        const list = entriesOf(false);
        if (!list) return false;
        const i = list.findIndex((t) => lower(t.name) === lower(name));
        if (i < 0) return false;
        list.splice(i, 1);
        changed();
        return true;
    };

    /** Renames the table itself; api.onRename(old, new) lets the workspace rewrite formulas. */
    api.rename = (oldName, newName) => {
        const t = api.find(oldName);
        if (!t) return 'No such table.';
        newName = String(newName).trim();
        const err = api.validateName(newName, oldName);
        if (err) return err;
        const old = t.name;
        t.name = newName;
        if (api.onRename) api.onRename(old, newName);
        changed();
        return '';
    };

    api.setType = (name, column, type) => {
        const t = api.find(name);
        if (!t) return false;
        t.types = t.types || {};
        if (!type || type === 'auto') delete t.types[column]; else t.types[column] = type;
        changed();
        return true;
    };

    /** A sheet was renamed. */
    api.renameSheet = (oldName, newName) => {
        let any = false;
        for (const t of entriesOf(false) || []) if (t.sheet === oldName) { t.sheet = newName; any = true; }
        if (any) changed();
        return any;
    };

    /**
     * Rows / columns were inserted or deleted on `sheet` (same arguments as Spreadsheet._restructure).
     * Inserting inside a table grows it; deleting its header row (or all its columns) removes it.
     */
    api.restructure = (sheet, axis, op, at, count) => {
        const list = entriesOf(false);
        if (!list || !list.length) return false;
        const lo = axis === 'row' ? 'r1' : 'c1', hi = axis === 'row' ? 'r2' : 'c2';
        let any = false;
        for (let i = list.length - 1; i >= 0; i--) {
            const t = list[i];
            if (t.sheet !== sheet) continue;
            const a = t[lo], b = t[hi];
            let na = a, nb = b;
            if (op === 'insert') {
                if (at <= a) { na = a + count; nb = b + count; }
                else if (at <= b) nb = b + count;               // inside the table (not above its first line)
            } else {
                const end = at + count - 1;
                if (axis === 'row' && at <= a && a <= end) { list.splice(i, 1); any = true; continue; }       // header row deleted
                na = a < at ? a : (a > end ? a - count : at);
                nb = b < at ? b : (b > end ? b - count : at - 1);
                if (axis === 'col' && nb < na) { list.splice(i, 1); any = true; continue; }
                if (axis === 'row' && nb < na + 1) nb = na + 1;                                              // always one data row
            }
            if (na !== a || nb !== b) { t[lo] = na; t[hi] = nb; any = true; }
        }
        if (any) changed();
        return any;
    };

    /**
     * The user typed into the first cell below a table: the table grows by one row.
     * `sheet` is the Spreadsheet; the new row inherits the cell styles of the row above (number formats).
     */
    api.grow = (sheet, row, col) => {
        const list = entriesOf(false);
        if (!list || !list.length || sheet.sheetName == null) return false;
        for (const t of list) {
            if (t.sheet !== sheet.sheetName || row !== t.r2 + 1 || col < t.c1 || col > t.c2) continue;
            // only when the row below is otherwise part of this table's vertical neighbourhood (the cell above is filled)
            t.r2 = row;
            for (let c = t.c1; c <= t.c2; c++) {
                const above = sheet.styles[sheet.getCellId(row - 1, c)], here = sheet.getCellId(row, c);
                if (above && !sheet.styles[here]) sheet.styles[here] = Object.assign({}, above);
            }
            return true;
        }
        return false;
    };

    api.snapshot = () => { const l = entriesOf(false); return l && l.length ? JSON.stringify(l) : ''; };
    api.restore = (str) => {
        const f = api.host && api.host();
        if (!f) return;
        f.tables = str ? JSON.parse(str) : [];
        changed();
    };

    /** Absolute reference of a table's data rows, e.g. Sheet1!$A$2:$C$20 */
    api.dataRef = (t) => F.formatRef({
        sheet: t.sheet, isRange: true, wholeCol: false, ac1: true, ar1: true, ac2: true, ar2: true,
        c1: t.c1, r1: t.r1 + 1, c2: t.c2, r2: t.r2
    });

    /** Expands a single selected cell to the block of filled cells around it. `filled(r, c)` -> bool. */
    api.detectBlock = (r, c, filled, limit = 5000) => {
        let r1 = r, r2 = r, c1 = c, c2 = c;
        if (!filled(r, c)) return null;
        let grew = true;
        let guard = 0;
        while (grew && guard++ < limit) {
            grew = false;
            if (c1 > 0 && (() => { for (let rr = r1; rr <= r2; rr++) if (filled(rr, c1 - 1)) return true; return false; })()) { c1--; grew = true; }
            if ((() => { for (let rr = r1; rr <= r2; rr++) if (filled(rr, c2 + 1)) return true; return false; })()) { c2++; grew = true; }
            if (r1 > 0 && (() => { for (let cc = c1; cc <= c2; cc++) if (filled(r1 - 1, cc)) return true; return false; })()) { r1--; grew = true; }
            if ((() => { for (let cc = c1; cc <= c2; cc++) if (filled(r2 + 1, cc)) return true; return false; })()) { r2++; grew = true; }
        }
        return { r1, c1, r2, c2 };
    };

    /* ---------------------------------------------------------------- browser UI */
    api.initUI = function (KS) {
        if (typeof document === 'undefined') return;
        const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
        const TYPE_LABELS = { auto: 'Automatic', text: 'Text', number: 'Number', percent: 'Percent', currency: 'Currency', date: 'Date' };

        api.otherNames = (n) => !!(KS.names && KS.names.find(n));
        if (KS.names) KS.names.reserved = (n) => !!api.find(n);
        api.onChange = () => {
            if (KS.changed) KS.changed();
            const s = KS.sheet;
            if (s) { s._invalidate(); s.draw(); s.updateSelectionVisuals(); }
        };

        const headersOf = (sheet, t) => {
            const out = [];
            for (let c = t.c1; c <= t.c2; c++) {
                const v = sheet.cellValue(t.sheet, t.r1, c);
                out.push(v == null ? '' : String(v));
            }
            return out;
        };

        const withSelection = (sheet, r1, c1, r2, c2, fn) => {
            const keep = { ranges: sheet.ranges, active: sheet.activeRangeIndex, focus: sheet.focus };
            sheet.ranges = [{ anchor: { row: r1, col: c1 }, focus: { row: r2, col: c2 } }];
            sheet.activeRangeIndex = 0;
            try { fn(); } finally { sheet.ranges = keep.ranges; sheet.activeRangeIndex = keep.active; sheet.focus = keep.focus; }
        };

        /** Turn the selection (or the block around the active cell) into a table. */
        api.createFromSelection = async (sheet) => {
            if (!sheet || !sheet.ranges.length) return;
            const rg = sheet.ranges[sheet.activeRangeIndex];
            let r1 = Math.min(rg.anchor.row, rg.focus.row), r2 = Math.max(rg.anchor.row, rg.focus.row);
            let c1 = Math.min(rg.anchor.col, rg.focus.col), c2 = Math.max(rg.anchor.col, rg.focus.col);
            if (r1 === r2 && c1 === c2) {
                const filled = (r, c) => { const v = sheet.data[sheet.getCellId(r, c)]; return v !== undefined && v !== ''; };
                const b = api.detectBlock(r1, c1, filled);
                if (!b) { await KS.dialog.alert({ title: 'Create table', message: 'Select the cells of the table first - the first row should hold the column names.' }); return; }
                ({ r1, c1, r2, c2 } = b);
            }
            const probe = { sheet: sheet.sheetName, r1, c1, r2, c2 };
            const headers = headersOf(sheet, probe);
            const bad = api.validateHeaders(headers);
            if (bad) { await KS.dialog.alert({ title: 'Create table', message: bad }); return; }
            let n = 1;
            while (api.find('Table' + n) || (KS.names && KS.names.find('Table' + n))) n++;
            const name = await KS.dialog.prompt({
                title: 'Create table',
                label: 'Name for the table (' + headers.length + ' columns, ' + Math.max(1, r2 - r1) + ' rows; the first row holds the column names)',
                confirmText: 'Create',
                value: 'Table' + n,
                validate: (v) => api.validateName(v)
            });
            if (!name) return;
            const spec = { name, sheet: sheet.sheetName, r1, c1, r2, c2 };
            const msg = api.validateSpec(spec);
            if (msg) { await KS.dialog.alert({ title: 'Create table', message: msg }); return; }
            // one undo step for both: styling the header opens the step (and remembers "no table yet"), then the table is added
            withSelection(sheet, r1, c1, r1, c2, () => sheet.applyStyle({ bold: true, bgColor: '#dbe4f5', textColor: '#1b2a41' }));
            api.create(spec);
        };

        /** Applies a column type as a number format to the data cells of that column. */
        const step = (sheet) => { if (sheet && sheet.saveSnapshot) sheet.saveSnapshot(); };
        const applyType = (sheet, t, colName, type) => {
            const c = t.c1 + headersOf(sheet, t).findIndex((h) => lower(h) === lower(colName));
            if (c < t.c1) return;
            const fmt = { auto: null, text: 'text', number: 'number', percent: 'percent', currency: 'currency', date: 'date' }[type];
            if (fmt === undefined) return;
            if (sheet.sheetName === t.sheet) withSelection(sheet, t.r1 + 1, c, t.r2, c, () => sheet.applyStyle({ numberFormat: fmt }));   // opens the undo step
            else step(sheet);
            api.setType(t.name, colName, type);
        };

        const jump = (sheet, t, goToSheet) => {
            if (t.sheet !== sheet.sheetName && !(goToSheet && goToSheet(t.sheet))) return;
            sheet.selectCell(t.r1, t.c1);
            sheet.selectCell(t.r2, t.c2, true, false);
        };

        /** Rewrites Old[ -> New[ in every formula of the file. */
        api.onRename = (oldName, newName) => {
            const f = api.host && api.host();
            if (!f || !f.sheets) return;
            const esc = oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const re = new RegExp('(^|[^A-Za-z0-9_.])' + esc + '(?=\\[)', 'gi');
            for (const s of f.sheets) {
                const d = (KS.sheet && s.name === KS.sheet.sheetName) ? KS.sheet.data : s.data;
                if (!d) continue;
                for (const id in d) {
                    const raw = d[id];
                    if (typeof raw === 'string' && raw.charCodeAt(0) === 61 && raw.indexOf('[') > 0) d[id] = raw.replace(re, '$1' + newName);
                }
            }
        };

        api.manage = (sheet, goToSheet) => KS.dialog.custom((box, dlg) => {
            box.classList.add('kn-box');
            box.appendChild(el('div', 'kd-title', 'Tables'));
            const list = el('div', 'kn-list');
            const detail = el('div', 'kt-detail');
            const err = el('div', 'kd-error'); err.setAttribute('role', 'alert');
            const done = el('div', 'kd-actions');
            const newBtn = el('button', 'kd-btn', 'New from selection'); newBtn.type = 'button';
            const closeBtn = el('button', 'kd-btn kd-primary', 'Done'); closeBtn.type = 'button';
            done.append(newBtn, closeBtn);
            box.append(list, detail, err, done);

            let current = null;
            const renderDetail = () => {
                detail.textContent = '';
                const t = current && api.find(current);
                if (!t) return;
                const head = el('div', 'kt-head');
                const nameIn = el('input', 'kd-input'); nameIn.value = t.name; nameIn.spellcheck = false; nameIn.setAttribute('aria-label', 'Table name');
                const rename = el('button', 'kd-btn', 'Rename'); rename.type = 'button';
                const go = el('button', 'kd-btn', 'Go to'); go.type = 'button';
                const del = el('button', 'kd-btn kd-danger', 'Delete table'); del.type = 'button'; del.title = 'Removes the table definition only - the cells and their values stay';
                head.append(nameIn, rename, go, del);
                detail.appendChild(head);
                detail.appendChild(el('div', 'kt-info', t.sheet + '!' + F.indexToCol(t.c1) + (t.r1 + 1) + ':' + F.indexToCol(t.c2) + (t.r2 + 1) + ' - use ' + t.name + '[Column] in formulas, or =SQL("select * from ' + t.name + '")'));
                const cols = el('div', 'kt-cols');
                for (const h of headersOf(sheet, t)) {
                    const row = el('div', 'kt-col');
                    row.appendChild(el('span', 'kt-col-name', h));
                    const sel = el('select', 'kd-input kt-type'); sel.setAttribute('aria-label', 'Type of ' + h);
                    for (const k of Object.keys(TYPE_LABELS)) { const o = el('option', null, TYPE_LABELS[k]); o.value = k; sel.appendChild(o); }
                    sel.value = (t.types && t.types[h]) || 'auto';
                    sel.addEventListener('change', () => { applyType(sheet, t, h, sel.value); });
                    row.appendChild(sel);
                    cols.appendChild(row);
                }
                detail.appendChild(cols);
                rename.addEventListener('click', () => { if (!api.validateName(nameIn.value, t.name)) sheet.saveSnapshot('full'); const m = api.rename(t.name, nameIn.value); err.textContent = m; if (!m) { current = nameIn.value.trim(); render(); } });
                go.addEventListener('click', () => { dlg.close(undefined); jump(sheet, t, goToSheet); });
                del.addEventListener('click', () => { step(sheet); api.remove(t.name); current = null; err.textContent = ''; render(); });
            };
            const render = () => {
                list.textContent = '';
                const items = api.list();
                if (!items.length) list.appendChild(el('div', 'kn-empty', 'No tables yet. Select cells (first row = column names) and press New from selection.'));
                for (const t of items) {
                    const row = el('div', 'kn-row' + (current && lower(current) === lower(t.name) ? ' is-editing' : ''));
                    row.append(el('span', 'kn-name', t.name), el('span', 'kn-ref', t.sheet + '!' + F.indexToCol(t.c1) + (t.r1 + 1) + ':' + F.indexToCol(t.c2) + (t.r2 + 1)));
                    row.addEventListener('click', () => { current = t.name; err.textContent = ''; render(); });
                    list.appendChild(row);
                }
                renderDetail();
            };
            newBtn.addEventListener('click', async () => { dlg.close(undefined); await api.createFromSelection(sheet); });
            closeBtn.addEventListener('click', () => dlg.close(undefined));
            render();
            return { cancelValue: undefined, onEnter: () => {}, focus: () => closeBtn.focus() };
        });
    };

    return api;
});
