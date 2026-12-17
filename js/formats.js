/* =====================================================================
 *  KAM Sheets - cell formatting helpers (no canvas, no spreadsheet instance)
 *    - number formats  (Automatic, Number, Percent, Scientific, Accounting, Financial, Currency, Date, Time, Duration ...)
 *    - decimal places  (style.decimals, the "+/- decimal" buttons)
 *    - fonts           (catalog + lazy loading of Google Fonts)
 *    - borders         (style.border = { t, r, b, l } -> { c: colour, w: 1|2|3, d: 'solid'|'dashed'|'dotted' })
 * ===================================================================== */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else { const KS = (root.KS = root.KS || {}); KS.formats = api; KS.fonts = api.fonts; }
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    /* ---------- Intl helpers ---------- */
    const nfCache = new Map();
    function nf(locale, opts) {
        const key = locale + JSON.stringify(opts);
        let f = nfCache.get(key);
        if (!f) {
            try { f = new Intl.NumberFormat(locale, opts); } catch (e) { f = new Intl.NumberFormat('en-GB', opts); }
            nfCache.set(key, f);
        }
        return f;
    }
    const decSepCache = new Map();
    function decimalSeparator(locale) {
        let s = decSepCache.get(locale);
        if (s === undefined) {
            const part = nf(locale, {}).formatToParts(1.1).find((p) => p.type === 'decimal');
            s = part ? part.value : '.';
            decSepCache.set(locale, s);
        }
        return s;
    }
    const symCache = new Map();
    function currencySymbol(locale, code) {
        const key = locale + code;
        let s = symCache.get(key);
        if (s === undefined) {
            try {
                const part = nf(locale, { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency');
                s = part ? part.value : code;
            } catch (e) { s = code; }
            symCache.set(key, s);
        }
        return s;
    }
    const pad2 = (n) => String(n).padStart(2, '0');

    /* ---------- number formats ---------- */
    const MAX_DECIMALS = 10;
    const isInt = (n) => Number.isInteger(n);

    /**
     * Text for a number under a cell style, or null when the style does not change how numbers look.
     * env: { locale, currency, date(serial, withTime) }
     */
    function formatNumber(num, style, env) {
        if (!style) return null;
        const fmt = style.numberFormat;
        const has = isInt(style.decimals);
        const dec = has ? Math.min(Math.max(style.decimals, 0), MAX_DECIMALS) : undefined;
        const loc = env.locale;
        const fixed = (d, extra) => nf(loc, Object.assign({ minimumFractionDigits: d, maximumFractionDigits: d }, extra)).format(num);
        switch (fmt) {
            case 'currency': {
                const o = { style: 'currency', currency: style.currency || env.currency };
                if (has) { o.minimumFractionDigits = dec; o.maximumFractionDigits = dec; }
                return nf(loc, o).format(num);
            }
            case 'currencyRounded': {
                const d = has ? dec : 0;
                return nf(loc, { style: 'currency', currency: style.currency || env.currency, minimumFractionDigits: d, maximumFractionDigits: d }).format(num);
            }
            case 'percent':
                return has ? fixed(dec, { style: 'percent' }) : nf(loc, { style: 'percent', maximumFractionDigits: 2 }).format(num);
            case 'comma':                                   // the older "thousands" button: grouping, up to 3 decimals
                return has ? fixed(dec) : nf(loc, {}).format(num);
            case 'number':
                return fixed(has ? dec : 2);
            case 'decimal':
                return num.toFixed(has ? dec : 2);
            case 'scientific': {
                const m = /^(-?[\d.]+)e([+-])(\d+)$/.exec(num.toExponential(has ? dec : 2));
                if (!m) return String(num);
                return m[1].replace('.', decimalSeparator(loc)) + 'E' + m[2] + pad2(m[3]);
            }
            case 'accounting': case 'financial': {
                const cur = style.currency || env.currency;
                const body = nf(loc, { minimumFractionDigits: has ? dec : 2, maximumFractionDigits: has ? dec : 2 }).format(Math.abs(num));
                const neg = num < 0 && Number(body.replace(/[^\d]/g, '')) !== 0;
                const inner = neg ? '(' + body + ')' : body;
                return fmt === 'accounting' ? currencySymbol(loc, cur) + ' ' + inner : inner;
            }
            case 'date': return env.date(num, false);
            case 'datetime': return env.date(num, true);
            case 'time': {
                const secs = Math.round((((num % 1) + 1) % 1) * 86400) % 86400;
                return pad2(Math.floor(secs / 3600)) + ':' + pad2(Math.floor(secs / 60) % 60) + ':' + pad2(secs % 60);
            }
            case 'duration': {
                const total = Math.round(Math.abs(num) * 86400);
                return (num < 0 ? '-' : '') + Math.floor(total / 3600) + ':' + pad2(Math.floor(total / 60) % 60) + ':' + pad2(total % 60);
            }
        }
        if (has) return fixed(dec, { useGrouping: false });      // Automatic format + decimal buttons
        return null;
    }

    /** Digits after the decimal separator in a displayed number ("1,234.50" -> 2, "12%" -> 0, "1.5E+03" -> 1). */
    function decimalsInText(text, locale) {
        const sep = decimalSeparator(locale);
        const i = String(text).lastIndexOf(sep);
        if (i < 0) return 0;
        const m = /^\d*/.exec(String(text).slice(i + 1));
        return m ? m[0].length : 0;
    }

    /** New decimals after pressing "increase" (+1) or "decrease" (-1), from the style or from what the cell shows now. */
    function stepDecimals(style, displayText, delta, locale) {
        const cur = style && isInt(style.decimals) ? style.decimals : decimalsInText(displayText, locale);
        return Math.min(Math.max(cur + delta, 0), MAX_DECIMALS);
    }

    /* The list shown in the "123" dropdown. `sample` is what the example on the right is rendered from. */
    const CURRENCIES = [
        { code: 'PLN', label: 'Polish Zloty' },
        { code: 'USD', label: 'US Dollar' },
        { code: 'EUR', label: 'Euro' },
        { code: 'GBP', label: 'British Pound' },
        { code: 'CHF', label: 'Swiss Franc' },
        { code: 'JPY', label: 'Japanese Yen' }
    ];
    const SAMPLE_DATE = 39717.6659722222;            // 26/09/2008 15:59:00
    const FORMAT_MENU = [
        [{ id: 'auto', label: 'Automatic', set: { numberFormat: null } },
         { id: 'text', label: 'Plain text', set: { numberFormat: 'text' } }],
        [{ id: 'number', label: 'Number', set: { numberFormat: 'number' }, sample: 1000.12 },
         { id: 'percent', label: 'Percent', set: { numberFormat: 'percent' }, sample: 0.1012 },
         { id: 'scientific', label: 'Scientific', set: { numberFormat: 'scientific' }, sample: 1000.12 }],
        [{ id: 'accounting', label: 'Accounting', set: { numberFormat: 'accounting' }, sample: -1000.12 },
         { id: 'financial', label: 'Financial', set: { numberFormat: 'financial' }, sample: -1000.12 },
         { id: 'currency', label: 'Currency', set: { numberFormat: 'currency' }, sample: 1000.12 },
         { id: 'currencyRounded', label: 'Currency rounded', set: { numberFormat: 'currencyRounded' }, sample: 1000.12 }],
        [{ id: 'date', label: 'Date', set: { numberFormat: 'date' }, sample: SAMPLE_DATE },
         { id: 'time', label: 'Time', set: { numberFormat: 'time' }, sample: SAMPLE_DATE },
         { id: 'datetime', label: 'Date time', set: { numberFormat: 'datetime' }, sample: SAMPLE_DATE },
         { id: 'duration', label: 'Duration', set: { numberFormat: 'duration' }, sample: 1.0007 }],
        CURRENCIES.map((c) => ({ id: 'cur:' + c.code, label: c.label, set: { numberFormat: 'currency', currency: c.code }, sample: 1000.12 }))
    ];
    /** id of the menu entry that matches a style (for the check mark). */
    function formatMenuId(style) {
        const f = style && style.numberFormat;
        if (!f) return 'auto';
        if (f === 'comma') return 'number';
        if (f === 'decimal') return 'number';
        if (f === 'currency' && style.currency) return 'cur:' + style.currency;
        return f;
    }

    /* ---------- fonts ---------- */
    const FONT_SCALE = 1.25;        // 10 (the default size, as in Google Sheets) is drawn as 12.5px
    const DEFAULT_FONT_SIZE = 10;
    const FONT_SIZES = [6, 7, 8, 9, 10, 11, 12, 14, 18, 24, 36];
    const MIN_FONT_SIZE = 4, MAX_FONT_SIZE = 96;
    const DEFAULT_STACK = "Inter, system-ui, sans-serif";
    const FALLBACK = { sans: 'system-ui, sans-serif', serif: 'serif', mono: 'monospace', hand: 'cursive' };
    const FONT_LIST = [
        { name: 'Arial', cat: 'sans' }, { name: 'Verdana', cat: 'sans' },
        { name: 'Roboto', cat: 'sans', g: 1 }, { name: 'Open Sans', cat: 'sans', g: 1 }, { name: 'Lato', cat: 'sans', g: 1 },
        { name: 'Montserrat', cat: 'sans', g: 1 }, { name: 'Poppins', cat: 'sans', g: 1 }, { name: 'Nunito', cat: 'sans', g: 1 },
        { name: 'Raleway', cat: 'sans', g: 1 }, { name: 'Work Sans', cat: 'sans', g: 1 }, { name: 'DM Sans', cat: 'sans', g: 1 },
        { name: 'Ubuntu', cat: 'sans', g: 1 }, { name: 'Oswald', cat: 'sans', g: 1 },
        { name: 'Georgia', cat: 'serif' }, { name: 'Times New Roman', cat: 'serif' },
        { name: 'Merriweather', cat: 'serif', g: 1 }, { name: 'Lora', cat: 'serif', g: 1 }, { name: 'Playfair Display', cat: 'serif', g: 1 },
        { name: 'Courier New', cat: 'mono' },
        { name: 'Roboto Mono', cat: 'mono', g: 1 }, { name: 'Source Code Pro', cat: 'mono', g: 1 },
        { name: 'JetBrains Mono', cat: 'mono', g: 1 }, { name: 'Inconsolata', cat: 'mono', g: 1 },
        { name: 'Caveat', cat: 'hand', g: 1 }, { name: 'Pacifico', cat: 'hand', g: 1 }, { name: 'Comic Neue', cat: 'hand', g: 1 }
    ];
    const FONT_BY_NAME = new Map(FONT_LIST.map((f) => [f.name, f]));

    const sizePx = (size) => (isFinite(size) && size > 0 ? size : DEFAULT_FONT_SIZE) * FONT_SCALE;
    function fontStack(family) {
        if (!family) return DEFAULT_STACK;
        const f = FONT_BY_NAME.get(family);
        return '"' + family + '", ' + (f ? FALLBACK[f.cat] : FALLBACK.sans);
    }
    /** Canvas / CSS font shorthand for a cell style. */
    function canvasFont(style) {
        const s = style || {};
        const weight = s.bold ? (s.fontFamily ? '700' : '600') : '400';
        return (s.italic ? 'italic ' : '') + weight + ' ' + sizePx(s.fontSize) + 'px ' + fontStack(s.fontFamily);
    }
    const clampSize = (n) => Math.min(Math.max(Math.round(n * 2) / 2, MIN_FONT_SIZE), MAX_FONT_SIZE);
    function stepFontSize(current, dir) {
        const cur = isFinite(current) && current > 0 ? current : DEFAULT_FONT_SIZE;
        if (dir > 0) { const next = FONT_SIZES.find((s) => s > cur); return clampSize(next !== undefined ? next : cur + 4); }
        const prev = [...FONT_SIZES].reverse().find((s) => s < cur);
        return clampSize(prev !== undefined ? prev : cur - 1);
    }
    /** Row height (px) that fits one line of text at a font size. */
    const rowHeightFor = (size) => Math.ceil(sizePx(size) * 1.6 + 6);

    // Google Fonts: a stylesheet per family, on demand (a failure just leaves the fallback font in use)
    const requested = new Map();
    const fonts = {
        listeners: [],
        list: FONT_LIST,
        isGoogle: (name) => !!(FONT_BY_NAME.get(name) && FONT_BY_NAME.get(name).g),
        isReady: (name) => requested.get(name) === 'ready',
        /** Starts loading the family once; calls listeners when the glyphs are usable. */
        request(name) {
            if (!name || requested.has(name) || !fonts.isGoogle(name) || typeof document === 'undefined') return;
            requested.set(name, 'loading');
            const done = (ok) => {
                requested.set(name, ok ? 'ready' : 'failed');
                if (ok) fonts.listeners.forEach((fn) => { try { fn(name); } catch (e) { /* ignore */ } });
            };
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'https://fonts.googleapis.com/css?family=' + encodeURIComponent(name).replace(/%20/g, '+') + ':400,400i,700,700i&display=swap';
            link.onload = () => {
                const q = ['400', 'italic 400', '700', 'italic 700'].map((w) => document.fonts.load(w + ' 14px "' + name + '"').catch(() => []));
                Promise.all(q).then(() => done(true));
            };
            link.onerror = () => done(false);
            document.head.appendChild(link);
        },
        requestAll() { FONT_LIST.forEach((f) => fonts.request(f.name)); }
    };

    /* ---------- borders ---------- */
    const OPPOSITE = { t: 'b', b: 't', l: 'r', r: 'l' };
    const NEIGHBOR = { t: [-1, 0], b: [1, 0], l: [0, -1], r: [0, 1] };
    const BORDER_MODES = ['all', 'inner', 'horizontal', 'vertical', 'outer', 'left', 'top', 'right', 'bottom', 'clear'];

    /**
     * Applies a border mode to a block of cells. `styles` is the sheet's style map; `idOf(row, col)` gives the key.
     * An edge belongs to both neighbouring cells, so it is written to both (drawing order then never matters).
     * pen = { c, w, d } or null (only for 'clear'). Returns the number of cells touched.
     */
    function applyBorders(styles, idOf, b, mode, pen, limits) {
        const maxR = limits ? limits.rows - 1 : Infinity, maxC = limits ? limits.cols - 1 : Infinity;
        let touched = 0;
        const setSide = (r, c, side, value) => {
            if (r < 0 || c < 0 || r > maxR || c > maxC) return;
            const id = idOf(r, c);
            const st = styles[id] || (styles[id] = {});
            const bd = st.border || (st.border = {});
            if (value) bd[side] = value; else delete bd[side];
            if (!Object.keys(bd).length) delete st.border;
            if (!Object.keys(st).length) delete styles[id];
            touched++;
        };
        const edge = (r, c, side, value) => {
            setSide(r, c, side, value);
            const [dr, dc] = NEIGHBOR[side];
            setSide(r + dr, c + dc, OPPOSITE[side], value);
        };
        const mk = () => (pen ? { c: pen.c, w: pen.w, d: pen.d } : null);
        const v = mode === 'clear' ? null : mk();
        for (let r = b.minR; r <= b.maxR; r++) {
            for (let c = b.minC; c <= b.maxC; c++) {
                switch (mode) {
                    case 'all': case 'clear': edge(r, c, 't', v); edge(r, c, 'b', v); edge(r, c, 'l', v); edge(r, c, 'r', v); break;
                    case 'inner': if (c < b.maxC) edge(r, c, 'r', v); if (r < b.maxR) edge(r, c, 'b', v); break;
                    case 'horizontal': if (r < b.maxR) edge(r, c, 'b', v); break;
                    case 'vertical': if (c < b.maxC) edge(r, c, 'r', v); break;
                    case 'outer':
                        if (r === b.minR) edge(r, c, 't', v);
                        if (r === b.maxR) edge(r, c, 'b', v);
                        if (c === b.minC) edge(r, c, 'l', v);
                        if (c === b.maxC) edge(r, c, 'r', v);
                        break;
                    case 'top': if (r === b.minR) edge(r, c, 't', v); break;
                    case 'bottom': if (r === b.maxR) edge(r, c, 'b', v); break;
                    case 'left': if (c === b.minC) edge(r, c, 'l', v); break;
                    case 'right': if (c === b.maxC) edge(r, c, 'r', v); break;
                }
            }
        }
        return touched;
    }

    const BORDER_WIDTHS = [{ w: 1, d: 'solid', label: 'Thin' }, { w: 2, d: 'solid', label: 'Medium' }, { w: 3, d: 'solid', label: 'Thick' },
        { w: 1, d: 'dashed', label: 'Dashed' }, { w: 1, d: 'dotted', label: 'Dotted' }];
    const DEFAULT_PEN = { c: '#e8e9ed', w: 1, d: 'solid' };

    return {
        formatNumber, decimalsInText, stepDecimals, decimalSeparator, currencySymbol,
        FORMAT_MENU, formatMenuId, CURRENCIES, MAX_DECIMALS,
        FONT_SCALE, DEFAULT_FONT_SIZE, FONT_SIZES, MIN_FONT_SIZE, MAX_FONT_SIZE, sizePx, fontStack, canvasFont, clampSize, stepFontSize, rowHeightFor,
        fonts,
        BORDER_MODES, BORDER_WIDTHS, DEFAULT_PEN, applyBorders
    };
});
