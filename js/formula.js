/* =====================================================================
 *  KAM Sheets - formula engine
 *  tokenizer -> parser (AST) -> evaluator.  No eval / new Function.
 *  Works in the browser (window.KSFormula) and in node (module.exports).
 * ===================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.KSFormula = api;
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    /* ---------- errors ---------- */
    class CellError {
        constructor(code, msg) { this.code = code; if (msg) this.msg = msg; }
        toString() { return this.code; }
    }
    const E = {
        DIV0: '#DIV/0!', VALUE: '#VALUE!', REF: '#REF!', NAME: '#NAME?',
        NA: '#N/A', NUM: '#NUM!', ERROR: '#ERROR!', NULL: '#NULL!', SPILL: '#SPILL!', SQL: '#SQL!'
    };
    const fail = (code) => { throw new CellError(code); };

    /* ---------- column helpers ---------- */
    function colToIndex(letters) {
        let n = 0;
        for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
        return n - 1;
    }
    function indexToCol(i) {
        let s = '';
        i++;
        while (i > 0) {
            const r = (i - 1) % 26;
            s = String.fromCharCode(65 + r) + s;
            i = Math.floor((i - 1) / 26);
        }
        return s;
    }

    /* ---------- tokenizer ---------- */
    const RE_NUM = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
    const RE_SHEET = /^(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!/;
    const RE_COLRANGE = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![A-Za-z0-9_(.])/;
    const RE_REF = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(.])/;
    const RE_IDENT = /^[A-Za-z_][A-Za-z0-9_.]*/;
    const RE_ERRLIT = /^#(?:DIV\/0!|N\/A|VALUE!|REF!|NAME\?|NUM!|NULL!)/i;
    const OPS2 = ['<>', '<=', '>='];
    const OPS1 = '+-*/^&=<>%(),;';

    function tokenize(src) {
        const toks = [];
        let i = 0;
        const n = src.length;
        while (i < n) {
            const ch = src[i];
            if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
            const rest = src.slice(i);

            if (ch === '"') {
                let j = i + 1, s = '';
                for (;;) {
                    if (j >= n) throw new SyntaxError('Unterminated string');
                    if (src[j] === '"') {
                        if (src[j + 1] === '"') { s += '"'; j += 2; continue; }
                        break;
                    }
                    s += src[j++];
                }
                toks.push({ type: 'str', value: s, start: i, end: j + 1 });
                i = j + 1;
                continue;
            }

            if ((ch >= '0' && ch <= '9') || ch === '.') {
                const m = RE_NUM.exec(rest);
                if (!m) throw new SyntaxError('Bad number');
                toks.push({ type: 'num', value: parseFloat(m[0]), start: i, end: i + m[0].length });
                i += m[0].length;
                continue;
            }

            if (ch === '#') {
                const m = RE_ERRLIT.exec(rest);
                if (!m) throw new SyntaxError('Bad error literal');
                toks.push({ type: 'err', value: m[0].toUpperCase(), start: i, end: i + m[0].length });
                i += m[0].length;
                continue;
            }

            if (ch === '[') {                                   // [@Col] inside a table
                const end = bracketEnd(src, i);
                toks.push({ type: 'sref', table: null, spec: parseSpec(src.slice(i + 1, end - 1)), start: i, end });
                i = end;
                continue;
            }

            if (/[A-Za-z_'$]/.test(ch)) {
                // optional sheet prefix
                let sheet = null, off = 0;
                const ms = (ch === "'" || /[A-Za-z_]/.test(ch)) ? RE_SHEET.exec(rest) : null;
                if (ms) {
                    sheet = ms[1] !== undefined ? ms[1].replace(/''/g, "'") : ms[2];
                    off = ms[0].length;
                }
                const body = rest.slice(off);
                let m = RE_COLRANGE.exec(body);
                if (m) {
                    toks.push({
                        type: 'ref', start: i, end: i + off + m[0].length,
                        ref: {
                            sheet, isRange: true, wholeCol: true,
                            r1: 0, r2: Infinity, c1: colToIndex(m[2]), c2: colToIndex(m[4]),
                            ar1: false, ar2: false, ac1: !!m[1], ac2: !!m[3]
                        }
                    });
                    i += off + m[0].length;
                    continue;
                }
                m = RE_REF.exec(body);
                if (m && parseInt(m[4], 10) >= 1) {
                    let len = m[0].length;
                    const ref = {
                        sheet, isRange: false, wholeCol: false,
                        c1: colToIndex(m[2]), r1: parseInt(m[4], 10) - 1,
                        ac1: !!m[1], ar1: !!m[3]
                    };
                    ref.c2 = ref.c1; ref.r2 = ref.r1; ref.ac2 = ref.ac1; ref.ar2 = ref.ar1;
                    if (body[len] === ':') {
                        const m2 = RE_REF.exec(body.slice(len + 1));
                        if (m2 && parseInt(m2[4], 10) >= 1) {
                            ref.isRange = true;
                            ref.c2 = colToIndex(m2[2]); ref.r2 = parseInt(m2[4], 10) - 1;
                            ref.ac2 = !!m2[1]; ref.ar2 = !!m2[3];
                            len += 1 + m2[0].length;
                        }
                    }
                    toks.push({ type: 'ref', ref, start: i, end: i + off + len });
                    i += off + len;
                    continue;
                }
                if (sheet !== null) throw new SyntaxError('Bad reference after sheet name');
                m = RE_IDENT.exec(rest);
                if (!m) throw new SyntaxError('Unexpected character ' + ch);
                const word = m[0];
                if (src[i + word.length] === '[') {               // Table[Col], Table[@Col], Table[#All] ...
                    const end = bracketEnd(src, i + word.length);
                    toks.push({ type: 'sref', table: word, spec: parseSpec(src.slice(i + word.length + 1, end - 1)), start: i, end });
                    i = end;
                    continue;
                }
                let k = i + word.length;
                while (k < n && (src[k] === ' ' || src[k] === '\t')) k++;
                if (src[k] === '(') toks.push({ type: 'fn', value: word.toUpperCase(), start: i, end: i + word.length });
                else if (/^true$/i.test(word)) toks.push({ type: 'bool', value: true, start: i, end: i + word.length });
                else if (/^false$/i.test(word)) toks.push({ type: 'bool', value: false, start: i, end: i + word.length });
                else toks.push({ type: 'name', value: word, start: i, end: i + word.length });
                i += word.length;
                continue;
            }

            const two = src.substr(i, 2);
            if (OPS2.includes(two)) {
                toks.push({ type: 'op', value: two, start: i, end: i + 2 });
                i += 2;
                continue;
            }
            if (OPS1.includes(ch)) {
                toks.push({ type: 'op', value: ch, start: i, end: i + 1 });
                i++;
                continue;
            }
            throw new SyntaxError('Unexpected character ' + ch);
        }
        return toks;
    }

    /* ---------- structured references: Table[Col] ---------- */
    function bracketEnd(src, start) {           // index just after the "]" that closes the "[" at `start`
        let depth = 0;
        for (let j = start; j < src.length; j++) {
            const c = src[j];
            if (c === "'") { j++; continue; }               // 'x escapes a special character
            if (c === '[') depth++;
            else if (c === ']') { depth--; if (depth === 0) return j + 1; }
        }
        throw new SyntaxError('Unclosed [');
    }
    const unescapeCol = (t) => t.replace(/'(.)/g, '$1');
    function parseSpec(inner) {
        const spec = { special: null, thisRow: false, c1: null, c2: null };
        const items = [];                                    // { text, sep }
        if (inner.trim()[0] === '[') {
            let j = 0, sep = null;
            while (j < inner.length) {
                const c = inner[j];
                if (c === ' ') { j++; continue; }
                if (c === ',' || c === ':') { sep = c; j++; continue; }
                if (c !== '[') throw new SyntaxError('Bad table reference');
                const e = bracketEnd(inner, j);
                items.push({ text: inner.slice(j + 1, e - 1).trim(), sep });
                sep = null;
                j = e;
            }
        } else items.push({ text: inner.trim(), sep: null });
        let lastCol = null;
        for (const it of items) {
            const t = it.text;
            if (/^#(all|headers|data|totals)$/i.test(t)) { spec.special = t.slice(1).toLowerCase(); continue; }
            let name = t;
            if (t[0] === '@') { spec.thisRow = true; name = t.slice(1).trim(); if (name[0] === '[' && name[name.length - 1] === ']') name = name.slice(1, -1).trim(); if (!name) continue; }
            name = unescapeCol(name);
            if (it.sep === ':' && lastCol !== null) spec.c2 = name;
            else { spec.c1 = name; lastCol = name; }
        }
        if (spec.special === 'totals') throw new SyntaxError('Tables have no totals row');
        return spec;
    }

    /* ---------- parser ---------- */
    const parseCache = new Map();
    const CMP_OPS = ['=', '<>', '<', '>', '<=', '>='];

    function parseTokens(toks) {
        let p = 0;
        const peek = () => toks[p];
        const isOp = (v) => toks[p] && toks[p].type === 'op' && toks[p].value === v;

        function parseCmp() {
            let l = parseConcat();
            while (peek() && peek().type === 'op' && CMP_OPS.includes(peek().value)) {
                const op = toks[p++].value;
                l = { t: 'bin', op, a: l, b: parseConcat() };
            }
            return l;
        }
        function parseConcat() {
            let l = parseAdd();
            while (isOp('&')) { p++; l = { t: 'bin', op: '&', a: l, b: parseAdd() }; }
            return l;
        }
        function parseAdd() {
            let l = parseMul();
            while (isOp('+') || isOp('-')) { const op = toks[p++].value; l = { t: 'bin', op, a: l, b: parseMul() }; }
            return l;
        }
        function parseMul() {
            let l = parsePow();
            while (isOp('*') || isOp('/')) { const op = toks[p++].value; l = { t: 'bin', op, a: l, b: parsePow() }; }
            return l;
        }
        function parsePow() { // Excel: ^ is left-associative
            let l = parsePercent();
            while (isOp('^')) { p++; l = { t: 'bin', op: '^', a: l, b: parsePercent() }; }
            return l;
        }
        function parsePercent() {
            let l = parseUnary();
            while (isOp('%')) { p++; l = { t: 'pct', a: l }; }
            return l;
        }
        function parseUnary() {
            if (isOp('-') || isOp('+')) {
                const op = toks[p++].value;
                return { t: 'un', op, a: parseUnary() };
            }
            return parsePrimary();
        }
        function parsePrimary() {
            const tk = toks[p++];
            if (!tk) throw new SyntaxError('Unexpected end of formula');
            switch (tk.type) {
                case 'num': return { t: 'num', v: tk.value };
                case 'str': return { t: 'str', v: tk.value };
                case 'bool': return { t: 'bool', v: tk.value };
                case 'err': return { t: 'err', v: tk.value };
                case 'name': return { t: 'name', v: tk.value };
                case 'sref': return { t: 'sref', table: tk.table, special: tk.spec.special, thisRow: tk.spec.thisRow, c1: tk.spec.c1, c2: tk.spec.c2 };
                case 'ref': return Object.assign({ t: tk.ref.isRange ? 'range' : 'ref' }, tk.ref);
                case 'fn': {
                    if (!isOp('(')) throw new SyntaxError('Expected (');
                    p++;
                    const args = [];
                    if (isOp(')')) { p++; return { t: 'fn', name: tk.value, args }; }
                    for (;;) {
                        if (isOp(',') || isOp(';') || isOp(')')) args.push({ t: 'blank' });
                        else args.push(parseCmp());
                        if (isOp(',') || isOp(';')) { p++; continue; }
                        if (isOp(')')) { p++; break; }
                        throw new SyntaxError('Expected , or )');
                    }
                    return { t: 'fn', name: tk.value, args };
                }
                case 'op':
                    if (tk.value === '(') {
                        const e = parseCmp();
                        if (!isOp(')')) throw new SyntaxError('Expected )');
                        p++;
                        return e;
                    }
            }
            throw new SyntaxError('Unexpected token');
        }

        const ast = parseCmp();
        if (p < toks.length) throw new SyntaxError('Unexpected token after expression');
        return ast;
    }

    /** Can this expression yield more than one cell? (a bare range, an array function, arithmetic on those) */
    const ARRAY_FNS = new Set(['UNIQUE', 'FILTER', 'SORT', 'SORTBY', 'SEQUENCE', 'TRANSPOSE', 'ARRAYFORMULA', 'SQL']);
    function mayProduceArray(n) {
        switch (n && n.t) {
            case 'range': case 'name': return true;            // a name may stand for a range
            case 'sref': return !(n.thisRow && n.c1 && !n.c2);  // Table[@Col] is a single cell
            case 'fn': return ARRAY_FNS.has(n.name);
            case 'bin': return mayProduceArray(n.a) || mayProduceArray(n.b);
            case 'un': case 'pct': return mayProduceArray(n.a);
        }
        return false;
    }

    /** Parse "=1+2" or "1+2". Returns { ast, spills } or { error }. Cached. */
    function compile(formula) {
        const src = formula[0] === '=' ? formula.slice(1) : formula;
        let hit = parseCache.get(src);
        if (hit) return hit;
        try { const ast = parseTokens(tokenize(src)); hit = { ast, spills: mayProduceArray(ast) }; }
        catch (e) { hit = { error: e.message || 'syntax' }; }
        if (parseCache.size > 5000) parseCache.clear();
        parseCache.set(src, hit);
        return hit;
    }

    /* ---------- value helpers ---------- */
    function numericString(s) {
        if (typeof s !== 'string') return null;
        const t = s.trim();
        if (t === '') return null;
        return /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) ? Number(t) : null;
    }
    function S(v) { // unwrap to a scalar
        if (Array.isArray(v)) {
            if (v.length === 1 && v[0].length === 1) v = v[0][0];
            else fail(E.VALUE);
        }
        if (v instanceof CellError) throw v;
        return v === undefined ? null : v;
    }
    function toNum(v) {
        v = S(v);
        if (v === null || v === '') return 0;
        if (typeof v === 'number') return v;
        if (typeof v === 'boolean') return v ? 1 : 0;
        const n = numericString(v);
        if (n === null) fail(E.VALUE);
        return n;
    }
    function numToStr(n) { return String(+n.toPrecision(15)); }
    function toStr(v) {
        v = S(v);
        if (v === null) return '';
        if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
        if (typeof v === 'number') return numToStr(v);
        return String(v);
    }
    function toBool(v) {
        v = S(v);
        if (v === null) return false;
        if (typeof v === 'boolean') return v;
        if (typeof v === 'number') return v !== 0;
        const u = String(v).trim().toUpperCase();
        if (u === 'TRUE') return true;
        if (u === 'FALSE') return false;
        return fail(E.VALUE);
    }
    const rank = (v) => typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2;
    function compare(a, b) {
        if (a === null && b === null) return 0;
        if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0;
        if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0;
        const ra = rank(a), rb = rank(b);
        if (ra !== rb) return ra < rb ? -1 : 1;
        if (ra === 1) {
            const x = a.toLowerCase(), y = b.toLowerCase();
            return x < y ? -1 : x > y ? 1 : 0;
        }
        return a === b ? 0 : (+a < +b ? -1 : 1);
    }
    const flat = (arr) => Array.isArray(arr) ? [].concat(...arr) : [arr];
    const isArr = Array.isArray;
    const peek1 = (a) => isArr(a) ? (a.length && a[0].length ? a[0][0] : null) : a;

    function gatherNums(args) {
        const out = [];
        for (const a of args) {
            if (isArr(a)) {
                for (const row of a) for (const v of row) {
                    if (v instanceof CellError) throw v;
                    if (typeof v === 'number') out.push(v);
                }
            } else out.push(toNum(a));
        }
        return out;
    }

    function roundTo(x, digits, mode) {
        const f = Math.pow(10, digits);
        const s = Math.sign(x);
        const t = +(Math.abs(x) * f).toPrecision(15);
        const r = mode === 'up' ? Math.ceil(t) : mode === 'down' ? Math.floor(t) : Math.floor(t + 0.5);
        return s * r / f;
    }

    /* ---------- criteria (COUNTIF family) ---------- */
    const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    function wildcardRe(p) {
        let re = '';
        for (let i = 0; i < p.length; i++) {
            const ch = p[i];
            if (ch === '~' && i + 1 < p.length) re += escRe(p[++i]);
            else if (ch === '*') re += '.*';
            else if (ch === '?') re += '.';
            else re += escRe(ch);
        }
        return new RegExp('^' + re + '$', 's');
    }
    function cmpOp(op, a, b) {
        switch (op) {
            case '=': return a === b;
            case '<>': return a !== b;
            case '<': return a < b;
            case '>': return a > b;
            case '<=': return a <= b;
            default: return a >= b;
        }
    }
    function makeCriteria(c) {
        c = S(c);
        if (typeof c === 'number' || typeof c === 'boolean') return (v) => compare(v, c) === 0 && rank(v) === rank(c);
        let s = c === null ? '' : String(c), op = '=';
        const m = /^(<=|>=|<>|<|>|=)([\s\S]*)$/.exec(s);
        if (m) { op = m[1]; s = m[2]; }
        const num = numericString(s);
        if (num !== null) {
            return (v) => {
                if (typeof v === 'number') return cmpOp(op, v, num);
                if (typeof v === 'string') { const x = numericString(v); if (x !== null) return cmpOp(op, x, num); }
                return op === '<>';
            };
        }
        const t = s.toLowerCase();
        if (t === '' && (op === '=' || op === '<>')) {
            return (v) => (v === null || v === '') === (op === '=');
        }
        const wild = /[*?~]/.test(t) ? wildcardRe(t) : null;
        return (v) => {
            if (v instanceof CellError) return false;
            const sv = (v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)).toLowerCase();
            if (op === '=' || op === '<>') {
                const hit = wild ? wild.test(sv) : sv === t;
                return op === '=' ? hit : !hit;
            }
            return typeof v === 'string' ? cmpOp(op, sv, t) : false;
        };
    }
    /** pairs: [range, criteria, range, criteria...] -> boolean[] of matching positions */
    function ifsMatches(pairs) {
        if (pairs.length < 2 || pairs.length % 2) fail(E.NA);
        let result = null, len = -1;
        for (let i = 0; i < pairs.length; i += 2) {
            if (!isArr(pairs[i])) fail(E.VALUE);
            const cells = flat(pairs[i]);
            if (len === -1) { len = cells.length; result = new Array(len).fill(true); }
            else if (cells.length !== len) fail(E.VALUE);
            const pred = makeCriteria(pairs[i + 1]);
            for (let k = 0; k < len; k++) if (result[k] && !pred(cells[k])) result[k] = false;
        }
        return result;
    }

    /* ---------- function table ---------- */
    const FUNCS = Object.create(null);
    const def = (name, min, max, fn) => { FUNCS[name] = { min, max, fn, lazy: false }; };
    const defLazy = (name, min, max, fn) => { FUNCS[name] = { min, max, fn, lazy: true }; };

    // math
    def('SUM', 1, Infinity, (a) => gatherNums(a).reduce((x, y) => x + y, 0));
    def('PRODUCT', 1, Infinity, (a) => { const n = gatherNums(a); return n.length ? n.reduce((x, y) => x * y, 1) : 0; });
    def('AVERAGE', 1, Infinity, (a) => { const n = gatherNums(a); if (!n.length) fail(E.DIV0); return n.reduce((x, y) => x + y, 0) / n.length; });
    def('MIN', 1, Infinity, (a) => { const n = gatherNums(a); return n.length ? Math.min(...n) : 0; });
    def('MAX', 1, Infinity, (a) => { const n = gatherNums(a); return n.length ? Math.max(...n) : 0; });
    def('MEDIAN', 1, Infinity, (a) => {
        const n = gatherNums(a).sort((x, y) => x - y);
        if (!n.length) fail(E.NUM);
        const m = n.length >> 1;
        return n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2;
    });
    def('COUNT', 1, Infinity, (a) => {
        let c = 0;
        for (const x of a) {
            if (isArr(x)) { for (const row of x) for (const v of row) if (typeof v === 'number') c++; }
            else if (typeof x === 'number' || numericString(x) !== null) c++;
        }
        return c;
    });
    def('COUNTA', 1, Infinity, (a) => {
        let c = 0;
        for (const x of a) for (const v of flat(x)) if (v !== null && v !== '' && v !== undefined) c++;
        return c;
    });
    def('COUNTBLANK', 1, 1, (a) => flat(a[0]).filter((v) => v === null || v === '').length);
    def('ABS', 1, 1, (a) => Math.abs(toNum(a[0])));
    def('INT', 1, 1, (a) => Math.floor(toNum(a[0])));
    def('SQRT', 1, 1, (a) => { const x = toNum(a[0]); if (x < 0) fail(E.NUM); return Math.sqrt(x); });
    def('POWER', 2, 2, (a) => { const r = Math.pow(toNum(a[0]), toNum(a[1])); if (!isFinite(r)) fail(E.NUM); return r; });
    def('MOD', 2, 2, (a) => { const x = toNum(a[0]), d = toNum(a[1]); if (d === 0) fail(E.DIV0); return x - d * Math.floor(x / d); });
    def('ROUND', 1, 2, (a) => roundTo(toNum(a[0]), a[1] === undefined ? 0 : Math.trunc(toNum(a[1])), 'round'));
    def('ROUNDUP', 1, 2, (a) => roundTo(toNum(a[0]), a[1] === undefined ? 0 : Math.trunc(toNum(a[1])), 'up'));
    def('ROUNDDOWN', 1, 2, (a) => roundTo(toNum(a[0]), a[1] === undefined ? 0 : Math.trunc(toNum(a[1])), 'down'));
    def('SUMPRODUCT', 1, Infinity, (a) => {
        const lists = a.map((x) => flat(x));
        const len = lists[0].length;
        if (lists.some((l) => l.length !== len)) fail(E.VALUE);
        let sum = 0;
        for (let i = 0; i < len; i++) {
            let prod = 1;
            for (const l of lists) { if (l[i] instanceof CellError) throw l[i]; prod *= typeof l[i] === 'number' ? l[i] : 0; }
            sum += prod;
        }
        return sum;
    });

    // conditional aggregates
    def('COUNTIF', 2, 2, (a) => {
        if (!isArr(a[0])) fail(E.VALUE);
        const pred = makeCriteria(a[1]);
        return flat(a[0]).filter(pred).length;
    });
    def('COUNTIFS', 2, Infinity, (a) => ifsMatches(a).filter(Boolean).length);
    function sumFrom(valRange, match) {
        const vals = flat(valRange);
        let s = 0, c = 0;
        for (let i = 0; i < match.length; i++) {
            if (!match[i]) continue;
            const v = vals[i];
            if (v instanceof CellError) throw v;
            if (typeof v === 'number') { s += v; c++; }
        }
        return { s, c };
    }
    def('SUMIF', 2, 3, (a) => {
        if (!isArr(a[0])) fail(E.VALUE);
        const match = ifsMatches([a[0], a[1]]);
        return sumFrom(a[2] !== undefined ? a[2] : a[0], match).s;
    });
    def('AVERAGEIF', 2, 3, (a) => {
        if (!isArr(a[0])) fail(E.VALUE);
        const r = sumFrom(a[2] !== undefined ? a[2] : a[0], ifsMatches([a[0], a[1]]));
        if (!r.c) fail(E.DIV0);
        return r.s / r.c;
    });
    def('SUMIFS', 3, Infinity, (a) => sumFrom(a[0], ifsMatches(a.slice(1))).s);
    def('AVERAGEIFS', 3, Infinity, (a) => { const r = sumFrom(a[0], ifsMatches(a.slice(1))); if (!r.c) fail(E.DIV0); return r.s / r.c; });
    const extremeIfs = (pick) => (a) => {
        const match = ifsMatches(a.slice(1)), vals = flat(a[0]), out = [];
        for (let i = 0; i < match.length; i++) if (match[i] && typeof vals[i] === 'number') out.push(vals[i]);
        return out.length ? pick(...out) : 0;
    };
    def('MAXIFS', 3, Infinity, extremeIfs(Math.max));
    def('MINIFS', 3, Infinity, extremeIfs(Math.min));

    // logic
    defLazy('IF', 2, 3, (args, ctx, ev) => {
        const cond = toBool(ev(args[0], ctx));
        if (cond) return ev(args[1], ctx);
        return args.length > 2 ? ev(args[2], ctx) : false;
    });
    defLazy('IFS', 2, Infinity, (args, ctx, ev) => {
        if (args.length % 2) fail(E.NA);
        for (let i = 0; i < args.length; i += 2) if (toBool(ev(args[i], ctx))) return ev(args[i + 1], ctx);
        return fail(E.NA);
    });
    defLazy('IFERROR', 2, 2, (args, ctx, ev) => {
        try {
            const v = peek1(ev(args[0], ctx));
            if (v instanceof CellError) return ev(args[1], ctx);
            return v;
        } catch (e) {
            if (e instanceof CellError) return ev(args[1], ctx);
            throw e;
        }
    });
    defLazy('IFNA', 2, 2, (args, ctx, ev) => {
        try { return ev(args[0], ctx); }
        catch (e) { if (e instanceof CellError && e.code === E.NA) return ev(args[1], ctx); throw e; }
    });
    defLazy('ISERROR', 1, 1, (args, ctx, ev) => {
        try { return peek1(ev(args[0], ctx)) instanceof CellError; } catch (e) { if (e instanceof CellError) return true; throw e; }
    });
    defLazy('ISNA', 1, 1, (args, ctx, ev) => {
        try { const v = peek1(ev(args[0], ctx)); return v instanceof CellError && v.code === E.NA; }
        catch (e) { if (e instanceof CellError) return e.code === E.NA; throw e; }
    });
    const boolList = (a) => {
        const out = [];
        for (const x of a) {
            if (isArr(x)) { for (const v of flat(x)) { if (v instanceof CellError) throw v; if (typeof v === 'boolean') out.push(v); else if (typeof v === 'number') out.push(v !== 0); } }
            else out.push(toBool(x));
        }
        if (!out.length) fail(E.VALUE);
        return out;
    };
    def('AND', 1, Infinity, (a) => boolList(a).every(Boolean));
    def('OR', 1, Infinity, (a) => boolList(a).some(Boolean));
    def('NOT', 1, 1, (a) => !toBool(a[0]));
    def('ISNUMBER', 1, 1, (a) => typeof peek1(a[0]) === 'number');
    def('ISTEXT', 1, 1, (a) => typeof peek1(a[0]) === 'string');
    def('ISBLANK', 1, 1, (a) => peek1(a[0]) === null);

    // lookup
    function lookupKey(a) { return S(a); }
    def('VLOOKUP', 3, 4, (a) => {
        const key = lookupKey(a[0]);
        if (!isArr(a[1])) fail(E.VALUE);
        const table = a[1], idx = Math.trunc(toNum(a[2]));
        if (idx < 1 || idx > (table[0] || []).length) fail(E.REF);
        const approx = a[3] === undefined ? true : toBool(a[3]);
        let found = -1;
        if (!approx) {
            for (let r = 0; r < table.length; r++) if (table[r][0] !== null && compare(table[r][0], key) === 0) { found = r; break; }
        } else {
            for (let r = 0; r < table.length; r++) {
                const v = table[r][0];
                if (v === null) continue;
                if (rank(v) !== rank(key)) continue;
                if (compare(v, key) <= 0) found = r; else break;
            }
        }
        if (found < 0) fail(E.NA);
        const out = table[found][idx - 1];
        if (out instanceof CellError) throw out;
        return out;
    });
    def('MATCH', 2, 3, (a) => {
        const key = lookupKey(a[0]), arr = flat(a[1]);
        const type = a[2] === undefined ? 1 : Math.sign(toNum(a[2]));
        let found = -1;
        if (type === 0) {
            const wild = typeof key === 'string' && /[*?~]/.test(key) ? wildcardRe(key.toLowerCase()) : null;
            for (let i = 0; i < arr.length; i++) {
                const v = arr[i];
                if (wild ? (typeof v === 'string' && wild.test(v.toLowerCase())) : (v !== null && compare(v, key) === 0)) { found = i; break; }
            }
        } else if (type > 0) {
            for (let i = 0; i < arr.length; i++) { if (arr[i] === null || rank(arr[i]) !== rank(key)) continue; if (compare(arr[i], key) <= 0) found = i; else break; }
        } else {
            for (let i = 0; i < arr.length; i++) { if (arr[i] === null || rank(arr[i]) !== rank(key)) continue; if (compare(arr[i], key) >= 0) found = i; else break; }
        }
        if (found < 0) fail(E.NA);
        return found + 1;
    });
    def('INDEX', 2, 3, (a) => {
        const arr = a[0];
        if (!isArr(arr)) fail(E.VALUE);
        let r = Math.trunc(toNum(a[1])), c = a[2] === undefined ? undefined : Math.trunc(toNum(a[2]));
        if (c === undefined) { if (arr.length === 1) { c = r; r = 1; } else c = 1; }
        if (r < 1 || c < 1 || r > arr.length || c > arr[0].length) fail(E.REF);
        const v = arr[r - 1][c - 1];
        if (v instanceof CellError) throw v;
        return v;
    });
    def('XLOOKUP', 3, 4, (a) => {
        const key = lookupKey(a[0]), look = flat(a[1]), ret = flat(a[2]);
        if (look.length !== ret.length) fail(E.VALUE);
        for (let i = 0; i < look.length; i++) {
            if (look[i] !== null && compare(look[i], key) === 0) {
                if (ret[i] instanceof CellError) throw ret[i];
                return ret[i];
            }
        }
        if (a[3] !== undefined) return S(a[3]);
        return fail(E.NA);
    });
    def('ROWS', 1, 1, (a) => (isArr(a[0]) ? a[0].length : 1));
    def('COLUMNS', 1, 1, (a) => (isArr(a[0]) ? (a[0][0] || []).length : 1));
    defLazy('ROW', 0, 1, (args, ctx) => (args.length ? (args[0].r1 !== undefined ? args[0].r1 : fail(E.VALUE)) + 1 : ctx.row + 1));
    defLazy('COLUMN', 0, 1, (args, ctx) => (args.length ? (args[0].c1 !== undefined ? args[0].c1 : fail(E.VALUE)) + 1 : ctx.col + 1));

    // text
    def('LEN', 1, 1, (a) => toStr(a[0]).length);
    def('UPPER', 1, 1, (a) => toStr(a[0]).toUpperCase());
    def('LOWER', 1, 1, (a) => toStr(a[0]).toLowerCase());
    def('PROPER', 1, 1, (a) => toStr(a[0]).toLowerCase().replace(/(^|[^\p{L}\p{N}])(\p{L})/gu, (m, p, c) => p + c.toUpperCase()));
    def('TRIM', 1, 1, (a) => toStr(a[0]).trim().replace(/\s+/g, ' '));
    def('LEFT', 1, 2, (a) => { const n = a[1] === undefined ? 1 : Math.trunc(toNum(a[1])); if (n < 0) fail(E.VALUE); return toStr(a[0]).slice(0, n); });
    def('RIGHT', 1, 2, (a) => { const n = a[1] === undefined ? 1 : Math.trunc(toNum(a[1])); if (n < 0) fail(E.VALUE); const s = toStr(a[0]); return n === 0 ? '' : s.slice(-n); });
    def('MID', 3, 3, (a) => { const st = Math.trunc(toNum(a[1])), n = Math.trunc(toNum(a[2])); if (st < 1 || n < 0) fail(E.VALUE); return toStr(a[0]).substr(st - 1, n); });
    def('REPT', 2, 2, (a) => { const n = Math.trunc(toNum(a[1])); if (n < 0) fail(E.VALUE); return toStr(a[0]).repeat(n); });
    def('CONCATENATE', 1, Infinity, (a) => a.map(toStr).join(''));
    def('CONCAT', 1, Infinity, (a) => { let s = ''; for (const x of a) for (const v of flat(x)) { if (v instanceof CellError) throw v; s += toStr(v); } return s; });
    def('TEXTJOIN', 3, Infinity, (a) => {
        const delim = toStr(a[0]), skip = toBool(a[1]), parts = [];
        for (const x of a.slice(2)) for (const v of flat(x)) {
            if (v instanceof CellError) throw v;
            const s = toStr(v);
            if (skip && s === '') continue;
            parts.push(s);
        }
        return parts.join(delim);
    });
    def('SUBSTITUTE', 3, 4, (a) => {
        const text = toStr(a[0]), from = toStr(a[1]), to = toStr(a[2]);
        if (from === '') return text;
        if (a[3] === undefined) return text.split(from).join(to);
        const which = Math.trunc(toNum(a[3]));
        if (which < 1) fail(E.VALUE);
        let idx = -1, from0 = 0;
        for (let k = 0; k < which; k++) { idx = text.indexOf(from, from0); if (idx < 0) return text; from0 = idx + from.length; }
        return text.slice(0, idx) + to + text.slice(idx + from.length);
    });
    def('FIND', 2, 3, (a) => { const i = toStr(a[1]).indexOf(toStr(a[0]), a[2] === undefined ? 0 : Math.trunc(toNum(a[2])) - 1); if (i < 0) fail(E.VALUE); return i + 1; });
    def('SEARCH', 2, 3, (a) => { const i = toStr(a[1]).toLowerCase().indexOf(toStr(a[0]).toLowerCase(), a[2] === undefined ? 0 : Math.trunc(toNum(a[2])) - 1); if (i < 0) fail(E.VALUE); return i + 1; });
    def('VALUE', 1, 1, (a) => { const v = S(a[0]); if (typeof v === 'number') return v; const n = numericString(toStr(v)); if (n === null) fail(E.VALUE); return n; });

    /* ---------- dates (Excel serial numbers: 1 = 1900-01-01, whole part = day, fraction = time of day) ---------- */
    const DAY_MS = 86400000, EPOCH_MS = Date.UTC(1899, 11, 30);
    const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

    /** y / m (1-12) / d to a serial; out-of-range months and days roll over like in Excel. */
    function ymdToSerial(y, m, d) {
        const dt = new Date(0);
        dt.setUTCFullYear(y, m - 1, d);
        dt.setUTCHours(0, 0, 0, 0);
        return Math.round((dt.getTime() - EPOCH_MS) / DAY_MS);
    }
    const serialToDate = (n) => new Date(EPOCH_MS + Math.floor(n) * DAY_MS);   // UTC midnight of that day
    const daysIn = (y, m) => { const d = new Date(0); d.setUTCFullYear(y, m, 0); return d.getUTCDate(); };   // m = 1-12

    /** ISO (2026-11-01) or day-first (01/11/2026, 1.11.2026) text to a serial, null when it is not a date. */
    function parseDateText(s) {
        s = String(s).trim();
        let m, y, mo, d;
        if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
        else if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(s))) { y = +m[3]; mo = +m[2]; d = +m[1]; }
        else return null;
        if (mo < 1 || mo > 12 || d < 1 || d > daysIn(y, mo)) return null;
        return ymdToSerial(y, mo, d);
    }
    function toDateSerial(v) {
        v = S(v);
        if (v === null || v === '') return 0;
        if (typeof v === 'number') return v;
        if (typeof v === 'boolean') fail(E.VALUE);
        const n = numericString(v);
        if (n !== null) return n;
        const d = parseDateText(v);
        if (d === null) fail(E.VALUE);
        return d;
    }
    function addMonths(serial, k) {
        const dt = serialToDate(serial);
        const total = dt.getUTCMonth() + k;
        const ty = dt.getUTCFullYear() + Math.floor(total / 12), tm = ((total % 12) + 12) % 12;
        return { y: ty, m: tm + 1, d: Math.min(dt.getUTCDate(), daysIn(ty, tm + 1)) };
    }
    const timeParts = (n) => { const s = Math.round((n - Math.floor(n)) * 86400) % 86400; return { h: Math.floor(s / 3600), m: Math.floor(s / 60) % 60, s: s % 60 }; };

    def('TODAY', 0, 0, () => { const n = new Date(); return ymdToSerial(n.getFullYear(), n.getMonth() + 1, n.getDate()); });
    def('NOW', 0, 0, () => { const n = new Date(); return ymdToSerial(n.getFullYear(), n.getMonth() + 1, n.getDate()) + (n.getHours() * 3600 + n.getMinutes() * 60 + n.getSeconds()) / 86400; });
    def('DATE', 3, 3, (a) => { let y = Math.trunc(toNum(a[0])); if (y >= 0 && y < 1900) y += 1900; return ymdToSerial(y, Math.trunc(toNum(a[1])), Math.trunc(toNum(a[2]))); });
    def('DATEVALUE', 1, 1, (a) => { const v = S(a[0]); const d = parseDateText(toStr(v)); if (d === null) fail(E.VALUE); return d; });
    def('YEAR', 1, 1, (a) => serialToDate(toDateSerial(a[0])).getUTCFullYear());
    def('MONTH', 1, 1, (a) => serialToDate(toDateSerial(a[0])).getUTCMonth() + 1);
    def('DAY', 1, 1, (a) => serialToDate(toDateSerial(a[0])).getUTCDate());
    def('HOUR', 1, 1, (a) => timeParts(toDateSerial(a[0])).h);
    def('MINUTE', 1, 1, (a) => timeParts(toDateSerial(a[0])).m);
    def('SECOND', 1, 1, (a) => timeParts(toDateSerial(a[0])).s);
    def('WEEKDAY', 1, 2, (a) => {
        const dow = serialToDate(toDateSerial(a[0])).getUTCDay();           // 0 = Sunday
        const type = a[1] === undefined ? 1 : Math.trunc(toNum(a[1]));
        if (type === 1) return dow + 1;
        if (type === 2) return ((dow + 6) % 7) + 1;
        if (type === 3) return (dow + 6) % 7;
        return fail(E.NUM);
    });
    def('EDATE', 2, 2, (a) => { const r = addMonths(toDateSerial(a[0]), Math.trunc(toNum(a[1]))); return ymdToSerial(r.y, r.m, r.d); });
    def('EOMONTH', 2, 2, (a) => { const r = addMonths(toDateSerial(a[0]), Math.trunc(toNum(a[1]))); return ymdToSerial(r.y, r.m + 1, 0); });
    def('DAYS', 2, 2, (a) => Math.floor(toDateSerial(a[0])) - Math.floor(toDateSerial(a[1])));
    def('DATEDIF', 3, 3, (a) => {
        const s = Math.floor(toDateSerial(a[0])), e = Math.floor(toDateSerial(a[1]));
        const unit = toStr(a[2]).toUpperCase();
        if (s > e) fail(E.NUM);
        const x = serialToDate(s), y = serialToDate(e);
        let months = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
        if (y.getUTCDate() < x.getUTCDate()) months--;
        if (unit === 'Y') return Math.floor(months / 12);
        if (unit === 'M') return months;
        if (unit === 'D') return e - s;
        return fail(E.NUM);
    });
    def('NETWORKDAYS', 2, 3, (a) => {
        let s = Math.floor(toDateSerial(a[0])), e = Math.floor(toDateSerial(a[1]));
        const holidays = new Set(a[2] === undefined ? [] : flat(a[2]).filter((v) => v !== null && v !== '').map((v) => Math.floor(toDateSerial(v))));
        const sign = s <= e ? 1 : -1;
        if (sign < 0) [s, e] = [e, s];
        if (e - s > 366 * 200) fail(E.NUM);
        let c = 0;
        for (let d = s; d <= e; d++) { const dow = serialToDate(d).getUTCDay(); if (dow !== 0 && dow !== 6 && !holidays.has(d)) c++; }
        return sign * c;
    });

    /** TEXT(value, format): date formats (dd/mm/yyyy, mmm yyyy, hh:mm ...) and number formats (0.00, #,##0, 0%, "£"0.00). */
    function formatDateSerial(n, fmt) {
        const dt = serialToDate(n), tp = timeParts(n);
        const ampm = /AM\/PM|A\/P/i.test(fmt);
        const tokens = fmt.match(/"[^"]*"|AM\/PM|A\/P|yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|[\s\S]/gi) || [];
        const kinds = tokens.map((tk) => tk.toLowerCase());
        const pad = (x) => String(x).padStart(2, '0');
        return tokens.map((tk, i) => {
            const k = kinds[i];
            if (k[0] === '"') return tk.slice(1, -1);
            if (k === 'm' || k === 'mm') {      // minutes right after hours or right before seconds, otherwise month
                const prev = kinds.slice(0, i).reverse().find((x) => /^[a-z]/.test(x) && x !== 'am/pm');
                const next = kinds.slice(i + 1).find((x) => /^[a-z]/.test(x));
                if ((prev && /^h/.test(prev)) || (next && /^s/.test(next))) return k === 'mm' ? pad(tp.m) : String(tp.m);
                return k === 'mm' ? pad(dt.getUTCMonth() + 1) : String(dt.getUTCMonth() + 1);
            }
            switch (k) {
                case 'yyyy': return String(dt.getUTCFullYear());
                case 'yy': return pad(dt.getUTCFullYear() % 100);
                case 'mmmm': return MONTHS[dt.getUTCMonth()];
                case 'mmm': return MONTHS[dt.getUTCMonth()].slice(0, 3);
                case 'dddd': return DAYS[dt.getUTCDay()];
                case 'ddd': return DAYS[dt.getUTCDay()].slice(0, 3);
                case 'dd': return pad(dt.getUTCDate());
                case 'd': return String(dt.getUTCDate());
                case 'hh': return pad(ampm ? (tp.h % 12 || 12) : tp.h);
                case 'h': return String(ampm ? (tp.h % 12 || 12) : tp.h);
                case 'ss': return pad(tp.s);
                case 's': return String(tp.s);
                case 'am/pm': return tp.h < 12 ? 'AM' : 'PM';
                case 'a/p': return tp.h < 12 ? 'A' : 'P';
            }
            return tk;
        }).join('');
    }
    function formatNumber(n, fmt) {
        const m = /[#0][#0,]*(?:\.[0#]+)?%?/.exec(fmt);
        if (!m) return fmt.replace(/"/g, '');
        const pat = m[0], pre = fmt.slice(0, m.index).replace(/"/g, ''), post = fmt.slice(m.index + pat.length).replace(/"/g, '');
        const percent = pat.endsWith('%'), thousands = pat.includes(',');
        const [intPat, decPat = ''] = pat.replace('%', '').split('.');
        const decimals = decPat.length, intMin = (intPat.match(/0/g) || []).length;
        const val = roundTo(Math.abs(percent ? n * 100 : n), decimals, 'round');
        let [i, d = ''] = val.toFixed(decimals).split('.');
        i = i.padStart(intMin, '0');
        if (thousands) i = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        return pre + (n < 0 && val !== 0 ? '-' : '') + i + (decimals ? '.' + d : '') + (percent ? '%' : '') + post;
    }
    def('TEXT', 2, 2, (a) => {
        let v = S(a[0]);
        const fmt = toStr(a[1]);
        if (typeof v === 'string' && numericString(v) === null) { const d = parseDateText(v); if (d === null) return v; v = d; }
        const n = toNum(v);
        const bare = fmt.replace(/"[^"]*"/g, '');
        return /[ymdhs]/i.test(bare) ? formatDateSerial(n, fmt) : formatNumber(n, fmt);
    });

    // arrays (results spill over neighbouring cells - see Spreadsheet)
    const grid = (v) => (isArr(v) ? v : [[v === undefined ? null : v]]);
    const transposeGrid = (g) => (g.length ? g[0].map((_, c) => g.map((row) => row[c])) : []);
    const keyOf = (v) => (v === null || v === '' ? 'b' : v instanceof CellError ? 'e' + v.code : typeof v === 'string' ? 's' + v.toLowerCase() : typeof v + v);
    const cmpSort = (x, y, asc) => {
        const bx = x === null || x === '', by = y === null || y === '';
        if (bx || by) return bx === by ? 0 : (bx ? 1 : -1);          // blanks last, both directions
        const ex = x instanceof CellError, ey = y instanceof CellError;
        if (ex || ey) return ex === ey ? 0 : (ex ? 1 : -1);
        const d = compare(x, y);
        return asc ? d : -d;
    };
    const ascending = (v) => (v === undefined ? true : (v = S(v), typeof v === 'boolean' ? v : toNum(v) > 0));   // TRUE / 1 = ascending, FALSE / -1 = descending

    def('ARRAYFORMULA', 1, 1, (a) => a[0]);
    def('TRANSPOSE', 1, 1, (a) => transposeGrid(grid(a[0])));
    def('SEQUENCE', 1, 4, (a) => {
        const rows = Math.trunc(toNum(a[0])), cols = a[1] === undefined ? 1 : Math.trunc(toNum(a[1]));
        const start = a[2] === undefined ? 1 : toNum(a[2]), step = a[3] === undefined ? 1 : toNum(a[3]);
        if (rows < 1 || cols < 1 || rows * cols > 1e6) fail(E.NUM);
        const out = [];
        for (let r = 0; r < rows; r++) { const line = []; for (let c = 0; c < cols; c++) line.push(start + (r * cols + c) * step); out.push(line); }
        return out;
    });
    def('UNIQUE', 1, 3, (a) => {
        let g = grid(a[0]);
        const byCol = a[1] !== undefined && toBool(a[1]), once = a[2] !== undefined && toBool(a[2]);
        if (byCol) g = transposeGrid(g);
        const seen = new Map(), order = [];
        for (const row of g) {
            const k = row.map(keyOf).join('\u0001');
            const e = seen.get(k);
            if (e) e.n++; else { const n = { row, n: 1 }; seen.set(k, n); order.push(n); }
        }
        const out = order.filter((e) => !once || e.n === 1).map((e) => e.row);
        if (!out.length) fail(E.NA);
        return byCol ? transposeGrid(out) : out;
    });
    def('FILTER', 2, 3, (a) => {
        const g = grid(a[0]), inc = grid(a[1]);
        const byRow = inc.length === g.length && inc[0].length === 1;
        const byCol = !byRow && inc.length === 1 && inc[0].length === g[0].length;
        if (!byRow && !byCol) fail(E.VALUE);
        const keep = (v) => { if (v instanceof CellError) throw v; return v === true || (typeof v === 'number' && v !== 0); };
        let out;
        if (byRow) out = g.filter((_, i) => keep(inc[i][0]));
        else { const k = inc[0].map(keep); out = g.map((row) => row.filter((_, j) => k[j])); if (!out[0].length) out = []; }
        if (!out.length) { if (a[2] !== undefined) return a[2]; fail(E.NA); }
        return out;
    });
    // SORT(range, col, asc, [col2, asc2 ...])  (Sheets)   or   SORT(array, index, 1|-1, [by_col])  (Excel)
    def('SORT', 1, Infinity, (a) => {
        let g = grid(a[0]);
        const pairs = [];
        let byCol = false;
        const p3 = a[3] === undefined ? undefined : S(a[3]);
        if (a.length >= 4 && p3 !== undefined && typeof p3 !== 'boolean') {
            for (let i = 1; i < a.length; i += 2) pairs.push([Math.trunc(toNum(a[i])), ascending(a[i + 1])]);
        } else {
            pairs.push([a[1] === undefined ? 1 : Math.trunc(toNum(a[1])), ascending(a[2])]);
            byCol = p3 !== undefined && toBool(p3);
        }
        if (byCol) g = transposeGrid(g);
        const w = g.length ? g[0].length : 0;
        for (const [c] of pairs) if (c < 1 || c > w) fail(E.VALUE);
        const idx = g.map((_, i) => i);
        idx.sort((x, y) => { for (const [c, asc] of pairs) { const d = cmpSort(g[x][c - 1], g[y][c - 1], asc); if (d) return d; } return x - y; });
        const out = idx.map((i) => g[i]);
        return byCol ? transposeGrid(out) : out;
    });
    def('SORTBY', 2, Infinity, (a) => {
        const g = grid(a[0]);
        const keys = [];
        for (let i = 1; i < a.length; i += 2) {
            const vec = flat(grid(a[i]));
            if (vec.length !== g.length) fail(E.VALUE);
            keys.push([vec, ascending(a[i + 1])]);
        }
        const idx = g.map((_, i) => i);
        idx.sort((x, y) => { for (const [vec, asc] of keys) { const d = cmpSort(vec[x], vec[y], asc); if (d) return d; } return x - y; });
        return idx.map((i) => g[i]);
    });

    // =SQL("select ... from Table where x = ?", param, ...) -> header row + result rows (spills like UNIQUE)
    def('SQL', 1, Infinity, (a, ctx) => {
        const q = a[0];
        if (q instanceof CellError) throw q;
        if (typeof q !== 'string' || !q.trim()) fail(E.VALUE);
        if (!ctx.sql) fail(E.NAME);
        let res;
        try { res = ctx.sql(q, a.slice(1).map((v) => (Array.isArray(v) ? (v[0] && v[0][0] !== undefined ? v[0][0] : null) : v))); }
        catch (e) {
            if (e instanceof CellError) throw e;
            if (e && e.name === 'SqlError') throw new CellError(E.SQL, e.message);
            throw e;
        }
        return [res.columns.slice()].concat(res.rows.map((r) => r.map((v) => (v === undefined || v === null ? '' : v))));
    });

    // SUBTOTAL ignores rows hidden by a filter and other SUBTOTAL cells (so totals of totals work)
    defLazy('SUBTOTAL', 2, Infinity, (args, ctx, ev) => {
        const code = Math.trunc(toNum(ev(args[0], ctx)));
        const base = code > 100 ? code - 100 : code;
        if (!(base >= 1 && base <= 11)) fail(E.VALUE);
        const vals = [];
        for (let i = 1; i < args.length; i++) {
            let a = args[i];
            if (a.t === 'name' && ctx.resolveName) {            // a named range is still a range (hidden rows are skipped)
                const def = ctx.resolveName(a.v);
                const c = def != null ? compile(def) : null;
                if (c && c.ast && (c.ast.t === 'range' || c.ast.t === 'ref')) a = c.ast;
            }
            if (a.t === 'sref') { const x = srefRange(a, ctx); a = { t: 'range', sheet: x.sheet, r1: x.r1, c1: x.c1, r2: x.r2, c2: x.c2 }; }
            if (a.t === 'range' || a.t === 'ref') {
                if (a.sheet && ctx.hasSheet && !ctx.hasSheet(a.sheet)) fail(E.REF);
                const r2 = a.t === 'ref' ? a.r1 : a.r2, c2 = a.t === 'ref' ? a.c1 : a.c2;
                const rr1 = Math.min(a.r1, r2), cc1 = Math.min(a.c1, c2);
                const g = ctx.getRange(a.sheet, a.r1, a.c1, r2, c2);
                for (let r = 0; r < g.length; r++) {
                    if (ctx.isHidden && ctx.isHidden(a.sheet, rr1 + r, code > 100)) continue;   // 101-111 also skip rows hidden by hand
                    for (let c = 0; c < g[r].length; c++) {
                        if (ctx.isSubtotal && ctx.isSubtotal(a.sheet, rr1 + r, cc1 + c)) continue;
                        vals.push(g[r][c]);
                    }
                }
            } else for (const v of flat(ev(a, ctx))) vals.push(v);
        }
        if (base === 3) return vals.filter((v) => v !== null && v !== '' && v !== undefined).length;
        if (base === 2) return vals.filter((v) => typeof v === 'number').length;
        const nums = [];
        for (const v of vals) { if (v instanceof CellError) throw v; if (typeof v === 'number') nums.push(v); }
        const sum = nums.reduce((x, y) => x + y, 0);
        const ss = (m) => nums.reduce((x, y) => x + (y - m) * (y - m), 0);
        switch (base) {
            case 1: if (!nums.length) fail(E.DIV0); return sum / nums.length;
            case 4: return nums.length ? Math.max(...nums) : 0;
            case 5: return nums.length ? Math.min(...nums) : 0;
            case 6: return nums.length ? nums.reduce((x, y) => x * y, 1) : 0;
            case 7: if (nums.length < 2) fail(E.DIV0); return Math.sqrt(ss(sum / nums.length) / (nums.length - 1));
            case 8: if (!nums.length) fail(E.DIV0); return Math.sqrt(ss(sum / nums.length) / nums.length);
            case 9: return sum;
            case 10: if (nums.length < 2) fail(E.DIV0); return ss(sum / nums.length) / (nums.length - 1);
            case 11: if (!nums.length) fail(E.DIV0); return ss(sum / nums.length) / nums.length;
        }
        return fail(E.VALUE);
    });

    /* ---------- evaluator ---------- */
    function refValue(n, ctx) {
        if (n.sheet && ctx.hasSheet && !ctx.hasSheet(n.sheet)) fail(E.REF);
        return ctx.getCell(n.sheet, n.r1, n.c1);
    }
    /** Scalar binary operator. */
    function binOp(op, a, b) {
        if (a instanceof CellError) throw a;
        if (b instanceof CellError) throw b;
        switch (op) {
            case '+': return toNum(a) + toNum(b);
            case '-': return toNum(a) - toNum(b);
            case '*': return toNum(a) * toNum(b);
            case '/': { const d = toNum(b); if (d === 0) fail(E.DIV0); return toNum(a) / d; }
            case '^': { const r = Math.pow(toNum(a), toNum(b)); if (!isFinite(r)) fail(E.NUM); return r; }
            case '&': return toStr(a) + toStr(b);
            case '=': return compare(a, b) === 0;
            case '<>': return compare(a, b) !== 0;
            case '<': return compare(a, b) < 0;
            case '>': return compare(a, b) > 0;
            case '<=': return compare(a, b) <= 0;
            case '>=': return compare(a, b) >= 0;
        }
        return fail(E.ERROR);
    }
    /* element-wise arithmetic on ranges / arrays (a 1x1 array behaves like a scalar) */
    const isBig = (v) => isArr(v) && !(v.length === 1 && v[0].length === 1);
    const cellOf = (fn) => (v) => { try { return fn(v); } catch (e) { if (e instanceof CellError) return e; throw e; } };
    function mapArr(x, fn) {
        const f = cellOf(fn);
        return x.map((row) => row.map((v) => f(v)));
    }
    function zipArr(x, y, fn) {
        const gx = isArr(x) ? x : [[x]], gy = isArr(y) ? y : [[y]];
        const hx = gx.length, wx = gx[0].length, hy = gy.length, wy = gy[0].length;
        const h = Math.max(hx, hy), w = Math.max(wx, wy);
        const out = [];
        for (let i = 0; i < h; i++) {
            const line = [];
            for (let j = 0; j < w; j++) {
                const ix = hx === 1 ? 0 : i, jx = wx === 1 ? 0 : j, iy = hy === 1 ? 0 : i, jy = wy === 1 ? 0 : j;
                if (ix >= hx || jx >= wx || iy >= hy || jy >= wy) { line.push(new CellError(E.NA)); continue; }
                try { line.push(fn(gx[ix][jx], gy[iy][jy])); } catch (e) { if (e instanceof CellError) line.push(e); else throw e; }
            }
            out.push(line);
        }
        return out;
    }

    /** Absolute range a structured reference points at (throws #REF! when the table or column does not exist). */
    function srefRange(n, ctx) {
        if (!ctx.resolveTable) fail(E.REF);
        const t = ctx.resolveTable(n.table, ctx.row, ctx.col);
        if (!t) fail(E.REF);
        const colIdx = (name) => {
            const l = String(name).trim().toLowerCase();
            const i = t.headers.findIndex((h) => String(h == null ? '' : h).trim().toLowerCase() === l);
            if (i < 0) fail(E.REF);
            return t.c1 + i;
        };
        let c1 = t.c1, c2 = t.c2;
        if (n.c1) { c1 = colIdx(n.c1); c2 = n.c2 ? colIdx(n.c2) : c1; if (c2 < c1) { const x = c1; c1 = c2; c2 = x; } }
        let r1 = t.r1 + 1, r2 = t.r2;
        if (n.special === 'all') r1 = t.r1;
        else if (n.special === 'headers') { r1 = t.r1; r2 = t.r1; }
        if (n.thisRow) {
            if (ctx.row < t.r1 + 1 || ctx.row > t.r2) fail(E.VALUE);      // [@Col] only works on the table's own rows
            r1 = r2 = ctx.row;
        }
        return { sheet: t.sheet, r1, c1, r2, c2 };
    }

    function evalNode(n, ctx) {
        switch (n.t) {
            case 'num': case 'str': case 'bool': return n.v;
            case 'blank': return null;
            case 'lit': return n.v;
            case 'err': throw new CellError(n.v);
            case 'name': {
                const def = ctx.resolveName ? ctx.resolveName(n.v) : undefined;     // named range / constant
                if (def === undefined || def === null) return fail(E.NAME);
                const c = compile(def);
                if (!c.ast) return fail(E.NAME);
                const depth = (ctx.nameDepth || 0) + 1;
                if (depth > 8) return fail(E.REF);                                  // names pointing at each other
                ctx.nameDepth = depth;
                try { return evalNode(c.ast, ctx); } finally { ctx.nameDepth = depth - 1; }
            }
            case 'ref': {
                const v = refValue(n, ctx);
                if (v instanceof CellError) throw v;
                return v;
            }
            case 'range':
                if (n.sheet && ctx.hasSheet && !ctx.hasSheet(n.sheet)) fail(E.REF);
                return ctx.getRange(n.sheet, n.r1, n.c1, n.r2, n.c2);
            case 'sref': {
                const a = srefRange(n, ctx);
                if (a.r1 === a.r2 && a.c1 === a.c2) { const v = ctx.getCell(a.sheet, a.r1, a.c1); if (v instanceof CellError) throw v; return v; }
                return ctx.getRange(a.sheet, a.r1, a.c1, a.r2, a.c2);
            }
            case 'un': {
                const x = evalNode(n.a, ctx);
                if (isBig(x)) return mapArr(x, (v) => (n.op === '-' ? -toNum(v) : v));
                const v = S(x);
                return n.op === '-' ? -toNum(v) : v;
            }
            case 'pct': {
                const x = evalNode(n.a, ctx);
                if (isBig(x)) return mapArr(x, (v) => toNum(v) / 100);
                return toNum(x) / 100;
            }
            case 'bin': {
                const x = evalNode(n.a, ctx), y = evalNode(n.b, ctx);
                if (isBig(x) || isBig(y)) return zipArr(x, y, (a, b) => binOp(n.op, a, b));
                return binOp(n.op, S(x), S(y));
            }
            case 'fn': {
                const f = FUNCS[n.name];
                if (!f) fail(E.NAME);
                if (n.args.length < f.min || n.args.length > f.max) fail(E.NA);
                if (f.lazy) return f.fn(n.args, ctx, evalNode);
                const args = n.args.map((a) => (a.t === 'ref' ? [[
                    (a.sheet && ctx.hasSheet && !ctx.hasSheet(a.sheet)) ? fail(E.REF) : ctx.getCell(a.sheet, a.r1, a.c1)
                ]] : (a.t === 'blank' ? undefined : evalNode(a, ctx))));
                return f.fn(args, ctx);
            }
        }
        return fail(E.ERROR);
    }

    /**
     * ctx: { row, col, getCell(sheet,r,c), getRange(sheet,r1,c1,r2,c2) -> 2D array, hasSheet?(name) }
     * Returns a number | string | boolean | null | CellError.
     */
    function evaluate(ast, ctx) {
        try {
            let v = evalNode(ast, ctx);
            if (isArr(v)) v = v.length && v[0].length ? v[0][0] : null;
            if (v instanceof CellError) return v;
            if (v === undefined) return null;
            if (typeof v === 'number') {
                if (!isFinite(v)) return new CellError(E.NUM);
                return v === 0 ? 0 : +v.toPrecision(15);
            }
            return v;
        } catch (e) {
            if (e instanceof CellError) return e;
            if (api.debug && typeof console !== 'undefined') console.error(e);
            return new CellError(E.ERROR);
        }
    }

    /** Like evaluate() but keeps arrays: returns a scalar or a 2D array of scalars / CellErrors. */
    function evaluateArray(ast, ctx) {
        try {
            const v = evalNode(ast, ctx);
            if (!isArr(v)) return evaluate({ t: 'lit', v }, ctx);
            if (v.length === 1 && v[0].length === 1) return evaluate({ t: 'lit', v: v[0][0] }, ctx);
            if (!v.length || !v[0].length) return null;
            return v.map((row) => row.map((x) => {
                if (x === undefined) return null;
                if (typeof x === 'number') return isFinite(x) ? (x === 0 ? 0 : +x.toPrecision(15)) : new CellError(E.NUM);
                return x;
            }));
        } catch (e) {
            if (e instanceof CellError) return e;
            if (api.debug && typeof console !== 'undefined') console.error(e);
            return new CellError(E.ERROR);
        }
    }

    /* ---------- reference utilities ---------- */
    function collectRefs(ast, out = []) {
        if (!ast || typeof ast !== 'object') return out;
        if (ast.t === 'ref' || ast.t === 'range') out.push(ast);
        if (ast.a) collectRefs(ast.a, out);
        if (ast.b) collectRefs(ast.b, out);
        if (ast.args) ast.args.forEach((x) => collectRefs(x, out));
        return out;
    }

    function formatRef(r) {
        const sh = r.sheet
            ? (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(r.sheet) && !/^[A-Za-z]{1,3}\d+$/.test(r.sheet)
                ? r.sheet : "'" + r.sheet.replace(/'/g, "''") + "'") + '!'
            : '';
        const cell = (ac, c, ar, r0) => (ac ? '$' : '') + indexToCol(c) + (ar ? '$' : '') + (r0 + 1);
        if (r.wholeCol) return sh + (r.ac1 ? '$' : '') + indexToCol(r.c1) + ':' + (r.ac2 ? '$' : '') + indexToCol(r.c2);
        if (!r.isRange) return sh + cell(r.ac1, r.c1, r.ar1, r.r1);
        return sh + cell(r.ac1, r.c1, r.ar1, r.r1) + ':' + cell(r.ac2, r.c2, r.ar2, r.r2);
    }

    /**
     * Rewrite every reference in a formula string. fn(ref) returns a new ref object
     * (same shape as token refs) or null -> the reference becomes #REF!.
     * String literals and function names are left alone.
     */
    function transformRefs(formula, fn) {
        const hasEq = formula[0] === '=';
        const src = hasEq ? formula.slice(1) : formula;
        let toks;
        try { toks = tokenize(src); } catch (e) { return formula; }
        let out = '', last = 0;
        for (const t of toks) {
            if (t.type !== 'ref') continue;
            const nr = fn(Object.assign({}, t.ref));
            out += src.slice(last, t.start) + (nr ? formatRef(nr) : '#REF!');
            last = t.end;
        }
        return (hasEq ? '=' : '') + out + src.slice(last);
    }

    /** Move relative references by (dRow,dCol) like copy/paste or fill does. */
    function shiftRefs(formula, dRow, dCol) {
        return transformRefs(formula, (r) => {
            if (!r.ac1) r.c1 += dCol;
            if (!r.ar1) r.r1 += dRow;
            if (!r.ac2) r.c2 += dCol;
            if (!r.ar2 && r.r2 !== Infinity) r.r2 += dRow;
            if (r.r1 < 0 || r.c1 < 0 || r.c2 < 0 || r.r2 < 0) return null;
            return r;
        });
    }

    const isFormula = (raw) => typeof raw === 'string' && raw.length > 1 && raw[0] === '=';

    const api = {
        CellError, ERR: E, FUNCS, FUNCTION_NAMES: Object.keys(FUNCS).sort(),
        tokenize, compile, evaluate, evaluateArray, collectRefs, transformRefs, shiftRefs, formatRef, isFormula,
        colToIndex, indexToCol, numericString, numToStr, ymdToSerial, serialToDate, formatDateSerial, parseDateText, debug: false
    };
    return api;
});
