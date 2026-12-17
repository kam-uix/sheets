/* =====================================================================
 *  KAM Sheets - XLSX export (no dependencies; testable in node: tests/xlsx.test.js)
 *
 *  KSXlsx.build(model, env) -> Promise<Uint8Array>   (a ready .xlsx file)
 *  KSXlsx.parts(model, env) -> { 'xl/workbook.xml': '...', ... }  (the XML parts, for tests)
 *
 *  model = {
 *    sheets: [{ name, cells: [{ r, c, v, f, s }], merges: [{minRow,minCol,maxRow,maxCol}], colWidths: [px], rowHeights: [px],
 *               hiddenRows: [row], hiddenCols: [col], freezeRows, freezeCols, validations: [...], condFormats: [...] }],
 *    names:  [{ name, ref }],
 *    tables: [{ name, sheet, r1, c1, r2, c2 }]
 *  }
 *    cell.v  number | string | boolean | null | { err: '#N/A' }      cell.f  formula text (with or without '=')
 *    cell.s  KAM style object ({ bold, italic, underline, strike, fontFamily, fontSize, textColor, bgColor, align, valign, wrap,
 *            numberFormat, currency, decimals, border })
 *  env = { currencySymbol(code) -> '£', currency: 'GBP' }
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./formula.js'), require('./rules.js'));
    else root.KSXlsx = factory(root.KSFormula, (root.KS || {}).rules);
})(typeof self !== 'undefined' ? self : this, function (F, R) {
    'use strict';

    const api = {};
    const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
    const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const MAXROW = 1048575, MAXCOL = 16383;

    const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const col = (c) => F.indexToCol(c);
    const addr = (r, c) => col(c) + (r + 1);
    const abs = (r, c) => '$' + col(c) + '$' + (r + 1);
    const num = (n) => (Number.isInteger(n) ? String(n) : String(+n.toPrecision(15)));

    /** '#rrggbb' / '#rgb' / 'rgb(r,g,b)' -> 'FFRRGGBB', or null */
    function argb(c) {
        if (!c) return null;
        let m = /^#([0-9a-f]{6})$/i.exec(c);
        if (m) return 'FF' + m[1].toUpperCase();
        if ((m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c))) return ('FF' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3]).toUpperCase();
        if ((m = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(c))) return 'FF' + [m[1], m[2], m[3]].map((x) => Math.min(255, +x).toString(16).padStart(2, '0')).join('').toUpperCase();
        return null;
    }

    /* ---------------------------------------------------------------- number formats */
    const zeros = (d) => (d > 0 ? '.' + '0'.repeat(d) : '');
    api.numberFormatCode = (style, env, dateKind) => {
        const f = style && style.numberFormat;
        const has = style && Number.isInteger(style.decimals);
        const d = has ? Math.min(Math.max(style.decimals, 0), 15) : undefined;
        const sym = () => {
            const cur = (style && style.currency) || (env && env.currency) || 'GBP';
            const s = env && env.currencySymbol ? env.currencySymbol(cur) : cur;
            return '"' + String(s).replace(/"/g, '') + '"';
        };
        switch (f) {
            case 'text': return '@';
            case 'currency': return sym() + '#,##0' + zeros(has ? d : 2);
            case 'currencyRounded': return sym() + '#,##0' + zeros(has ? d : 0);
            case 'percent': return '0' + zeros(has ? d : 2) + '%';
            case 'comma': return '#,##0' + (has ? zeros(d) : '.###');
            case 'number': return '#,##0' + zeros(has ? d : 2);
            case 'decimal': return '0' + zeros(has ? d : 2);
            case 'scientific': return '0' + zeros(has ? d : 2) + 'E+00';
            case 'accounting': { const z = '#,##0' + zeros(has ? d : 2); return sym() + ' ' + z + ';' + sym() + ' (' + z + ')'; }
            case 'financial': { const z = '#,##0' + zeros(has ? d : 2); return z + ';(' + z + ')'; }
            case 'date': return 'yyyy-mm-dd';
            case 'datetime': return 'yyyy-mm-dd hh:mm';
            case 'time': return 'hh:mm:ss';
            case 'duration': return '[h]:mm:ss';
        }
        if (has) return d === 0 ? '0' : '0' + zeros(d);
        if (dateKind) return dateKind === 'datetime' ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd';
        return null;
    };

    /* ---------------------------------------------------------------- formulas */
    const DROP = new Set(['SQL', 'UNIQUE', 'FILTER', 'SORT', 'SORTBY', 'SEQUENCE', 'TRANSPOSE', 'ARRAYFORMULA']);   // dynamic arrays / KAM only: exported as values
    const XLFN = new Set(['CONCAT', 'IFNA', 'IFS', 'MAXIFS', 'MINIFS', 'TEXTJOIN', 'XLOOKUP', 'DAYS']);

    /** Applies fn to the parts of a formula that are not inside "string literals". */
    const outsideStrings = (text, fn) => text.split(/("(?:[^"]|"")*")/).map((p, i) => (i % 2 ? p : fn(p))).join('');

    /** Formula text for the file, or null when the cell is exported as a plain value. */
    api.exportFormula = (raw, ctx) => {
        let t = String(raw).replace(/^=\s*/, '');
        let drop = false;
        outsideStrings(t, (p) => { for (const m of p.matchAll(/([A-Za-z][A-Za-z0-9.]*)\s*\(/g)) if (DROP.has(m[1].toUpperCase())) drop = true; return p; });
        if (drop) return null;
        const hasBracket = outsideStrings(t, (p) => p).replace(/"(?:[^"]|"")*"/g, '').includes('[');
        if (hasBracket) {
            const tables = (ctx && ctx.tables) || [];
            const own = ctx && ctx.cellTable;
            let bad = false;
            t = outsideStrings(t, (p) => p.replace(/([A-Za-z_][\w.]*)?\[@(?:\[([^\]]+)\]|([^\[\]]+))\]/g, (all, tn, c1, c2) => {
                const name = tn || (own && own.name);
                if (!name || !tables.some((x) => x.name.toLowerCase() === name.toLowerCase())) { bad = true; return all; }
                return name + '[[#This Row],[' + (c1 || c2).trim() + ']]';
            }));
            if (bad) return null;
            let unknown = false;
            outsideStrings(t, (p) => { for (const m of p.matchAll(/([A-Za-z_][\w.]*)\[/g)) if (!tables.some((x) => x.name.toLowerCase() === m[1].toLowerCase())) unknown = true; return p; });
            if (unknown) return null;
        }
        t = outsideStrings(t, (p) => p.replace(/\b([A-Za-z][A-Za-z0-9]*)\s*\(/g, (all, fn) => (XLFN.has(fn.toUpperCase()) ? '_xlfn.' + fn.toUpperCase() + '(' : all)));
        return t;
    };

    /* ---------------------------------------------------------------- styles */
    function StyleBook(env) {
        const fonts = [], fills = [], borders = [], numFmts = new Map(), xfs = [], dxfs = [];
        const idx = (list, xml) => { let i = list.indexOf(xml); if (i < 0) { i = list.length; list.push(xml); } return i; };
        fonts.push('<font><sz val="10"/><name val="Arial"/><family val="2"/></font>');
        fills.push('<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>');
        borders.push('<border><left/><right/><top/><bottom/><diagonal/></border>');
        xfs.push('<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>');

        const fontXml = (s) => {
            const color = argb(s.textColor);
            return '<font>' + (s.bold ? '<b/>' : '') + (s.italic ? '<i/>' : '') + (s.strike ? '<strike/>' : '') + (s.underline ? '<u/>' : '') +
                '<sz val="' + (Number.isFinite(s.fontSize) && s.fontSize > 0 ? s.fontSize : 10) + '"/>' + (color ? '<color rgb="' + color + '"/>' : '') +
                '<name val="' + esc(s.fontFamily || 'Arial') + '"/><family val="2"/></font>';
        };
        const BSTYLE = (b) => (b.d === 'dotted' ? 'dotted' : b.d === 'dashed' ? (b.w >= 2 ? 'mediumDashed' : 'dashed') : b.w >= 3 ? 'thick' : b.w === 2 ? 'medium' : 'thin');
        const borderXml = (b) => {
            const side = (n, v) => (v ? '<' + n + ' style="' + BSTYLE(v) + '"><color rgb="' + (argb(v.c) || 'FF000000') + '"/></' + n + '>' : '<' + n + '/>');
            return '<border>' + side('left', b.l) + side('right', b.r) + side('top', b.t) + side('bottom', b.b) + '<diagonal/></border>';
        };
        const fmtId = (code) => {
            if (!code) return 0;
            if (code === '0') return 1;
            if (code === '0.00') return 2;
            if (code === '#,##0') return 3;
            if (code === '#,##0.00') return 4;
            if (code === '0%') return 9;
            if (code === '0.00%') return 10;
            if (code === '@') return 49;
            if (!numFmts.has(code)) numFmts.set(code, 164 + numFmts.size);
            return numFmts.get(code);
        };

        this.xf = (s, dateKind) => {
            const code = api.numberFormatCode(s, env, dateKind);
            s = s || {};
            const has = s.bold || s.italic || s.underline || s.strike || s.fontFamily || s.fontSize || s.textColor || s.bgColor || s.align || s.valign || s.wrap || s.border || code;
            if (!has) return 0;
            const fontId = idx(fonts, fontXml(s));
            const bg = argb(s.bgColor);
            const fillId = bg ? idx(fills, '<fill><patternFill patternType="solid"><fgColor rgb="' + bg + '"/><bgColor indexed="64"/></patternFill></fill>') : 0;
            const borderId = s.border && Object.keys(s.border).length ? idx(borders, borderXml(s.border)) : 0;
            const nf = fmtId(code);
            const al = (s.align ? ' horizontal="' + s.align + '"' : '') + (s.valign ? ' vertical="' + (s.valign === 'middle' ? 'center' : s.valign) + '"' : '') + (s.wrap ? ' wrapText="1"' : '');
            const xml = '<xf numFmtId="' + nf + '" fontId="' + fontId + '" fillId="' + fillId + '" borderId="' + borderId + '" xfId="0"' +
                (nf ? ' applyNumberFormat="1"' : '') + (fontId ? ' applyFont="1"' : '') + (fillId ? ' applyFill="1"' : '') + (borderId ? ' applyBorder="1"' : '') + (al ? ' applyAlignment="1"' : '') + (al ? '><alignment' + al + '/></xf>' : '/>');
            return idx(xfs, xml);
        };

        this.dxf = (f) => {
            const color = argb(f.textColor), bg = argb(f.bgColor);
            const xml = '<dxf>' + (f.bold || f.italic || f.strike || f.underline || color ? '<font>' + (f.bold ? '<b/>' : '') + (f.italic ? '<i/>' : '') + (f.strike ? '<strike/>' : '') + (f.underline ? '<u/>' : '') + (color ? '<color rgb="' + color + '"/>' : '') + '</font>' : '') +
                (bg ? '<fill><patternFill patternType="solid"><fgColor rgb="' + bg + '"/><bgColor rgb="' + bg + '"/></patternFill></fill>' : '') + '</dxf>';
            return idx(dxfs, xml);
        };

        this.xml = () => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="' + NS + '">' +
            (numFmts.size ? '<numFmts count="' + numFmts.size + '">' + [...numFmts].map(([c, id]) => '<numFmt numFmtId="' + id + '" formatCode="' + esc(c) + '"/>').join('') + '</numFmts>' : '') +
            '<fonts count="' + fonts.length + '">' + fonts.join('') + '</fonts><fills count="' + fills.length + '">' + fills.join('') + '</fills><borders count="' + borders.length + '">' + borders.join('') + '</borders>' +
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
            '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
            '<dxfs count="' + dxfs.length + '">' + dxfs.join('') + '</dxfs></styleSheet>';
    }

    /* ---------------------------------------------------------------- conditional formatting / validation */
    const CF_OP = { between: 'between', notBetween: 'notBetween', eq: 'equal', ne: 'notEqual', gt: 'greaterThan', lt: 'lessThan', gte: 'greaterThanOrEqual', lte: 'lessThanOrEqual' };
    const lit = (v) => { const n = F.numericString(String(v)); return n !== null ? String(n) : '"' + String(v).replace(/"/g, '""') + '"'; };
    const sqref = (r) => (r.r1 === r.r2 && r.c1 === r.c2 ? addr(r.r1, r.c1) : addr(r.r1, r.c1) + ':' + addr(Math.min(r.r2, MAXROW), Math.min(r.c2, MAXCOL)));

    function cfRules(cf, styles, priority) {
        const rule = cf.rule || {};
        const tl = addr(cf.r1, cf.c1);
        const d = rule.type === 'scale' ? null : styles.dxf(cf.fmt || {});
        const head = (type, extra) => '<cfRule type="' + type + '"' + (d !== null ? ' dxfId="' + d + '"' : '') + ' priority="' + priority + '"' + (extra || '');
        switch (rule.type) {
            case 'cell': {
                const two = rule.op === 'between' || rule.op === 'notBetween';
                return head('cellIs', ' operator="' + CF_OP[rule.op] + '"') + '><formula>' + esc(lit(rule.v1)) + '</formula>' + (two ? '<formula>' + esc(lit(rule.v2)) + '</formula>' : '') + '</cfRule>';
            }
            case 'text': {
                const t = String(rule.text == null ? '' : rule.text), q = '"' + t.replace(/"/g, '""') + '"';
                if (rule.op === 'contains') return head('containsText', ' operator="containsText" text="' + esc(t) + '"') + '><formula>' + esc('NOT(ISERROR(SEARCH(' + q + ',' + tl + ')))') + '</formula></cfRule>';
                if (rule.op === 'notContains') return head('notContainsText', ' operator="notContains" text="' + esc(t) + '"') + '><formula>' + esc('ISERROR(SEARCH(' + q + ',' + tl + '))') + '</formula></cfRule>';
                if (rule.op === 'begins') return head('beginsWith', ' operator="beginsWith" text="' + esc(t) + '"') + '><formula>' + esc('LEFT(' + tl + ',LEN(' + q + '))=' + q) + '</formula></cfRule>';
                if (rule.op === 'ends') return head('endsWith', ' operator="endsWith" text="' + esc(t) + '"') + '><formula>' + esc('RIGHT(' + tl + ',LEN(' + q + '))=' + q) + '</formula></cfRule>';
                return head('cellIs', ' operator="equal"') + '><formula>' + esc(q) + '</formula></cfRule>';
            }
            case 'blank': return head('containsBlanks') + '><formula>' + esc('LEN(TRIM(' + tl + '))=0') + '</formula></cfRule>';
            case 'nonblank': return head('notContainsBlanks') + '><formula>' + esc('LEN(TRIM(' + tl + '))>0') + '</formula></cfRule>';
            case 'dup': return head('duplicateValues') + '/>';
            case 'unique': return head('uniqueValues') + '/>';
            case 'top': return head('top10', ' rank="' + Math.max(1, rule.n | 0 || 10) + '"') + '/>';
            case 'bottom': return head('top10', ' rank="' + Math.max(1, rule.n | 0 || 10) + '" bottom="1"') + '/>';
            case 'formula': return head('expression') + '><formula>' + esc(String(rule.formula || '').replace(/^=\s*/, '')) + '</formula></cfRule>';
            case 'scale': {
                const cs = (rule.colors && rule.colors.length ? rule.colors : ['#f8696b', '#ffeb84', '#63be7b']).map((c) => argb(c) || 'FF808080');
                const three = cs.length >= 3;
                return '<cfRule type="colorScale" priority="' + priority + '"><colorScale><cfvo type="min"/>' + (three ? '<cfvo type="percentile" val="50"/>' : '') + '<cfvo type="max"/>' +
                    (three ? cs.slice(0, 3) : [cs[0], cs[cs.length - 1]]).map((c) => '<color rgb="' + c + '"/>').join('') + '</colorScale></cfRule>';
            }
        }
        return '';
    }

    const DV_OP = CF_OP;
    function validationXml(v, tableNames) {
        const attrs = ' allowBlank="' + (v.blank === false ? 0 : 1) + '" showErrorMessage="1" errorStyle="' + (v.mode === 'warn' ? 'warning' : 'stop') + '"' + (v.msg ? ' error="' + esc(v.msg.slice(0, 255)) + '"' : '') + ' sqref="' + sqref(v) + '"';
        const dateNum = (x) => { const n = F.numericString(String(x)); if (n !== null) return n; const d = F.parseDateText(String(x)); return d === null ? 0 : d; };
        const two = v.op === 'between' || v.op === 'notBetween';
        switch (v.type) {
            case 'list': {
                let f1;
                if (v.ref) {
                    const ref = String(v.ref).replace(/^=/, '');
                    f1 = /\[/.test(ref) && !/^[A-Za-z0-9_'!$:]+$/.test(ref) ? 'INDIRECT("' + ref.replace(/"/g, '""') + '")' : ref;
                } else {
                    const items = (v.items || []).map(String);
                    const joined = items.join(',');
                    if (!items.length || items.some((x) => x.includes(',')) || joined.length > 255) return '';       // Excel cannot hold such an inline list
                    f1 = '"' + joined.replace(/"/g, '""') + '"';
                }
                return '<dataValidation type="list"' + (v.dropdown === false ? ' showDropDown="1"' : '') + attrs + '><formula1>' + esc(f1) + '</formula1></dataValidation>';
            }
            case 'number': case 'whole':
                return '<dataValidation type="' + (v.type === 'whole' ? 'whole' : 'decimal') + '" operator="' + DV_OP[v.op] + '"' + attrs + '><formula1>' + esc(num(F.numericString(String(v.v1)) || 0)) + '</formula1>' + (two ? '<formula2>' + esc(num(F.numericString(String(v.v2)) || 0)) + '</formula2>' : '') + '</dataValidation>';
            case 'date':
                return '<dataValidation type="date" operator="' + DV_OP[v.op] + '"' + attrs + '><formula1>' + dateNum(v.v1) + '</formula1>' + (two ? '<formula2>' + dateNum(v.v2) + '</formula2>' : '') + '</dataValidation>';
            case 'length':
                return '<dataValidation type="textLength" operator="' + DV_OP[v.op] + '"' + attrs + '><formula1>' + esc(num(F.numericString(String(v.v1)) || 0)) + '</formula1>' + (two ? '<formula2>' + esc(num(F.numericString(String(v.v2)) || 0)) + '</formula2>' : '') + '</dataValidation>';
            case 'custom':
                return '<dataValidation type="custom"' + attrs + '><formula1>' + esc(String(v.v1).replace(/^=\s*/, '')) + '</formula1></dataValidation>';
        }
        return '';
    }

    /* ---------------------------------------------------------------- parts */
    api.parts = (model, env) => {
        env = env || {};
        const styles = new StyleBook(env);
        const sst = new Map();
        const sstId = (s) => { let i = sst.get(s); if (i === undefined) { i = sst.size; sst.set(s, i); } return i; };
        const out = {};
        const sheets = model.sheets;
        const usedTableNames = new Set();
        const exportedTables = [];                       // { t, sheetIdx, headers }

        // tables whose header cells are unique, non-empty text can be exported as Excel tables
        for (const t of model.tables || []) {
            const si = sheets.findIndex((s) => s.name === t.sheet);
            if (si < 0) continue;
            const byPos = new Map(sheets[si].cells.map((c) => [c.r + '_' + c.c, c]));
            const headers = [];
            let ok = t.r2 > t.r1;
            for (let c = t.c1; c <= t.c2 && ok; c++) {
                const cell = byPos.get(t.r1 + '_' + c);
                const h = cell && typeof cell.v === 'string' ? cell.v : '';
                if (!h.trim() || headers.some((x) => x.toLowerCase() === h.toLowerCase())) ok = false; else headers.push(h);
            }
            if (ok && !usedTableNames.has(t.name.toLowerCase())) { usedTableNames.add(t.name.toLowerCase()); exportedTables.push({ t, si, headers }); }
        }
        const tableList = exportedTables.map((x) => x.t);

        const rels = [];                                  // per sheet: [{ id, target }]
        let tableNo = 0;
        sheets.forEach((sh, si) => {
            const cells = sh.cells.slice().sort((a, b) => a.r - b.r || a.c - b.c);
            const hiddenRows = new Set(sh.hiddenRows || []), hiddenCols = new Set(sh.hiddenCols || []);
            const rowsMap = new Map();
            let maxR = 0, maxC = 0;
            const rowObj = (r) => { let o = rowsMap.get(r); if (!o) { o = []; rowsMap.set(r, o); } return o; };
            for (const c of cells) {
                if (c.r > maxR) maxR = c.r; if (c.c > maxC) maxC = c.c;
                const own = tableList.find((t) => t.sheet === sh.name && c.r >= t.r1 && c.r <= t.r2 && c.c >= t.c1 && c.c <= t.c2);
                let f = c.f ? api.exportFormula(c.f, { tables: tableList, cellTable: own }) : null;
                const dk = c.dateKind || null;
                const s = styles.xf(c.s || null, dk);
                const v = c.v;
                let xml = '<c r="' + addr(c.r, c.c) + '"' + (s ? ' s="' + s + '"' : '');
                const fx = f ? '<f>' + esc(f) + '</f>' : '';
                if (v === null || v === undefined || v === '') xml += fx ? '>' + fx + '</c>' : '/>';
                else if (typeof v === 'number') xml += Number.isFinite(v) ? '>' + fx + '<v>' + num(v) + '</v></c>' : ' t="e">' + fx + '<v>#NUM!</v></c>';
                else if (typeof v === 'boolean') xml += ' t="b">' + fx + '<v>' + (v ? 1 : 0) + '</v></c>';
                else if (typeof v === 'object' && v.err) xml += ' t="e">' + fx + '<v>' + esc(v.err) + '</v></c>';
                else if (fx) xml += ' t="str">' + fx + '<v>' + esc(v) + '</v></c>';
                else xml += ' t="s"><v>' + sstId(String(v)) + '</v></c>';
                rowObj(c.r).push(xml);
            }
            for (const r of hiddenRows) { rowObj(r); if (r > maxR) maxR = r; }
            for (const m of sh.merges || []) { if (m.maxRow > maxR) maxR = m.maxRow; if (m.maxCol > maxC) maxC = m.maxCol; }

            const rowH = sh.rowHeights || [], colW = sh.colWidths || [];
            const rowsXml = [...rowsMap.keys()].sort((a, b) => a - b).map((r) => {
                const h = rowH[r];
                const custom = h && Math.abs(h - 28) > 0.5;
                return '<row r="' + (r + 1) + '"' + (custom ? ' ht="' + (h * 0.75).toFixed(2) + '" customHeight="1"' : '') + (hiddenRows.has(r) ? ' hidden="1"' : '') + '>' + rowsMap.get(r).join('') + '</row>';
            }).join('');

            let colsXml = '';
            {
                const n = colW.length;
                let i = 0;
                while (i < n) {
                    const w = colW[i], hid = hiddenCols.has(i);
                    let j = i;
                    while (j + 1 < n && colW[j + 1] === w && hiddenCols.has(j + 1) === hid) j++;
                    if (hid || Math.abs(w - 100) > 0.5) colsXml += '<col min="' + (i + 1) + '" max="' + (j + 1) + '" width="' + Math.max(0.5, (w - 5) / 7).toFixed(2) + '" customWidth="1"' + (hid ? ' hidden="1"' : '') + '/>';
                    i = j + 1;
                }
                if (colsXml) colsXml = '<cols>' + colsXml + '</cols>';
            }

            const fr = sh.freezeRows || 0, fc = sh.freezeCols || 0;
            const pane = fr || fc ? '<pane' + (fc ? ' xSplit="' + fc + '"' : '') + (fr ? ' ySplit="' + fr + '"' : '') + ' topLeftCell="' + addr(fr, fc) + '" activePane="' + (fr && fc ? 'bottomRight' : fr ? 'bottomLeft' : 'topRight') + '" state="frozen"/>' : '';
            const view = '<sheetViews><sheetView workbookViewId="0"' + (si === (model.activeSheet || 0) ? ' tabSelected="1"' : '') + '>' + pane + '</sheetView></sheetViews>';

            const merges = (sh.merges || []).length ? '<mergeCells count="' + sh.merges.length + '">' + sh.merges.map((m) => '<mergeCell ref="' + addr(m.minRow, m.minCol) + ':' + addr(m.maxRow, m.maxCol) + '"/>').join('') + '</mergeCells>' : '';

            let prio = 1;
            const cfXml = (sh.condFormats || []).map((cf) => { const x = cfRules(cf, styles, prio); if (!x) return ''; prio++; return '<conditionalFormatting sqref="' + sqref(cf) + '">' + x + '</conditionalFormatting>'; }).join('');
            const dvs = (sh.validations || []).map((v) => validationXml(v)).filter(Boolean);
            const dvXml = dvs.length ? '<dataValidations count="' + dvs.length + '">' + dvs.join('') + '</dataValidations>' : '';

            const myTables = exportedTables.filter((x) => x.si === si);
            const sheetRels = [];
            let tableParts = '';
            if (myTables.length) {
                for (const x of myTables) {
                    tableNo++;
                    const t = x.t, ref = addr(t.r1, t.c1) + ':' + addr(t.r2, t.c2);
                    out['xl/tables/table' + tableNo + '.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<table xmlns="' + NS + '" id="' + tableNo + '" name="' + esc(t.name) + '" displayName="' + esc(t.name) + '" ref="' + ref + '" totalsRowShown="0"><autoFilter ref="' + ref + '"/><tableColumns count="' + x.headers.length + '">' +
                        x.headers.map((h, i) => '<tableColumn id="' + (i + 1) + '" name="' + esc(h) + '"/>').join('') + '</tableColumns><tableStyleInfo showFirstColumn="0" showLastColumn="0" showRowStripes="0" showColumnStripes="0"/></table>';
                    sheetRels.push({ id: 'rId' + (sheetRels.length + 1), type: 'table', target: '../tables/table' + tableNo + '.xml' });
                }
                tableParts = '<tableParts count="' + sheetRels.length + '">' + sheetRels.map((r) => '<tablePart r:id="' + r.id + '"/>').join('') + '</tableParts>';
            }
            rels[si] = sheetRels;

            out['xl/worksheets/sheet' + (si + 1) + '.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="' + NS + '" xmlns:r="' + NS_R + '">' +
                '<dimension ref="A1' + (cells.length ? ':' + addr(maxR, maxC) : '') + '"/>' + view + '<sheetFormatPr defaultRowHeight="21" customHeight="1" defaultColWidth="13.57"/>' + colsXml + '<sheetData>' + rowsXml + '</sheetData>' + merges + cfXml + dvXml +
                '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>' + tableParts + '</worksheet>';
            if (sheetRels.length) out['xl/worksheets/_rels/sheet' + (si + 1) + '.xml.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
                sheetRels.map((r) => '<Relationship Id="' + r.id + '" Type="' + NS_R + '/table" Target="' + r.target + '"/>').join('') + '</Relationships>';
        });

        const names = (model.names || []).filter((n) => n && n.name && n.ref).map((n) => '<definedName name="' + esc(n.name) + '">' + esc(String(n.ref).replace(/^=/, '')) + '</definedName>');
        out['xl/workbook.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="' + NS + '" xmlns:r="' + NS_R + '"><bookViews><workbookView activeTab="' + (model.activeSheet || 0) + '"/></bookViews><sheets>' +
            sheets.map((s, i) => '<sheet name="' + esc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets>' + (names.length ? '<definedNames>' + names.join('') + '</definedNames>' : '') + '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>';
        out['xl/_rels/workbook.xml.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
            sheets.map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="' + NS_R + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
            '<Relationship Id="rId' + (sheets.length + 1) + '" Type="' + NS_R + '/styles" Target="styles.xml"/><Relationship Id="rId' + (sheets.length + 2) + '" Type="' + NS_R + '/sharedStrings" Target="sharedStrings.xml"/></Relationships>';
        out['xl/styles.xml'] = styles.xml();
        out['xl/sharedStrings.xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="' + NS + '" count="' + sst.size + '" uniqueCount="' + sst.size + '">' + [...sst.keys()].map((s) => '<si><t xml:space="preserve">' + esc(s) + '</t></si>').join('') + '</sst>';
        out['_rels/.rels'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="' + NS_R + '/officeDocument" Target="xl/workbook.xml"/></Relationships>';
        out['[Content_Types].xml'] = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
            sheets.map((s, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
            Array.from({ length: tableNo }, (_, i) => '<Override PartName="/xl/tables/table' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>').join('') +
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>';
        return out;
    };

    /* ---------------------------------------------------------------- zip */
    let crcTable = null;
    function crc32(d) {
        if (!crcTable) { crcTable = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcTable[i] = c; } }
        let crc = 0xFFFFFFFF;
        for (let i = 0; i < d.length; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ d[i]) & 0xFF];
        return (crc ^ 0xFFFFFFFF) >>> 0;
    }

    async function deflateRaw(data) {
        if (typeof CompressionStream === 'undefined') return null;
        try {
            const cs = new CompressionStream('deflate-raw');
            const w = cs.writable.getWriter();
            w.write(data); w.close();
            return new Uint8Array(await new Response(cs.readable).arrayBuffer());
        } catch (e) { return null; }
    }

    /** entries: [{ path, data: Uint8Array }] -> Uint8Array (deflated when the platform can) */
    api.zip = async (entries) => {
        const enc = new TextEncoder();
        const chunks = [], central = [];
        let offset = 0;
        for (const e of entries) {
            const name = enc.encode(e.path), raw = e.data, crc = crc32(raw);
            let body = await deflateRaw(raw), method = 8;
            if (!body || body.length >= raw.length) { body = raw; method = 0; }
            const local = new Uint8Array(30 + name.length), dv = new DataView(local.buffer);
            dv.setUint32(0, 0x04034b50, true); dv.setUint16(4, 20, true); dv.setUint16(6, 0x0800, true); dv.setUint16(8, method, true);
            dv.setUint16(10, 0, true); dv.setUint16(12, 0x21, true);
            dv.setUint32(14, crc, true); dv.setUint32(18, body.length, true); dv.setUint32(22, raw.length, true); dv.setUint16(26, name.length, true);
            local.set(name, 30);
            chunks.push(local, body);
            const cd = new Uint8Array(46 + name.length), cv = new DataView(cd.buffer);
            cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true);
            cv.setUint16(12, 0, true); cv.setUint16(14, 0x21, true);
            cv.setUint32(16, crc, true); cv.setUint32(20, body.length, true); cv.setUint32(24, raw.length, true); cv.setUint16(28, name.length, true);
            cv.setUint32(42, offset, true);
            cd.set(name, 46);
            central.push(cd);
            offset += local.length + body.length;
        }
        let cdSize = 0; for (const c of central) cdSize += c.length;
        const eocd = new Uint8Array(22), ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
        const out = new Uint8Array(offset + cdSize + 22);
        let pos = 0;
        for (const c of chunks) { out.set(c, pos); pos += c.length; }
        for (const c of central) { out.set(c, pos); pos += c.length; }
        out.set(eocd, pos);
        return out;
    };

    api.build = async (model, env) => {
        const parts = api.parts(model, env);
        const enc = new TextEncoder();
        const order = ['[Content_Types].xml', '_rels/.rels'];
        const paths = order.concat(Object.keys(parts).filter((p) => !order.includes(p)));
        return api.zip(paths.map((p) => ({ path: p, data: enc.encode(parts[p]) })));
    };

    return api;
});
