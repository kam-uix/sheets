/* =====================================================================
 *  KAM Sheets - a small SQL engine for =SQL("SELECT ...")
 *
 *    SELECT [DISTINCT] item, ... FROM source [alias]
 *      [INNER | LEFT] JOIN source [alias] ON condition ...
 *      [WHERE ...] [GROUP BY ...] [HAVING ...] [ORDER BY expr [ASC|DESC], ...] [LIMIT n [OFFSET m]]
 *
 *  Expressions: + - * / %  ||  = <> != < > <= >=  AND OR NOT  IS [NOT] NULL  [NOT] IN (...)  [NOT] BETWEEN  [NOT] LIKE
 *  CASE WHEN ... END, ? parameters, aggregates COUNT SUM AVG MIN MAX GROUP_CONCAT (COUNT(DISTINCT x) too),
 *  scalar functions UPPER LOWER LENGTH TRIM SUBSTR REPLACE ROUND ABS FLOOR CEIL COALESCE IFNULL NULLIF IF CONCAT
 *  YEAR MONTH DAY.
 *  Text compares ignore case (like the rest of the sheet); blanks sort last; NULL never equals anything.
 *
 *  KSSql.run(sql, resolve, opts) -> { columns: [...], rows: [[...]] }  (throws SqlError)
 *    resolve({ kind: 'name', name } | { kind: 'range', sheet, a1 }) -> { columns: [...], rows: [[...]] }
 *    opts: { params: [...], parseDate(text) -> serial | null, serialToParts(n) -> {y, m, d} }
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KSSql = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    class SqlError extends Error { constructor(m) { super(m); this.name = 'SqlError'; } }
    const fail = (msg) => { throw new SqlError(msg); };

    /* ---------------------------------------------------------------- tokenizer */
    function tokenize(src) {
        const toks = [];
        let i = 0;
        const n = src.length;
        while (i < n) {
            const ch = src[i];
            if (/\s/.test(ch)) { i++; continue; }
            if (ch === '-' && src[i + 1] === '-') { while (i < n && src[i] !== '\n') i++; continue; }   // -- comment
            const start = i;
            if (ch === "'") {
                let s = '';
                i++;
                for (;;) {
                    if (i >= n) fail('Unterminated string');
                    if (src[i] === "'") { if (src[i + 1] === "'") { s += "'"; i += 2; continue; } i++; break; }
                    s += src[i++];
                }
                toks.push({ t: 'str', v: s, start, end: i });
                continue;
            }
            if (ch === '"' || ch === '`' || ch === '[') {
                const close = ch === '[' ? ']' : ch;
                let s = '';
                i++;
                for (;;) {
                    if (i >= n) fail('Unterminated name');
                    if (src[i] === close) { if (close !== ']' && src[i + 1] === close) { s += close; i += 2; continue; } i++; break; }
                    s += src[i++];
                }
                toks.push({ t: 'qid', v: s, dq: ch === '"', start, end: i });
                continue;
            }
            if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
                const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
                toks.push({ t: 'num', v: Number(m[0]), start, end: i + m[0].length });
                i += m[0].length;
                continue;
            }
            if (/[A-Za-z_\u00C0-\uFFFF]/.test(ch)) {
                const m = /^[A-Za-z_\u00C0-\uFFFF][A-Za-z0-9_\u00C0-\uFFFF$]*/.exec(src.slice(i));
                toks.push({ t: 'id', v: m[0], start, end: i + m[0].length });
                i += m[0].length;
                continue;
            }
            const two = src.substr(i, 2);
            if (['<=', '>=', '<>', '!=', '||'].includes(two)) { toks.push({ t: 'op', v: two === '!=' ? '<>' : two, start, end: i + 2 }); i += 2; continue; }
            if ('+-*/%=<>(),.?!:;'.includes(ch)) { toks.push({ t: 'op', v: ch, start, end: i + 1 }); i++; continue; }
            fail('Unexpected character "' + ch + '"');
        }
        return toks;
    }

    /* ---------------------------------------------------------------- parser */
    const AGGS = new Set(['COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'GROUP_CONCAT']);
    const RESERVED = new Set(['SELECT', 'FROM', 'WHERE', 'GROUP', 'BY', 'HAVING', 'ORDER', 'LIMIT', 'OFFSET', 'JOIN', 'INNER', 'LEFT', 'OUTER', 'ON', 'AS',
        'AND', 'OR', 'NOT', 'IN', 'IS', 'NULL', 'LIKE', 'BETWEEN', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'DISTINCT', 'ASC', 'DESC', 'TRUE', 'FALSE']);

    function parse(src) {
        const toks = tokenize(src);
        let p = 0;
        let paramCount = 0;
        const peek = (k = 0) => toks[p + k];
        const isKw = (kw, k = 0) => { const t = peek(k); return t && t.t === 'id' && t.v.toUpperCase() === kw; };
        const isOp = (op, k = 0) => { const t = peek(k); return t && t.t === 'op' && t.v === op; };
        const near = () => { const t = peek(); return t ? '"' + src.slice(t.start, Math.min(src.length, t.start + 20)) + '"' : 'the end'; };
        const eatKw = (kw) => { if (isKw(kw)) { p++; return true; } return false; };
        const eatOp = (op) => { if (isOp(op)) { p++; return true; } return false; };
        const needKw = (kw) => { if (!eatKw(kw)) fail('Expected ' + kw + ' near ' + near()); };
        const needOp = (op) => { if (!eatOp(op)) fail('Expected "' + op + '" near ' + near()); };

        function parseSource() {
            const t = peek();
            if (!t) fail('Expected a table after FROM');
            let sheet = null;
            // Sheet!A1:B9  /  'My sheet'!A1:B9  /  [My sheet]!A1:B9
            if ((t.t === 'id' || t.t === 'qid' || t.t === 'str') && isOp('!', 1)) {
                sheet = t.v; p += 2;
                const a = peek();
                if (!a || a.t !== 'id') fail('Expected a cell range after "!"');
                p++;
                let a1 = a.v;
                if (eatOp(':')) { const b = peek(); if (!b || b.t !== 'id') fail('Bad range'); p++; a1 += ':' + b.v; }
                return { kind: 'range', sheet, a1 };
            }
            if (t.t === 'id' && /^[A-Za-z]{1,3}\d+$/.test(t.v) && isOp(':', 1)) {
                p += 2;
                const b = peek();
                if (!b || b.t !== 'id') fail('Bad range');
                p++;
                return { kind: 'range', sheet: null, a1: t.v + ':' + b.v };
            }
            if (t.t === 'id' && RESERVED.has(t.v.toUpperCase())) fail('Expected a table name near ' + near());
            if (t.t !== 'id' && t.t !== 'qid' && t.t !== 'str') fail('Expected a table name near ' + near());
            p++;
            return { kind: 'name', name: t.v };
        }

        function parseAlias(requireAs) {
            if (eatKw('AS')) { const t = peek(); if (!t || (t.t !== 'id' && t.t !== 'qid' && t.t !== 'str')) fail('Expected a name after AS'); p++; return t.v; }
            const t = peek();
            if (!requireAs && t && (t.t === 'qid' || (t.t === 'id' && !RESERVED.has(t.v.toUpperCase())))) { p++; return t.v; }
            return null;
        }

        /* expressions, lowest precedence first */
        function parseExpr() { return parseOr(); }
        function parseOr() { let l = parseAnd(); while (eatKw('OR')) l = { t: 'bin', op: 'OR', a: l, b: parseAnd() }; return l; }
        function parseAnd() { let l = parseNot(); while (eatKw('AND')) l = { t: 'bin', op: 'AND', a: l, b: parseNot() }; return l; }
        function parseNot() { if (eatKw('NOT')) return { t: 'un', op: 'NOT', a: parseNot() }; return parseCmp(); }
        function parseCmp() {
            let l = parseAdd();
            for (;;) {
                const t = peek();
                if (t && t.t === 'op' && ['=', '<>', '<', '>', '<=', '>='].includes(t.v)) { p++; l = { t: 'bin', op: t.v, a: l, b: parseAdd() }; continue; }
                if (isKw('IS')) {
                    p++;
                    const neg = eatKw('NOT');
                    needKw('NULL');
                    l = { t: 'isnull', a: l, neg };
                    continue;
                }
                let neg = false;
                if (isKw('NOT') && (isKw('IN', 1) || isKw('BETWEEN', 1) || isKw('LIKE', 1))) { p++; neg = true; }
                if (eatKw('IN')) {
                    needOp('(');
                    const list = [];
                    if (!isOp(')')) do { list.push(parseExpr()); } while (eatOp(','));
                    needOp(')');
                    l = { t: 'in', a: l, list, neg };
                    continue;
                }
                if (eatKw('BETWEEN')) { const lo = parseAdd(); needKw('AND'); const hi = parseAdd(); l = { t: 'between', a: l, lo, hi, neg }; continue; }
                if (eatKw('LIKE')) { l = { t: 'like', a: l, pat: parseAdd(), neg }; continue; }
                return l;
            }
        }
        function parseAdd() {
            let l = parseMul();
            for (;;) {
                const t = peek();
                if (t && t.t === 'op' && (t.v === '+' || t.v === '-' || t.v === '||')) { p++; l = { t: 'bin', op: t.v, a: l, b: parseMul() }; } else return l;
            }
        }
        function parseMul() {
            let l = parseUnary();
            for (;;) {
                const t = peek();
                if (t && t.t === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) { p++; l = { t: 'bin', op: t.v, a: l, b: parseUnary() }; } else return l;
            }
        }
        function parseUnary() {
            if (eatOp('-')) return { t: 'un', op: '-', a: parseUnary() };
            if (eatOp('+')) return parseUnary();
            return parsePrimary();
        }
        function parsePrimary() {
            const t = peek();
            if (!t) fail('Unexpected end of query');
            if (t.t === 'num') { p++; return { t: 'lit', v: t.v }; }
            if (t.t === 'str') { p++; return { t: 'lit', v: t.v }; }
            if (isOp('?')) { p++; return { t: 'param', i: paramCount++ }; }
            if (isOp('(')) { p++; const e = parseExpr(); needOp(')'); return e; }
            if (t.t === 'qid') {
                p++;
                if (isOp('.')) { p++; const c = peek(); if (!c || (c.t !== 'id' && c.t !== 'qid')) fail('Expected a column after "."'); p++; return { t: 'col', table: t.v, name: c.v }; }
                return { t: 'col', table: null, name: t.v, dq: !!t.dq };
            }
            if (t.t === 'id') {
                const u = t.v.toUpperCase();
                if (u === 'NULL') { p++; return { t: 'lit', v: null }; }
                if (u === 'TRUE') { p++; return { t: 'lit', v: true }; }
                if (u === 'FALSE') { p++; return { t: 'lit', v: false }; }
                if (u === 'CASE') {
                    p++;
                    const node = { t: 'case', operand: null, whens: [], else: null };
                    if (!isKw('WHEN')) node.operand = parseExpr();
                    while (eatKw('WHEN')) { const c = parseExpr(); needKw('THEN'); node.whens.push([c, parseExpr()]); }
                    if (!node.whens.length) fail('CASE needs at least one WHEN');
                    if (eatKw('ELSE')) node.else = parseExpr();
                    needKw('END');
                    return node;
                }
                if (isOp('(', 1) && !RESERVED.has(u)) {
                    p += 2;
                    const node = { t: 'fn', name: u, args: [], distinct: false, star: false };
                    if (eatOp('*')) node.star = true;
                    else if (!isOp(')')) {
                        if (eatKw('DISTINCT')) node.distinct = true;
                        do { node.args.push(parseExpr()); } while (eatOp(','));
                    }
                    needOp(')');
                    return node;
                }
                if (RESERVED.has(u)) fail('Unexpected ' + u + ' near ' + near());
                p++;
                if (isOp('.')) {
                    p++;
                    if (eatOp('*')) return { t: 'star', table: t.v };
                    const c = peek();
                    if (!c || (c.t !== 'id' && c.t !== 'qid')) fail('Expected a column after "."');
                    p++;
                    return { t: 'col', table: t.v, name: c.v };
                }
                return { t: 'col', table: null, name: t.v };
            }
            if (t.t === 'op' && t.v === '*') fail('"*" is only allowed in the SELECT list or COUNT(*)');
            fail('Unexpected ' + near());
        }

        needKw('SELECT');
        const q = { distinct: false, items: [], from: null, joins: [], where: null, group: [], having: null, order: [], limit: null, offset: 0 };
        if (eatKw('DISTINCT')) q.distinct = true;
        do {
            const start = peek() ? peek().start : src.length;
            if (isOp('*')) { p++; q.items.push({ star: { table: null }, text: '*' }); continue; }
            const e = parseExpr();
            const end = toks[p - 1].end;
            if (e.t === 'star') { q.items.push({ star: { table: e.table }, text: e.table + '.*' }); continue; }
            q.items.push({ expr: e, alias: parseAlias(false), text: src.slice(start, end).trim() });
        } while (eatOp(','));
        if (eatKw('FROM')) {
            q.from = { src: parseSource() };
            q.from.alias = parseAlias(false);
        } else q.from = null;
        for (;;) {
            if (!q.from) break;
            let type = null;
            if (isKw('JOIN')) { p++; type = 'inner'; }
            else if (isKw('INNER') && isKw('JOIN', 1)) { p += 2; type = 'inner'; }
            else if (isKw('LEFT')) { p++; eatKw('OUTER'); needKw('JOIN'); type = 'left'; }
            if (!type) break;
            const j = { type, src: parseSource() };
            j.alias = parseAlias(false);
            needKw('ON');
            j.on = parseExpr();
            q.joins.push(j);
        }
        if (eatKw('WHERE')) q.where = parseExpr();
        if (isKw('GROUP')) { p++; needKw('BY'); do { q.group.push(parseExpr()); } while (eatOp(',')); }
        if (eatKw('HAVING')) q.having = parseExpr();
        if (isKw('ORDER')) {
            p++; needKw('BY');
            do { const e = parseExpr(); let desc = false; if (eatKw('DESC')) desc = true; else eatKw('ASC'); q.order.push({ expr: e, desc }); } while (eatOp(','));
        }
        if (eatKw('LIMIT')) {
            const t = peek();
            if (!t || t.t !== 'num') fail('LIMIT needs a number');
            p++; q.limit = t.v;
            if (eatKw('OFFSET')) { const o = peek(); if (!o || o.t !== 'num') fail('OFFSET needs a number'); p++; q.offset = o.v; }
        }
        eatOp(';');
        if (p < toks.length) fail('Unexpected ' + near());
        q.paramCount = paramCount;
        return q;
    }

    /* ---------------------------------------------------------------- values */
    const isNum = (v) => typeof v === 'number';
    const rank = (v) => (isNum(v) ? 0 : typeof v === 'string' ? 1 : 2);
    const blank = (v) => v === null || v === undefined || v === '';

    function makeOps(opts) {
        const parseDate = (opts && opts.parseDate) || (() => null);
        const toNumber = (v) => {
            if (blank(v)) return null;
            if (isNum(v)) return v;
            if (typeof v === 'boolean') return v ? 1 : 0;
            const n = Number(String(v).trim());
            return isNaN(n) ? null : n;
        };
        const asDate = (s) => (typeof s === 'string' && /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}$/.test(s.trim()) ? parseDate(s.trim()) : null);
        /** -1 / 0 / 1, or null when either side is NULL. */
        function cmp(a, b) {
            if (blank(a) || blank(b)) return null;
            if (isNum(a) && typeof b === 'string') { const d = asDate(b); const n = d !== null ? d : toNumber(b); if (n !== null) b = n; }
            else if (isNum(b) && typeof a === 'string') { const d = asDate(a); const n = d !== null ? d : toNumber(a); if (n !== null) a = n; }
            const ra = rank(a), rb = rank(b);
            if (ra !== rb) return ra < rb ? -1 : 1;
            if (ra === 1) { const x = a.toLowerCase(), y = b.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
            return a === b ? 0 : (+a < +b ? -1 : 1);
        }
        const key = (v) => (blank(v) ? '\u0000' : isNum(v) ? 'n' + v : typeof v === 'string' ? 's' + v.toLowerCase() : 'b' + v);
        const truthy = (v) => v === true || (isNum(v) && v !== 0) || (typeof v === 'string' && v.toLowerCase() === 'true');
        const like = (text, pat) => {
            if (blank(text) || blank(pat)) return null;
            const re = new RegExp('^' + String(pat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', 'is');
            return re.test(String(text));
        };
        return { toNumber, cmp, key, truthy, like, blank, asDate };
    }

    /* ---------------------------------------------------------------- executor */
    function run(sql, resolve, opts) {
        opts = opts || {};
        const q = parse(String(sql));
        const params = opts.params || [];
        if (params.length < q.paramCount) fail('The query has ' + q.paramCount + ' ? placeholder(s) but ' + params.length + ' value(s) were given');
        const ops = makeOps(opts);
        const { toNumber, cmp, key, truthy } = ops;

        /* sources */
        const scope = [];     // { alias, name, columns: [header text], lower: [..], offset }
        let width = 0;
        function addSource(src, alias) {
            const res = resolve(src);
            if (!res) fail('Unknown table "' + (src.name || src.a1) + '"');
            const label = alias || src.name || src.a1;
            for (const s of scope) if (s.alias.toLowerCase() === String(label).toLowerCase()) fail('Table "' + label + '" is used twice - give it an alias');
            scope.push({ alias: label, columns: res.columns.map(String), lower: res.columns.map((c) => String(c).trim().toLowerCase()), offset: width });
            width += res.columns.length;
            return res;
        }
        const base = q.from ? addSource(q.from.src, q.from.alias) : { rows: [[]] };

        function colIndex(node) {
            const name = node.name.toLowerCase();
            let found = -1;
            for (const s of scope) {
                if (node.table && s.alias.toLowerCase() !== node.table.toLowerCase()) continue;
                const i = s.lower.indexOf(name);
                if (i < 0) continue;
                if (found >= 0) fail('Column "' + node.name + '" is ambiguous - write table.column');
                found = s.offset + i;
            }
            if (found < 0 && node.dq && !node.table) { node.t = 'lit'; node.v = node.name; return -1; }
            if (found < 0) fail('Unknown column "' + (node.table ? node.table + '.' : '') + node.name + '"');
            return found;
        }

        /* bind column references to positions (done once, after all sources are known) */
        function bind(n) {
            if (!n || typeof n !== 'object') return;
            if (n.t === 'col') { n.idx = colIndex(n); if (n.t === 'col' && n.idx < 0) n.t = 'lit'; return; }
            if (n.a) bind(n.a);
            if (n.b) bind(n.b);
            if (n.lo) bind(n.lo);
            if (n.hi) bind(n.hi);
            if (n.pat) bind(n.pat);
            if (n.list) n.list.forEach(bind);
            if (n.args) n.args.forEach(bind);
            if (n.operand) bind(n.operand);
            if (n.whens) n.whens.forEach(([c, r]) => { bind(c); bind(r); });
            if (n.else) bind(n.else);
        }

        const hasAgg = (n) => {
            if (!n || typeof n !== 'object') return false;
            if (n.t === 'fn' && AGGS.has(n.name)) return true;
            for (const k of ['a', 'b', 'lo', 'hi', 'pat', 'operand', 'else']) if (n[k] && hasAgg(n[k])) return true;
            for (const k of ['list', 'args']) if (n[k] && n[k].some(hasAgg)) return true;
            if (n.whens) return n.whens.some(([c, r]) => hasAgg(c) || hasAgg(r));
            return false;
        };

        /* expression evaluation: env = { row, group } */
        const num2 = (a, b, f) => { const x = toNumber(a), y = toNumber(b); return x === null || y === null ? null : f(x, y); };
        function ev(n, env) {
            switch (n.t) {
                case 'lit': return n.v;
                case 'param': { const v = params[n.i]; return v === undefined ? null : v; }
                case 'col': { const v = env.row[n.idx]; return v === undefined ? null : v; }
                case 'un': {
                    const v = ev(n.a, env);
                    if (n.op === 'NOT') return blank(v) ? null : !truthy(v);
                    const x = toNumber(v);
                    return x === null ? null : -x;
                }
                case 'bin': {
                    if (n.op === 'AND') { const a = ev(n.a, env); if (!blank(a) && !truthy(a)) return false; const b = ev(n.b, env); if (!blank(b) && !truthy(b)) return false; return blank(a) || blank(b) ? null : true; }
                    if (n.op === 'OR') { const a = ev(n.a, env); if (!blank(a) && truthy(a)) return true; const b = ev(n.b, env); if (!blank(b) && truthy(b)) return true; return blank(a) || blank(b) ? null : false; }
                    const a = ev(n.a, env), b = ev(n.b, env);
                    switch (n.op) {
                        case '+': return num2(a, b, (x, y) => x + y);
                        case '-': return num2(a, b, (x, y) => x - y);
                        case '*': return num2(a, b, (x, y) => x * y);
                        case '/': return num2(a, b, (x, y) => (y === 0 ? null : x / y));
                        case '%': return num2(a, b, (x, y) => (y === 0 ? null : x % y));
                        case '||': return (blank(a) ? '' : String(a)) + (blank(b) ? '' : String(b));
                        default: {
                            const c = cmp(a, b);
                            if (c === null) return null;
                            switch (n.op) {
                                case '=': return c === 0;
                                case '<>': return c !== 0;
                                case '<': return c < 0;
                                case '>': return c > 0;
                                case '<=': return c <= 0;
                                case '>=': return c >= 0;
                            }
                        }
                    }
                    return null;
                }
                case 'isnull': { const v = ev(n.a, env); return n.neg ? !blank(v) : blank(v); }
                case 'in': {
                    const v = ev(n.a, env);
                    if (blank(v)) return null;
                    let seenNull = false, hit = false;
                    for (const e of n.list) { const x = ev(e, env); if (blank(x)) { seenNull = true; continue; } if (cmp(v, x) === 0) { hit = true; break; } }
                    if (hit) return !n.neg;
                    return seenNull ? null : n.neg;
                }
                case 'between': {
                    const v = ev(n.a, env), lo = ev(n.lo, env), hi = ev(n.hi, env);
                    const c1 = cmp(v, lo), c2 = cmp(v, hi);
                    if (c1 === null || c2 === null) return null;
                    const inside = c1 >= 0 && c2 <= 0;
                    return n.neg ? !inside : inside;
                }
                case 'like': { const r = ops.like(ev(n.a, env), ev(n.pat, env)); return r === null ? null : (n.neg ? !r : r); }
                case 'case': {
                    const operand = n.operand ? ev(n.operand, env) : undefined;
                    for (const [c, r] of n.whens) {
                        const cv = ev(c, env);
                        if (operand !== undefined ? cmp(operand, cv) === 0 : truthy(cv)) return ev(r, env);
                    }
                    return n.else ? ev(n.else, env) : null;
                }
                case 'fn': return fn(n, env);
            }
            return fail('Cannot evaluate ' + n.t);
        }

        function aggregate(n, env) {
            if (!env.group) fail(n.name + '() is not allowed here');
            const rows = env.group;
            if (n.name === 'COUNT' && n.star) return rows.length;
            if (!n.args.length) fail(n.name + '() needs an argument');
            let vals = rows.map((r) => ev(n.args[0], { row: r, group: null }));
            if (n.name === 'GROUP_CONCAT') {
                const sep = n.args[1] ? String(ev(n.args[1], { row: rows[0] || [], group: null })) : ',';
                return vals.filter((v) => !blank(v)).map(String).join(sep) || null;
            }
            vals = vals.filter((v) => !blank(v));
            if (n.distinct) { const seen = new Set(); vals = vals.filter((v) => { const k = key(v); if (seen.has(k)) return false; seen.add(k); return true; }); }
            switch (n.name) {
                case 'COUNT': return vals.length;
                case 'SUM': { if (!vals.length) return null; let s = 0; for (const v of vals) { const x = toNumber(v); if (x !== null) s += x; } return s; }
                case 'AVG': { const xs = vals.map(toNumber).filter((x) => x !== null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
                case 'MIN': return vals.length ? vals.reduce((a, b) => (cmp(b, a) < 0 ? b : a)) : null;
                case 'MAX': return vals.length ? vals.reduce((a, b) => (cmp(b, a) > 0 ? b : a)) : null;
            }
            return fail('Unknown aggregate ' + n.name);
        }

        const need = (n, min, max) => { if (n.args.length < min || n.args.length > max) fail(n.name + '() takes ' + (min === max ? min : min + ' to ' + max) + ' argument(s)'); };
        function fn(n, env) {
            if (AGGS.has(n.name)) return aggregate(n, env);
            const a = n.args.map((x) => ev(x, env));
            const s = (i) => (blank(a[i]) ? null : String(a[i]));
            switch (n.name) {
                case 'UPPER': need(n, 1, 1); return s(0) === null ? null : s(0).toUpperCase();
                case 'LOWER': need(n, 1, 1); return s(0) === null ? null : s(0).toLowerCase();
                case 'LENGTH': case 'LEN': need(n, 1, 1); return s(0) === null ? null : s(0).length;
                case 'TRIM': need(n, 1, 1); return s(0) === null ? null : s(0).trim();
                case 'SUBSTR': case 'SUBSTRING': { need(n, 2, 3); if (s(0) === null) return null; const st = Math.max(1, toNumber(a[1]) || 1) - 1; return a.length > 2 ? s(0).substr(st, Math.max(0, toNumber(a[2]) || 0)) : s(0).substr(st); }
                case 'REPLACE': need(n, 3, 3); return s(0) === null ? null : s(0).split(String(a[1] == null ? '' : a[1])).join(String(a[2] == null ? '' : a[2]));
                case 'CONCAT': return a.map((v) => (blank(v) ? '' : String(v))).join('');
                case 'ABS': { need(n, 1, 1); const x = toNumber(a[0]); return x === null ? null : Math.abs(x); }
                case 'FLOOR': { need(n, 1, 1); const x = toNumber(a[0]); return x === null ? null : Math.floor(x); }
                case 'CEIL': case 'CEILING': { need(n, 1, 1); const x = toNumber(a[0]); return x === null ? null : Math.ceil(x); }
                case 'ROUND': { need(n, 1, 2); const x = toNumber(a[0]); if (x === null) return null; const d = a.length > 1 ? (toNumber(a[1]) || 0) : 0; const f = Math.pow(10, d); return Math.round(+(x * f).toPrecision(15)) / f; }
                case 'COALESCE': for (const v of a) if (!blank(v)) return v; return null;
                case 'IFNULL': need(n, 2, 2); return blank(a[0]) ? a[1] : a[0];
                case 'NULLIF': need(n, 2, 2); return cmp(a[0], a[1]) === 0 ? null : a[0];
                case 'IF': need(n, 3, 3); return truthy(a[0]) ? a[1] : a[2];
                case 'YEAR': case 'MONTH': case 'DAY': {
                    need(n, 1, 1);
                    if (blank(a[0]) || !opts.serialToParts) return null;
                    const v = typeof a[0] === 'string' ? (ops.asDate(a[0]) !== null ? ops.asDate(a[0]) : toNumber(a[0])) : toNumber(a[0]);
                    if (v === null) return null;
                    const parts = opts.serialToParts(v);
                    return parts ? parts[n.name === 'YEAR' ? 'y' : n.name === 'MONTH' ? 'm' : 'd'] : null;
                }
            }
            return fail('Unknown function ' + n.name + '()');
        }

        /* ---- FROM + JOIN ---- */
        let rows = base.rows.map((r) => r.slice());
        for (const j of q.joins) {
            const right = addSource(j.src, j.alias);
            const rw = right.columns.length, lw = width - rw;
            bind(j.on);
            const out = [];
            // equality on one column of each side -> hash join, otherwise nested loop
            let hash = null;
            if (j.on.t === 'bin' && j.on.op === '=' && j.on.a.t === 'col' && j.on.b.t === 'col') {
                const ia = j.on.a.idx, ib = j.on.b.idx;
                if (ia < lw && ib >= lw) hash = { l: ia, r: ib - lw };
                else if (ib < lw && ia >= lw) hash = { l: ib, r: ia - lw };
            }
            if (hash) {
                const map = new Map();
                for (const r of right.rows) { const k = key(r[hash.r]); if (k === '\u0000') continue; (map.get(k) || map.set(k, []).get(k)).push(r); }
                for (const l of rows) {
                    const k = key(l[hash.l]);
                    const hits = k === '\u0000' ? null : map.get(k);
                    if (hits) for (const r of hits) out.push(l.concat(r));
                    else if (j.type === 'left') out.push(l.concat(new Array(rw).fill(null)));
                }
            } else {
                for (const l of rows) {
                    let matched = false;
                    for (const r of right.rows) {
                        const row = l.concat(r);
                        if (truthy(ev(j.on, { row, group: null }))) { out.push(row); matched = true; }
                    }
                    if (!matched && j.type === 'left') out.push(l.concat(new Array(rw).fill(null)));
                }
            }
            rows = out;
        }

        /* ---- select list (stars expanded) ---- */
        const items = [];
        for (const it of q.items) {
            if (it.star) {
                let any = false;
                for (const s of scope) {
                    if (it.star.table && s.alias.toLowerCase() !== it.star.table.toLowerCase()) continue;
                    any = true;
                    s.columns.forEach((c, i) => items.push({ expr: { t: 'col', idx: s.offset + i }, name: c }));
                }
                if (!any) fail('Unknown table "' + it.star.table + '"');
            } else {
                bind(it.expr);
                items.push({ expr: it.expr, name: it.alias || (it.expr.t === 'col' ? scope.reduce((f, s) => f || (it.expr.idx >= s.offset && it.expr.idx < s.offset + s.columns.length ? s.columns[it.expr.idx - s.offset] : null), null) : it.text) });
            }
        }
        if (q.where) bind(q.where);
        q.group.forEach(bind);
        if (q.having) bind(q.having);
        q.order.forEach((o) => {
            const e = o.expr;
            // a bare name that is a SELECT alias (and not a real column) sorts by that output column
            if (e.t === 'col' && !e.table && q.items.some((qi) => qi.alias && qi.alias.toLowerCase() === e.name.toLowerCase())) {
                const real = scope.some((s) => s.lower.indexOf(e.name.toLowerCase()) >= 0);
                if (!real) { e.alias = true; return; }
            }
            bind(e);
        });

        /* ---- WHERE ---- */
        if (q.where) {
            if (hasAgg(q.where)) fail('Aggregates are not allowed in WHERE - use HAVING');
            rows = rows.filter((r) => truthy(ev(q.where, { row: r, group: null })));
        }

        /* ---- ORDER BY targets: select alias / ordinal / expression ---- */
        const orderTarget = (o) => {
            const e = o.expr;
            if (e.t === 'lit' && isNum(e.v)) { if (e.v < 1 || e.v > items.length) fail('ORDER BY position ' + e.v + ' is out of range'); return { item: e.v - 1 }; }
            if (e.t === 'col' && !e.table) {
                if (e.alias) { const i2 = items.findIndex((it) => it.name && String(it.name).toLowerCase() === e.name.toLowerCase()); return { item: i2 }; }
                // an output name wins over nothing; real columns are bound already, so look at aliases first
                const i = items.findIndex((it) => it.name && String(it.name).toLowerCase() === e.name.toLowerCase());
                if (i >= 0 && q.items.some((qi) => qi.alias && qi.alias.toLowerCase() === e.name.toLowerCase())) return { item: i };
            }
            return { expr: e };
        };

        const grouped = q.group.length > 0 || items.some((it) => hasAgg(it.expr)) || (q.having && hasAgg(q.having)) || q.order.some((o) => hasAgg(o.expr));
        let out = [];     // { values, sortKeys }
        if (grouped) {
            const groups = new Map();
            if (q.group.length) {
                for (const r of rows) {
                    const k = q.group.map((g) => key(ev(g, { row: r, group: null }))).join('\u0001');
                    (groups.get(k) || groups.set(k, []).get(k)).push(r);
                }
            } else groups.set('', rows);
            // every plain column outside an aggregate must be a GROUP BY column (otherwise the value would be an arbitrary row's)
            const groupCols = new Set(q.group.filter((g) => g.t === 'col').map((g) => g.idx));
            const guard = (n, inAgg) => {
                if (!n || typeof n !== 'object') return;
                if (n.t === 'fn' && AGGS.has(n.name)) return;
                if (n.t === 'col') { if (!groupCols.has(n.idx) && !inAgg) fail('Column "' + (n.name || colName(n.idx)) + '" must be in GROUP BY or inside an aggregate like SUM() or COUNT()'); return; }
                if (q.group.some((g) => g !== n && g.t !== 'col' && JSON.stringify(g) === JSON.stringify(n))) return;
                for (const k of ['a', 'b', 'lo', 'hi', 'pat', 'operand', 'else']) guard(n[k], inAgg);
                for (const k of ['list', 'args']) if (n[k]) n[k].forEach((x) => guard(x, inAgg));
                if (n.whens) n.whens.forEach(([c, r]) => { guard(c, inAgg); guard(r, inAgg); });
            };
            const colName = (idx) => { for (const sc of scope) if (idx >= sc.offset && idx < sc.offset + sc.columns.length) return sc.columns[idx - sc.offset]; return '?'; };
            items.forEach((it) => guard(it.expr, false));
            if (q.having) guard(q.having, false);
            for (const g of groups.values()) {
                const env = { row: g[0] || new Array(width).fill(null), group: g };
                if (q.having && !truthy(ev(q.having, env))) continue;
                const values = items.map((it) => ev(it.expr, env));
                out.push({ values, env });
            }
        } else {
            if (q.having) fail('HAVING needs GROUP BY or an aggregate');
            for (const r of rows) {
                const env = { row: r, group: null };
                out.push({ values: items.map((it) => ev(it.expr, env)), env });
            }
        }

        /* ---- DISTINCT ---- */
        if (q.distinct) {
            const seen = new Set();
            out = out.filter((o) => { const k = o.values.map(key).join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
        }

        /* ---- ORDER BY ---- */
        if (q.order.length) {
            const targets = q.order.map(orderTarget);
            for (const o of out) o.sortKeys = targets.map((t) => (t.item !== undefined ? o.values[t.item] : ev(t.expr, o.env)));
            out.sort((x, y) => {
                for (let i = 0; i < targets.length; i++) {
                    const a = x.sortKeys[i], b = y.sortKeys[i];
                    const ba = blank(a), bb = blank(b);
                    if (ba || bb) { if (ba && bb) continue; return ba ? 1 : -1; }      // blanks last, either direction
                    const c = cmp(a, b);
                    if (c) return q.order[i].desc ? -c : c;
                }
                return 0;
            });
        }

        let result = out.map((o) => o.values);
        if (q.offset) result = result.slice(q.offset);
        if (q.limit !== null) result = result.slice(0, q.limit);
        return { columns: items.map((it) => (it.name == null ? '' : String(it.name))), rows: result };
    }

    return { run, parse, tokenize, SqlError };
});
