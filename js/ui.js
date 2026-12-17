/* =====================================================================
 *  KAM Sheets - toolbar, context menus, filter menu
 * ===================================================================== */
(function () {
    'use strict';
    const KS = window.KS;
    const appSpreadsheet = KS.sheet;
    const triggerAutosave = () => { if (KS.changed) KS.changed(); };


    document.querySelector('[data-action="reports"]')?.addEventListener('click', () => { if (KS.reports) KS.reports.toggle(); });
    document.querySelector('[data-action="dashboards"]')?.addEventListener('click', () => { if (KS.dashboards) KS.dashboards.toggle(); });

    document.querySelectorAll('.toolbar-btn').forEach(btn => {
        // keep keyboard focus (and an active cell edit) on the grid when a toolbar button is pressed
        btn.addEventListener('mousedown', (e) => e.preventDefault());
        btn.addEventListener('click', () => {
            const tool = btn.dataset.tool;
            switch (tool) {
                case 'undo':
                    appSpreadsheet.undo();
                    break;
                case 'redo':
                    appSpreadsheet.redo();
                    break;
                case 'bold':
                    appSpreadsheet.toggleStyle('bold');
                    break;
                case 'italic':
                    appSpreadsheet.toggleStyle('italic');
                    break;
                case 'underline':
                    appSpreadsheet.toggleStyle('underline');
                    break;
                case 'strike':
                    appSpreadsheet.toggleStyle('strike');
                    break;
                case 'wrap':
                    appSpreadsheet.toggleStyle('wrap');
                    break;
                case 'valign-top': appSpreadsheet.toggleStyle('valign', 'top'); break;
                case 'valign-middle': appSpreadsheet.toggleStyle('valign', 'middle'); break;
                case 'valign-bottom': appSpreadsheet.toggleStyle('valign', 'bottom'); break;
                case 'find':
                    if (KS.find) KS.find.open(false);
                    break;
                case 'validation':
                    KS.rules.openValidation();
                    break;
                case 'condformat':
                    KS.rules.openCondFormat();
                    break;
                case 'align-left':
                    appSpreadsheet.toggleStyle('align', 'left');
                    break;
                case 'align-center':
                    appSpreadsheet.toggleStyle('align', 'center');
                    break;
                case 'align-right':
                    appSpreadsheet.toggleStyle('align', 'right');
                    break;
                case 'format-currency':
                    appSpreadsheet.toggleStyle('numberFormat', 'currency');
                    break;
                case 'format-percent':
                    appSpreadsheet.toggleStyle('numberFormat', 'percent');
                    break;
                case 'format-comma':
                    appSpreadsheet.toggleStyle('numberFormat', 'comma');
                    break;
                case 'font-size-down':
                    appSpreadsheet.stepFontSize(-1);
                    break;
                case 'font-size-up':
                    appSpreadsheet.stepFontSize(1);
                    break;
                case 'decimals-down':
                    appSpreadsheet.adjustDecimals(-1);
                    break;
                case 'decimals-up':
                    appSpreadsheet.adjustDecimals(1);
                    break;
                case 'merge':
                    appSpreadsheet.toggleMerge();
                    break;
                case 'clear':
                    appSpreadsheet.saveSnapshot();
                    appSpreadsheet._selectedBlocks().forEach(b => {
                        // a border is shared with the neighbouring cell, so remove it there too
                        KS.formats.applyBorders(appSpreadsheet.styles, (r, c) => appSpreadsheet.getCellId(r, c), b, 'clear', null, { rows: appSpreadsheet.rows, cols: appSpreadsheet.cols });
                        for (let r = b.minR; r <= b.maxR; r++)
                            for (let c = b.minC; c <= b.maxC; c++)
                                delete appSpreadsheet.styles[appSpreadsheet.getCellId(r, c)];
                    });
                    appSpreadsheet._invalidate();
                    appSpreadsheet.draw();
                    appSpreadsheet.updateSelectionVisuals();
                    break;
            }
        });
    });

    // Color palettes
    const textColorBtn = document.getElementById('text-color-btn');
    const textColorPalette = document.getElementById('text-color-palette');
    const fillColorBtn = document.getElementById('fill-color-btn');
    const fillColorPalette = document.getElementById('fill-color-palette');

    textColorBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = textColorBtn.getBoundingClientRect();
        textColorPalette.style.left = rect.left + 'px';
        textColorPalette.style.top = (rect.bottom + 4) + 'px';
        textColorPalette.classList.toggle('hidden');
        fillColorPalette.classList.add('hidden');
    });
    fillColorBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const rect = fillColorBtn.getBoundingClientRect();
        fillColorPalette.style.left = rect.left + 'px';
        fillColorPalette.style.top = (rect.bottom + 4) + 'px';
        fillColorPalette.classList.toggle('hidden');
        textColorPalette.classList.add('hidden');
    });
    textColorPalette.querySelectorAll('.color-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            appSpreadsheet.toggleStyle('textColor', swatch.dataset.color);
            textColorPalette.classList.add('hidden');
        });
    });
    fillColorPalette.querySelectorAll('.color-swatch').forEach(swatch => {
        swatch.addEventListener('click', () => {
            appSpreadsheet.toggleStyle('bgColor', swatch.dataset.color);
            fillColorPalette.classList.add('hidden');
        });
    });
    document.addEventListener('pointerdown', (e) => {
        if (!textColorPalette.contains(e.target) && !fillColorPalette.contains(e.target) && !textColorBtn.contains(e.target) && !fillColorBtn.contains(e.target)) {
            textColorPalette.classList.add('hidden');
            fillColorPalette.classList.add('hidden');
        }
    });

    /* ---------- toolbar dropdowns: font, size, borders, number formats ---------- */
    const FM = KS.formats;
    const $ = (id) => document.getElementById(id);
    const CHECK = '<svg class="tm-check" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8.5l3.2 3.2L13 5"/></svg>';
    const focusGrid = () => appSpreadsheet.canvas.focus();

    // currency button shows the symbol of the configured currency (£, $, zł ...)
    $('currency-btn').textContent = FM.currencySymbol(KS.settings.locale, KS.settings.currency || 'GBP');

    // one place that knows which menus are open: they close on outside click, Esc, scroll of the page or resize
    const menus = [];
    function registerMenu(btn, menu, build, extras = []) {
        const m = { btn, menu, build, parts: [btn, menu, ...extras] };
        menus.push(m);
        return m;
    }
    function isOpen(m) { return !m.menu.classList.contains('hidden'); }
    function closeMenu(m) {
        m.menu.classList.add('hidden');
        m.btn.classList.remove('is-open');
        (m.extras || []).forEach(x => x.classList.add('hidden'));
        m.parts.slice(2).forEach(x => x.classList.add('hidden'));
    }
    function closeAll(except) { menus.forEach(m => { if (m !== except && isOpen(m)) closeMenu(m); }); }
    function placeMenu(m, anchor) {
        const r = (anchor || m.btn).getBoundingClientRect();
        const el = m.menu;
        el.style.left = '0px'; el.style.top = (r.bottom + 4) + 'px';
        const w = el.offsetWidth;
        el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    }
    function openMenu(m, anchor) {
        closeAll(m);
        [textColorPalette, fillColorPalette].forEach(p => p.classList.add('hidden'));
        m.build();
        m.menu.classList.remove('hidden');
        m.btn.classList.add('is-open');
        placeMenu(m, anchor);
    }
    function toggleMenu(m) { if (isOpen(m)) closeMenu(m); else openMenu(m); }
    document.addEventListener('pointerdown', (e) => {
        menus.forEach(m => { if (isOpen(m) && !m.parts.some(p => p.contains(e.target))) closeMenu(m); });
    });
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' || document.activeElement === sizeInput) return;
        const open = menus.filter(isOpen);
        if (!open.length) return;
        open.forEach(closeMenu);
        e.stopPropagation();
    }, true);
    window.addEventListener('resize', () => closeAll());
    // menu entries must not steal focus from the grid / the cell being edited
    document.querySelectorAll('.toolbar-menu, .color-palette').forEach(el => el.addEventListener('mousedown', (e) => e.preventDefault()));

    const item = (label, { current = false, hint = '', style = '', title = '' } = {}) => {
        const el = document.createElement('div');
        el.className = 'tm-item' + (current ? ' is-current' : '');
        el.setAttribute('role', 'option');
        el.innerHTML = CHECK;
        const l = document.createElement('span'); l.className = 'tm-label'; l.textContent = label; if (style) l.style.cssText = style;
        el.appendChild(l);
        if (hint) { const h = document.createElement('span'); h.className = 'tm-hint'; h.textContent = hint; el.appendChild(h); }
        if (title) el.title = title;
        return el;
    };
    const sep = () => { const s = document.createElement('div'); s.className = 'tm-sep'; return s; };

    /* --- font family --- */
    const fontMenu = registerMenu($('font-btn'), $('font-menu'), () => {
        const menu = $('font-menu');
        menu.classList.add('font-menu');
        menu.textContent = '';
        const cur = appSpreadsheet.activeStyle().fontFamily || '';
        FM.fonts.requestAll();                                   // Google Fonts are fetched once, so the names can be shown in their own font
        const add = (label, value, style) => {
            const el = item(label, { current: cur === value, style });
            el.addEventListener('click', () => { appSpreadsheet.setFontFamily(value); closeMenu(fontMenu); });
            menu.appendChild(el);
        };
        add('Default', '', '');
        let lastCat = null;
        FM.fonts.list.forEach(f => {
            if (f.cat !== lastCat) { menu.appendChild(sep()); lastCat = f.cat; }
            add(f.name, f.name, 'font-family:' + FM.fontStack(f.name));
        });
    });
    $('font-btn').addEventListener('click', () => toggleMenu(fontMenu));
    // when a font finishes loading the names in an open list pick it up by themselves (same family name)

    /* --- font size: [-] 10 [+] with a list of common sizes --- */
    const sizeInput = $('font-size-input');
    const fontSizeMenu = registerMenu(sizeInput, $('font-size-menu'), () => {
        const menu = $('font-size-menu');
        menu.textContent = '';
        const cur = appSpreadsheet.activeStyle().fontSize || FM.DEFAULT_FONT_SIZE;
        FM.FONT_SIZES.forEach(s => {
            const el = item(String(s), { current: s === cur });
            el.querySelector('.tm-check').remove();
            el.addEventListener('click', () => { sizeInput.value = s; appSpreadsheet.setFontSize(s); closeMenu(fontSizeMenu); sizeInput.blur(); focusGrid(); });
            menu.appendChild(el);
        });
    });
    let sizeEscaped = false;
    const currentSize = () => appSpreadsheet.activeStyle().fontSize || FM.DEFAULT_FONT_SIZE;
    function commitSize() {
        const n = parseFloat(sizeInput.value.replace(',', '.'));
        if (isFinite(n) && n > 0) { if (FM.clampSize(n) !== currentSize()) appSpreadsheet.setFontSize(n); }
        sizeInput.value = currentSize();
    }
    sizeInput.addEventListener('focus', () => { sizeEscaped = false; sizeInput.select(); openMenu(fontSizeMenu); });
    sizeInput.addEventListener('blur', () => { if (!sizeEscaped) commitSize(); closeMenu(fontSizeMenu); });
    sizeInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); commitSize(); sizeInput.blur(); focusGrid(); }
        else if (e.key === 'Escape') { e.preventDefault(); sizeEscaped = true; sizeInput.value = currentSize(); sizeInput.blur(); focusGrid(); }
        else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            const n = FM.stepFontSize(parseFloat(sizeInput.value.replace(',', '.')) || currentSize(), e.key === 'ArrowUp' ? 1 : -1);
            sizeInput.value = n; appSpreadsheet.setFontSize(n); sizeInput.select();
        }
    });
    sizeInput.addEventListener('click', () => { if (!isOpen(fontSizeMenu)) openMenu(fontSizeMenu); });

    /* --- borders --- */
    const pen = Object.assign({}, FM.DEFAULT_PEN);
    const BORDER_TITLES = { all: 'All borders', inner: 'Inner borders', horizontal: 'Horizontal borders', vertical: 'Vertical borders', outer: 'Outer borders',
        left: 'Left border', top: 'Top border', right: 'Right border', bottom: 'Bottom border', clear: 'Clear borders' };
    function borderIcon(mode) {
        const on = { all: 'TBLRHV', inner: 'HV', horizontal: 'H', vertical: 'V', outer: 'TBLR', left: 'L', top: 'T', right: 'R', bottom: 'B', clear: '' }[mode];
        const seg = { T: 'M3 3h12', B: 'M3 15h12', L: 'M3 3v12', R: 'M15 3v12', H: 'M3 9h12', V: 'M9 3v12' };
        let s = '<svg viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-linecap="round">';
        for (const k of 'TBLRHV') s += on.includes(k) ? `<path d="${seg[k]}" stroke-width="1.8"/>` : `<path d="${seg[k]}" stroke-width="1.2" stroke-dasharray="1 2" opacity="0.45"/>`;
        if (mode === 'clear') s += '<path d="M3.5 14.5l11-11" stroke-width="1.6"/>';
        return s + '</svg>';
    }
    const grid = $('border-grid');
    FM.BORDER_MODES.forEach(mode => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'border-opt';
        b.title = BORDER_TITLES[mode];
        b.setAttribute('aria-label', BORDER_TITLES[mode]);
        b.innerHTML = borderIcon(mode);
        b.addEventListener('click', () => { appSpreadsheet.applyBorder(mode, pen); closeMenu(borderMenu); });
        grid.appendChild(b);
    });
    const borderPalette = $('border-color-palette');
    const borderStyleMenu = $('border-style-menu');
    const borderMenu = registerMenu($('border-btn'), $('border-menu'), () => { borderPalette.classList.add('hidden'); borderStyleMenu.classList.add('hidden'); }, [borderPalette, borderStyleMenu]);
    $('border-btn').addEventListener('click', () => toggleMenu(borderMenu));
    // the pen colour palette uses the same swatches as the text colour palette
    textColorPalette.querySelectorAll('.color-swatch').forEach(sw => {
        const c = sw.cloneNode(false);
        c.addEventListener('click', () => { pen.c = sw.dataset.color; $('border-color-bar').style.background = pen.c; borderPalette.classList.add('hidden'); $('border-color-btn').classList.remove('is-open'); });
        borderPalette.appendChild(c);
    });
    $('border-color-bar').style.background = pen.c;
    function placeSub(el, anchor) {
        const r = anchor.getBoundingClientRect();
        el.style.left = '0px'; el.style.top = (r.bottom + 4) + 'px';
        el.style.left = Math.max(8, Math.min(r.left, window.innerWidth - el.offsetWidth - 8)) + 'px';
    }
    $('border-color-btn').addEventListener('click', () => {
        borderStyleMenu.classList.add('hidden'); $('border-style-btn').classList.remove('is-open');
        const open = borderPalette.classList.toggle('hidden') === false;
        $('border-color-btn').classList.toggle('is-open', open);
        if (open) placeSub(borderPalette, $('border-color-btn'));
    });
    $('border-style-btn').addEventListener('click', () => {
        borderPalette.classList.add('hidden'); $('border-color-btn').classList.remove('is-open');
        const el = borderStyleMenu;
        if (!el.classList.contains('hidden')) { el.classList.add('hidden'); $('border-style-btn').classList.remove('is-open'); return; }
        el.textContent = '';
        FM.BORDER_WIDTHS.forEach(o => {
            const row = item('', { current: o.w === pen.w && o.d === pen.d, title: o.label });
            const lbl = row.querySelector('.tm-label');
            const line = document.createElement('span');
            line.className = 'bs-sample';
            line.style.borderTopWidth = o.w + 'px';
            line.style.borderTopStyle = o.d;
            lbl.appendChild(line);
            row.addEventListener('click', () => { pen.w = o.w; pen.d = o.d; el.classList.add('hidden'); $('border-style-btn').classList.remove('is-open'); });
            el.appendChild(row);
        });
        el.classList.remove('hidden');
        $('border-style-btn').classList.add('is-open');
        placeSub(el, $('border-style-btn'));
    });

    /* --- more formats (123) --- */
    const formatMenu = registerMenu($('format-btn'), $('format-menu'), () => {
        const menu = $('format-menu');
        menu.textContent = '';
        const curId = FM.formatMenuId(appSpreadsheet.activeStyle());
        FM.FORMAT_MENU.forEach((group, gi) => {
            if (gi) menu.appendChild(sep());
            group.forEach(entry => {
                const hint = entry.sample === undefined ? '' : appSpreadsheet.applyFormatting(entry.sample, entry.set) || '';
                const el = item(entry.label, { current: entry.id === curId, hint });
                el.addEventListener('click', () => { appSpreadsheet.setNumberFormat(entry.set); closeMenu(formatMenu); });
                menu.appendChild(el);
            });
        });
    });
    $('format-btn').addEventListener('click', () => toggleMenu(formatMenu));

    /* --- freeze panes --- */
    const freezeMenu = registerMenu($('freeze-btn'), $('freeze-menu'), () => {
        const menu = $('freeze-menu');
        menu.textContent = '';
        const sh = appSpreadsheet;
        const b = sh._selBounds();
        const entries = [
            ['Freeze top row', () => sh.setFreeze(1, sh.freezeCols), sh.freezeRows === 1],
            ['Freeze first column', () => sh.setFreeze(sh.freezeRows, 1), sh.freezeCols === 1],
            ['Freeze rows up to ' + (b.maxR + 1), () => sh.setFreeze(b.maxR + 1, sh.freezeCols), false],
            ['Freeze columns up to ' + sh.getColLabel(b.maxC), () => sh.setFreeze(sh.freezeRows, b.maxC + 1), false],
            null,
            ['Unfreeze all', () => sh.setFreeze(0, 0), false]
        ];
        for (const e of entries) {
            if (!e) { menu.appendChild(sep()); continue; }
            const el = item(e[0], { current: e[2] });
            el.addEventListener('click', () => { e[1](); closeMenu(freezeMenu); });
            menu.appendChild(el);
        }
    });
    $('freeze-btn').addEventListener('click', () => toggleMenu(freezeMenu));

    // Context menu
    // name box: jump to a cell / range / named range, or name the selection
    if (KS.names) KS.names.bindNameBox(document.querySelector('.cell-ref'), appSpreadsheet, (n) => KS.activateSheet && KS.activateSheet(n));

    const contextMenu = document.getElementById('context-menu');
    const pasteSpecialRow = document.getElementById('paste-special-row');
    const pasteSpecialBtn = document.getElementById('paste-special-btn');
    const pasteSpecialSubmenu = document.getElementById('paste-special-submenu');

    appSpreadsheet.canvas.addEventListener('contextmenu', (e) => {
        const hit = appSpreadsheet.hitTest(e.clientX, e.clientY);
        if (hit.type !== 'cell') return;
        e.preventDefault();
        appSpreadsheet.canvas.focus();

        const isSelected = appSpreadsheet.ranges.some(range => {
            const minR = Math.min(range.anchor.row, range.focus.row);
            const maxR = Math.max(range.anchor.row, range.focus.row);
            const minC = Math.min(range.anchor.col, range.focus.col);
            const maxC = Math.max(range.anchor.col, range.focus.col);
            return hit.row >= minR && hit.row <= maxR && hit.col >= minC && hit.col <= maxC;
        });
        if (!isSelected) appSpreadsheet.selectCell(hit.row, hit.col, false, false);

        let x = e.clientX,
            y = e.clientY;
        contextMenu.classList.remove('hidden');
        const mw = contextMenu.offsetWidth,
            mh = contextMenu.offsetHeight;
        if (x + mw > window.innerWidth) x -= mw;
        if (y + mh > window.innerHeight) y -= mh;
        contextMenu.style.left = `${x}px`;
        contextMenu.style.top = `${y}px`;
        pasteSpecialRow.classList.remove('is-expanded');
        pasteSpecialSubmenu.classList.add('hidden');
    });

    document.addEventListener('pointerdown', (e) => {
        if (contextMenu.classList.contains('hidden')) return;
        if (!contextMenu.contains(e.target)) contextMenu.classList.add('hidden');
    }, true);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') contextMenu.classList.add('hidden');
    });
    pasteSpecialBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isHidden = pasteSpecialSubmenu.classList.contains('hidden');
        if (isHidden) {
            pasteSpecialSubmenu.classList.remove('hidden');
            pasteSpecialRow.classList.add('is-expanded');
        } else {
            pasteSpecialSubmenu.classList.add('hidden');
            pasteSpecialRow.classList.remove('is-expanded');
        }
    });

    contextMenu.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        if (btn.dataset.keepOpen !== 'true') contextMenu.classList.add('hidden');
        const action = btn.dataset.action;
        switch (action) {
            case 'cut':
                appSpreadsheet.cut();
                writeSelectionToClipboard(appSpreadsheet);
                appSpreadsheet.canvas.focus();
                break;
            case 'copy':
                appSpreadsheet.copy();
                writeSelectionToClipboard(appSpreadsheet);
                appSpreadsheet.canvas.focus();
                break;
            case 'paste':
                navigator.clipboard.readText().then(text => {
                    if (text && text.trim()) appSpreadsheet.pasteFromText(text);
                    else appSpreadsheet.paste(); // fallback do wewnętrznego bufora
                    appSpreadsheet.canvas.focus();
                }).catch(() => {
                    appSpreadsheet.paste();
                    appSpreadsheet.canvas.focus();
                });
                break;
            case 'paste-values':
                appSpreadsheet.pasteSpecial('values');
                break;
            case 'paste-format':
                appSpreadsheet.pasteSpecial('format');
                break;
            case 'paste-formula':
                appSpreadsheet.pasteSpecial('formula');
                break;
            case 'insert-row-above':
                appSpreadsheet.insertRow(true);
                break;
            case 'insert-row-below':
                appSpreadsheet.insertRow(false);
                break;
            case 'insert-col-left':
                appSpreadsheet.insertCol(true);
                break;
            case 'insert-col-right':
                appSpreadsheet.insertCol(false);
                break;
            case 'delete-row':
                appSpreadsheet.deleteRow();
                break;
            case 'delete-col':
                appSpreadsheet.deleteCol();
                break;
            case 'delete-cell':
                appSpreadsheet.deleteCell();
                break;
            case 'hide-rows': {
                const b = appSpreadsheet._selBounds(), list = [];
                for (let r = b.minR; r <= b.maxR; r++) list.push(r);
                appSpreadsheet.setHidden('row', list, true);
                break;
            }
            case 'hide-cols': {
                const b = appSpreadsheet._selBounds(), list = [];
                for (let c = b.minC; c <= b.maxC; c++) list.push(c);
                appSpreadsheet.setHidden('col', list, true);
                break;
            }
            case 'unhide': {
                const b = appSpreadsheet._selBounds();
                // hidden lines have no size, so a selection that spans them includes them; also look one line outside
                const n = appSpreadsheet.unhideRange('row', b.minR - 1, b.maxR + 1) + appSpreadsheet.unhideRange('col', b.minC - 1, b.maxC + 1);
                if (!n && (appSpreadsheet.manualRows.size || appSpreadsheet.hiddenCols.size)) appSpreadsheet.unhideAll && appSpreadsheet.unhideAll();
                break;
            }
            case 'freeze-rows': appSpreadsheet.setFreeze(appSpreadsheet._selBounds().maxR + 1, appSpreadsheet.freezeCols); break;
            case 'freeze-cols': appSpreadsheet.setFreeze(appSpreadsheet.freezeRows, appSpreadsheet._selBounds().maxC + 1); break;
            case 'freeze-none': appSpreadsheet.setFreeze(0, 0); break;
            case 'define-name':
                KS.names.define(appSpreadsheet);
                break;
            case 'manage-names':
                KS.names.manage(appSpreadsheet);
                break;
            case 'data-validation':
                KS.rules.openValidation();
                break;
            case 'cond-format':
                KS.rules.openCondFormat();
                break;
            case 'create-table':
                KS.tables.createFromSelection(appSpreadsheet);
                break;
            case 'manage-tables':
                KS.tables.manage(appSpreadsheet, (n) => KS.activateSheet && KS.activateSheet(n));
                break;
            case 'sort-asc': {
                const r = appSpreadsheet.ranges[appSpreadsheet.activeRangeIndex];
                appSpreadsheet.sortByColumn(r.focus.col, true);
                break;
            }
            case 'sort-desc': {
                const r = appSpreadsheet.ranges[appSpreadsheet.activeRangeIndex];
                appSpreadsheet.sortByColumn(r.focus.col, false);
                break;
            }
            case 'filter': {
                const r = appSpreadsheet.ranges[appSpreadsheet.activeRangeIndex];
                openFilterMenu(r.focus.col, null);
                break;
            }
            case 'clear-filter': {
                appSpreadsheet.saveSnapshot();
                appSpreadsheet.filters = {};
                appSpreadsheet.applyFilters();
                break;
            }
        }
        appSpreadsheet.canvas.focus();
    });

    // Size menu
    const sizeMenu = document.getElementById('size-menu');
    const sizeWidthRow = document.getElementById('size-menu-width-row');
    const sizeHeightRow = document.getElementById('size-menu-height-row');
    const sizeWidthInput = document.getElementById('size-menu-width');
    const sizeHeightInput = document.getElementById('size-menu-height');
    const sizeApplyBtn = document.getElementById('size-menu-apply');
    let currentSizeMenuType = null,
        currentSizeMenuIndices = [];

    appSpreadsheet.canvas.addEventListener('contextmenu', (e) => {
        const hit = appSpreadsheet.hitTest(e.clientX, e.clientY);
        if (hit.type !== 'col-header' && hit.type !== 'row-header') return;
        e.preventDefault();

        if (hit.type === 'col-header') {
            currentSizeMenuType = 'col';
            const isSelected = appSpreadsheet.ranges.some(range => {
                const minC = Math.min(range.anchor.col, range.focus.col);
                const maxC = Math.max(range.anchor.col, range.focus.col);
                return hit.col >= minC && hit.col <= maxC;
            });
            if (!isSelected) appSpreadsheet.selectCell(0, hit.col, false, false);
            const set = new Set();
            appSpreadsheet.ranges.forEach(range => {
                const minC = Math.min(range.anchor.col, range.focus.col);
                const maxC = Math.max(range.anchor.col, range.focus.col);
                for (let c = minC; c <= maxC; c++) set.add(c);
            });
            currentSizeMenuIndices = Array.from(set);
            sizeWidthRow.style.display = 'flex';
            sizeHeightRow.style.display = 'none';
            sizeWidthInput.value = appSpreadsheet.colWidths[hit.col];
        } else {
            currentSizeMenuType = 'row';
            const isSelected = appSpreadsheet.ranges.some(range => {
                const minR = Math.min(range.anchor.row, range.focus.row);
                const maxR = Math.max(range.anchor.row, range.focus.row);
                return hit.row >= minR && hit.row <= maxR;
            });
            if (!isSelected) appSpreadsheet.selectCell(hit.row, 0, false, false);
            const set = new Set();
            appSpreadsheet.ranges.forEach(range => {
                const minR = Math.min(range.anchor.row, range.focus.row);
                const maxR = Math.max(range.anchor.row, range.focus.row);
                for (let r = minR; r <= maxR; r++) set.add(r);
            });
            currentSizeMenuIndices = Array.from(set);
            sizeWidthRow.style.display = 'none';
            sizeHeightRow.style.display = 'flex';
            sizeHeightInput.value = appSpreadsheet.rowHeights[hit.row];
        }

        sizeMenu.classList.remove('hidden');
        let x = e.clientX,
            y = e.clientY;
        if (x + sizeMenu.offsetWidth > window.innerWidth) x -= sizeMenu.offsetWidth;
        if (y + sizeMenu.offsetHeight > window.innerHeight) y -= sizeMenu.offsetHeight;
        sizeMenu.style.left = `${x}px`;
        sizeMenu.style.top = `${y}px`;
    });
    document.addEventListener('pointerdown', (e) => {
        if (sizeMenu.classList.contains('hidden')) return;
        if (sizeMenu.contains(e.target)) return;
        sizeMenu.classList.add('hidden');
    }, true);
    sizeApplyBtn.addEventListener('click', () => {
        appSpreadsheet.saveSnapshot();
        if (currentSizeMenuType === 'col') {
            const val = parseInt(sizeWidthInput.value);
            if (!isNaN(val)) currentSizeMenuIndices.forEach(col => appSpreadsheet.setColWidth(col, val));
        } else if (currentSizeMenuType === 'row') {
            const val = parseInt(sizeHeightInput.value);
            if (!isNaN(val)) currentSizeMenuIndices.forEach(row => appSpreadsheet.setRowHeight(row, val));
        }
        sizeMenu.classList.add('hidden');
        triggerAutosave();
    });

    // Filter menu
    const filterMenu = document.getElementById('filter-menu');
    const filterList = document.getElementById('filter-list');
    const filterSearchInput = document.getElementById('filter-search-input');
    const filterCount = document.getElementById('filter-count');
    let currentFilterCol = null,
        currentUniqueValues = [],
        currentCheckedValues = new Set();

    window.openFilterMenu = function(colIndex, headerEl) {
        currentFilterCol = colIndex;
        // always the full list of values of the column; the ones the filter hides are simply unchecked
        currentUniqueValues = appSpreadsheet.filterValues(colIndex);
        const existing = appSpreadsheet.filters[colIndex];
        currentCheckedValues = existing
            ? new Set(currentUniqueValues.filter(v => existing.has(v)))
            : new Set(currentUniqueValues);
        document.getElementById('filter-clear').classList.toggle('is-disabled', !existing);
        filterSearchInput.value = '';
        renderFilterList();

        let rect;
        if (headerEl) rect = headerEl.getBoundingClientRect();
        else {
            const x = appSpreadsheet.rowHeaderWidth + appSpreadsheet.colCumul[colIndex] - appSpreadsheet.scrollX;
            rect = {
                left: x + appSpreadsheet.canvas.getBoundingClientRect().left,
                bottom: appSpreadsheet.colHeaderHeight + appSpreadsheet.canvas.getBoundingClientRect().top
            };
        }
        filterMenu.style.left = Math.min(rect.left, window.innerWidth - 270) + 'px';
        filterMenu.style.top = (rect.bottom + 4) + 'px';
        filterMenu.classList.remove('hidden');
        setTimeout(() => filterSearchInput.focus(), 50);
    };

    function renderFilterList() {
        filterList.innerHTML = '';
        const search = filterSearchInput.value.toLowerCase();
        let visibleCount = 0;
        currentUniqueValues.forEach(val => {
            if (search && !val.toLowerCase().includes(search)) return;
            visibleCount++;
            const item = document.createElement('label');
            item.className = 'filter-list-item';
            const cb = document.createElement('input');
            cb.type = 'checkbox';
            cb.checked = currentCheckedValues.has(val);
            cb.addEventListener('change', () => {
                if (cb.checked) currentCheckedValues.add(val);
                else currentCheckedValues.delete(val);
            });
            const span = document.createElement('span');
            span.textContent = val;
            item.appendChild(cb);
            item.appendChild(span);
            filterList.appendChild(item);
        });
        filterCount.textContent = `Displaying ${visibleCount}`;
    }
    filterSearchInput.addEventListener('input', renderFilterList);

    document.getElementById('filter-select-all').addEventListener('click', (e) => {
        e.preventDefault();
        const search = filterSearchInput.value.toLowerCase();
        currentUniqueValues.forEach(val => {
            if (!search || val.toLowerCase().includes(search)) currentCheckedValues.add(val);
        });
        renderFilterList();
    });
    document.getElementById('filter-select-none').addEventListener('click', (e) => {
        e.preventDefault();
        const search = filterSearchInput.value.toLowerCase();
        currentUniqueValues.forEach(val => {
            if (!search || val.toLowerCase().includes(search)) currentCheckedValues.delete(val);
        });
        renderFilterList();
    });
    // sorting from a column menu always sorts the whole table by that column (not just the current selection)
    document.getElementById('filter-sort-asc').addEventListener('click', () => {
        filterMenu.classList.add('hidden');
        appSpreadsheet.sortByColumn(currentFilterCol, true, { whole: true });
    });
    document.getElementById('filter-sort-desc').addEventListener('click', () => {
        filterMenu.classList.add('hidden');
        appSpreadsheet.sortByColumn(currentFilterCol, false, { whole: true });
    });
    document.getElementById('filter-clear').addEventListener('click', () => {
        filterMenu.classList.add('hidden');
        appSpreadsheet.saveSnapshot();
        delete appSpreadsheet.filters[currentFilterCol];
        appSpreadsheet.applyFilters();
    });
    document.getElementById('filter-cancel').addEventListener('click', () => filterMenu.classList.add('hidden'));
    document.getElementById('filter-ok').addEventListener('click', () => {
        filterMenu.classList.add('hidden');
        appSpreadsheet.saveSnapshot();
        if (currentCheckedValues.size === currentUniqueValues.length) delete appSpreadsheet.filters[currentFilterCol];
        else appSpreadsheet.filters[currentFilterCol] = new Set(currentCheckedValues);
        appSpreadsheet.applyFilters();
    });
    document.addEventListener('pointerdown', (e) => {
        if (!filterMenu.classList.contains('hidden') && !filterMenu.contains(e.target)) filterMenu.classList.add('hidden');
    });

    // Filter icon click (canvas)
    appSpreadsheet.canvas.addEventListener('pointerdown', (e) => {
        const hit = appSpreadsheet.hitTest(e.clientX, e.clientY);
        if (hit.type !== 'col-header') return;
        const canvasRect = appSpreadsheet.canvas.getBoundingClientRect();
        const x = e.clientX - canvasRect.left;
        const c = hit.col;
        const colX = appSpreadsheet.rowHeaderWidth + appSpreadsheet.colCumul[c] - appSpreadsheet.scrollX;
        const colW = appSpreadsheet.colWidths[c];
        if (x >= colX + colW - 20 && x <= colX + colW - 2) {
            e.stopPropagation();
            e.preventDefault();
            openFilterMenu(c, null);
        }
    }, true);


})();
