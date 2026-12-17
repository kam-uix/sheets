/* =====================================================================
 *  KAM Sheets - file helpers shared by import, export and the Reports view
 *  Pure logic (no DOM) so it can be tested in node.  Exposed as window.KSFiles.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.KSFiles = factory();
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'svg', 'webp'];
    const SHEET_EXTS = ['csv', 'txt', 'xlsx'];
    const DASH_EXTS = ['dash', 'html', 'htm'];
    const MIME = {
        png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp',
        csv: 'text/csv', txt: 'text/plain',
        xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    };
    const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

    const extOf = (name) => {
        const s = String(name || '');
        const dot = s.lastIndexOf('.');
        return dot > 0 && dot < s.length - 1 ? s.slice(dot + 1).toLowerCase() : '';
    };
    const stemOf = (name) => {
        const s = String(name || '');
        const dot = s.lastIndexOf('.');
        return dot > 0 && dot < s.length - 1 ? s.slice(0, dot) : s;
    };
    const isImageName = (name) => IMAGE_EXTS.includes(extOf(name));
    const mimeOf = (name) => MIME[extOf(name)] || 'application/octet-stream';

    /** What an imported file turns into: 'sheet' | 'image' | 'dashboard' (.dash / .html) | 'legacy' (.xls) | 'unsupported'. */
    function kindOf(name) {
        const e = extOf(name);
        if (IMAGE_EXTS.includes(e)) return 'image';
        if (SHEET_EXTS.includes(e)) return 'sheet';
        if (DASH_EXTS.includes(e)) return 'dashboard';
        if (e === 'xls') return 'legacy';
        return 'unsupported';
    }

    /** Files the OS or office suites leave around; never imported. */
    function isHiddenName(name) {
        const n = String(name || '');
        return n.startsWith('.') || n.startsWith('~$') || n === '__MACOSX' || /^(thumbs\.db|desktop\.ini)$/i.test(n);
    }

    /** "Format" column: folder / CSV / XLSX / PNG ... */
    function formatLabel(node) {
        if (node.type === 'folder') return 'Folder';
        const e = extOf(node.name);
        return e ? e.toUpperCase() : 'File';
    }

    function humanSize(n) {
        if (n == null || !isFinite(n)) return '—';
        if (n < 1024) return n + ' B';
        const u = ['KB', 'MB', 'GB', 'TB'];
        let v = n / 1024, i = 0;
        while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
        return (v >= 100 || Math.round(v * 10) % 10 === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
    }

    /** "name.csv" -> "name (2).csv" until it is not in `taken` (a Set of lower-case names). */
    function uniqueName(name, taken) {
        if (!taken.has(name.toLowerCase())) return name;
        const stem = stemOf(name), ext = name.slice(stem.length);
        let n = 2, cand;
        do { cand = `${stem} (${n++})${ext}`; } while (taken.has(cand.toLowerCase()));
        return cand;
    }

    // ---- CSV -----------------------------------------------------------------------------------
    function sniffDelimiter(text) {
        const sample = text.slice(0, 20000);
        const cands = [',', ';', '\t', '|'];
        let best = ',', bestScore = 0;
        for (const d of cands) {
            let inQ = false, firstLines = 0, count = 0;
            const counts = [];
            for (let i = 0; i < sample.length && firstLines < 8; i++) {
                const ch = sample[i];
                if (ch === '"') inQ = !inQ;
                else if (!inQ) {
                    if (ch === d) count++;
                    else if (ch === '\n') { counts.push(count); count = 0; firstLines++; }
                }
            }
            if (!counts.length) counts.push(count);
            if (!counts[0]) continue;
            const consistent = counts.filter(c => c === counts[0]).length;
            const score = consistent * 1000 + counts[0];
            if (score > bestScore) { bestScore = score; best = d; }
        }
        return best;
    }

    function parseCSV(text, delimiter) {
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
        const delim = delimiter || sniffDelimiter(text);
        const rows = [];
        let row = [], cell = '', inQ = false;
        for (let i = 0; i < text.length; i++) {
            const ch = text[i];
            if (inQ) {
                if (ch === '"') {
                    if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false;
                } else cell += ch;
            } else if (ch === '"' && cell === '') inQ = true;
            else if (ch === delim) { row.push(cell); cell = ''; }
            else if (ch === '\n' || ch === '\r') {
                if (ch === '\r' && text[i + 1] === '\n') i++;
                row.push(cell); rows.push(row); row = []; cell = '';
            } else cell += ch;
        }
        if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
        return rows;
    }

    // ---- import planning -----------------------------------------------------------------------
    /**
     * items: [{ path: 'Folder/sub/a.csv', ... }].  baseDepth is the depth of the target folder
     * (-1 for the root); a folder may not sit deeper than maxDepth, deeper ones are flattened into
     * the last allowed folder.  Hidden files and folders are skipped.
     * Returns { entries: [{ dirs: [...], name, item }], flattened, hidden }.
     */
    function planImport(items, baseDepth, maxDepth) {
        const entries = [];
        let flattened = 0, hidden = 0;
        for (const item of items) {
            const parts = String(item.path || item.name || '').split('/').filter(Boolean);
            if (!parts.length) continue;
            if (parts.some(isHiddenName)) { hidden++; continue; }
            const name = parts.pop();
            const room = Math.max(0, maxDepth - baseDepth);   // how many folder levels still fit
            let dirs = parts;
            if (dirs.length > room) { dirs = dirs.slice(0, room); flattened++; }
            entries.push({ dirs, name, item });
        }
        return { entries, flattened, hidden };
    }

    // ---- base64 / data URLs ----------------------------------------------------------------------
    function bytesToBase64(bytes) {
        let bin = '';
        const CH = 0x8000;
        for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
        return btoa(bin);
    }
    const bytesToDataUrl = (bytes, mime) => 'data:' + mime + ';base64,' + bytesToBase64(bytes);

    function dataUrlToBytes(url) {
        const i = String(url).indexOf(',');
        const bin = atob(String(url).slice(i + 1));
        const out = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) out[k] = bin.charCodeAt(k);
        return out;
    }
    function dataUrlBytes(url) {
        const s = String(url || ''), i = s.indexOf(',');
        if (i < 0) return 0;
        const b64 = s.length - i - 1;
        const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0;
        return Math.max(0, Math.floor(b64 * 3 / 4) - pad);
    }

    function svgLooksValid(text) {
        return /<svg[\s>]/i.test(String(text).slice(0, 4096));
    }

    /** Magic-number check so a renamed text file is not stored as a picture. */
    function sniffImage(bytes, ext) {
        const b = bytes;
        if (ext === 'png') return b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47;
        if (ext === 'jpg' || ext === 'jpeg') return b.length > 3 && b[0] === 0xFF && b[1] === 0xD8;
        if (ext === 'webp') return b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
        if (ext === 'svg') {
            let s = '';
            for (let i = 0; i < Math.min(b.length, 4096); i++) s += String.fromCharCode(b[i]);
            return svgLooksValid(s);
        }
        return false;
    }


    // ---- dropped folders (FileSystemEntry API) -------------------------------------------------------
    const readAllEntries = (reader) => new Promise((resolve, reject) => {
        const all = [];
        const next = () => reader.readEntries((batch) => {
            if (!batch.length) resolve(all); else { all.push.apply(all, batch); next(); }
        }, reject);
        next();
    });

    /**
     * entries: FileSystemEntry objects taken from a drop.  Resolves to { items: [{ file, path }], truncated }.
     * Hidden files/folders are skipped; at most `max` files are collected.
     */
    async function walkEntries(entries, max) {
        const items = [];
        let truncated = false;
        const walk = async (entry, prefix) => {
            if (truncated || isHiddenName(entry.name)) return;
            if (entry.isFile) {
                if (items.length >= max) { truncated = true; return; }
                const file = await new Promise((res, rej) => entry.file(res, rej));
                items.push({ file, path: prefix + entry.name });
            } else if (entry.isDirectory) {
                const kids = await readAllEntries(entry.createReader());
                for (const k of kids) await walk(k, prefix + entry.name + '/');
            }
        };
        for (const e of entries) await walk(e, '');
        return { items, truncated };
    }

    // ---- sorting for the Reports view --------------------------------------------------------------
    const collator = (typeof Intl !== 'undefined') ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
    const cmpText = (a, b) => collator ? collator.compare(a, b) : (a < b ? -1 : a > b ? 1 : 0);

    /** Folders always come first; then by the chosen key.  key: name | size | format. */
    function compareNodes(a, b, key, dir, sizeOf) {
        const fa = a.type === 'folder', fb = b.type === 'folder';
        if (fa !== fb) return fa ? -1 : 1;
        const sign = dir === 'desc' ? -1 : 1;
        let r = 0;
        if (key === 'size') r = (sizeOf(a) || 0) - (sizeOf(b) || 0);
        else if (key === 'format') r = cmpText(formatLabel(a), formatLabel(b));
        if (r === 0) return cmpText(a.name, b.name) * (key === 'name' ? sign : 1);
        return r * sign;
    }

    return {
        IMAGE_EXTS, SHEET_EXTS, DASH_EXTS, MAX_IMAGE_BYTES,
        extOf, stemOf, isImageName, mimeOf, kindOf, isHiddenName, formatLabel, humanSize, uniqueName,
        sniffDelimiter, parseCSV, planImport,
        bytesToBase64, bytesToDataUrl, dataUrlToBytes, dataUrlBytes, svgLooksValid, sniffImage,
        walkEntries, compareNodes
    };
});
