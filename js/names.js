/* =====================================================================
 *  KAM Sheets - named ranges
 *  A name stands for a reference or any formula expression ("Sheet1!$B$2:$B$100", "0.23").
 *  Names belong to a file (file.names = [{ name, ref }]) and work in every sheet of it.
 *
 *  Pure logic is testable in node (tests/names.test.js); the dialogs / name box are added in the browser only.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./formula.js'));
    else {
        const KS = (root.KS = root.KS || {});
        KS.names = factory(root.KSFormula);
        KS.names.initUI(KS);
    }
})(typeof self !== 'undefined' ? self : this, function (F) {
    'use strict';

    const api = {
        host: null,          // () => file object | null   (set by the workspace)
        onChange: null,      // called after every change (autosave, re-evaluation)
        reserved: null       // (name) => true when something else (a table) already uses the name
    };

    const lower = (s) => String(s).toLowerCase();
    const entriesOf = (create) => {
        const f = api.host && api.host();
        if (!f) return null;
        if (!Array.isArray(f.names)) { if (!create) return null; f.names = []; }
        return f.names;
    };
    const changed = () => { if (api.onChange) api.onChange(); };

    const stripEq = (s) => String(s == null ? '' : s).trim().replace(/^=/, '').trim();

    api.list = () => (entriesOf(false) || []).slice().sort((a, b) => lower(a.name) < lower(b.name) ? -1 : 1);
    api.find = (name) => { const l = lower(name); return (entriesOf(false) || []).find((e) => lower(e.name) === l) || null; };
    api.get = (name) => { const e = api.find(name); return e ? e.ref : undefined; };

    /** '' when the name can be used, otherwise a message for the user. `except` = the name being edited. */
    api.validateName = (name, except) => {
        name = String(name == null ? '' : name).trim();
        if (!name) return 'Enter a name.';
        if (name.length > 64) return 'Use at most 64 characters.';
        if (!/^[A-Za-z_][A-Za-z0-9_.]*$/.test(name)) return 'Use letters, numbers, underscores and dots, and start with a letter or underscore.';
        if (/^[A-Za-z]{1,3}\d+$/.test(name) || /^[RrCc]$/.test(name) || /^(true|false)$/i.test(name)) return 'That name looks like a cell reference or a keyword.';
        if (F.FUNCS[name.toUpperCase()]) return 'That is the name of a function.';
        const hit = api.find(name);
        if (hit && (!except || lower(except) !== lower(name))) return 'A named range called "' + hit.name + '" already exists.';
        if (api.reserved && api.reserved(name)) return 'A table called "' + name + '" already exists.';
        return '';
    };

    const nameNodes = (ast, out = []) => {
        if (!ast || typeof ast !== 'object') return out;
        if (ast.t === 'name') out.push(lower(ast.v));
        if (ast.a) nameNodes(ast.a, out);
        if (ast.b) nameNodes(ast.b, out);
        if (ast.args) ast.args.forEach((x) => nameNodes(x, out));
        return out;
    };

    /** '' when `ref` is a usable definition for `name`. */
    api.validateRef = (ref, name) => {
        const text = stripEq(ref);
        if (!text) return 'Enter what the name refers to, e.g. Sheet1!$A$1:$A$20 or 0.23.';
        const c = F.compile(text);
        if (c.error) return 'That is not a valid reference or formula.';
        // a name must not (directly or through other names) refer to itself
        const seen = new Set();
        const walk = (ast, depth) => {
            for (const n of nameNodes(ast)) {
                if (name && n === lower(name)) return true;
                if (seen.has(n) || depth > 8) continue;
                seen.add(n);
                const e = api.find(n);
                if (e) { const cc = F.compile(stripEq(e.ref)); if (cc.ast && walk(cc.ast, depth + 1)) return true; }
            }
            return false;
        };
        if (walk(c.ast, 0)) return 'A name cannot refer to itself.';
        return '';
    };

    /** Create or update. Returns '' on success, otherwise the error message. */
    api.set = (name, ref, previousName) => {
        name = String(name).trim();
        const err = api.validateName(name, previousName || null) || api.validateRef(ref, name);
        if (err) return err;
        const list = entriesOf(true);
        if (!list) return 'No file is open.';
        const prev = previousName ? api.find(previousName) : null;
        if (prev) { prev.name = name; prev.ref = stripEq(ref); }
        else list.push({ name, ref: stripEq(ref) });
        changed();
        return '';
    };

    api.remove = (name) => {
        const list = entriesOf(false);
        if (!list) return false;
        const i = list.findIndex((e) => lower(e.name) === lower(name));
        if (i < 0) return false;
        list.splice(i, 1);
        changed();
        return true;
    };

    /** Rewrite every definition (structural edits, renamed sheets). fn(ref) -> new ref. */
    api.rewrite = (fn) => {
        const list = entriesOf(false);
        if (!list || !list.length) return false;
        let any = false;
        for (const e of list) {
            const nr = fn(e.ref);
            if (nr !== e.ref) { e.ref = nr; any = true; }
        }
        if (any) changed();
        return any;
    };

    /** Used by undo of structural edits, which move the cells names point at. */
    api.snapshot = () => { const l = entriesOf(false); return l && l.length ? JSON.stringify(l) : ''; };
    api.restore = (str) => {
        const f = api.host && api.host();
        if (!f) return;
        f.names = str ? JSON.parse(str) : [];
        changed();
    };

    api.matching = (prefix, limit = 6) => {
        const p = lower(prefix || '');
        if (!p) return [];
        return api.list().filter((e) => lower(e.name).startsWith(p)).slice(0, limit);
    };

    /** Absolute reference text, e.g. Sheet1!$A$1:$B$5 */
    api.refText = (sheetName, r1, c1, r2, c2) => F.formatRef({
        sheet: sheetName || null, isRange: !(r1 === r2 && c1 === c2), wholeCol: false,
        ac1: true, ar1: true, ac2: true, ar2: true,
        c1: Math.min(c1, c2), r1: Math.min(r1, r2), c2: Math.max(c1, c2), r2: Math.max(r1, r2)
    });

    /** Name whose definition is exactly this rectangle (shown in the name box instead of A1:B5). */
    api.nameFor = (sheetName, r1, c1, r2, c2) => {
        const list = entriesOf(false);
        if (!list || !list.length) return null;
        const want = api.refText(sheetName, r1, c1, r2, c2);
        const e = list.find((x) => stripEq(x.ref).replace(/\s+/g, '') === want);
        return e ? e.name : null;
    };

    /** {sheet, r1, c1, r2, c2} when the name is a plain reference, otherwise null. */
    api.target = (name) => {
        const ref = api.get(name);
        if (ref === undefined) return null;
        const c = F.compile(stripEq(ref));
        if (!c.ast || (c.ast.t !== 'ref' && c.ast.t !== 'range')) return null;
        const a = c.ast;
        return { sheet: a.sheet || null, r1: Math.min(a.r1, a.r2 === undefined ? a.r1 : a.r2), c1: Math.min(a.c1, a.c2 === undefined ? a.c1 : a.c2),
            r2: Math.max(a.r1, a.r2 === undefined ? a.r1 : a.r2), c2: Math.max(a.c1, a.c2 === undefined ? a.c1 : a.c2) };
    };

    api.stripEq = stripEq;

    /* ---------------------------------------------------------------- browser UI */
    api.initUI = function (KS) {
        if (typeof document === 'undefined') return;
        const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

        api.onChange = () => {
            if (KS.changed) KS.changed();
            const s = KS.sheet;
            if (s) { s._invalidate(); s.draw(); s.updateSelectionVisuals(); }
        };

        /** Name the current selection (prompt). */
        api.define = async (sheet) => {
            if (!sheet || !sheet.ranges.length) return;
            const r = sheet.ranges[sheet.activeRangeIndex];
            const ref = api.refText(sheet.sheetName, r.anchor.row, r.anchor.col, r.focus.row, r.focus.col);
            const name = await KS.dialog.prompt({
                title: 'Define named range',
                label: 'Name for ' + ref.replace(/\$/g, ''),
                confirmText: 'Save',
                placeholder: 'e.g. Sales',
                validate: (v) => api.validateName(v)
            });
            if (name) api.set(name, ref);
        };

        /** The manager: list, edit, delete. */
        api.manage = (sheet) => KS.dialog.custom((box, dlg) => {
            box.classList.add('kn-box');
            box.appendChild(el('div', 'kd-title', 'Named ranges'));
            const list = el('div', 'kn-list');
            const form = el('div', 'kn-form');
            const nameIn = el('input', 'kd-input'); nameIn.placeholder = 'Name'; nameIn.spellcheck = false; nameIn.autocomplete = 'off';
            const refIn = el('input', 'kd-input'); refIn.placeholder = 'Refers to, e.g. Sheet1!$A$1:$A$20 or 0.23'; refIn.spellcheck = false; refIn.autocomplete = 'off';
            const err = el('div', 'kd-error'); err.setAttribute('role', 'alert');
            const save = el('button', 'kd-btn kd-primary', 'Add'); save.type = 'button';
            const useSel = el('button', 'kd-btn', 'Use selection'); useSel.type = 'button';
            const actions = el('div', 'kn-form-actions'); actions.append(useSel, save);
            form.append(nameIn, refIn, err, actions);
            const done = el('div', 'kd-actions');
            const closeBtn = el('button', 'kd-btn', 'Done'); closeBtn.type = 'button';
            done.appendChild(closeBtn);
            box.append(list, form, done);

            let editing = null;
            const reset = () => { editing = null; nameIn.value = ''; refIn.value = ''; err.textContent = ''; save.textContent = 'Add'; };
            const render = () => {
                list.textContent = '';
                const items = api.list();
                if (!items.length) list.appendChild(el('div', 'kn-empty', 'No named ranges yet. Select cells and use Define named range, or add one below.'));
                for (const e of items) {
                    const row = el('div', 'kn-row' + (editing && lower(editing) === lower(e.name) ? ' is-editing' : ''));
                    row.append(el('span', 'kn-name', e.name), el('span', 'kn-ref', e.ref));
                    const del = el('button', 'kn-del', '×'); del.type = 'button'; del.title = 'Delete'; del.setAttribute('aria-label', 'Delete ' + e.name);
                    del.addEventListener('click', (ev) => { ev.stopPropagation(); api.remove(e.name); if (editing && lower(editing) === lower(e.name)) reset(); render(); });
                    row.appendChild(del);
                    row.addEventListener('click', () => { editing = e.name; nameIn.value = e.name; refIn.value = e.ref; err.textContent = ''; save.textContent = 'Save'; render(); nameIn.focus(); });
                    list.appendChild(row);
                }
            };
            const commit = () => {
                const msg = api.set(nameIn.value, refIn.value, editing);
                if (msg) { err.textContent = msg; return; }
                reset(); render(); nameIn.focus();
            };
            save.addEventListener('click', commit);
            useSel.addEventListener('click', () => {
                if (!sheet || !sheet.ranges.length) return;
                const r = sheet.ranges[sheet.activeRangeIndex];
                refIn.value = api.refText(sheet.sheetName, r.anchor.row, r.anchor.col, r.focus.row, r.focus.col);
            });
            closeBtn.addEventListener('click', () => dlg.close(undefined));
            render();
            return { cancelValue: undefined, onEnter: commit, focus: () => nameIn.focus() };
        });

        /** Turns the .cell-ref element into a name box: jump to a cell / range / name, or name the selection. */
        api.bindNameBox = (input, sheet, goToSheet) => {
            if (!input) return;
            const pop = el('div', 'names-pop hidden');
            input.parentNode.appendChild(pop);
            let committing = false;

            const showList = () => {
                const q = lower(input.value);
                const items = api.list().filter((e) => !q || lower(e.name).includes(q));
                pop.textContent = '';
                if (!items.length) { pop.classList.add('hidden'); return; }
                for (const e of items) {
                    const row = el('div', 'names-pop-item');
                    row.append(el('span', 'np-name', e.name), el('span', 'np-ref', e.ref));
                    row.addEventListener('mousedown', (ev) => { ev.preventDefault(); input.value = e.name; commit(); });
                    pop.appendChild(row);
                }
                pop.classList.remove('hidden');
            };
            const hideList = () => pop.classList.add('hidden');
            const finish = () => { hideList(); sheet.canvas.focus(); sheet.updateSelectionVisuals(); };   // label is refreshed once the box has lost focus
            const restore = finish;

            const select = (t) => {
                if (t.sheet && t.sheet !== sheet.sheetName) {
                    if (goToSheet && goToSheet(t.sheet)) { /* switched */ } else { KS.dialog.alert({ title: 'Other sheet', message: 'That range is on sheet "' + t.sheet + '".' }); return false; }
                }
                const r2 = Math.min(t.r2 === Infinity ? sheet.rows - 1 : t.r2, sheet.rows - 1), c2 = Math.min(t.c2, sheet.cols - 1);
                sheet.selectCell(Math.min(t.r1, sheet.rows - 1), Math.min(t.c1, sheet.cols - 1));
                if (r2 !== t.r1 || c2 !== t.c1) sheet.selectCell(r2, c2, true, false);
                return true;
            };

            const commit = async () => {
                if (committing) return;
                committing = true;
                try {
                    const text = input.value.trim();
                    hideList();
                    if (!text) { restore(); return; }
                    const named = api.target(text);
                    if (api.find(text)) {
                        if (named) { if (select(named)) finish(); }
                        else { await KS.dialog.alert({ title: text, message: 'This name stands for: ' + api.get(text) }); restore(); }
                        return;
                    }
                    const c = F.compile(text);
                    if (c.ast && (c.ast.t === 'ref' || c.ast.t === 'range') && !c.ast.sheet) {
                        const a = c.ast;
                        select({ sheet: null, r1: Math.min(a.r1, a.r2), c1: Math.min(a.c1, a.c2), r2: Math.max(a.r1, a.r2), c2: Math.max(a.c1, a.c2) });
                        finish();
                        return;
                    }
                    const msg = api.validateName(text);
                    if (msg) { await KS.dialog.alert({ title: 'Cannot use "' + text + '"', message: msg }); restore(); return; }
                    const r = sheet.ranges[sheet.activeRangeIndex];
                    const set = api.set(text, api.refText(sheet.sheetName, r.anchor.row, r.anchor.col, r.focus.row, r.focus.col));
                    if (set) { await KS.dialog.alert({ title: 'Cannot use "' + text + '"', message: set }); restore(); return; }
                    finish();
                } finally { committing = false; }
            };

            input.addEventListener('focus', () => { input.select(); showList(); });
            input.addEventListener('input', showList);
            input.addEventListener('blur', () => { setTimeout(() => { if (document.activeElement !== input) { hideList(); if (!committing) sheet.updateSelectionVisuals(); } }, 120); });
            input.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (e.key === 'Enter') { e.preventDefault(); commit(); }
                else if (e.key === 'Escape') { e.preventDefault(); restore(); sheet.canvas.focus(); }
            });
        };
    };

    return api;
});
