/* =====================================================================
 *  KAM Sheets - data validation + conditional formatting (pure logic, testable in node: tests/rules.test.js)
 *
 *  validation = { r1,c1,r2,c2, type, op, v1, v2, items, ref, blank, mode, msg }
 *      type  list | number | whole | date | length | custom
 *      op    between | notBetween | eq | ne | gt | lt | gte | lte
 *      list  items: ['a','b'] or ref: 'Sheet1!$A$1:$A$5' (or a name)
 *      mode  stop (reject) | warn (ask)        blank: true = empty cells are fine
 *  conditional format = { r1,c1,r2,c2, rule, fmt }
 *      rule  { type: cell|text|blank|nonblank|dup|unique|top|bottom|formula|scale, op, v1, v2, text, n, formula, colors:[..] }
 *      fmt   { bgColor, textColor, bold, italic, underline, strike }
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./formula.js'));
    else {
        const KS = (root.KS = root.KS || {});
        KS.rules = factory(root.KSFormula);
        KS.rules.initUI(KS);
    }
})(typeof self !== 'undefined' ? self : this, function (F) {
    'use strict';

    const api = {};
    const lower = (s) => String(s).toLowerCase();
    const isBlank = (v) => v === null || v === undefined || v === '';

    api.OPS = {
        between: 'between', notBetween: 'not between', eq: 'equal to', ne: 'not equal to',
        gt: 'greater than', lt: 'less than', gte: 'greater than or equal to', lte: 'less than or equal to'
    };

    const num = (v) => {
        if (typeof v === 'number') return v;
        if (typeof v === 'boolean' || isBlank(v)) return null;
        return F.numericString(String(v));
    };
    const dateVal = (v) => {
        const n = num(v);
        if (n !== null) return n;
        if (isBlank(v)) return null;
        const d = F.parseDateText(String(v).trim());
        return d;
    };

    function compare(op, x, a, b) {
        switch (op) {
            case 'between': return x >= Math.min(a, b) && x <= Math.max(a, b);
            case 'notBetween': return x < Math.min(a, b) || x > Math.max(a, b);
            case 'eq': return x === a;
            case 'ne': return x !== a;
            case 'gt': return x > a;
            case 'lt': return x < a;
            case 'gte': return x >= a;
            case 'lte': return x <= a;
        }
        return false;
    }

    /* ---------------------------------------------------------------- data validation */
    api.describe = (r) => {
        const op = api.OPS[r.op] || '';
        const range = r.op === 'between' || r.op === 'notBetween' ? ' ' + r.v1 + ' and ' + r.v2 : ' ' + r.v1;
        switch (r.type) {
            case 'list': return 'Choose one of the listed values.';
            case 'number': return 'Enter a number ' + op + range + '.';
            case 'whole': return 'Enter a whole number ' + op + range + '.';
            case 'date': return 'Enter a date ' + op + range + '.';
            case 'length': return 'Enter text whose length is ' + op + range + '.';
            case 'custom': return 'The value must satisfy the formula ' + r.v1 + '.';
        }
        return 'Invalid value.';
    };

    /**
     * '' when `text` (what the user typed) is allowed, otherwise the message to show.
     * env: { list(rule) -> [strings], formula(text) -> boolean }
     */
    api.check = (rule, text, env) => {
        const msg = rule.msg || api.describe(rule);
        if (isBlank(text)) return rule.blank === false ? msg : '';
        const t = String(text);
        const bounds = () => [rule.type === 'date' ? dateVal(rule.v1) : num(rule.v1), rule.type === 'date' ? dateVal(rule.v2) : num(rule.v2)];
        switch (rule.type) {
            case 'list': {
                const items = (env && env.list ? env.list(rule) : rule.items || []).map((x) => lower(String(x).trim()));
                return items.includes(lower(t.trim())) ? '' : msg;
            }
            case 'number': case 'whole': {
                const x = num(t);
                if (x === null) return msg;
                if (rule.type === 'whole' && !Number.isInteger(x)) return msg;
                const [a, b] = bounds();
                return a === null || compare(rule.op, x, a, b) ? '' : msg;
            }
            case 'date': {
                const x = dateVal(t);
                if (x === null) return msg;
                const [a, b] = bounds();
                return a === null || compare(rule.op, x, a, b) ? '' : msg;
            }
            case 'length': {
                const [a, b] = [num(rule.v1), num(rule.v2)];
                return a === null || compare(rule.op, t.length, a, b) ? '' : msg;
            }
            case 'custom':
                return env && env.formula ? (env.formula(rule.v1, t) ? '' : msg) : '';
        }
        return '';
    };

    /** Validation that covers the cell (the last one defined wins), or null. */
    api.validationAt = (list, row, col) => {
        for (let i = list.length - 1; i >= 0; i--) {
            const v = list[i];
            if (row >= v.r1 && row <= v.r2 && col >= v.c1 && col <= v.c2) return v;
        }
        return null;
    };

    /* ---------------------------------------------------------------- conditional formatting */
    const hex = (c) => {
        const m = /^#?([0-9a-f]{6})$/i.exec(String(c));
        if (!m) return [128, 128, 128];
        const n = parseInt(m[1], 16);
        return [n >> 16 & 255, n >> 8 & 255, n & 255];
    };
    const toHex = (a) => '#' + a.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');

    /** colors: [min, max] or [min, mid, max]; t in [0,1] */
    api.scaleColor = (colors, t) => {
        t = Math.max(0, Math.min(1, t));
        const cs = colors.map(hex);
        let a, b, u;
        if (cs.length === 3) { if (t < 0.5) { a = cs[0]; b = cs[1]; u = t * 2; } else { a = cs[1]; b = cs[2]; u = (t - 0.5) * 2; } }
        else { a = cs[0]; b = cs[cs.length - 1]; u = t; }
        return toHex(a.map((x, i) => x + (b[i] - x) * u));
    };

    const keyOf = (v) => (typeof v === 'string' ? 's:' + lower(v.trim()) : typeof v + ':' + v);

    /** Statistics a rule needs over the cells of its range. `values` = evaluated values (any order). */
    api.stats = (rule, values) => {
        const st = {};
        if (rule.type === 'dup' || rule.type === 'unique') {
            st.counts = new Map();
            for (const v of values) { if (isBlank(v)) continue; const k = keyOf(v); st.counts.set(k, (st.counts.get(k) || 0) + 1); }
        } else if (rule.type === 'top' || rule.type === 'bottom') {
            const nums = values.map(num).filter((x) => x !== null).sort((a, b) => a - b);
            const n = Math.max(1, Math.min(nums.length, Math.floor(Number(rule.n) || 10)));
            st.threshold = nums.length ? (rule.type === 'top' ? nums[nums.length - n] : nums[n - 1]) : null;
        } else if (rule.type === 'scale') {
            let min = Infinity, max = -Infinity;
            for (const v of values) { const x = num(v); if (x === null) continue; if (x < min) min = x; if (x > max) max = x; }
            st.min = min; st.max = max;
        }
        return st;
    };

    /** Does the rule apply to `value`? (formula and scale rules are handled by the caller) */
    api.matches = (rule, value, st) => {
        const v = value instanceof F.CellError ? null : value;
        switch (rule.type) {
            case 'blank': return isBlank(v);
            case 'nonblank': return !isBlank(v);
            case 'dup': return !isBlank(v) && st && st.counts.get(keyOf(v)) > 1;
            case 'unique': return !isBlank(v) && st && st.counts.get(keyOf(v)) === 1;
            case 'top': { const x = num(v); return x !== null && st && st.threshold !== null && x >= st.threshold; }
            case 'bottom': { const x = num(v); return x !== null && st && st.threshold !== null && x <= st.threshold; }
            case 'text': {
                if (isBlank(v)) return false;
                const s = lower(String(v)), q = lower(rule.text == null ? '' : rule.text);
                switch (rule.op) {
                    case 'contains': return s.includes(q);
                    case 'notContains': return !s.includes(q);
                    case 'begins': return s.startsWith(q);
                    case 'ends': return s.endsWith(q);
                    case 'eq': return s === q;
                }
                return false;
            }
            case 'cell': {
                if (isBlank(v)) return false;
                const a = num(rule.v1), b = num(rule.v2);
                const x = num(v);
                const range = rule.op === 'between' || rule.op === 'notBetween';
                if (a !== null && (!range || b !== null)) {                // numeric rule: text cells never match (except "not equal")
                    if (x === null) return rule.op === 'ne';
                    return compare(rule.op, x, a, b);
                }
                if (range) return false;
                return compare(rule.op, lower(String(v)), lower(String(rule.v1 == null ? '' : rule.v1)), '');   // text compare
            }
        }
        return false;
    };

    api.RULE_LABELS = {
        cell: 'Cell value', text: 'Text', blank: 'Is empty', nonblank: 'Is not empty', dup: 'Duplicate values', unique: 'Unique values',
        top: 'Top N', bottom: 'Bottom N', formula: 'Custom formula', scale: 'Colour scale'
    };

    /** Formula typed for the top-left cell of the range, moved to cell (dr, dc) away: relative references shift. */
    api.shiftFormula = (formula, dr, dc) => {
        const src = formula[0] === '=' ? formula : '=' + formula;
        return dr || dc ? F.shiftRefs(src, dr, dc) : src;
    };

    /**
     * Rows / columns inserted or deleted: moves the ranges of validations / formats. Rules that lose all their cells are removed.
     * Returns a new list (the input is left alone).
     */
    api.restructure = (list, axis, op, at, count) => {
        const lo = axis === 'row' ? 'r1' : 'c1', hi = axis === 'row' ? 'r2' : 'c2';
        const out = [];
        for (const item of list) {
            const a = item[lo], b = item[hi];
            let na, nb;
            if (op === 'insert') { na = a >= at ? a + count : a; nb = b >= at ? b + count : b; }
            else {
                const end = at + count - 1;
                na = a < at ? a : (a > end ? a - count : at);
                nb = b < at ? b : (b > end ? b - count : at - 1);
                if (nb < na) continue;
            }
            out.push(Object.assign({}, item, { [lo]: na, [hi]: nb }));
        }
        return out;
    };

    /** The list without the cells of the rectangle: rules that stick out of it keep their remaining pieces. */
    api.subtract = (list, r1, c1, r2, c2) => {
        const out = [];
        for (const it of list) {
            if (it.r2 < r1 || it.r1 > r2 || it.c2 < c1 || it.c1 > c2) { out.push(it); continue; }
            const piece = (a) => out.push(Object.assign({}, it, a));
            if (it.r1 < r1) piece({ r2: r1 - 1 });
            if (it.r2 > r2) piece({ r1: r2 + 1 });
            const top = Math.max(it.r1, r1), bot = Math.min(it.r2, r2);
            if (it.c1 < c1) piece({ r1: top, r2: bot, c2: c1 - 1 });
            if (it.c2 > c2) piece({ r1: top, r2: bot, c1: c2 + 1 });
        }
        return out;
    };

    const MAXROW = 1048575, MAXCOL = 16383;
    api.MAXROW = MAXROW; api.MAXCOL = MAXCOL;

    /** "B2:D9", "A:A", "3:5", "C4" -> { r1, c1, r2, c2 } (0-based) or null. */
    api.parseRange = (text) => {
        const t = String(text).replace(/\$/g, '').trim().toUpperCase();
        let m;
        const col = (x) => F.colToIndex(x);
        if ((m = /^([A-Z]{1,3})(\d+)(?::([A-Z]{1,3})(\d+))?$/.exec(t))) {
            const r1 = +m[2] - 1, c1 = col(m[1]), r2 = m[4] ? +m[4] - 1 : r1, c2 = m[3] ? col(m[3]) : c1;
            if (r1 < 0 || r2 < 0) return null;
            return { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
        }
        if ((m = /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(t))) return { r1: 0, r2: MAXROW, c1: Math.min(col(m[1]), col(m[2])), c2: Math.max(col(m[1]), col(m[2])) };
        if ((m = /^(\d+):(\d+)$/.exec(t))) return { c1: 0, c2: MAXCOL, r1: Math.min(+m[1], +m[2]) - 1, r2: Math.max(+m[1], +m[2]) - 1 };
        return null;
    };

    api.formatRange = (r) => {
        const a = (c, rw) => F.indexToCol(c) + (rw + 1);
        if (r.r1 === 0 && r.r2 >= MAXROW) return F.indexToCol(r.c1) + ':' + F.indexToCol(r.c2);
        if (r.c1 === 0 && r.c2 >= MAXCOL) return (r.r1 + 1) + ':' + (r.r2 + 1);
        return r.r1 === r.r2 && r.c1 === r.c2 ? a(r.c1, r.r1) : a(r.c1, r.r1) + ':' + a(r.c2, r.r2);
    };

    /** One-line description of a conditional format rule. */
    api.ruleSummary = (rule) => {
        const q = (v) => (v === undefined || v === null || v === '' ? '…' : v);
        switch (rule.type) {
            case 'cell': return 'Cell is ' + (api.OPS[rule.op] || '') + ' ' + q(rule.v1) + (rule.op === 'between' || rule.op === 'notBetween' ? ' and ' + q(rule.v2) : '');
            case 'text': return 'Text ' + ({ contains: 'contains', notContains: 'does not contain', begins: 'begins with', ends: 'ends with', eq: 'is exactly' }[rule.op] || '') + ' "' + (rule.text || '') + '"';
            case 'top': return 'Top ' + (rule.n || 10) + ' values';
            case 'bottom': return 'Bottom ' + (rule.n || 10) + ' values';
            case 'formula': return 'Formula ' + (rule.formula || '');
            case 'scale': return 'Colour scale';
        }
        return api.RULE_LABELS[rule.type] || rule.type;
    };

    /* ---------------------------------------------------------------- browser UI */
    api.initUI = function (KS) {
        if (typeof document === 'undefined') return;
        const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
        const sheet = () => KS.sheet;

        function select(options, value) {
            const s = el('select', 'kd-input kr-select');
            for (const [v, label] of options) { const o = el('option', null, label); o.value = v; s.appendChild(o); }
            if (value !== undefined) s.value = value;
            return s;
        }
        function input(value, ph, type) {
            const i = el('input', 'kd-input'); i.type = type || 'text'; i.value = value == null ? '' : value; if (ph) i.placeholder = ph;
            i.spellcheck = false; i.autocomplete = 'off';
            return i;
        }
        function field(label, ...controls) {
            const row = el('div', 'kr-field');
            row.appendChild(el('label', 'kd-label', label));
            const box = el('div', 'kr-controls');
            controls.forEach((c) => box.appendChild(c));
            row.appendChild(box);
            return row;
        }
        function check(text, on) {
            const l = el('label', 'kr-check'), c = el('input'); c.type = 'checkbox'; c.checked = !!on;
            l.append(c, el('span', null, text));
            return { l, c };
        }
        function selectionRange(s) {
            const b = s._selBounds();
            const full = (b.minR === 0 && b.maxR >= s.rows - 1), fullC = (b.minC === 0 && b.maxC >= s.cols - 1);
            return { r1: b.minR, c1: b.minC, r2: full ? MAXROW : b.maxR, c2: fullC ? MAXCOL : b.maxC };
        }
        const finish = (s) => { s.canvas && s.canvas.focus(); };

        /* ---------- data validation ---------- */
        const TYPES = [['list', 'List of items'], ['range', 'List from a range'], ['number', 'Number'], ['whole', 'Whole number'], ['date', 'Date'], ['length', 'Text length'], ['custom', 'Custom formula']];
        const OPS = Object.keys(api.OPS).map((k) => [k, api.OPS[k]]);

        api.openValidation = function () {
            const s = sheet();
            const sel = selectionRange(s);
            const a = s.getActiveCellCoord();
            const cur = s.validationAt(a.row, a.col);
            const base = cur ? { r1: cur.r1, c1: cur.c1, r2: cur.r2, c2: cur.c2 } : sel;
            return KS.dialog.custom((box, dlg) => {
                box.style.width = 'min(480px, calc(100vw - 32px))';
                box.appendChild(el('div', 'kd-title', 'Data validation'));
                const rangeIn = input(api.formatRange(base), 'e.g. B2:B100');
                const typeSel = select(TYPES, cur ? (cur.type === 'list' && cur.ref ? 'range' : cur.type) : 'list');
                const opSel = select(OPS, cur && cur.op ? cur.op : 'between');
                const v1 = input(cur ? cur.v1 : '', 'Value'), v2 = input(cur ? cur.v2 : '', 'and');
                const items = input(cur && cur.items ? cur.items.join(', ') : '', 'Yes, No, Maybe');
                const ref = input(cur && cur.ref ? cur.ref : '', 'e.g. Sheet2!A1:A10, a named range or Table1[Status]');
                const formula = input(cur && cur.type === 'custom' ? cur.v1 : '', '=AND(ISNUMBER(B2), B2>0)  (written for the first cell)');
                const blank = check('Allow empty cells', cur ? cur.blank !== false : true);
                const dd = check('Show the drop-down arrow', cur ? cur.dropdown !== false : true);
                const modeSel = select([['stop', 'Reject the entry'], ['warn', 'Warn, but allow']], cur && cur.mode ? cur.mode : 'stop');
                const msg = input(cur && cur.msg ? cur.msg : '', 'Message shown for a wrong entry (optional)');
                const err = el('div', 'kd-error'); err.setAttribute('role', 'alert');

                const rOp = field('Condition', opSel), rVals = field('Value', v1, v2), rItems = field('Items', items), rRef = field('Source range', ref), rForm = field('Formula', formula);
                const rRange = field('Applies to', rangeIn), rType = field('Allow', typeSel), rMode = field('If invalid', modeSel), rMsg = field('Message', msg);
                const rChecks = el('div', 'kr-checks'); rChecks.append(blank.l, dd.l);
                const sync = () => {
                    const t = typeSel.value;
                    const num = ['number', 'whole', 'date', 'length'].includes(t);
                    rOp.hidden = rVals.hidden = !num;
                    v2.hidden = !(num && (opSel.value === 'between' || opSel.value === 'notBetween'));
                    rItems.hidden = t !== 'list'; rRef.hidden = t !== 'range'; rForm.hidden = t !== 'custom';
                    dd.l.hidden = !(t === 'list' || t === 'range');
                    v1.placeholder = t === 'date' ? '2026-01-31' : 'Value';
                    v2.placeholder = t === 'date' ? '2026-12-31' : 'and';
                };
                typeSel.addEventListener('change', sync); opSel.addEventListener('change', sync); sync();
                box.append(rRange, rType, rOp, rVals, rItems, rRef, rForm, rChecks, rMode, rMsg, err);

                const fail = (m, c) => { err.textContent = m; if (c) c.focus(); return false; };
                const save = () => {
                    err.textContent = '';
                    const rg = api.parseRange(rangeIn.value);
                    if (!rg) return fail('Enter a range such as B2:B100, C:C or 3:5.', rangeIn);
                    const t = typeSel.value;
                    const rule = Object.assign({}, rg, { type: t === 'range' ? 'list' : t, blank: blank.c.checked, mode: modeSel.value });
                    if (msg.value.trim()) rule.msg = msg.value.trim();
                    if (t === 'list') {
                        rule.items = items.value.split(',').map((x) => x.trim()).filter((x) => x !== '');
                        if (!rule.items.length) return fail('Type at least one item, separated by commas.', items);
                        if (!dd.c.checked) rule.dropdown = false;
                    } else if (t === 'range') {
                        if (!ref.value.trim()) return fail('Enter the range that holds the allowed values.', ref);
                        const c = window.KSFormula.compile('=' + ref.value.trim());
                        if (c.error) return fail('That source is not a valid reference.', ref);
                        rule.ref = ref.value.trim();
                        if (!dd.c.checked) rule.dropdown = false;
                    } else if (t === 'custom') {
                        if (!formula.value.trim()) return fail('Enter a formula.', formula);
                        rule.v1 = formula.value.trim();
                        const c = window.KSFormula.compile(rule.v1[0] === '=' ? rule.v1 : '=' + rule.v1);
                        if (c.error) return fail('That formula could not be read.', formula);
                    } else {
                        rule.op = opSel.value; rule.v1 = v1.value.trim();
                        const parse = (x) => (t === 'date' ? (window.KSFormula.numericString(x) !== null ? +x : window.KSFormula.parseDateText(x)) : window.KSFormula.numericString(x));
                        if (rule.v1 === '' || parse(rule.v1) === null) return fail(t === 'date' ? 'Enter a date such as 2026-01-31.' : 'Enter a number.', v1);
                        if (opSel.value === 'between' || opSel.value === 'notBetween') {
                            rule.v2 = v2.value.trim();
                            if (rule.v2 === '' || parse(rule.v2) === null) return fail(t === 'date' ? 'Enter a date such as 2026-12-31.' : 'Enter a number.', v2);
                        }
                    }
                    s.saveSnapshot();
                    const rest = api.subtract(s.validations, rg.r1, rg.c1, rg.r2, rg.c2);
                    rest.push(rule);
                    s.setRules(rest, null);
                    dlg.close(true);
                    finish(s);
                };
                const remove = () => {
                    const rg = api.parseRange(rangeIn.value);
                    if (!rg) return fail('Enter a range such as B2:B100.', rangeIn);
                    s.saveSnapshot();
                    s.setRules(api.subtract(s.validations, rg.r1, rg.c1, rg.r2, rg.c2), null);
                    dlg.close(true);
                    finish(s);
                };
                const actions = el('div', 'kd-actions');
                const del = el('button', 'kd-btn kr-left', 'Remove'); del.type = 'button'; del.addEventListener('click', remove);
                const cancel = el('button', 'kd-btn', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => dlg.close(false));
                const ok = el('button', 'kd-btn kd-primary', 'Save'); ok.type = 'button'; ok.addEventListener('click', save);
                actions.append(del, cancel, ok);
                box.appendChild(actions);
                return { cancelValue: false, onEnter: save, focus: () => (cur ? ok : typeSel).focus() };
            });
        };

        /* ---------- conditional formatting ---------- */
        const CF_TYPES = [['cell', 'Cell value'], ['text', 'Text'], ['blank', 'Is empty'], ['nonblank', 'Is not empty'], ['dup', 'Duplicate values'], ['unique', 'Unique values'], ['top', 'Top N values'], ['bottom', 'Bottom N values'], ['formula', 'Custom formula'], ['scale', 'Colour scale']];
        const TEXT_OPS = [['contains', 'contains'], ['notContains', 'does not contain'], ['begins', 'begins with'], ['ends', 'ends with'], ['eq', 'is exactly']];
        const PRESETS = [
            ['Light red', { bgColor: '#ffc7ce', textColor: '#9c0006' }],
            ['Yellow', { bgColor: '#ffeb9c', textColor: '#9c5700' }],
            ['Green', { bgColor: '#c6efce', textColor: '#006100' }],
            ['Blue', { bgColor: '#bdd7ee', textColor: '#1f3864' }],
            ['Red text', { textColor: '#ff5c5c' }],
            ['Bold', { bold: true }]
        ];
        const SCALES = [['Red – Yellow – Green', ['#f8696b', '#ffeb84', '#63be7b']], ['Green – Yellow – Red', ['#63be7b', '#ffeb84', '#f8696b']], ['White – Green', ['#ffffff', '#63be7b']], ['White – Blue', ['#ffffff', '#5a8ac6']], ['White – Red', ['#ffffff', '#f8696b']]];

        function swatch(cf) {
            const sw = el('span', 'kr-swatch');
            if (cf.rule.type === 'scale') sw.style.background = 'linear-gradient(90deg,' + (cf.rule.colors || []).join(',') + ')';
            else {
                sw.textContent = 'Aa';
                const f = cf.fmt || {};
                if (f.bgColor) sw.style.background = f.bgColor;
                if (f.textColor) sw.style.color = f.textColor;
                if (f.bold) sw.style.fontWeight = '700';
                if (f.italic) sw.style.fontStyle = 'italic';
                sw.style.textDecoration = [f.underline ? 'underline' : '', f.strike ? 'line-through' : ''].join(' ').trim() || 'none';
            }
            return sw;
        }

        api.openCondFormat = function () {
            const s = sheet();
            const list = JSON.parse(JSON.stringify(s.condFormats));
            const sel = selectionRange(s);
            return KS.dialog.custom((box, dlg) => {
                box.style.width = 'min(560px, calc(100vw - 32px))';
                box.appendChild(el('div', 'kd-title', 'Conditional formatting'));
                const rulesBox = el('div', 'kr-rules');
                box.appendChild(rulesBox);
                const render = () => {
                    rulesBox.textContent = '';
                    if (!list.length) rulesBox.appendChild(el('div', 'kr-none', 'No rules on this sheet yet.'));
                    list.forEach((cf, i) => {
                        const row = el('div', 'kr-rule');
                        row.append(swatch(cf), el('span', 'kr-rule-text', api.ruleSummary(cf.rule)), el('span', 'kr-rule-range', api.formatRange(cf)));
                        const mk = (txt, title, fn, dis) => { const b = el('button', 'kr-mini', txt); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); b.disabled = !!dis; b.addEventListener('click', fn); return b; };
                        row.append(
                            mk('↑', 'Higher priority', () => { [list[i - 1], list[i]] = [list[i], list[i - 1]]; render(); }, i === 0),
                            mk('↓', 'Lower priority', () => { [list[i + 1], list[i]] = [list[i], list[i + 1]]; render(); }, i === list.length - 1),
                            mk('×', 'Remove rule', () => { list.splice(i, 1); render(); }));
                        rulesBox.appendChild(row);
                    });
                };
                render();

                box.appendChild(el('div', 'kr-sub', 'Add a rule'));
                const rangeIn = input(api.formatRange(sel), 'e.g. B2:B100');
                const typeSel = select(CF_TYPES, 'cell');
                const opSel = select(OPS, 'gt'), textOp = select(TEXT_OPS, 'contains');
                const v1 = input('', 'Value'), v2 = input('', 'and'), txt = input('', 'Text'), nIn = input('10', 'N', 'number'), formula = input('', '=B2>100  (written for the first cell, relative like a normal formula)');
                const preset = el('div', 'kr-presets');
                const bg = input('#ffc7ce', null, 'color'), fg = input('#9c0006', null, 'color');
                const useBg = check('Fill', true), useFg = check('Text colour', true), bold = check('Bold', false), italic = check('Italic', false), under = check('Underline', false), strike = check('Strikethrough', false);
                bg.className = fg.className = 'kr-color';
                for (const [name, f] of PRESETS) {
                    const b = el('button', 'kr-preset', name); b.type = 'button';
                    if (f.bgColor) { b.style.background = f.bgColor; b.style.color = f.textColor || '#222'; } else if (f.textColor) b.style.color = f.textColor; else b.style.fontWeight = '700';
                    b.addEventListener('click', () => {
                        useBg.c.checked = !!f.bgColor; useFg.c.checked = !!f.textColor; bold.c.checked = !!f.bold;
                        if (f.bgColor) bg.value = f.bgColor; if (f.textColor) fg.value = f.textColor;
                    });
                    preset.appendChild(b);
                }
                const scaleSel = select(SCALES.map((x, i) => [String(i), x[0]]), '0');
                const err = el('div', 'kd-error'); err.setAttribute('role', 'alert');

                const rRange = field('Applies to', rangeIn), rType = field('Format cells if', typeSel);
                const rCell = field('Condition', opSel), rVals = field('Value', v1, v2), rTextOp = field('Text', textOp, txt), rN = field('How many', nIn), rForm = field('Formula', formula);
                const rPreset = field('Style', preset);
                const fmtBox = el('div', 'kr-fmt'); fmtBox.append(useBg.l, bg, useFg.l, fg, bold.l, italic.l, under.l, strike.l);
                const rFmt = field('Custom', fmtBox), rScale = field('Colours', scaleSel);
                const sync = () => {
                    const t = typeSel.value;
                    rCell.hidden = rVals.hidden = t !== 'cell';
                    v2.hidden = !(t === 'cell' && (opSel.value === 'between' || opSel.value === 'notBetween'));
                    rTextOp.hidden = t !== 'text'; rN.hidden = !(t === 'top' || t === 'bottom'); rForm.hidden = t !== 'formula';
                    rPreset.hidden = rFmt.hidden = t === 'scale'; rScale.hidden = t !== 'scale';
                };
                typeSel.addEventListener('change', sync); opSel.addEventListener('change', sync); sync();
                box.append(rRange, rType, rCell, rVals, rTextOp, rN, rForm, rScale, rPreset, rFmt);
                const addBtn = el('button', 'kd-btn kr-add', 'Add rule'); addBtn.type = 'button';
                box.append(addBtn, err);

                const fail = (m, c) => { err.textContent = m; if (c) c.focus(); return false; };
                addBtn.addEventListener('click', () => {
                    err.textContent = '';
                    const rg = api.parseRange(rangeIn.value);
                    if (!rg) return fail('Enter a range such as B2:B100, C:C or 3:5.', rangeIn);
                    const t = typeSel.value, rule = { type: t }, num = window.KSFormula.numericString;
                    if (t === 'cell') {
                        rule.op = opSel.value; rule.v1 = v1.value.trim();
                        if (rule.v1 === '') return fail('Enter a value.', v1);
                        if (opSel.value === 'between' || opSel.value === 'notBetween') {
                            rule.v2 = v2.value.trim();
                            if (num(rule.v1) === null || num(rule.v2) === null) return fail('Both values must be numbers.', v2);
                        }
                    } else if (t === 'text') {
                        rule.op = textOp.value; rule.text = txt.value;
                        if (rule.text === '') return fail('Enter the text to look for.', txt);
                    } else if (t === 'top' || t === 'bottom') {
                        rule.n = Math.max(1, Math.floor(Number(nIn.value) || 0));
                        if (!rule.n) return fail('Enter how many values.', nIn);
                    } else if (t === 'formula') {
                        rule.formula = formula.value.trim();
                        if (!rule.formula) return fail('Enter a formula.', formula);
                        if (window.KSFormula.compile(rule.formula[0] === '=' ? rule.formula : '=' + rule.formula).error) return fail('That formula could not be read.', formula);
                    }
                    const cf = Object.assign({}, rg, { rule });
                    if (t === 'scale') rule.colors = SCALES[+scaleSel.value][1].slice();
                    else {
                        const fmt = {};
                        if (useBg.c.checked) fmt.bgColor = bg.value;
                        if (useFg.c.checked) fmt.textColor = fg.value;
                        if (bold.c.checked) fmt.bold = true;
                        if (italic.c.checked) fmt.italic = true;
                        if (under.c.checked) fmt.underline = true;
                        if (strike.c.checked) fmt.strike = true;
                        if (!Object.keys(fmt).length) return fail('Pick at least one formatting option.');
                        cf.fmt = fmt;
                    }
                    list.push(cf);
                    render();
                });

                const save = () => {
                    s.saveSnapshot();
                    s.setRules(null, list);
                    dlg.close(true);
                    finish(s);
                };
                const actions = el('div', 'kd-actions');
                const clear = el('button', 'kd-btn kr-left', 'Clear all'); clear.type = 'button'; clear.addEventListener('click', () => { list.length = 0; render(); });
                const cancel = el('button', 'kd-btn', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => dlg.close(false));
                const ok = el('button', 'kd-btn kd-primary', 'Save'); ok.type = 'button'; ok.addEventListener('click', save);
                actions.append(clear, cancel, ok);
                box.appendChild(actions);
                return { cancelValue: false, onEnter: () => addBtn.click(), focus: () => typeSel.focus() };
            });
        };
    };

    return api;
});
