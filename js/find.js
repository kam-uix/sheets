/* =====================================================================
 *  KAM Sheets - Find & Replace (Ctrl+F / Ctrl+H)
 *  Pure matching helpers are testable in node (tests/find.test.js); the panel is added in the browser only.
 * ===================================================================== */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else {
        const KS = (root.KS = root.KS || {});
        KS.find = factory();
        KS.find.initUI(KS);
    }
})(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const api = {};
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    /** opts: { matchCase, wholeCell, regex } -> RegExp (global) or null when the pattern is empty / invalid. */
    api.compile = (query, opts = {}) => {
        if (query === '' || query == null) return null;
        let src = opts.regex ? String(query) : esc(String(query));
        if (opts.wholeCell) src = '^(?:' + src + ')$';
        try { return new RegExp(src, opts.matchCase ? 'g' : 'gi'); } catch (e) { return null; }
    };

    api.test = (re, text) => { re.lastIndex = 0; return re.test(String(text)); };

    /** Text after replacing; for `wholeCell` the entire text becomes `repl`. */
    api.replaceIn = (re, text, repl) => { re.lastIndex = 0; return String(text).replace(re, () => repl); };

    /**
     * All matching cells of a sheet in reading order.
     * cells: Map / object id -> raw; textOf(id, raw) -> the text that is searched.
     */
    api.search = (re, ids, textOf) => {
        const out = [];
        for (const e of ids) {
            const t = textOf(e);
            if (t !== undefined && t !== null && t !== '' && api.test(re, t)) out.push(e);
        }
        return out;
    };

    /* ---------------------------------------------------------------- browser UI */
    api.initUI = function (KS) {
        if (typeof document === 'undefined') return;
        const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
        let panel = null, state = null;

        const sheet = () => KS.sheet;
        const F = () => window.KSFormula;

        function cells() {
            const s = sheet();
            const out = [];
            for (const id in s.data) {
                const m = /^([A-Z]+)(\d+)$/.exec(id);
                if (m) out.push({ id, row: parseInt(m[2], 10) - 1, col: F().colToIndex(m[1]) });
            }
            out.sort((a, b) => a.row - b.row || a.col - b.col);
            return out;
        }

        function textOf(c) {
            const s = sheet();
            const raw = s.data[c.id];
            if (raw === undefined || raw === '') return '';
            if (state.inFormulas || !F().isFormula(raw)) return String(raw);
            return s.getDisplay(c.row, c.col).text;
        }

        function recompute(jump) {
            const s = sheet();
            const re = api.compile(state.q.value, { matchCase: state.cs.checked, wholeCell: state.wc.checked, regex: state.rx.checked });
            state.re = re;
            state.bad = !!state.q.value && !re;
            state.hits = re ? api.search(re, cells(), textOf) : [];
            s.findSet = new Set(state.hits.map((h) => h.row + '_' + h.col));
            if (state.index >= state.hits.length) state.index = state.hits.length - 1;
            if (state.index < 0 && state.hits.length) state.index = 0;
            if (jump && state.hits.length) go(state.index);
            else paintCurrent();
            label();
            s.draw();
        }

        function label() {
            const n = state.hits.length;
            state.count.textContent = state.bad ? 'Invalid pattern' : (!state.q.value ? '' : (n ? (state.index + 1) + ' of ' + n : 'No results'));
            state.panel.classList.toggle('is-empty', !!state.q.value && !n && !state.bad);
        }

        function paintCurrent() {
            const s = sheet(), h = state.hits[state.index];
            s.findCurrent = h ? h.row + '_' + h.col : null;
        }

        function go(i) {
            const s = sheet();
            if (!state.hits.length) return;
            state.index = (i + state.hits.length) % state.hits.length;
            const h = state.hits[state.index];
            s.selectCell(h.row, h.col);
            paintCurrent();
            label();
            s.draw();
        }

        function replaceOne() {
            const s = sheet(), h = state.hits[state.index];
            if (!h || !state.re) return;
            const raw = s.data[h.id];
            if (F().isFormula(raw) && !state.inFormulas) return go(state.index + 1);          // a value cannot be replaced inside a formula
            s.saveSnapshot();
            s.updateCellValue(h.row, h.col, api.replaceIn(state.re, raw, state.r.value));
            s._invalidate();
            if (s._refilter) s._refilter();
            const keep = state.index;
            recompute(false);
            state.index = Math.min(keep, state.hits.length - 1);
            if (state.hits.length) go(state.index);
        }

        function replaceAll() {
            const s = sheet();
            if (!state.re || !state.hits.length) return;
            let n = 0;
            s.saveSnapshot();
            for (const h of state.hits) {
                const raw = s.data[h.id];
                if (F().isFormula(raw) && !state.inFormulas) continue;
                s.updateCellValue(h.row, h.col, api.replaceIn(state.re, raw, state.r.value));
                n++;
            }
            s._invalidate();
            if (s._refilter) s._refilter();
            recompute(false);
            state.count.textContent = n + (n === 1 ? ' replacement' : ' replacements');
            s.draw();
        }

        function build() {
            panel = el('div', 'find-panel');
            panel.setAttribute('role', 'dialog');
            panel.setAttribute('aria-label', 'Find and replace');
            const mkInput = (ph, label) => { const i = el('input', 'find-input'); i.type = 'text'; i.placeholder = ph; i.spellcheck = false; i.autocomplete = 'off'; i.setAttribute('aria-label', label); return i; };
            const btn = (txt, title, cls) => { const b = el('button', 'find-btn' + (cls ? ' ' + cls : ''), txt); b.type = 'button'; b.title = title; b.setAttribute('aria-label', title); return b; };
            const chk = (txt, title) => { const l = el('label', 'find-chk'); const c = el('input'); c.type = 'checkbox'; l.append(c, el('span', null, txt)); l.title = title; return { l, c }; };

            const row1 = el('div', 'find-row');
            const q = mkInput('Find', 'Find');
            const count = el('span', 'find-count');
            const prev = btn('↑', 'Previous (Shift+Enter)'), next = btn('↓', 'Next (Enter)'), close = btn('×', 'Close (Esc)', 'find-close');
            row1.append(q, count, prev, next, close);

            const row2 = el('div', 'find-row find-replace-row');
            const r = mkInput('Replace with', 'Replace with');
            const rep = btn('Replace', 'Replace this match'), repAll = btn('Replace all', 'Replace every match');
            row2.append(r, rep, repAll);

            const row3 = el('div', 'find-row find-opts');
            const cs = chk('Match case', 'Match upper / lower case'), wc = chk('Entire cell', 'The whole cell must match'), fm = chk('In formulas', 'Search the formula text instead of the shown value'), rx = chk('Regex', 'Treat the search as a regular expression');
            row3.append(cs.l, wc.l, fm.l, rx.l);
            const toggle = btn('Replace…', 'Show the replace field', 'find-toggle');
            row1.insertBefore(toggle, prev);

            panel.append(row1, row2, row3);
            (document.querySelector('main') || document.body).appendChild(panel);

            state = { panel, q, r, count, cs: cs.c, wc: wc.c, fm: fm.c, rx: rx.c, hits: [], index: 0, re: null, bad: false, inFormulas: false };
            const refresh = () => { state.inFormulas = fm.c.checked; state.index = 0; recompute(true); };
            q.addEventListener('input', refresh);
            [cs.c, wc.c, fm.c, rx.c].forEach((c) => c.addEventListener('change', refresh));
            next.addEventListener('click', () => go(state.index + 1));
            prev.addEventListener('click', () => go(state.index - 1));
            rep.addEventListener('click', replaceOne);
            repAll.addEventListener('click', replaceAll);
            toggle.addEventListener('click', () => { panel.classList.toggle('show-replace'); (panel.classList.contains('show-replace') ? r : q).focus(); });
            close.addEventListener('click', hide);
            panel.addEventListener('keydown', (e) => {
                e.stopPropagation();
                if (e.key === 'Escape') { e.preventDefault(); hide(); }
                else if (e.key === 'Enter') { e.preventDefault(); if (e.target === r) replaceOne(); else go(state.index + (e.shiftKey ? -1 : 1)); }
            });
        }

        function hide() {
            if (!panel) return;
            panel.classList.remove('is-open');
            const s = sheet();
            s.findSet = null; s.findCurrent = null; s.draw();
            s.canvas.focus();
        }

        api.open = (withReplace) => {
            if (!panel) build();
            panel.classList.add('is-open');
            panel.classList.toggle('show-replace', !!withReplace);
            const s = sheet();
            const sel = s.ranges.length === 1 && s.ranges[0].anchor.row === s.ranges[0].focus.row && s.ranges[0].anchor.col === s.ranges[0].focus.col;
            if (sel) {                                              // start from the text of the active cell
                const a = s.getActiveCellCoord();
                const t = s.getDisplay(a.row, a.col).text;
                if (t && !t.includes('\n') && t.length < 80 && !state.q.value) state.q.value = t;
            }
            state.q.focus(); state.q.select();
            state.inFormulas = state.fm.checked;
            recompute(false);
        };
        api.isOpen = () => !!(panel && panel.classList.contains('is-open'));
        api.refresh = () => { if (api.isOpen()) recompute(false); };

        document.addEventListener('keydown', (e) => {
            const mod = e.ctrlKey || e.metaKey;
            if (!mod || e.altKey) return;
            const k = e.key.toLowerCase();
            if ((k === 'f' || k === 'h') && !e.shiftKey) {
                e.preventDefault();
                api.open(k === 'h');
            }
        }, true);
    };

    return api;
});
