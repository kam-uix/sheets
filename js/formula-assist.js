/* =====================================================================
 *  KAM Sheets - formula assistant for the cell editor
 *   1. ghost text + dropdown for function names (Tab accepts)
 *   2. argument hint while the caret is inside  =FUNC( ... )
 *   3. point mode: click / drag / arrow keys in the grid insert references into the formula being typed
 * ===================================================================== */
(function () {
    'use strict';
    const KS = (window.KS = window.KS || {});
    const H = KS.hints;

    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    };

    class FormulaAssist {
        /**
         * @param sheet    Spreadsheet instance
         * @param input    the cell editor <input>
         * @param wrap     element wrapping the input (ghost text lives in it)
         * @param formulaInput  the formula bar input (mirrors the editor)
         */
        constructor(sheet, input, wrap, formulaInput) {
            this.sheet = sheet;
            this.input = input;
            this.wrap = wrap;
            this.formulaInput = formulaInput;
            this.items = [];
            this.index = 0;
            this.navigated = false;
            this.dismissed = false;
            this.point = null;          // { start, end, anchor, focus, mode }

            this.ghost = el('div', 'cell-editor-ghost');
            this.ghostTyped = el('span', 'g-typed');
            this.ghostSuffix = el('span', 'g-suffix');
            this.ghost.append(this.ghostTyped, this.ghostSuffix);
            wrap.insertBefore(this.ghost, input);

            this.list = el('div', 'formula-suggest hidden');
            this.list.setAttribute('role', 'listbox');
            this.hint = el('div', 'formula-hint hidden');
            sheet.container.append(this.list, this.hint);
            // keep focus in the editor when the list is clicked
            this.list.addEventListener('mousedown', (e) => e.preventDefault());
            this.list.addEventListener('click', (e) => {
                const row = e.target.closest('.formula-suggest-item');
                if (row) { this.index = +row.dataset.i; this.accept(); }
            });

            this._onInput = () => { this.point = null; this.dismissed = false; this.navigated = false; this.update(); };
            this._onCaret = () => { this.point = null; this.update(); };
            input.addEventListener('input', this._onInput);
            input.addEventListener('click', this._onCaret);
            input.addEventListener('keyup', (e) => {
                if (this._pointedByKey) { this._pointedByKey = false; return; }   // keyup of an arrow that moved the pointed cell
                if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) this._onCaret();
            });
            this.update();
        }

        destroy() {
            this.list.remove();
            this.hint.remove();
            this.ghost.remove();
            this.input.removeEventListener('input', this._onInput);
            this.input.removeEventListener('click', this._onCaret);
        }

        /* ---------- layout ---------- */
        rect() { return this.sheet._editorRect || { x: 0, y: 0, w: 100, h: 24 }; }

        place() {
            const r = this.rect();
            const c = this.sheet.container;
            if (!this.list.classList.contains('hidden')) {
                this.list.style.left = Math.max(0, Math.min(r.x, c.clientWidth - this.list.offsetWidth - 4)) + 'px';
                const below = r.y + r.h + 2;
                const fits = below + this.list.offsetHeight <= c.clientHeight;
                this.list.style.top = (fits ? below : Math.max(0, r.y - this.list.offsetHeight - 2)) + 'px';
            }
            if (!this.hint.classList.contains('hidden')) {
                this.hint.style.left = Math.max(0, Math.min(r.x, c.clientWidth - this.hint.offsetWidth - 4)) + 'px';
                let top = r.y - this.hint.offsetHeight - 6;
                if (top < 0) {                       // no room above: go under the cell (and under the list when shown)
                    top = r.y + r.h + 6;
                    if (!this.list.classList.contains('hidden')) top = parseFloat(this.list.style.top) + this.list.offsetHeight + 4;
                }
                this.hint.style.top = top + 'px';
            }
        }

        /* ---------- suggestions, ghost text, hint ---------- */
        update() {
            const input = this.input;
            const text = input.value;
            const caret = input.selectionStart;
            const collapsed = input.selectionStart === input.selectionEnd;
            const a = H.analyze(text, caret);
            this.sheet._growEditor();

            // 1. function-name suggestions
            this.items = [];
            if (a.token && collapsed && !this.dismissed && text[caret] !== '(') {
                this.items = H.suggest(a.token.text);
                this.nameRefs = new Map();                       // named ranges are offered after the functions
                if (KS.names) for (const e of KS.names.matching(a.token.text, 4)) { this.items.push(e.name); this.nameRefs.set(e.name, e.ref); }
                if (this.items.length === 1 && this.items[0].toUpperCase() === a.token.text.toUpperCase()) this.items = [];
            }
            if (this.index >= this.items.length) this.index = 0;
            this.token = a.token;
            this.renderList();

            // ghost text: only when the caret is at the very end and the text fits
            let suffix = '';
            if (this.items.length && caret === text.length && input.scrollWidth <= input.clientWidth) {
                suffix = this.items[this.index].slice(a.token.text.length) + (this.isName(this.items[this.index]) ? '' : '(');
            }
            this.ghostTyped.textContent = suffix ? text : '';
            this.ghostSuffix.textContent = suffix;

            // 2. signature hint for the innermost known function around the caret
            let call = null;
            for (let i = a.stack.length - 1; i >= 0; i--) { if (H.signature(a.stack[i].name)) { call = a.stack[i]; break; } }
            this.renderHint(call);
            this.place();

            // 3. let the grid highlight the references that are being typed
            this.sheet.draw();
        }

        isName(item) { return !!(this.nameRefs && this.nameRefs.has(item)) && !H.signature(item); }

        renderList() {
            const list = this.list;
            list.textContent = '';
            if (!this.items.length) { list.classList.add('hidden'); return; }
            this.items.forEach((name, i) => {
                const isName = this.isName(name);
                const sig = isName ? null : H.signature(name);
                const row = el('div', 'formula-suggest-item' + (i === this.index ? ' is-active' : ''));
                row.dataset.i = i;
                row.setAttribute('role', 'option');
                row.append(el('span', 'fs-name', name), el('span', 'fs-desc', isName ? 'Named range · ' + this.nameRefs.get(name) : sig.desc));
                list.appendChild(row);
            });
            list.classList.remove('hidden');
        }

        renderHint(call) {
            const hint = this.hint;
            hint.textContent = '';
            if (!call) { hint.classList.add('hidden'); return; }
            const sig = H.signature(call.name);
            const active = H.activeArg(sig, call.argIndex);
            const head = el('div', 'fh-sig');
            head.append(el('span', 'fh-name', call.name + '('));
            sig.args.forEach((arg, i) => {
                if (i) head.append(el('span', 'fh-sep', ', '));
                head.append(el('span', 'fh-arg' + (i === active ? ' is-active' : ''), arg));
            });
            head.append(el('span', 'fh-name', ')'));
            hint.append(head, el('div', 'fh-desc', sig.desc));
            hint.classList.remove('hidden');
        }

        accept() {
            if (!this.items.length || !this.token) return false;
            const name = this.items[this.index];
            const input = this.input;
            const t = this.token;
            const insert = this.isName(name) ? name : name + '(';
            input.value = input.value.slice(0, t.start) + insert + input.value.slice(t.end);
            const pos = t.start + insert.length;
            input.setSelectionRange(pos, pos);
            this.formulaInput.value = input.value;
            this.dismissed = false;
            this.navigated = false;
            this.index = 0;
            this.update();
            return true;
        }

        /* ---------- keyboard ---------- */
        /** Returns true when the key was handled here (the caller must not process it further). */
        onKeydown(e) {
            const listOpen = this.items.length > 0;
            if (listOpen) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    const n = this.items.length;
                    this.index = (this.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
                    this.navigated = true;
                    this.update();
                    return true;
                }
                if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); this.accept(); return true; }
                if (e.key === 'Enter' && this.navigated) { e.preventDefault(); this.accept(); return true; }
                if (e.key === 'Escape') { e.preventDefault(); this.dismissed = true; this.update(); return true; }
            }
            // arrows pick cells while a reference is expected (after = ( , + - ...)
            const arrows = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
            if (arrows[e.key] && !e.altKey && this.canPoint()) {
                e.preventDefault();
                this._pointedByKey = true;
                this.pointKey(arrows[e.key][0], arrows[e.key][1], e.shiftKey, e.metaKey || e.ctrlKey);
                return true;
            }
            return false;
        }

        /* ---------- point mode ---------- */
        canPoint() {
            const input = this.input;
            if (!input.value.startsWith('=')) return false;
            if (this.point) return true;
            if (input.selectionStart !== input.selectionEnd) return false;
            return H.analyze(input.value, input.selectionStart).canPoint;
        }

        _begin(row, col) {
            if (!this.point) {
                const s = this.input.selectionStart, e = this.input.selectionEnd;
                this.point = { start: s, end: e, anchor: { row, col }, focus: { row, col }, mode: 'cell' };
            }
            return this.point;
        }

        _write() {
            const p = this.point, sh = this.sheet, input = this.input;
            let text;
            if (p.mode === 'col') text = H.refText(0, p.anchor.col, sh.rows - 1, p.focus.col).replace(/\d+/g, '');
            else if (p.mode === 'row') text = H.refText(p.anchor.row, 0, p.focus.row, Math.max(sh._used(null).maxCol, 0));
            else text = H.refText(p.anchor.row, p.anchor.col, p.focus.row, p.focus.col);
            input.value = input.value.slice(0, p.start) + text + input.value.slice(p.end);
            p.end = p.start + text.length;
            p._moved = true;
            input.setSelectionRange(p.end, p.end);
            this.formulaInput.value = input.value;
            this.items = [];
            this.list.classList.add('hidden');
            this.ghostTyped.textContent = this.ghostSuffix.textContent = '';
            this.update();
        }

        /** Arrow keys: first press moves from the cell being edited, later presses move the pointed cell. */
        pointKey(dr, dc, shift, jump) {
            const sh = this.sheet;
            const a = sh.getActiveCellCoord();
            const p = this._begin(a.row, a.col);
            p.mode = 'cell';
            let r = p.focus.row, c = p.focus.col;
            if (jump) { const t = sh.jumpTarget(r, c, dr, dc); r = t.row; c = t.col; }
            else {
                const n = sh._step(r, c, dr, dc);
                if (n) { r = n.row; c = n.col; }
            }
            p.focus = { row: r, col: c };
            if (!shift) p.anchor = { row: r, col: c };
            sh.scrollCellIntoView(r, c);
            this._write();
        }

        /** Mouse: returns true when the click belongs to the formula (the editor stays open). */
        pointDown(hit, e) {
            if (!this.canPoint()) return false;
            const sh = this.sheet;
            if (hit.type !== 'cell' && hit.type !== 'col-header' && hit.type !== 'row-header') return false;
            const a = sh.getActiveCellCoord();
            const p = this._begin(a.row, a.col);
            if (hit.type === 'cell') {
                p.mode = 'cell';
                if (e.shiftKey && p._moved) p.focus = { row: hit.row, col: hit.col };
                else { p.anchor = { row: hit.row, col: hit.col }; p.focus = { row: hit.row, col: hit.col }; }
            } else if (hit.type === 'col-header') {
                p.mode = 'col';
                if (e.shiftKey && p._moved) p.focus = { row: 0, col: hit.col };
                else { p.anchor = { row: 0, col: hit.col }; p.focus = { row: 0, col: hit.col }; }
            } else {
                p.mode = 'row';
                if (e.shiftKey && p._moved) p.focus = { row: hit.row, col: 0 };
                else { p.anchor = { row: hit.row, col: 0 }; p.focus = { row: hit.row, col: 0 }; }
            }
            this._write();
            return true;
        }

        pointDrag(hit) {
            const p = this.point;
            if (!p) return;
            if (p.mode === 'cell' && hit.type === 'cell') p.focus = { row: hit.row, col: hit.col };
            else if (p.mode === 'col' && hit.type === 'col-header') p.focus = { row: 0, col: hit.col };
            else if (p.mode === 'row' && hit.type === 'row-header') p.focus = { row: hit.row, col: 0 };
            else return;
            this._write();
        }
    }

    KS.FormulaAssist = FormulaAssist;
})();
