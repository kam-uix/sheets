/* =====================================================================
 *  KAM Sheets - XLSX import (no dependencies; testable in node: tests/xlsx-read.test.js)
 *
 *  KSXlsxRead.read(bytes: Uint8Array) -> Promise<{ file, warnings, stats }>
 *      file = { sheets: [{ name, data, styles, merges, colWidths, rowHeights, view, validations, condFormats }],
 *               names: [{ name, ref }], tables: [{ name, sheet, r1, c1, r2, c2, types }], activeSheetIndex }
 *  The result has the shape the workspace stores for a file, so it can be put into the file store as it is.
 *  Things KAM Sheets has no counterpart for (charts, pictures, comments, pivot tables, data bars, icon sets,
 *  hyperlinks) are dropped and listed in `warnings`.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./formula.js'));
    else root.KSXlsxRead = factory(root.KSFormula);
})(typeof self !== 'undefined' ? self : this, function (F) {
    'use strict';

    const api = {};
    const MAX_CELLS = 3000000;
    const MAX_PART = 200 * 1024 * 1024;

    /* ---------------------------------------------------------------- zip */
    async function inflateRaw(data) {
        if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack .xlsx files (DecompressionStream is missing).');
        const ds = new DecompressionStream('deflate-raw');
        const w = ds.writable.getWriter();
        w.write(data).catch(() => {}); w.close().catch(() => {});
        return new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }

    /** Central directory -> Map(path -> () => Promise<Uint8Array>) */
    api.unzip = (bytes) => {
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let eocd = -1;
        for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        if (eocd < 0) throw new Error('This is not a valid .xlsx file (zip directory not found).');
        const count = dv.getUint16(eocd + 10, true);
        let p = dv.getUint32(eocd + 16, true);
        const dec = new TextDecoder();
        const out = new Map();
        for (let i = 0; i < count; i++) {
            if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The zip directory is damaged.');
            const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
            const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
            const name = dec.decode(bytes.subarray(p + 46, p + 46 + nl));
            p += 46 + nl + el + cl;
            if (name.endsWith('/')) continue;
            if (usize > MAX_PART) throw new Error('A part of this file is too large to open (' + name + ').');
            out.set(name, async () => {
                const lnl = dv.getUint16(off + 26, true), lel = dv.getUint16(off + 28, true);
                const body = bytes.subarray(off + 30 + lnl + lel, off + 30 + lnl + lel + csize);
                if (method === 0) return body;
                if (method === 8) return inflateRaw(body);
                throw new Error('Unsupported compression in ' + name + '.');
            });
        }
        return out;
    };

    /* ---------------------------------------------------------------- xml */
    const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    const unent = (s) => (s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
        if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''; }
        return ENT[e] !== undefined ? ENT[e] : m;
    }));
    const unesc = (s) => (s.indexOf('_x') < 0 ? s : s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h) => String.fromCharCode(parseInt(h, 16))));

    /** Minimal XML tree: { n: local name, a: attributes (local names), c: children, t: text }. */
    api.parseXml = (text) => {
        const root = { n: '#root', a: {}, c: [], t: '' };
        const stack = [root];
        const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>!?]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
        const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
        let m;
        while ((m = re.exec(text))) {
            if (m[1] !== undefined) { stack[stack.length - 1].t += m[1]; continue; }
            if (m[2] !== undefined) { if (stack.length > 1) stack.pop(); continue; }
            if (m[3] !== undefined) {
                const a = {};
                if (m[4]) { attrRe.lastIndex = 0; let x; while ((x = attrRe.exec(m[4]))) a[x[1].replace(/^.*:/, '')] = unent(x[2] !== undefined ? x[2] : x[3]); }
                const node = { n: m[3].replace(/^.*:/, ''), a, c: [], t: '' };
                stack[stack.length - 1].c.push(node);
                if (!m[5]) stack.push(node);
                continue;
            }
            if (m[6] !== undefined && stack.length > 1) stack[stack.length - 1].t += unent(m[6]);
        }
        return root.c[0] || root;
    };
    const kids = (node, name) => (node ? node.c.filter((x) => x.n === name) : []);
    const kid = (node, name) => (node ? node.c.find((x) => x.n === name) : undefined);

    /* ---------------------------------------------------------------- colours */
    const THEME_DEFAULT = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47'];
    const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
        '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
        '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
        '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];

    function tint(hex, t) {
        const n = parseInt(hex, 16);
        let r = n >> 16 & 255, g = n >> 8 & 255, b = n & 255;
        const f = (x) => Math.round(t < 0 ? x * (1 + t) : x + (255 - x) * t);
        r = f(r); g = f(g); b = f(b);
        return ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
    }
    const lum = (hex) => { const n = parseInt(hex.replace('#', ''), 16); return (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255; };

    function colorOf(node, theme) {
        if (!node) return null;
        const a = node.a;
        let hex = null;
        if (a.rgb) hex = a.rgb.length === 8 ? a.rgb.slice(2) : a.rgb.slice(-6);
        else if (a.theme !== undefined) hex = (theme && theme[+a.theme]) || THEME_DEFAULT[+a.theme] || null;
        else if (a.indexed !== undefined) hex = INDEXED[+a.indexed] || null;
        if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
        if (a.tint && +a.tint) hex = tint(hex, +a.tint);
        return '#' + hex.toLowerCase();
    }

    /* ---------------------------------------------------------------- number formats */
    const BUILTIN_FMT = { 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 14: 'yyyy-mm-dd', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'yyyy-mm-dd h:mm', 37: '#,##0;(#,##0)', 38: '#,##0;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mm:ss.0', 49: '@' };
    const SYMBOLS = { '£': 'GBP', '$': 'USD', '€': 'EUR', '¥': 'JPY', 'zł': 'PLN', 'Kč': 'CZK', '₹': 'INR', 'kr': 'SEK', 'CHF': 'CHF', 'Fr.': 'CHF', 'R$': 'BRL', '₩': 'KRW', '₺': 'TRY', 'Ft': 'HUF', 'lei': 'RON' };

    /** Excel format code -> { numberFormat, decimals, currency, date: 'date'|'datetime'|'time'|null } (all optional) */
    api.mapNumberFormat = (code) => {
        if (!code || /^general$/i.test(code)) return {};
        if (code === '@') return { numberFormat: 'text' };
        let sym = null;
        let first = code.split(';')[0];
        // locale / currency tags such as [$£-809] and colours such as [Red]
        first = first.replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, (m, s) => { if (s) sym = sym || s; return s ? '"' + s + '"' : ''; }).replace(/\[(?:red|black|blue|green|white|cyan|magenta|yellow|color\s*\d+)\]/gi, '');
        const bare = first.replace(/"[^"]*"/g, '').replace(/\\./g, '').replace(/_./g, '').replace(/\*./g, '');
        const elapsed = /\[(h+|m+|s+)\]/i.test(first);
        if (elapsed) return { numberFormat: 'duration' };
        const nob = bare.replace(/\[[^\]]*\]/g, '');
        const hasDate = /[yd]/i.test(nob) || (/m/i.test(nob) && /y/i.test(nob));
        const hasTime = /h|s|AM\/PM/i.test(nob) && !/[#0]/.test(nob);
        if (hasDate && hasTime) return { numberFormat: 'datetime', date: 'datetime' };
        if (hasDate) return { numberFormat: 'date', date: 'date' };
        if (hasTime) return { numberFormat: 'time', date: 'time' };
        const dec = (() => { const m = /\.([0#?]+)/.exec(nob); return m ? m[1].length : 0; })();
        if (/%/.test(nob)) return { numberFormat: 'percent', decimals: dec };
        if (/E[+-]0/i.test(nob)) return { numberFormat: 'scientific', decimals: dec };
        const q = /"([^"]*)"/.exec(first);
        const lit = sym || (q && q[1].trim()) || (/^[^#0]*([£$€¥])/.exec(first) || [])[1] || null;
        const comma = /#,#|0,0|#,0/.test(nob);
        if (lit && SYMBOLS[lit]) {
            const accounting = /_\(|\* /.test(code) || /\(/.test(nob);
            return { numberFormat: accounting ? 'accounting' : (dec === 0 ? 'currencyRounded' : 'currency'), currency: SYMBOLS[lit], decimals: dec };
        }
        if (/_\(|\(/.test(code.split(';')[0] + (code.split(';')[1] || '')) && comma) return { numberFormat: 'financial', decimals: dec };
        if (comma) return { numberFormat: 'number', decimals: dec };
        if (/^[#0.?]+$/.test(nob) && /0/.test(nob)) return { decimals: dec };
        return {};
    };

    /* ---------------------------------------------------------------- formulas */
    const outside = (t, fn) => t.split(/("(?:[^"]|"")*")/).map((p, i) => (i % 2 ? p : fn(p))).join('');
    const fixFormula = (f) => outside(String(f), (p) => p
        .replace(/_xl(?:fn|ws)\.(?:_xlws\.)?/gi, '')
        .replace(/\b(TRUE|FALSE)\s*\(\s*\)/gi, '$1')
        .replace(/([A-Za-z_][\w.]*)?\[\[#This Row\],\s*\[([^\]]+)\]\]/gi, (m, t, c) => (t || '') + '[@[' + c + ']]')
        .replace(/([A-Za-z_][\w.]*)?\[#This Row\],\s*\[([^\]]+)\]/gi, (m, t, c) => (t || '') + '[@[' + c + ']]'));

    /* ---------------------------------------------------------------- conditional formats / validation */
    const OP_BACK = { between: 'between', notBetween: 'notBetween', equal: 'eq', notEqual: 'ne', greaterThan: 'gt', lessThan: 'lt', greaterThanOrEqual: 'gte', lessThanOrEqual: 'lte' };
    const OP_SYM = { eq: '=', ne: '<>', gt: '>', lt: '<', gte: '>=', lte: '<=' };

    const literal = (f) => {
        const s = String(f == null ? '' : f).trim();
        const m = /^"((?:[^"]|"")*)"$/.exec(s);
        if (m) return { ok: true, v: m[1].replace(/""/g, '"') };
        if (F.numericString(s) !== null) return { ok: true, v: s };
        if (/^(true|false)$/i.test(s)) return { ok: true, v: s.toUpperCase() };
        return { ok: false, v: s };
    };

    /** "A1:B3 D4" -> [{ r1, c1, r2, c2 }] */
    function parseSqref(s) {
        const out = [];
        for (const part of String(s || '').split(/\s+/)) {
            if (!part) continue;
            const m = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(part);
            if (!m) continue;
            const c1 = F.colToIndex(m[1].toUpperCase()), r1 = +m[2] - 1, c2 = m[3] ? F.colToIndex(m[3].toUpperCase()) : c1, r2 = m[4] ? +m[4] - 1 : r1;
            out.push({ r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) });
        }
        return out;
    }
    const cellName = (r, c) => F.indexToCol(c) + (r + 1);

    /* ---------------------------------------------------------------- streaming sheetData (the cell grid is far too big for a tree) */
    const ATTR = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    const attrsOf = (str) => { const a = {}; ATTR.lastIndex = 0; let m; while ((m = ATTR.exec(str))) a[m[1].replace(/^.*:/, '')] = unent(m[2] !== undefined ? m[2] : m[3]); return a; };
    const TAGTEXT = (xml, tag) => { const m = new RegExp('<(?:\\w+:)?' + tag + '\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?' + tag + '>)').exec(xml); return m ? { a: attrsOf(m[1]), t: m[2] === undefined ? '' : unent(m[2].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')) } : null; };

    /** Calls onRow(attrs) for every <row> and onCell({a, f, v, is}) for every <c> inside it, in order. */
    function scanSheetData(xml, onRow, onCell) {
        const re = /<row\b([^>]*?)\/?>|<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
        let m;
        while ((m = re.exec(xml))) {
            if (m[1] !== undefined) { onRow(attrsOf(m[1])); continue; }
            const body = m[3];
            const cell = { a: attrsOf(m[2]), f: null, v: null, is: null };
            if (body) {
                if (body.indexOf('<f') >= 0) cell.f = TAGTEXT(body, 'f');
                const vm = /<v>([\s\S]*?)<\/v>|<v\/>/.exec(body);
                if (vm) cell.v = vm[1] === undefined ? '' : unent(vm[1]);
                if (cell.a.t === 'inlineStr') {
                    const im = /<is>([\s\S]*?)<\/is>/.exec(body);
                    if (im) { let t = ''; const tr = /<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g; let x; const clean = im[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); while ((x = tr.exec(clean))) t += x[1] === undefined ? '' : unent(x[1]); cell.is = t; }
                }
            }
            onCell(cell);
        }
    }

    /* ---------------------------------------------------------------- reader */
    api.read = async (bytes) => {
        const warnings = [];
        const warned = new Map();
        const warn = (key, text) => { const n = (warned.get(key) || 0) + 1; warned.set(key, n); if (n === 1) warnings.push({ key, text }); };
        const parts = api.unzip(bytes);
        const text = async (p) => { const g = parts.get(p); return g ? new TextDecoder().decode(await g()) : null; };
        const wbXml = await text('xl/workbook.xml');
        if (!wbXml) throw new Error('This is not an Excel workbook (xl/workbook.xml is missing).');
        const wb = api.parseXml(wbXml);

        const relsOf = async (path) => {
            const dir = path.replace(/[^/]*$/, ''), name = path.slice(dir.length);
            const x = await text(dir + '_rels/' + name + '.rels');
            const map = {};
            if (x) for (const r of kids(api.parseXml(x), 'Relationship')) {
                let t = r.a.Target || '';
                if (r.a.TargetMode === 'External') { map[r.a.Id] = { external: true, type: r.a.Type, target: t }; continue; }
                t = t[0] === '/' ? t.slice(1) : (dir + t);
                const segs = [];
                for (const s of t.split('/')) { if (s === '..') segs.pop(); else if (s !== '.') segs.push(s); }
                map[r.a.Id] = { target: segs.join('/'), type: r.a.Type };
            }
            return map;
        };
        const wbRels = await relsOf('xl/workbook.xml');

        // theme
        let theme = null;
        {
            const tx = await text('xl/theme/theme1.xml');
            if (tx) {
                const cs = kid(kid(kid(api.parseXml(tx), 'themeElements'), 'clrScheme'), 'dk1') ? kid(kid(api.parseXml(tx), 'themeElements'), 'clrScheme') : null;
                if (cs) {
                    const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'];
                    theme = order.map((n, i) => { const e = kid(cs, n); const c = e && e.c[0]; return c ? (c.a.srgbClr || c.a.lastClr || THEME_DEFAULT[i]) : THEME_DEFAULT[i]; });
                }
            }
        }

        // shared strings
        const sst = [];
        {
            const sx = await text('xl/sharedStrings.xml');
            if (sx) {
                const flat = (si) => {
                    let s = '';
                    for (const ch of si.c) {
                        if (ch.n === 't') s += ch.t;
                        else if (ch.n === 'r') for (const t of kids(ch, 't')) s += t.t;
                    }
                    return unesc(s);
                };
                for (const si of kids(api.parseXml(sx), 'si')) sst.push(flat(si));
            }
        }

        // styles
        const sx = await text('xl/styles.xml');
        const st = sx ? api.parseXml(sx) : { c: [], a: {}, n: 'styleSheet', t: '' };
        const numFmts = {};
        for (const n of kids(kid(st, 'numFmts'), 'numFmt')) numFmts[n.a.numFmtId] = n.a.formatCode;
        const fonts = kids(kid(st, 'fonts'), 'font'), fills = kids(kid(st, 'fills'), 'fill'), borders = kids(kid(st, 'borders'), 'border');
        const xfs = kids(kid(st, 'cellXfs'), 'xf');
        const dxfs = kids(kid(st, 'dxfs'), 'dxf');
        const defaultSize = fonts[0] && kid(fonts[0], 'sz') ? +kid(fonts[0], 'sz').a.val : 11;
        const appFonts = (typeof window !== 'undefined' && window.KS && window.KS.formats && window.KS.formats.fonts && window.KS.formats.fonts.list) || null;
        const fontByLower = new Map((appFonts || ['Arial', 'Verdana', 'Georgia', 'Times New Roman', 'Courier New', 'Roboto', 'Open Sans', 'Lato'].map((n) => ({ name: n }))).map((f) => [f.name.toLowerCase(), f.name]));

        const fontStyle = (f) => {
            const o = {};
            if (!f) return o;
            if (kid(f, 'b') && kid(f, 'b').a.val !== '0' && kid(f, 'b').a.val !== 'false') o.bold = true;
            if (kid(f, 'i') && kid(f, 'i').a.val !== '0' && kid(f, 'i').a.val !== 'false') o.italic = true;
            if (kid(f, 'strike') && kid(f, 'strike').a.val !== '0' && kid(f, 'strike').a.val !== 'false') o.strike = true;
            if (kid(f, 'u') && kid(f, 'u').a.val !== 'none') o.underline = true;
            const sz = kid(f, 'sz');
            if (sz && +sz.a.val && Math.abs(+sz.a.val - defaultSize) > 0.01) o.fontSize = +sz.a.val;
            const nm = kid(f, 'name');
            if (nm && fontByLower.has(String(nm.a.val).toLowerCase())) o.fontFamily = fontByLower.get(String(nm.a.val).toLowerCase());
            const col = colorOf(kid(f, 'color'), theme);
            if (col && col !== '#000000') o.textColor = col;
            return o;
        };
        const BW = { thin: 1, hair: 1, dotted: 1, dashed: 1, dashDot: 1, dashDotDot: 1, slantDashDot: 1, medium: 2, mediumDashed: 2, mediumDashDot: 2, mediumDashDotDot: 2, thick: 3, double: 3 };
        const borderOf = (b) => {
            if (!b) return null;
            const out = {};
            for (const [side, key] of [['top', 't'], ['right', 'r'], ['bottom', 'b'], ['left', 'l']]) {
                const e = kid(b, side);
                if (!e || !e.a.style) continue;
                const o = { c: colorOf(kid(e, 'color'), theme) || '#000000', w: BW[e.a.style] || 1 };
                if (/dot/i.test(e.a.style) && !/dash/i.test(e.a.style)) o.d = 'dotted'; else if (/dash/i.test(e.a.style)) o.d = 'dashed';
                out[key] = o;
            }
            return Object.keys(out).length ? out : null;
        };
        const fillOf = (f) => {
            const p = kid(f, 'patternFill');
            if (!p || !p.a.patternType || p.a.patternType === 'none' || p.a.patternType === 'gray125') return null;
            return colorOf(kid(p, 'fgColor'), theme) || colorOf(kid(p, 'bgColor'), theme);
        };

        const xfCache = new Map();
        /** { style: object|null, date: 'date'|'datetime'|'time'|null } for a cellXfs index */
        const xfInfo = (idx) => {
            if (xfCache.has(idx)) return xfCache.get(idx);
            const xf = xfs[idx];
            let info = { style: null, date: null };
            if (xf && idx !== 0) {
                const s = {};
                Object.assign(s, fontStyle(fonts[+xf.a.fontId || 0]));
                const bg = fillOf(fills[+xf.a.fillId || 0]);
                if (bg) { s.bgColor = bg; if (!s.textColor) s.textColor = lum(bg) > 0.5 ? '#000000' : '#ffffff'; }
                const b = borderOf(borders[+xf.a.borderId || 0]);
                if (b) s.border = b;
                const al = kid(xf, 'alignment');
                if (al) {
                    const h = al.a.horizontal;
                    if (h === 'left' || h === 'center' || h === 'right') s.align = h;
                    else if (h === 'centerContinuous') s.align = 'center';
                    const v = al.a.vertical;
                    if (v === 'top' || v === 'bottom') s.valign = v; else if (v === 'center') s.valign = 'middle';
                    if (al.a.wrapText === '1' || al.a.wrapText === 'true') s.wrap = true;
                }
                const id = +xf.a.numFmtId || 0;
                const nf = api.mapNumberFormat(numFmts[id] !== undefined ? numFmts[id] : BUILTIN_FMT[id]);
                if (nf.numberFormat) s.numberFormat = nf.numberFormat;
                if (nf.decimals !== undefined && (nf.numberFormat || nf.decimals > 0 || id === 1)) s.decimals = nf.decimals;
                if (nf.currency) s.currency = nf.currency;
                info = { style: Object.keys(s).length ? s : null, date: nf.date || null };
            }
            xfCache.set(idx, info);
            return info;
        };

        // dxf -> conditional format look
        const dxfFmt = (i) => {
            const d = dxfs[i];
            const fmt = {};
            if (!d) return fmt;
            const f = kid(d, 'font');
            if (f) {
                const o = fontStyle(f);
                if (o.bold) fmt.bold = true; if (o.italic) fmt.italic = true; if (o.underline) fmt.underline = true; if (o.strike) fmt.strike = true;
                const col = colorOf(kid(f, 'color'), theme); if (col) fmt.textColor = col;
            }
            const p = kid(kid(d, 'fill'), 'patternFill');
            if (p) { const c = colorOf(kid(p, 'bgColor'), theme) || colorOf(kid(p, 'fgColor'), theme); if (c) fmt.bgColor = c; }
            return fmt;
        };

        // workbook-level
        const date1904 = kid(wb, 'workbookPr') && /^(1|true)$/.test(kid(wb, 'workbookPr').a.date1904 || '');
        if (date1904) warn('1904', 'The workbook uses the 1904 date system: dates were converted to the standard system.');
        const sheetEls = kids(kid(wb, 'sheets'), 'sheet');
        const names = [];
        for (const dn of kids(kid(wb, 'definedNames'), 'definedName')) {
            const n = dn.a.name;
            if (!n || /^_xlnm\./.test(n)) continue;
            if (dn.a.hidden === '1') continue;
            const ref = fixFormula(dn.t.trim().replace(/^=/, ''));
            if (!ref) continue;
            if (/\[\d+\]/.test(ref)) { warn('extname', 'Named ranges that point to other workbooks were skipped.'); continue; }
            if (/^[A-Za-z]{1,3}\d+$/.test(n) || /^[RrCc]$/.test(n) || !/^[A-Za-z_][A-Za-z0-9_.]*$/.test(n)) { warn('badname', 'Named ranges with names KAM Sheets cannot use were skipped (' + n + ').'); continue; }
            if (names.some((x) => x.name.toLowerCase() === n.toLowerCase())) { warn('dupname', 'Sheet-level names that repeat a workbook name were skipped (' + n + ').'); continue; }
            names.push({ name: n, ref });
        }

        const sheets = [], tables = [];
        const usedFuncs = new Set();
        let totalCells = 0;
        const tableNames = new Set();

        for (const se of sheetEls) {
            const rel = wbRels[se.a.id];
            if (!rel || rel.external) continue;
            const sxml = await text(rel.target);
            if (!sxml) continue;
            let sheetDataXml = '';
            const sdStart = sxml.search(/<(?:\w+:)?sheetData\b/), sdEnd = sxml.search(/<\/(?:\w+:)?sheetData>/);
            let skeleton = sxml;
            if (sdStart >= 0 && sdEnd > sdStart) {
                sheetDataXml = sxml.slice(sdStart, sdEnd);
                skeleton = sxml.slice(0, sdStart) + '<sheetData/>' + sxml.slice(sdEnd + sxml.slice(sdEnd).indexOf('>') + 1);
            }
            const ws = api.parseXml(skeleton);
            const srels = await relsOf(rel.target);
            const name = se.a.name || ('Sheet' + (sheets.length + 1));
            if (se.a.state === 'hidden' || se.a.state === 'veryHidden') warn('hidden-sheet', 'Hidden sheets were imported as normal sheets.');

            const data = {}, styles = {};
            const merges = [];
            const rowHeights = [], colWidths = [];
            const hiddenRows = new Set(), hiddenCols = new Set();
            const shared = new Map();           // si -> { f, r, c }
            const arrayCovered = new Set();     // follower cells of array formulas (the formula fills them)
            let maxR = 0, maxC = 0;

            let rowSeq = 0;
            scanSheetData(sheetDataXml, (ra) => {
                rowSeq = ra.r ? +ra.r : rowSeq + 1;
                const rIdx = rowSeq - 1;
                if (ra.hidden === '1') hiddenRows.add(rIdx);
                if (ra.ht && ra.customHeight === '1' && rIdx >= 0) { rowHeights[rIdx] = Math.max(8, Math.round(+ra.ht / 0.75)); }
            }, (c) => {
                {
                    const ref = c.a.r;
                    const m = /^([A-Z]+)(\d+)$/.exec(ref || '');
                    if (!m) return;
                    const r = +m[2] - 1, col = F.colToIndex(m[1]);
                    if (++totalCells > MAX_CELLS) throw new Error('This workbook has too many cells to open (limit ' + MAX_CELLS.toLocaleString('en-GB') + ').');
                    const info = xfInfo(+c.a.s || 0);
                    const fEl = c.f, vEl = c.v === null ? null : { t: c.v };
                    const t = c.a.t;
                    let raw;
                    if (fEl) {
                        let f = fEl.t;
                        if (fEl.a.t === 'shared') {
                            if (f) shared.set(fEl.a.si, { f, r, c: col });
                            else { const mst = shared.get(fEl.a.si); if (mst) f = F.shiftRefs('=' + mst.f, r - mst.r, col - mst.c).slice(1); }
                        } else if (fEl.a.t === 'array' && fEl.a.ref) {
                            for (const a of parseSqref(fEl.a.ref)) for (let rr = a.r1; rr <= a.r2; rr++) for (let cc = a.c1; cc <= a.c2; cc++) if (rr !== r || cc !== col) arrayCovered.add(rr + '_' + cc);
                        }
                        if (f) {
                            f = fixFormula(f);
                            if (/\[\d+\]/.test(f)) warn('extref', 'Formulas that refer to other workbooks cannot be calculated.');
                            outside(f, (p) => { for (const mm of p.matchAll(/([A-Za-z][A-Za-z0-9.]*)\s*\(/g)) usedFuncs.add(mm[1].toUpperCase()); return p; });
                            raw = '=' + f;
                        }
                    }
                    if (raw === undefined) {
                        if (arrayCovered.has(r + '_' + col)) return;
                        const v = vEl ? vEl.t : null;
                        if (t === 's') raw = v === null ? '' : (sst[+v] === undefined ? '' : sst[+v]);
                        else if (t === 'inlineStr') raw = c.is === null ? '' : unesc(c.is);
                        else if (t === 'str') raw = v === null ? '' : unesc(v);
                        else if (t === 'b') raw = v === '1' ? 'TRUE' : 'FALSE';
                        else if (t === 'e') raw = v || '#VALUE!';
                        else if (t === 'd') raw = v || '';
                        else if (v !== null && v.trim() !== '') {
                            const n = Number(v);
                            raw = Number.isFinite(n) ? String(n) : v;
                            if (date1904 && info.date && Number.isFinite(n)) raw = String(n + 1462);
                        } else raw = '';
                    }
                    const isLiteralText = t === 's' || t === 'inlineStr' || t === 'str';
                    let style = info.style;
                    if (raw !== '' && !F.isFormula(raw) && isLiteralText && (F.numericString(raw) !== null || /^(true|false)$/i.test(raw) || raw[0] === '=' || F.parseDateText(raw) !== null)) {
                        style = Object.assign({}, style || {}, { numberFormat: 'text' });             // text that looks like a number must stay text
                    }
                    const id = ref;
                    if (raw !== '') data[id] = raw;
                    if (style) { const cp = Object.assign({}, style); if (cp.border) cp.border = JSON.parse(JSON.stringify(cp.border)); styles[id] = cp; }
                    if (raw !== '' || style) { if (r > maxR) maxR = r; if (col > maxC) maxC = col; }
                }
            });

            for (const mc of kids(kid(ws, 'mergeCells'), 'mergeCell')) for (const a of parseSqref(mc.a.ref)) {
                if (a.r1 !== a.r2 || a.c1 !== a.c2) { merges.push({ minRow: a.r1, minCol: a.c1, maxRow: a.r2, maxCol: a.c2 }); if (a.r2 > maxR) maxR = a.r2; if (a.c2 > maxC) maxC = a.c2; }
            }

            // columns
            const DEFAULT_W = 100;
            for (const cEl of kids(kid(ws, 'cols'), 'col')) {
                const mn = (+cEl.a.min || 1) - 1, mx = Math.min((+cEl.a.max || mn + 1) - 1, 16383);
                const hid = cEl.a.hidden === '1';
                const w = cEl.a.width ? Math.max(16, Math.round(+cEl.a.width * 7 + 5)) : null;
                for (let i = mn; i <= mx && i < mn + 2000; i++) { if (hid) hiddenCols.add(i); if (w) colWidths[i] = w; }
            }

            // view: freeze panes
            const view = {};
            const sv = kid(kid(ws, 'sheetViews'), 'sheetView');
            const pane = sv && kid(sv, 'pane');
            if (pane && /frozen/.test(pane.a.state || '')) {
                if (+pane.a.ySplit > 0) view.fr = Math.floor(+pane.a.ySplit);
                if (+pane.a.xSplit > 0) view.fc = Math.floor(+pane.a.xSplit);
            }
            if (hiddenRows.size) view.rows = [...hiddenRows].sort((a, b) => a - b);
            if (hiddenCols.size) view.cols = [...hiddenCols].sort((a, b) => a - b);

            // data validation
            const validations = [];
            for (const dv of kids(kid(ws, 'dataValidations'), 'dataValidation')) {
                const type = dv.a.type;
                if (!type || type === 'none') continue;
                const f1 = kid(dv, 'formula1') ? kid(dv, 'formula1').t : '', f2 = kid(dv, 'formula2') ? kid(dv, 'formula2').t : '';
                const base = { type: null, blank: dv.a.allowBlank === '1' || dv.a.allowBlank === 'true', mode: /warning|information/.test(dv.a.errorStyle || '') ? 'warn' : 'stop' };
                if (dv.a.error) base.msg = dv.a.error;
                const op = OP_BACK[dv.a.operator || 'between'] || 'between';
                let extra = null;
                if (type === 'list') {
                    const lit = literal(f1);
                    const ind = /^INDIRECT\(\s*"((?:[^"]|"")*)"\s*\)$/i.exec(f1.trim());
                    if (lit.ok && /^"/.test(f1.trim())) extra = { type: 'list', items: lit.v.split(',').map((x) => x.trim()).filter((x) => x !== '') };
                    else if (ind) extra = { type: 'list', ref: ind[1].replace(/""/g, '"') };
                    else extra = { type: 'list', ref: fixFormula(f1.trim().replace(/^=/, '')) };
                    if (dv.a.showDropDown === '1') extra.dropdown = false;
                } else if (type === 'whole' || type === 'decimal') extra = { type: type === 'whole' ? 'whole' : 'number', op, v1: String(f1).trim(), v2: String(f2).trim() };
                else if (type === 'date') extra = { type: 'date', op, v1: String(f1).trim(), v2: String(f2).trim() };
                else if (type === 'textLength') extra = { type: 'length', op, v1: String(f1).trim(), v2: String(f2).trim() };
                else if (type === 'custom') extra = { type: 'custom', v1: fixFormula(f1.trim().replace(/^=/, '')) };
                else { warn('dv-' + type, 'Some validation rules (' + type + ') were not imported.'); continue; }
                for (const a of parseSqref(dv.a.sqref)) validations.push(Object.assign({}, a, base, extra));
            }

            // conditional formatting
            const condFormats = [];
            const cfItems = [];
            for (const cfEl of kids(ws, 'conditionalFormatting')) {
                const areas = parseSqref(cfEl.a.sqref);
                if (!areas.length) continue;
                for (const rl of kids(cfEl, 'cfRule')) cfItems.push({ areas, rl, prio: +rl.a.priority || 1e9 });
            }
            cfItems.sort((a, b) => a.prio - b.prio);
            for (const { areas, rl } of cfItems) {
                const type = rl.a.type;
                const fs = kids(rl, 'formula').map((x) => x.t);
                const fmt = dxfFmt(+rl.a.dxfId);
                let rule = null, formulaRule = null;
                switch (type) {
                    case 'cellIs': {
                        const op = OP_BACK[rl.a.operator];
                        const l1 = literal(fs[0]), l2 = literal(fs[1]);
                        if (op && l1.ok && (op !== 'between' && op !== 'notBetween' || l2.ok)) rule = { type: 'cell', op, v1: l1.v, v2: l2.ok ? l2.v : undefined };
                        else if (op && OP_SYM[op]) formulaRule = (tl) => '=' + tl + OP_SYM[op] + fixFormula(fs[0]);
                        break;
                    }
                    case 'containsText': rule = { type: 'text', op: 'contains', text: rl.a.text || '' }; break;
                    case 'notContainsText': rule = { type: 'text', op: 'notContains', text: rl.a.text || '' }; break;
                    case 'beginsWith': rule = { type: 'text', op: 'begins', text: rl.a.text || '' }; break;
                    case 'endsWith': rule = { type: 'text', op: 'ends', text: rl.a.text || '' }; break;
                    case 'containsBlanks': rule = { type: 'blank' }; break;
                    case 'notContainsBlanks': rule = { type: 'nonblank' }; break;
                    case 'duplicateValues': rule = { type: 'dup' }; break;
                    case 'uniqueValues': rule = { type: 'unique' }; break;
                    case 'top10':
                        if (rl.a.percent === '1') { warn('cf-percent', 'Top/bottom percent rules were not imported.'); break; }
                        rule = { type: rl.a.bottom === '1' ? 'bottom' : 'top', n: Math.max(1, +rl.a.rank || 10) };
                        break;
                    case 'expression': formulaRule = () => '=' + fixFormula(fs[0] || ''); break;
                    case 'colorScale': {
                        const cs = kids(kid(rl, 'colorScale'), 'color').map((x) => colorOf(x, theme)).filter(Boolean);
                        if (cs.length >= 2) rule = { type: 'scale', colors: cs.length >= 3 ? cs.slice(0, 3) : cs };
                        break;
                    }
                    case 'dataBar': warn('cf-databar', 'Data bars were not imported.'); break;
                    case 'iconSet': warn('cf-iconset', 'Icon sets were not imported.'); break;
                    default: warn('cf-' + type, 'Some conditional formats (' + type + ') were not imported.');
                }
                if (!rule && !formulaRule) continue;
                if (rule && rule.v2 === undefined) delete rule.v2;
                areas.forEach((a, i) => {
                    const tl0 = areas[0];
                    let r = rule;
                    if (formulaRule) {
                        const formula = formulaRule(cellName(tl0.r1, tl0.c1));
                        r = { type: 'formula', formula: F.shiftRefs(formula, a.r1 - tl0.r1, a.c1 - tl0.c1) };
                    }
                    const entry = Object.assign({}, a, { rule: JSON.parse(JSON.stringify(r)) });
                    if (r.type !== 'scale') entry.fmt = Object.assign({}, fmt);
                    condFormats.push(entry);
                });
            }

            // things we cannot carry over
            if (kid(ws, 'drawing')) warn('drawing', 'Charts and pictures were not imported.');
            if (kid(ws, 'legacyDrawing')) warn('comments', 'Cell comments were not imported.');
            if (kid(ws, 'hyperlinks')) warn('hyperlinks', 'Hyperlinks were kept as text only.');
            if (kid(ws, 'autoFilter')) warn('autofilter', 'Filter arrows were not imported (the data is complete).');
            for (const rid in srels) if (/pivotTable/i.test(srels[rid].type || '')) warn('pivot', 'Pivot tables were not imported (their last values stay as cells).');

            // tables
            for (const tp of kids(kid(ws, 'tableParts'), 'tablePart')) {
                const rr = srels[tp.a.id];
                const tx = rr && await text(rr.target);
                if (!tx) continue;
                const tb = api.parseXml(tx);
                const ref = parseSqref(tb.a.ref)[0];
                if (!ref) continue;
                const tname = tb.a.displayName || tb.a.name;
                if (!tname || tableNames.has(tname.toLowerCase()) || names.some((n) => n.name.toLowerCase() === tname.toLowerCase())) { warn('table-name', 'Tables whose names repeat another table or name were skipped.'); continue; }
                if (tb.a.headerRowCount === '0') { warn('table-noheader', 'Tables without a header row were skipped.'); continue; }
                const totals = +tb.a.totalsRowCount || 0;
                if (totals) warn('table-totals', 'The totals row of a table was left outside the table.');
                const r2 = ref.r2 - totals;
                if (r2 <= ref.r1) continue;
                // headers must be unique text for KAM Sheets tables
                const heads = [];
                for (let c = ref.c1; c <= ref.c2; c++) heads.push(String(data[cellName(ref.r1, c)] == null ? '' : data[cellName(ref.r1, c)]));
                if (heads.some((h, i) => !h.trim() || heads.findIndex((x) => x.toLowerCase() === h.toLowerCase()) !== i)) { warn('table-headers', 'Tables with empty or repeated column names were imported as plain cells.'); continue; }
                tableNames.add(tname.toLowerCase());
                tables.push({ name: tname, sheet: name, r1: ref.r1, c1: ref.c1, r2, c2: ref.c2, types: {} });
            }

            // arrays sized for the used area
            const nCols = Math.max(26, maxC + 1, colWidths.length), nRows = Math.max(100, maxR + 1, rowHeights.length);
            const cw = new Array(nCols), rh = new Array(nRows);
            for (let i = 0; i < nCols; i++) cw[i] = colWidths[i] || DEFAULT_W;
            for (let i = 0; i < nRows; i++) rh[i] = rowHeights[i] || 28;
            const out = { name, data, styles, merges, colWidths: cw, rowHeights: rh };
            if (Object.keys(view).length) out.view = view;
            if (validations.length) out.validations = validations;
            if (condFormats.length) out.condFormats = condFormats;
            sheets.push(out);
        }
        if (!sheets.length) throw new Error('This workbook has no sheets.');

        const unknown = [...usedFuncs].filter((n) => !(F.FUNCS && F.FUNCS[n]));
        if (unknown.length) warnings.push({ key: 'funcs', text: 'Functions KAM Sheets does not have yet (they show #NAME?): ' + unknown.slice(0, 12).join(', ') + (unknown.length > 12 ? ', …' : '') + '.' });

        const bv = kid(kid(wb, 'bookViews'), 'workbookView');
        let active = bv ? (+bv.a.activeTab || 0) : 0;
        if (active >= sheets.length) active = 0;
        return { file: { sheets, names, tables, activeSheetIndex: active }, warnings: warnings.map((w) => w.text), stats: { sheets: sheets.length, cells: totalCells } };
    };

    return api;
});
