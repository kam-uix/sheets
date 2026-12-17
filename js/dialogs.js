/* =====================================================================
 *  KAM Sheets - in-app dialogs (replace the browser's prompt / confirm / alert)
 *    KS.dialog.prompt({ title, label, value, confirmText, validate(value) -> error text | '' })  -> Promise<string|null>
 *    KS.dialog.confirm({ title, message, confirmText, cancelText, danger })                       -> Promise<boolean>
 *    KS.dialog.alert({ title, message })                                                          -> Promise<void>
 *  Esc / click outside / Cancel resolve with null / false; Enter confirms; Tab stays inside the dialog.
 * ===================================================================== */
(function () {
    'use strict';
    const KS = (window.KS = window.KS || {});

    const el = (tag, cls, text) => {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    };

    let open = null;   // only one dialog at a time; opening a new one cancels the previous

    function show(build) {
        return new Promise((resolve) => {
            if (open) open.close(open.cancelValue);
            const previousFocus = document.activeElement;
            const backdrop = el('div', 'kd-backdrop');
            const box = el('div', 'kd-box');
            box.setAttribute('role', 'dialog');
            box.setAttribute('aria-modal', 'true');
            backdrop.appendChild(box);

            let done = false;
            const api = {
                cancelValue: null,
                close(value) {
                    if (done) return;
                    done = true;
                    open = null;
                    document.removeEventListener('keydown', onKey, true);
                    backdrop.classList.add('is-closing');
                    setTimeout(() => backdrop.remove(), 120);
                    try { if (previousFocus && previousFocus.focus && document.contains(previousFocus)) previousFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
                    resolve(value);
                }
            };
            const spec = build(box, api);          // { focus, onEnter, cancelValue }
            api.cancelValue = spec.cancelValue;

            function onKey(e) {
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); api.close(api.cancelValue); return; }
                if (e.key === 'Enter' && !(e.target.tagName === 'BUTTON')) {
                    e.preventDefault(); e.stopPropagation();
                    if (spec.onEnter) spec.onEnter();
                    return;
                }
                if (e.key === 'Tab') {                 // keep focus inside the dialog
                    const f = [...box.querySelectorAll('button, input')].filter(x => !x.disabled);
                    if (!f.length) return;
                    const first = f[0], last = f[f.length - 1];
                    if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
                    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
                }
            }
            document.addEventListener('keydown', onKey, true);
            // click on the dimmed area cancels (only when both press and release happened there)
            let downOnBackdrop = false;
            backdrop.addEventListener('mousedown', (e) => { downOnBackdrop = e.target === backdrop; });
            backdrop.addEventListener('click', (e) => { if (e.target === backdrop && downOnBackdrop) api.close(api.cancelValue); });

            open = api;
            document.body.appendChild(backdrop);
            requestAnimationFrame(() => backdrop.classList.add('is-open'));
            if (spec.focus) spec.focus();
        });
    }

    function buttons(box, api, { confirmText, cancelText, danger, onConfirm, showCancel = true }) {
        const row = el('div', 'kd-actions');
        let cancelBtn = null;
        if (showCancel) {
            cancelBtn = el('button', 'kd-btn', cancelText || 'Cancel');
            cancelBtn.type = 'button';
            cancelBtn.addEventListener('click', () => api.close(api.cancelValue));
            row.appendChild(cancelBtn);
        }
        const okBtn = el('button', 'kd-btn ' + (danger ? 'kd-danger' : 'kd-primary'), confirmText || 'OK');
        okBtn.type = 'button';
        okBtn.addEventListener('click', onConfirm);
        row.appendChild(okBtn);
        box.appendChild(row);
        return { okBtn, cancelBtn };
    }

    /** Small message at the bottom of the screen. KS.toast(text, { action: 'Undo', onAction() {}, ms }) -> close() */
    KS.toast = function (message, { action = '', onAction = null, ms = 4500 } = {}) {
        let host = document.getElementById('kt-host');
        if (!host) {
            host = el('div', 'kt-host');
            host.id = 'kt-host';
            host.setAttribute('aria-live', 'polite');
            document.body.appendChild(host);
        }
        while (host.children.length >= 3) host.firstChild.remove();
        const t = el('div', 'kt-toast');
        t.appendChild(el('span', 'kt-text', message));
        let timer = null;
        const close = () => {
            clearTimeout(timer);
            t.classList.remove('is-in');
            setTimeout(() => t.remove(), 160);
        };
        if (action) {
            const b = el('button', 'kt-action', action);
            b.type = 'button';
            b.addEventListener('click', () => { close(); if (onAction) onAction(); });
            t.appendChild(b);
        }
        host.appendChild(t);
        requestAnimationFrame(() => t.classList.add('is-in'));
        timer = setTimeout(close, ms);
        return close;
    };

    KS.dialog = {
        /** Free-form dialog: build(box, api) -> { focus, onEnter, cancelValue }; api.close(value) resolves the promise. */
        custom(build) { return show(build); },

        prompt({ title = '', label = '', value = '', confirmText = 'OK', validate = null, placeholder = '' } = {}) {
            return show((box, api) => {
                box.appendChild(el('div', 'kd-title', title));
                const input = el('input', 'kd-input');
                input.type = 'text';
                input.value = value;
                input.placeholder = placeholder;
                input.spellcheck = false;
                input.autocomplete = 'off';
                if (label) { const l = el('label', 'kd-label', label); box.appendChild(l); }
                box.appendChild(input);
                const err = el('div', 'kd-error');
                err.setAttribute('role', 'alert');
                box.appendChild(err);

                const submit = () => {
                    const v = input.value.trim();
                    const msg = validate ? validate(v) : '';
                    if (msg) { err.textContent = msg; input.classList.add('is-invalid'); input.focus(); return; }
                    api.close(v);
                };
                input.addEventListener('input', () => { err.textContent = ''; input.classList.remove('is-invalid'); });
                buttons(box, api, { confirmText, onConfirm: submit });
                return { cancelValue: null, onEnter: submit, focus: () => { input.focus(); input.select(); } };
            });
        },

        confirm({ title = 'Are you sure?', message = '', confirmText = 'OK', cancelText = 'Cancel', danger = false } = {}) {
            return show((box, api) => {
                box.appendChild(el('div', 'kd-title', title));
                if (message) box.appendChild(el('div', 'kd-message', message));
                const { okBtn, cancelBtn } = buttons(box, api, { confirmText, cancelText, danger, onConfirm: () => api.close(true) });
                // a destructive action starts on Cancel so a stray Enter cannot confirm it
                return { cancelValue: false, onEnter: () => api.close(!danger), focus: () => (danger ? cancelBtn : okBtn).focus() };
            });
        },

        alert({ title = '', message = '' } = {}) {
            return show((box, api) => {
                box.appendChild(el('div', 'kd-title', title));
                if (message) box.appendChild(el('div', 'kd-message', message));
                const { okBtn } = buttons(box, api, { confirmText: 'OK', showCancel: false, onConfirm: () => api.close(undefined) });
                return { cancelValue: undefined, onEnter: () => api.close(undefined), focus: () => okBtn.focus() };
            });
        }
    };
})();
