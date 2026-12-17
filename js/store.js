/* =====================================================================
 *  KAM Sheets - persistence
 *  IndexedDB: one record per file + one small record for the tree/tabs, so an edit rewrites only the file
 *  that changed (the old single localStorage JSON was re-serialised on every autosave and capped at ~5 MB).
 *  Falls back to localStorage when IndexedDB is unavailable (private mode, some file:// setups).
 * ===================================================================== */
(function () {
    'use strict';
    const KS = (window.KS = window.KS || {});

    const DB_NAME = 'kam-sheets';
    const DB_VERSION = 1;
    const LEGACY_KEY = 'kam_workspace';
    const LEGACY_BACKUP_KEY = 'kam_workspace_backup';

    /* ---------- IndexedDB backend ---------- */
    function openDb() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) { reject(new Error('IndexedDB not available')); return; }
            const req = indexedDB.open(DB_NAME, DB_VERSION);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta');
                if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
            req.onblocked = () => reject(new Error('IndexedDB open blocked'));
        });
    }

    const reqP = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });

    function idbBackend(db) {
        return {
            kind: 'indexeddb',
            async load() {
                const tx = db.transaction(['meta', 'files'], 'readonly');
                const metaStore = tx.objectStore('meta'), fileStore = tx.objectStore('files');
                const [meta, keys, values] = await Promise.all([reqP(metaStore.get('workspace')), reqP(fileStore.getAllKeys()), reqP(fileStore.getAll())]);
                const files = {};
                keys.forEach((k, i) => { files[k] = values[i]; });
                return { meta: meta || null, files };
            },
            /** The tree/tabs record plus the named files only (used to follow changes made in another browser tab). */
            async loadSome(ids) {
                const tx = db.transaction(['meta', 'files'], 'readonly');
                const metaStore = tx.objectStore('meta'), fileStore = tx.objectStore('files');
                const [meta, values] = await Promise.all([reqP(metaStore.get('workspace')), Promise.all(ids.map((id) => reqP(fileStore.get(id))))]);
                const files = {};
                ids.forEach((id, i) => { if (values[i] !== undefined) files[id] = values[i]; });
                return { meta: meta || null, files };
            },
            /** Atomic: the tree/tabs record, the changed files and the removed files commit together or not at all. */
            save(meta, files, remove) {
                return new Promise((resolve, reject) => {
                    const tx = db.transaction(['meta', 'files'], 'readwrite');
                    const metaStore = tx.objectStore('meta'), fileStore = tx.objectStore('files');
                    if (meta) {                                  // merge: a partial record (no tree) must not erase the stored tree
                        const cur = metaStore.get('workspace');
                        cur.onsuccess = () => metaStore.put(Object.assign({}, cur.result || {}, meta), 'workspace');
                    }
                    for (const id of Object.keys(files || {})) fileStore.put(files[id], id);
                    for (const id of (remove || [])) fileStore.delete(id);
                    tx.oncomplete = () => resolve();
                    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
                    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
                });
            }
        };
    }

    /* ---------- localStorage fallback (the previous storage format) ---------- */
    function localBackend() {
        let mem = { files: {}, meta: null };
        return {
            kind: 'localstorage',
            async load() {
                const raw = localStorage.getItem(LEGACY_KEY);
                if (!raw) return { meta: null, files: {} };
                const p = JSON.parse(raw);
                mem = { meta: { DATA: p.DATA, openTabs: p.openTabs, activeTabId: p.activeTabId }, files: p.fileDataStore || {} };
                return { meta: mem.meta, files: Object.assign({}, mem.files) };
            },
            async save(meta, files, remove) {
                if (meta) mem.meta = Object.assign({}, mem.meta || {}, meta);
                Object.assign(mem.files, files || {});
                for (const id of (remove || [])) delete mem.files[id];
                localStorage.setItem(LEGACY_KEY, JSON.stringify({ DATA: mem.meta.DATA, fileDataStore: mem.files, openTabs: mem.meta.openTabs, activeTabId: mem.meta.activeTabId }));
            }
        };
    }

    const store = {
        kind: null,
        migrated: false,
        backend: null,

        async open() {
            try { this.backend = idbBackend(await openDb()); }
            catch (err) { console.warn('IndexedDB unavailable, using localStorage:', err && err.message); this.backend = localBackend(); }
            this.kind = this.backend.kind;
            return this.kind;
        },

        /** { meta, files } - migrates the old localStorage workspace into IndexedDB on first run. */
        async load() {
            let data = await this.backend.load();
            if (this.kind === 'indexeddb' && !data.meta) {
                let legacy = null;
                try { legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null'); } catch (e) { console.error('Legacy workspace unreadable', e); }
                if (legacy && legacy.DATA) {
                    const meta = { DATA: legacy.DATA, openTabs: legacy.openTabs || [], activeTabId: legacy.activeTabId || null };
                    await this.backend.save(meta, legacy.fileDataStore || {}, []);     // commit first ...
                    try {                                                              // ... then keep the old copy as a backup
                        localStorage.setItem(LEGACY_BACKUP_KEY, localStorage.getItem(LEGACY_KEY));
                        localStorage.removeItem(LEGACY_KEY);
                    } catch (e) { /* backup is best effort */ }
                    this.migrated = true;
                    data = { meta, files: legacy.fileDataStore || {} };
                }
            }
            return data;
        },

        /** meta: tree + tabs (always written), files: { id: fileData } that changed, remove: [ids] to delete. */
        save(meta, files, remove) {
            return this.backend.save(meta, files, remove);
        },

        /** { meta, files } for the given file ids only. */
        async loadSome(ids) {
            if (this.backend.loadSome) return this.backend.loadSome(ids);
            const all = await this.backend.load();
            const files = {};
            ids.forEach((id) => { if (all.files[id]) files[id] = all.files[id]; });
            return { meta: all.meta, files };
        }
    };

    KS.store = store;
})();
